const express = require("express");
const router = express.Router();
const {
  sendCustomEmailManual,
  resendOrderConfirmation,
  resendStatusUpdate,
  resendWelcomeEmail,
  getFailedEmails,
  sendTestEmail,
} = require("../../controllers/email");
const { adminOrSuperAdmin } = require("../../middleware/auth/adminMiddleware");

// Every email route is staff-only (was open to anyone, 30 Nov 2026).
router.use(adminOrSuperAdmin);


// Send custom email manually
router.post("/send-custom", sendCustomEmailManual);

// Send test email
router.post("/send-test", sendTestEmail);

// Resend order confirmation email
router.post("/resend-order-confirmation", resendOrderConfirmation);

// Resend status update email
router.post("/resend-status-update", resendStatusUpdate);

// Resend welcome email
router.post("/resend-welcome", resendWelcomeEmail);

// Get failed emails for manual resending
router.get("/failed-emails", getFailedEmails);

module.exports = router;
