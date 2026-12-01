// In-memory cache for PUBLIC catalogue reads (30 Nov 2026; serve-stale added 1 Dec 2026).
// Why: the database is slow (the full product list takes ~21 s to read, measured 1 Dec 2026)
// and will move to Atlas's free tier, which throttles after ~10 GB of transfer a week.
// Every visitor gets the same answer for these URLs, so each distinct URL is read from the
// database at most once per TTL instead of once per visit.
//
// Serve-stale: once an entry is older than TTL, the next visitor still gets the saved copy
// at once, and the cache refreshes it in the background. So no visitor waits for the slow
// database read except the very first one after a restart, and the server reads the
// most-used lists itself on start-up (warmCatalogueCache) so that visitor doesn't wait either.
//
// Safe because: only GET requests to the allowlisted public routes are cached; none of their
// handlers read the logged-in user. Any write to a catalogue route clears the whole cache.
// Orders don't change product documents (checked 1 Dec 2026), so only admin edits can make
// the cache wrong, and those clear it.

const http = require("http");
const crypto = require("crypto");

const TTL_MS = 5 * 60 * 1000; // fresh for 5 minutes
const STALE_MAX_MS = 24 * 60 * 60 * 1000; // after a day, make the visitor wait for a fresh read
const MAX_ENTRIES = 500;
const MAX_BYTES = 100 * 1024 * 1024; // the server has 512 MB; the full list is ~1.7 MB
const BROWSER_MAX_AGE_S = 60;
const REFRESH_TIMEOUT_MS = 120 * 1000;

const WARM_RETRIES = 3;
const WARM_RETRY_MS = 15 * 1000;
const REWARM_AFTER_CLEAR_MS = 5 * 1000; // a bulk edit is many writes; re-read once they settle

// Lists the server keeps warm: exact URLs the storefront sends (captured from the live
// homepage, 1 Dec 2026). The cache key is the exact URL, so these must match byte for byte.
const WARM_URLS = [
  "/api/product?page=1&per_page=1000&sort_by=created_at", // homepage "Load more" (~21 s cold)
  "/api/product?page=1&per_page=12&sort_by=created_at", // homepage first page
  "/api/product?page=1&per_page=52&sort_by=created_at", // shop page first page
  "/api/category",
  "/api/brand",
];

const OBJECT_ID = "[0-9a-fA-F]{24}";
const CACHEABLE = [
  new RegExp(`^/api/product/?$`),
  new RegExp(`^/api/product/recommendations/?$`),
  new RegExp(`^/api/product/${OBJECT_ID}/?$`),
  new RegExp(`^/api/category/?$`),
  new RegExp(`^/api/sub-category/?$`),
  new RegExp(`^/api/brand/?$`),
  new RegExp(`^/api/bundles/?$`),
  new RegExp(`^/api/bundles/${OBJECT_ID}/?$`),
];
// A successful write under any of these prefixes can change what the cached routes return.
const INVALIDATES = ["/api/product", "/api/category", "/api/sub-category", "/api/brand", "/api/bundles", "/api/reviews"];

// Only this process knows the token, so outsiders can't force database reads with the header.
const REFRESH_HEADER = "x-catalogue-refresh";
const REFRESH_TOKEN = crypto.randomBytes(24).toString("hex");

const store = new Map(); // key -> { stored, status, body } ; Map order = oldest first
let bytes = 0;
let generation = 0; // bumped on every clear; a read that started before a clear must not be saved
const refreshing = new Set();
let selfPort = null;
let rewarmTimer = null;
const stats = { hits: 0, stale: 0, misses: 0, clears: 0, refreshes: 0, refreshFailures: 0 };

function drop(key) {
  const e = store.get(key);
  if (!e) return;
  bytes -= e.body.length;
  store.delete(key);
}

function put(key, status, body) {
  drop(key);
  store.set(key, { stored: Date.now(), status, body });
  bytes += body.length;
  while (store.size > MAX_ENTRIES || bytes > MAX_BYTES) drop(store.keys().next().value);
}

function warmAll() {
  WARM_URLS.forEach((k) => refresh(k));
}

