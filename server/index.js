const express = require('express');
const cors = require('cors');
const path = require('path');
const config = require('./config/config');
const { configureAxiosKeepAlive } = require('./services/perfHelpers');

configureAxiosKeepAlive();
const stationRoutes = require('./routes/stationRoutes');
const settingRoutes = require('./routes/settingRoutes');
const thuocRoutes = require('./routes/thuocRoutes');
const nhanVienRoutes = require('./routes/nhanVienRoutes');
const phieuInRoutes = require('./routes/phieuInRoutes');
const chucDanhRoutes = require('./routes/chucDanhRoutes');
const logRoutes = require('./routes/logRoutes');
const nhanVienHmisRoutes = require('./routes/nhanVienHmisRoutes');
const giaoDienRoutes = require('./routes/giaoDienRoutes');
const kcbRoutes = require('./routes/kcbRoutes');
const userDichVuPhongRoutes = require('./routes/userDichVuPhongRoutes');
const mapKqdtXuTriRoutes = require('./routes/mapKqdtXuTriRoutes');
const tonDauThuocRoutes = require('./routes/tonDauThuocRoutes');
const thongBaoRoutes = require('./routes/thongBaoRoutes');
const phongSuDungKhoRoutes = require('./routes/phongSuDungKhoRoutes');
const cauHinhMenuRoutes = require('./routes/cauHinhMenuRoutes');
const nhomNguoiDungRoutes = require('./routes/nhomNguoiDungRoutes');
const xml3176Routes = require('./routes/xml3176Routes');
const otpAuthRoutes = require('./routes/otpAuthRoutes');
const gitUpdateService = require('./services/gitUpdateService');

const app = express();

// Middlewares
app.use(cors());
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    console.log(`[${new Date().toLocaleTimeString('vi-VN')}] ${req.method} ${req.url} -> ${res.statusCode} (${Date.now() - start}ms)`);
  });
  if (req.url === '/' || req.url.endsWith('.html') || req.url.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  next();
});
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// API Routes
app.use('/api/stations', stationRoutes);
app.use('/api/settings', settingRoutes);
app.use('/api/thuoc', thuocRoutes);
app.use('/api/nhanvien', nhanVienRoutes);
app.use('/api/phieuin', phieuInRoutes);
app.use('/api/chucdanh', chucDanhRoutes);
app.use('/api/logs', logRoutes);
app.use('/api/nhanvien-hmis', nhanVienHmisRoutes);
app.use('/api/giaodien', giaoDienRoutes);
app.use('/api/kcb', kcbRoutes);
app.use('/api/user-dichvu-phong', userDichVuPhongRoutes);
app.use('/api/map-kqdt-xutri', mapKqdtXuTriRoutes);
app.use('/api/tondau-thuoc', tonDauThuocRoutes);
app.use('/api/thongbao', thongBaoRoutes);
app.use('/api/phong-su-dung-kho', phongSuDungKhoRoutes);
app.use('/api/cauhinh-menu', cauHinhMenuRoutes);
app.use('/api/nhom-nguoidung', nhomNguoiDungRoutes);
app.use('/api/auth/otp', otpAuthRoutes);
app.use('/api/xml3176-portal', xml3176Routes);

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'online',
    timestamp: new Date().toISOString(),
    service: 'VNPT HMIS 4.0 Multi-Station Manager Tool',
    version: '1.0.0'
  });
});

// Kiểm tra và cập nhật code mới từ Git
app.get('/api/git/status', async (req, res) => {
  const info = await gitUpdateService.checkGitUpdates();
  res.json(info);
});

app.post('/api/git/pull', async (req, res) => {
  try {
    const result = await gitUpdateService.pullGitUpdates();
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Serve frontend static build nếu có
const clientBuildPath = path.join(__dirname, '../client/dist');
const clientPublicPath = path.join(__dirname, '../client/public');

if (require('fs').existsSync(clientBuildPath)) {
  app.use(express.static(clientBuildPath));
  app.get('*', (req, res) => {
    res.sendFile(path.join(clientBuildPath, 'index.html'));
  });
} else if (require('fs').existsSync(clientPublicPath)) {
  app.use(express.static(clientPublicPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(clientPublicPath, 'index.html'));
  });
}

// Global Error Handler
app.use((err, req, res, next) => {
  console.error('Lỗi hệ thống:', err);
  res.status(500).json({
    success: false,
    message: err.message || 'Lỗi máy chủ nội bộ'
  });
});

// Process Level Safety Handlers để bảo vệ server chạy 24/7 không bị crash
process.on('uncaughtException', (err) => {
  console.error('[SERVER SAFETY] Bắt lỗi Uncaught Exception:', err?.message || err);
});
process.on('unhandledRejection', (reason, promise) => {
  console.warn('[SERVER SAFETY] Bắt lỗi Unhandled Rejection:', reason?.message || reason);
});

app.listen(config.PORT, () => {
  console.log(`====================================================`);
  console.log(`  VNPT HMIS 4.0 - HỆ THỐNG QUẢN LÝ CẤU HÌNH TRẠM Y TẾ `);
  console.log(`  Máy chủ đang chạy tại: http://localhost:${config.PORT} `);
  console.log(`====================================================`);

  // Tự động kiểm tra cập nhật Git mỗi khi khởi động server (mở VS Code)
  gitUpdateService.checkGitUpdates().then((info) => {
    if (!info.success) {
      console.warn(`[GIT UPDATE] Không thể kiểm tra cập nhật Git: ${info.error}`);
    } else if (info.hasUpdate) {
      console.log(`====================================================`);
      console.log(`[GIT UPDATE] PHÁT HIỆN CÓ ${info.behindCount} BẢN CẬP NHẬT MỚI TRÊN origin/main:`);
      info.commits.forEach(c => console.log(`  - ${c}`));
      console.log(`  -> Chạy "git pull" hoặc gọi POST /api/git/pull để cập nhật.`);
      console.log(`====================================================`);
    } else {
      console.log(`[GIT UPDATE] Code đang ở bản mới nhất (${info.currentHash}).`);
    }
  }).catch(() => {});
});
