const express = require('express');
const router = express.Router();
const otpAuthService = require('../services/otpAuthService');

// Trạng thái cấu hình OTP (public, không lộ thông tin nhạy cảm)
router.get('/status', (req, res) => {
  try {
    res.json({ success: true, ...otpAuthService.getPublicStatus() });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Gửi mã OTP tới Telegram hoặc Email theo SĐT đã lưu
router.post('/request', async (req, res) => {
  try {
    const { phone, channel } = req.body || {};
    const result = await otpAuthService.requestOtp(phone, channel || 'auto', false);
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Xác thực mã OTP
router.post('/verify', (req, res) => {
  try {
    const { phone, otp } = req.body || {};
    const result = otpAuthService.verifyOtp(phone, otp);
    res.json(result);
  } catch (err) {
    res.status(401).json({ success: false, message: err.message });
  }
});

// Lấy cấu hình OTP (để quản lý trong modal Cài đặt)
router.get('/config', (req, res) => {
  try {
    res.json({ success: true, data: otpAuthService.getSafeConfigForClient() });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Lưu cấu hình OTP (Telegram Bot Token, SMTP, danh sách SĐT)
router.put('/config', (req, res) => {
  try {
    const saved = otpAuthService.saveConfig(req.body || {});
    res.json({ success: true, message: 'Đã lưu cấu hình đăng nhập OTP thành công!', data: saved });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Gửi thử nghiệm tin nhắn/email OTP từ modal Cài đặt
router.post('/test-send', async (req, res) => {
  try {
    const { phone, channel } = req.body || {};
    const result = await otpAuthService.requestOtp(phone, channel || 'auto', true);
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Xuất chuỗi Environment Variables để dán vào Render (không mất dữ liệu khi redeploy)
router.get('/render-env', (req, res) => {
  try {
    res.json({ success: true, envText: otpAuthService.exportRenderEnvVars() });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Tự phục hồi danh sách SĐT từ client nếu Render vừa restart mất file tạm
router.post('/sync-backup', (req, res) => {
  try {
    const { users } = req.body || {};
    const status = otpAuthService.syncBackupUsersFromClient(users);
    res.json({ success: true, ...status });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