function clearAll() {
  store.clear();
  bytes = 0;
  generation++;
  stats.clears++;
  // Re-read the homepage lists after an admin edit, so the next visitor doesn't wait.
  if (selfPort) {
    clearTimeout(rewarmTimer);
    rewarmTimer = setTimeout(warmAll, REWARM_AFTER_CLEAR_MS);
    rewarmTimer.unref();
  }
}

// Re-read one URL through the app itself, so it goes through the real handler and filters.
// Afterwards: if the cache was cleared while the read was running (its answer was thrown
// away), read again; if a warm URL failed to save (e.g. the database wasn't connected yet
// at start-up), retry a few times.
function refresh(key, attempt = 1) {
  if (!selfPort || refreshing.has(key)) return;
  refreshing.add(key);
  stats.refreshes++;
  const startedGen = generation;
  const startedAt = Date.now();
  let finished = false;
  const done = () => {
    if (finished) return;
    finished = true;
    refreshing.delete(key);
    if (generation !== startedGen) return refresh(key);
    const saved = store.get(key);
    if (saved && saved.stored >= startedAt) return;
    stats.refreshFailures++;
    if (WARM_URLS.includes(key) && attempt < WARM_RETRIES) {
      setTimeout(() => refresh(key, attempt + 1), WARM_RETRY_MS).unref();
    }
  };
  const req = http.get(
    { host: "127.0.0.1", port: selfPort, path: key, headers: { [REFRESH_HEADER]: REFRESH_TOKEN } },
    (res) => {
      res.resume();
      res.on("end", done);
      res.on("error", done);
      res.on("close", done);
    }
  );
  req.setTimeout(REFRESH_TIMEOUT_MS, () => req.destroy());
  req.on("error", done);
}

function warmCatalogueCache(port) {
  selfPort = port;
  warmAll();
}

function catalogueCache(req, res, next) {
  const path = req.path;

  if (req.method !== "GET" && req.method !== "HEAD") {
    if (INVALIDATES.some((p) => path === p || path.startsWith(p + "/"))) {
      // Clear once the write has finished, so a read racing the write can't re-cache old data.
      res.on("finish", () => {
        if (res.statusCode < 400) clearAll();
      });
    }
    return next();
  }

  if (!CACHEABLE.some((re) => re.test(path))) return next();

  const key = req.originalUrl;
  const isRefresh = req.get(REFRESH_HEADER) === REFRESH_TOKEN;

  if (!isRefresh) {
    const hit = store.get(key);
    const age = hit ? Date.now() - hit.stored : Infinity;
    if (age <= STALE_MAX_MS) {
      const fresh = age <= TTL_MS;
      if (fresh) stats.hits++;
      else {
        stats.stale++;
        refresh(key);
      }
      res.set("X-Catalogue-Cache", fresh ? "HIT" : "STALE");
      res.set("Cache-Control", `public, max-age=${BROWSER_MAX_AGE_S}`);
      return res.status(hit.status).type("application/json").send(hit.body);
    }
    if (hit) drop(key);
    stats.misses++;
  }

  const startedAt = generation;
  const originalJson = res.json.bind(res);
  res.json = (payload) => {
    const status = res.statusCode;
    // Only cache real successes (ApiResponse sets success:false on soft errors with HTTP 200),
    // and never a read that began before an admin edit cleared the cache.
    if (status === 200 && !(payload && payload.success === false) && startedAt === generation) {
      put(key, status, JSON.stringify(payload));
      res.set("Cache-Control", `public, max-age=${BROWSER_MAX_AGE_S}`);
    }
    res.set("X-Catalogue-Cache", isRefresh ? "REFRESH" : "MISS");
    return originalJson(payload);
  };
  next();
}

module.exports = {
  catalogueCache,
  warmCatalogueCache,
  clearCatalogueCache: clearAll,
  catalogueCacheStats: () => ({ ...stats, size: store.size, bytes, refreshing: refreshing.size }),
  // for tests only
  _test: { age: (ms) => store.forEach((e) => (e.stored -= ms)), has: (key) => store.has(key), WARM_URLS },
};
