const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const nodemailer = require('nodemailer');
const config = require('../config/config');
const cryptoService = require('./cryptoService');

const OTP_CONFIG_FILE = process.env.OTP_CONFIG_FILE
  ? path.resolve(process.env.OTP_CONFIG_FILE)
  : path.join(process.env.RENDER_DATA_DIR || config.DATA_DIR, 'otp_config.json');

const DEFAULT_OTP_CONFIG = {
  telegramBotToken: '',
  smtpHost: 'smtp.gmail.com',
  smtpPort: 587,
  smtpSecure: false,
  smtpUser: '',
  smtpPass: '',
  smtpFrom: '',
  otpTtlSeconds: 300,
  users: []
};

// Lưu mã OTP tạm trong RAM: key = normalizedPhone
// { codeHash, expiresAt, attempts, lastSentAt, user: { id, name, phone } }
const otpStore = new Map();

const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 30 * 1000;

function ensureConfigFile() {
  if (!fs.existsSync(config.DATA_DIR)) {
    fs.mkdirSync(config.DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(OTP_CONFIG_FILE)) {
    fs.writeFileSync(OTP_CONFIG_FILE, JSON.stringify(DEFAULT_OTP_CONFIG, null, 2), 'utf8');
  }
}

function readRawConfig() {
  ensureConfigFile();
  try {
    const raw = fs.readFileSync(OTP_CONFIG_FILE, 'utf8');
    return { ...DEFAULT_OTP_CONFIG, ...JSON.parse(raw) };
  } catch (e) {
    return { ...DEFAULT_OTP_CONFIG };
  }
}

function getEnvUsers() {
  if (!process.env.OTP_USERS_JSON) return [];
  try {
    const parsed = JSON.parse(process.env.OTP_USERS_JSON);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(u => ({
        id: u.id || `env_${normalizePhone(u.phone)}`,
        name: String(u.name || '').trim(),
        phone: normalizePhone(u.phone),
        telegramChatId: String(u.telegramChatId || '').trim(),
        email: String(u.email || '').trim(),
        active: u.active !== false
      }))
      .filter(u => u.phone);
  } catch (e) {
    return [];
  }
}

function getDecryptedConfig() {
  const raw = readRawConfig();
  const fileUsers = Array.isArray(raw.users) ? raw.users : [];
  const envUsers = getEnvUsers();

  // Hợp nhất danh sách từ Env và file cục bộ (ưu tiên bản ghi trong file nếu trùng SĐT)
  const mergedMap = new Map();
  envUsers.forEach(u => mergedMap.set(normalizePhone(u.phone), u));
  fileUsers.forEach(u => {
    const p = normalizePhone(u.phone);
    if (p) mergedMap.set(p, { ...u, phone: p });
  });

  const fileToken = raw.telegramBotToken ? cryptoService.decrypt(raw.telegramBotToken) : '';
  const fileSmtpPass = raw.smtpPass ? cryptoService.decrypt(raw.smtpPass) : '';

  return {
    ...raw,
    telegramBotToken: fileToken || String(process.env.OTP_TELEGRAM_BOT_TOKEN || '').trim(),
    smtpHost: raw.smtpHost || process.env.OTP_SMTP_HOST || 'smtp.gmail.com',
    smtpPort: Number(raw.smtpPort || process.env.OTP_SMTP_PORT) || 587,
    smtpSecure: raw.smtpSecure !== undefined ? Boolean(raw.smtpSecure) : (process.env.OTP_SMTP_SECURE === 'true'),
    smtpUser: raw.smtpUser || String(process.env.OTP_SMTP_USER || '').trim(),
    smtpPass: fileSmtpPass || String(process.env.OTP_SMTP_PASS || '').trim(),
    smtpFrom: raw.smtpFrom || String(process.env.OTP_SMTP_FROM || '').trim(),
    users: Array.from(mergedMap.values())
  };
}

function exportRenderEnvVars() {
  const cfg = getDecryptedConfig();
  const envs = [];
  if (cfg.telegramBotToken) envs.push(`OTP_TELEGRAM_BOT_TOKEN=${cfg.telegramBotToken}`);
  if (cfg.smtpHost) envs.push(`OTP_SMTP_HOST=${cfg.smtpHost}`);
  if (cfg.smtpPort) envs.push(`OTP_SMTP_PORT=${cfg.smtpPort}`);
  if (cfg.smtpUser) envs.push(`OTP_SMTP_USER=${cfg.smtpUser}`);
  if (cfg.smtpPass) envs.push(`OTP_SMTP_PASS=${cfg.smtpPass}`);
  if (cfg.smtpFrom) envs.push(`OTP_SMTP_FROM=${cfg.smtpFrom}`);
  envs.push(`OTP_USERS_JSON=${JSON.stringify(cfg.users)}`);
  return envs.join('\n');
}

function syncBackupUsersFromClient(backupUsers = []) {
  if (!Array.isArray(backupUsers) || backupUsers.length === 0) return getPublicStatus();
  const raw = readRawConfig();
  const currentUsers = Array.isArray(raw.users) ? raw.users : [];
  if (currentUsers.length === 0 && getEnvUsers().length === 0) {
    saveConfig({ users: backupUsers });
  }
  return getPublicStatus();
}

function getSafeConfigForClient() {
  const cfg = getDecryptedConfig();
  return {
    hasTelegramBotToken: Boolean(cfg.telegramBotToken),
    telegramBotTokenMasked: cfg.telegramBotToken ? `${cfg.telegramBotToken.slice(0, 6)}...${cfg.telegramBotToken.slice(-4)}` : '',
    envActive: {
      hasBotToken: Boolean(process.env.OTP_TELEGRAM_BOT_TOKEN),
      hasUsers: Boolean(process.env.OTP_USERS_JSON),
      hasSmtp: Boolean(process.env.OTP_SMTP_USER && process.env.OTP_SMTP_PASS)
    },
    smtpHost: cfg.smtpHost || 'smtp.gmail.com',
    smtpPort: Number(cfg.smtpPort) || 587,
    smtpSecure: Boolean(cfg.smtpSecure),
    smtpUser: cfg.smtpUser || '',
    hasSmtpPass: Boolean(cfg.smtpPass),
    smtpFrom: cfg.smtpFrom || '',
    otpTtlSeconds: Number(cfg.otpTtlSeconds) || 300,
    users: cfg.users.map(u => ({
      id: u.id || `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: u.name || '',
      phone: u.phone || '',
      telegramChatId: u.telegramChatId || '',
      email: u.email || '',
      active: u.active !== false
    }))
  };
}

function saveConfig(input = {}) {
  const current = getDecryptedConfig();

  const nextToken = (input.telegramBotToken !== undefined && String(input.telegramBotToken).trim() !== '')
    ? String(input.telegramBotToken).trim()
    : (input.clearTelegramBotToken ? '' : current.telegramBotToken);

  const nextSmtpPass = (input.smtpPass !== undefined && String(input.smtpPass).trim() !== '')
    ? String(input.smtpPass).trim()
    : (input.clearSmtpPass ? '' : current.smtpPass);

  const nextUsers = Array.isArray(input.users)
    ? input.users
        .map(u => ({
          id: u.id || `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: String(u.name || '').trim(),
          phone: normalizePhone(u.phone),
          telegramChatId: String(u.telegramChatId || '').trim(),
          email: String(u.email || '').trim(),
          active: u.active !== false
        }))
        .filter(u => u.phone)
    : current.users;

  const toWrite = {
    telegramBotToken: nextToken ? cryptoService.encrypt(nextToken) : '',
    smtpHost: String(input.smtpHost !== undefined ? input.smtpHost : current.smtpHost || 'smtp.gmail.com').trim(),
    smtpPort: Number(input.smtpPort !== undefined ? input.smtpPort : current.smtpPort) || 587,
    smtpSecure: input.smtpSecure !== undefined ? Boolean(input.smtpSecure) : Boolean(current.smtpSecure),
    smtpUser: String(input.smtpUser !== undefined ? input.smtpUser : current.smtpUser || '').trim(),
    smtpPass: nextSmtpPass ? cryptoService.encrypt(nextSmtpPass) : '',
    smtpFrom: String(input.smtpFrom !== undefined ? input.smtpFrom : current.smtpFrom || '').trim(),
    otpTtlSeconds: Math.max(60, Math.min(900, Number(input.otpTtlSeconds !== undefined ? input.otpTtlSeconds : current.otpTtlSeconds) || 300)),
    users: nextUsers
  };

  ensureConfigFile();
  fs.writeFileSync(OTP_CONFIG_FILE, JSON.stringify(toWrite, null, 2), 'utf8');
  return getSafeConfigForClient();
}

function normalizePhone(phone) {
  let s = String(phone || '').replace(/[\s.\-()]/g, '');
  if (s.startsWith('+84')) s = '0' + s.slice(3);
  else if (s.startsWith('84') && s.length >= 10) s = '0' + s.slice(2);
  return s;
}

function hashOtp(phone, code) {
  return crypto
    .createHmac('sha256', config.ENCRYPTION_KEY)
    .update(`${phone}:${code}`)
    .digest('hex');
}

function maskTarget(channel, value) {
  const s = String(value || '');
  if (channel === 'telegram') {
    if (s.length <= 4) return '****';
    return `${s.slice(0, 2)}****${s.slice(-2)}`;
  }
  const parts = s.split('@');
  if (parts.length !== 2) return '***';
  const name = parts[0];
  const maskedName = name.length <= 2 ? `${name[0] || '*'}*` : `${name.slice(0, 2)}***${name.slice(-1)}`;
  return `${maskedName}@${parts[1]}`;
}

function getPublicStatus() {
  const cfg = getDecryptedConfig();
  const hasTelegramBot = Boolean(cfg.telegramBotToken);
  const hasEmailSmtp = Boolean(cfg.smtpHost && cfg.smtpUser && cfg.smtpPass);
  const activeUsers = cfg.users.filter(u => u.active !== false && u.phone);
  const eligibleUsers = activeUsers.filter(u =>
    (hasTelegramBot && Boolean(u.telegramChatId)) ||
    (hasEmailSmtp && Boolean(u.email))
  );
  return {
    configured: eligibleUsers.length > 0,
    hasTelegramBot,
    hasEmailSmtp,
    userCount: activeUsers.length,
    eligibleUserCount: eligibleUsers.length
  };
}

async function sendTelegramOtp(botToken, chatId, userName, otpCode, ttlSeconds, isTest = false) {
  const minutes = Math.round(ttlSeconds / 60);
  const text = isTest
    ? `[VNPT HMIS 4.0] Kiểm tra kết nối Telegram OTP thành công!\nTài khoản: ${userName || 'Quản trị viên'}\nMã OTP thử nghiệm: ${otpCode}`
    : `🔐 MÃ XÁC THỰC ĐĂNG NHẬP VNPT HMIS 4.0\n\nTài khoản: ${userName || 'Quản trị viên'}\nMã OTP của bạn: ${otpCode}\n\nMã có hiệu lực trong ${minutes} phút. Tuyệt đối không chia sẻ mã này cho người khác.`;

  const res = await axios.post(
    `https://api.telegram.org/bot${botToken}/sendMessage`,
    { chat_id: chatId, text },
    { timeout: 10000, validateStatus: () => true }
  );

  if (res.status !== 200 || !res.data?.ok) {
    throw new Error(res.data?.description || `Lỗi gửi Telegram Bot (HTTP ${res.status})`);
  }
}

async function sendEmailOtp(cfg, toEmail, userName, otpCode, ttlSeconds, isTest = false) {
  const minutes = Math.round(ttlSeconds / 60);
  const transporter = nodemailer.createTransport({
    host: cfg.smtpHost,
    port: Number(cfg.smtpPort) || 587,
    secure: Boolean(cfg.smtpSecure),
    auth: {
      user: cfg.smtpUser,
      pass: cfg.smtpPass
    }
  });

  const subject = isTest
    ? '[VNPT HMIS 4.0] Kiểm tra gửi Email OTP thành công'
    : `[VNPT HMIS 4.0] Mã OTP đăng nhập: ${otpCode}`;

  const text = isTest
    ? `Xin chào ${userName || 'Quản trị viên'},\n\nHệ thống VNPT HMIS 4.0 đã kết nối Email SMTP thành công.\nMã OTP thử nghiệm: ${otpCode}`
    : `Xin chào ${userName || 'Quản trị viên'},\n\nMã OTP đăng nhập hệ thống VNPT HMIS 4.0 của bạn là: ${otpCode}\n\nMã có hiệu lực trong ${minutes} phút. Tuyệt đối không chia sẻ mã này cho người khác.`;

  await transporter.sendMail({
    from: cfg.smtpFrom || cfg.smtpUser,
    to: toEmail,
    subject,
    text
  });
}

async function requestOtp(phoneInput, preferredChannel = 'auto', isTest = false) {
  const phone = normalizePhone(phoneInput);
  if (!phone || phone.length < 9) {
    throw new Error('Số điện thoại không hợp lệ');
  }

  const cfg = getDecryptedConfig();
  const user = cfg.users.find(u => u.active !== false && normalizePhone(u.phone) === phone);
  if (!user) {
    throw new Error('Số điện thoại chưa được đăng ký trong danh sách quản trị hệ thống');
  }

  const hasTelegram = Boolean(cfg.telegramBotToken && user.telegramChatId);
  const hasEmail = Boolean(cfg.smtpHost && cfg.smtpUser && cfg.smtpPass && user.email);

  let channel = preferredChannel;
  if (channel === 'auto' || !channel) {
    channel = hasTelegram ? 'telegram' : (hasEmail ? 'email' : '');
  }

  if (channel === 'telegram' && !hasTelegram) {
    throw new Error('Tài khoản này chưa cấu hình Telegram Chat ID hoặc hệ thống chưa nhập Telegram Bot Token');
  }
  if (channel === 'email' && !hasEmail) {
    throw new Error('Tài khoản này chưa cấu hình Email hoặc hệ thống chưa cấu hình Email SMTP');
  }
  if (!channel) {
    throw new Error('Hệ thống chưa cấu hình kênh gửi OTP (Telegram Bot hoặc Email SMTP) cho SĐT này');
  }

  if (!isTest) {
    const existing = otpStore.get(phone);
    if (existing && Date.now() - existing.lastSentAt < RESEND_COOLDOWN_MS) {
      const waitSec = Math.ceil((RESEND_COOLDOWN_MS - (Date.now() - existing.lastSentAt)) / 1000);
      throw new Error(`Vui lòng đợi ${waitSec} giây trước khi yêu cầu gửi lại mã OTP`);
    }
  }

  const otpCode = String(crypto.randomInt(100000, 1000000));
  const ttlSeconds = Number(cfg.otpTtlSeconds) || 300;

  if (channel === 'telegram') {
    await sendTelegramOtp(cfg.telegramBotToken, user.telegramChatId, user.name, otpCode, ttlSeconds, isTest);
  } else {
    await sendEmailOtp(cfg, user.email, user.name, otpCode, ttlSeconds, isTest);
  }

  if (!isTest) {
    otpStore.set(phone, {
      codeHash: hashOtp(phone, otpCode),
      expiresAt: Date.now() + ttlSeconds * 1000,
      attempts: 0,
      lastSentAt: Date.now(),
      user: { id: user.id, name: user.name, phone: user.phone }
    });
  }

  return {
    success: true,
    channel,
    maskedTarget: maskTarget(channel, channel === 'telegram' ? user.telegramChatId : user.email),
    expiresInSeconds: ttlSeconds,
    message: `Đã gửi mã OTP qua ${channel === 'telegram' ? 'Telegram' : 'Email'} tới ${maskTarget(channel, channel === 'telegram' ? user.telegramChatId : user.email)}`
  };
}

function verifyOtp(phoneInput, otpInput) {
  const phone = normalizePhone(phoneInput);
  const code = String(otpInput || '').trim();
  if (!phone || !code) {
    throw new Error('Vui lòng nhập đầy đủ số điện thoại và mã OTP');
  }

  const entry = otpStore.get(phone);
  if (!entry) {
    throw new Error('Chưa có mã OTP cho số điện thoại này hoặc mã đã hết hạn, vui lòng gửi lại');
  }

  if (Date.now() > entry.expiresAt) {
    otpStore.delete(phone);
    throw new Error('Mã OTP đã hết hạn, vui lòng bấm Gửi lại mã mới');
  }

  if (entry.attempts >= MAX_ATTEMPTS) {
    otpStore.delete(phone);
    throw new Error('Bạn đã nhập sai quá 5 lần, vui lòng yêu cầu mã OTP mới');
  }

  const expectedHash = hashOtp(phone, code);
  const a = Buffer.from(entry.codeHash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  const matched = a.length === b.length && crypto.timingSafeEqual(a, b);

  if (!matched) {
    entry.attempts += 1;
    const remain = MAX_ATTEMPTS - entry.attempts;
    if (remain <= 0) {
      otpStore.delete(phone);
      throw new Error('Bạn đã nhập sai quá 5 lần, vui lòng yêu cầu mã OTP mới');
    }
    throw new Error(`Mã OTP không chính xác (còn ${remain} lần thử)`);
  }

  otpStore.delete(phone);
  return {
    success: true,
    message: 'Xác thực OTP thành công!',
    user: entry.user
  };
}

/**
 * Gửi cảnh báo/báo cáo hệ thống qua Telegram Bot tới tất cả tài khoản đang bật
 */
async function sendTelegramAlert(text, targetChatIds = null) {
  const cfg = getDecryptedConfig();
  if (!cfg.telegramBotToken) {
    return { success: false, sentCount: 0, message: 'Chưa cấu hình Telegram Bot Token' };
  }

  const chatIds = Array.isArray(targetChatIds) && targetChatIds.length > 0
    ? [...new Set(targetChatIds.map(id => String(id).trim()).filter(Boolean))]
    : [...new Set(cfg.users.filter(u => u.active !== false && u.telegramChatId).map(u => String(u.telegramChatId).trim()))];

  if (chatIds.length === 0) {
    return { success: false, sentCount: 0, message: 'Chưa có tài khoản nào cấu hình Telegram Chat ID' };
  }

  // Cắt tin nhắn nếu dài quá giới hạn 4096 ký tự của Telegram
  const chunks = [];
  let remaining = String(text || '');
  while (remaining.length > 0) {
    chunks.push(remaining.slice(0, 3800));
    remaining = remaining.slice(3800);
  }

  let sentCount = 0;
  const errors = [];
  for (const chatId of chatIds) {
    try {
      for (const chunk of chunks) {
        const res = await axios.post(
          `https://api.telegram.org/bot${cfg.telegramBotToken}/sendMessage`,
          { chat_id: chatId, text: chunk },
          { timeout: 10000, validateStatus: () => true }
        );
        if (res.status !== 200 || !res.data?.ok) {
          throw new Error(res.data?.description || `HTTP ${res.status}`);
        }
      }
      sentCount++;
    } catch (err) {
      errors.push({ chatId, error: err.message });
    }
  }

  return {
    success: sentCount > 0,
    sentCount,
    totalRecipients: chatIds.length,
    errors
  };
}

module.exports = {
  normalizePhone,
  getPublicStatus,
  getSafeConfigForClient,
  saveConfig,
  requestOtp,
  verifyOtp,
  sendTelegramAlert,
  exportRenderEnvVars,
  syncBackupUsersFromClient
};
