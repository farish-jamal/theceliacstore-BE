const ApiResponse = require("../utils/ApiResponse");

// Rejects a request when any listed body field is present but not a plain string.
// Stops operator injection such as {"email": {"$gt": ""}} reaching a database filter (30 Nov 2026).
const requireStringFields = (fields) => (req, res, next) => {
  const body = req.body || {};
  for (const f of fields) {
    if (body[f] !== undefined && body[f] !== null && typeof body[f] !== "string") {
      return res
        .status(400)
        .json(new ApiResponse(400, null, `Invalid ${f}`, false));
    }
  }
  next();
};

module.exports = { requireStringFields };
