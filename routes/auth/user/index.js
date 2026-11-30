const express = require("express");
const {
  getAllUsers,
  registerUser,
  updateUser,
  deleteUser,
  loginUser,
  getUserById,
  forgotPassword,
  googleLogin,
  // logoutUser,
} = require("../../../controllers/auth/user/index");
const { superAdmin, adminOrSuperAdmin } = require("../../../middleware/auth/adminMiddleware");
const { requireStringFields } = require("../../../middleware/requireStringFields");
const router = express.Router();

router.get("/", superAdmin, getAllUsers);
router.post("/register", requireStringFields(["name", "email", "phone", "password"]), registerUser);
router.post("/login", requireStringFields(["email", "password"]), loginUser);
router.post("/google", requireStringFields(["credential", "token", "idToken"]), googleLogin); // Google OAuth login
router.post("/forgot-password", requireStringFields(["email"]), forgotPassword);
// Customer records are staff-only (were open to anyone, 30 Nov 2026).
router.get("/:id", adminOrSuperAdmin, getUserById);
router.patch("/:id", adminOrSuperAdmin, updateUser);

// router.post("/logout", logoutUser);

// DEVELOPMENT API's
router.delete("/:id", adminOrSuperAdmin, deleteUser);

module.exports = router;
