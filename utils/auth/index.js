const jwt = require("jsonwebtoken");

// Login lifetimes (his ruling, 30 Nov 2026): staff 7 days, customers 90 days.
const TOKEN_LIFETIME = { staff: "7d", customer: "90d" };

// Generate access token. kind = "staff" (admin panel) or "customer" (storefront).
const generateAccessToken = (userId, kind = "customer") => {
  const expiresIn = TOKEN_LIFETIME[kind];
  if (!expiresIn) throw new Error(`Unknown token kind: ${kind}`);
  return jwt.sign({ id: userId }, process.env.JWT_SECRET, { expiresIn });
};

// Generate refresh token (no expiry)
const generateRefreshToken = (userId) => {
  return jwt.sign({ id: userId }, process.env.JWT_REFRESH_SECRET);
};

const sendRefreshToken = (res, token) => {
  res.cookie("refreshToken", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/auth/refresh",
    // No maxAge - cookie won't expire
  });
};

module.exports = {
  generateAccessToken,
  generateRefreshToken,
  sendRefreshToken,
};
