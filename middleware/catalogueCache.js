// In-memory cache for PUBLIC catalogue reads (30 Nov 2026).
// Why: the database is on Atlas's free tier, which throttles after ~10 GB of transfer a week.
// Every visitor gets the same answer for these URLs, so each distinct URL is read from the
// database at most once per TTL instead of once per visit.
//
// Safe because: only GET requests to the allowlisted public routes are cached; none of their
// handlers read the logged-in user. Any write to a catalogue route clears the whole cache.

const TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_ENTRIES = 500;
const BROWSER_MAX_AGE_S = 60;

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

const store = new Map(); // key -> { expires, status, body }
const stats = { hits: 0, misses: 0, clears: 0 };

function clearAll() {
  store.clear();
  stats.clears++;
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
  const hit = store.get(key);
  if (hit && hit.expires > Date.now()) {
    stats.hits++;
    res.set("X-Catalogue-Cache", "HIT");
    res.set("Cache-Control", `public, max-age=${BROWSER_MAX_AGE_S}`);
    return res.status(hit.status).type("application/json").send(hit.body);
  }
  if (hit) store.delete(key);
  stats.misses++;

  const originalJson = res.json.bind(res);
  res.json = (payload) => {
    const status = res.statusCode;
    // Only cache real successes (ApiResponse sets success:false on soft errors with HTTP 200).
    if (status === 200 && !(payload && payload.success === false)) {
      const body = JSON.stringify(payload);
      if (store.size >= MAX_ENTRIES) store.delete(store.keys().next().value); // drop oldest
      store.set(key, { expires: Date.now() + TTL_MS, status, body });
      res.set("Cache-Control", `public, max-age=${BROWSER_MAX_AGE_S}`);
    }
    res.set("X-Catalogue-Cache", "MISS");
    return originalJson(payload);
  };
  next();
}

module.exports = { catalogueCache, clearCatalogueCache: clearAll, catalogueCacheStats: () => ({ ...stats, size: store.size }) };
