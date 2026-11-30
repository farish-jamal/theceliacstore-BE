const express = require("express");
const {
  getAllAdmins,
  registerAdmin,
  updateAdmin,
  deleteAdmin,
  loginAdmin,
  getAllSubAdmins,
  registerSubAdmin,
  getSingleAdmin,
} = require("../../../controllers/auth/admin/index");
const {
  admin,
  superAdmin,
} = require("../../../middleware/auth/adminMiddleware");

const { requireStringFields } = require("../../../middleware/requireStringFields");
const router = express.Router();

router.get("/", superAdmin, getAllAdmins);
router.post("/register", superAdmin, registerAdmin);
router.post("/login", requireStringFields(["email", "password"]), loginAdmin);
router.get("/sub-admin", admin, getAllSubAdmins);
router.post("/sub-admin", admin, registerSubAdmin);
router.get("/:id", superAdmin, getSingleAdmin);

// Locked to super admins (30 Nov 2026): these were open to anyone on the internet.
router.patch("/edit/:id", superAdmin, updateAdmin);
router.delete("/delete/:id", superAdmin, deleteAdmin);

module.exports = router;
