const express = require('express');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const crypto = require('crypto');

const smartcaSessions = new Map();

function saveCookiesToJar(jar, res, host) {
  const sc = res.headers['set-cookie'] || [];
  for (const c of sc) {
    const [kv] = c.split(';');
    const idx = kv.indexOf('=');
    if (idx > 0) {
      jar.set(`${host}|${kv.slice(0, idx).trim()}`, kv.slice(idx + 1).trim());
    }
  }
}

function getCookieHeaderFromJar(jar, host) {
  return Array.from(jar.entries())
    .filter(([k]) => k.startsWith(`${host}|`))
    .map(([k, v]) => `${k.split('|')[1]}=${v}`)
    .join('; ');
}

async function smartcaHttpRequest(jar, method, url, data, headers = {}) {
  let cur = url;
  for (let i = 0; i < 8; i++) {
    const u = new URL(cur);
    const res = await axios({
      method: i === 0 ? method : 'GET',
      url: cur,
      data: i === 0 ? data : undefined,
      maxRedirects: 0,
      validateStatus: () => true,
      timeout: 300000,
      headers: {
        Cookie: getCookieHeaderFromJar(jar, u.host),
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
        ...headers
      }
    });
    saveCookiesToJar(jar, res, u.host);
    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      cur = new URL(res.headers.location, cur).href;
      continue;
    }
    return { url: cur, res };
  }
  throw new Error('Quá nhiều lượt chuyển hướng khi kết nối SmartCA.');
}

const router = express.Router();

const DEFAULT_BASE_URL = 'https://beta.dienbien.org.vn';

function sanitizeBaseUrl(rawUrl) {
  const value = (rawUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
  const parsed = new URL(value);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('URL cổng không hợp lệ.');
  }
  return `${parsed.protocol}//${parsed.host}`;
}

function buildQueryString(queryObj) {
  const parts = [];
  for (const [key, val] of Object.entries(queryObj)) {
    if (val === undefined || val === null) continue;
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item !== undefined && item !== null && item !== '') {
          parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(item))}`);
        }
      }
    } else if (val !== '' || key === 'keyword') {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(val))}`);
    }
  }
  return parts.join('&');
}

function extractToken(req) {
  const headerToken = req.headers['x-ehis-token'];
  if (headerToken) return String(headerToken).replace(/^Bearer\s+/i, '').trim();
  const auth = req.headers.authorization;
  if (auth) return String(auth).replace(/^Bearer\s+/i, '').trim();
  return '';
}

function inspectAndNormalizeXml(xmlContent) {
  if (!xmlContent || typeof xmlContent !== 'string') {
    return { changed: false, status: 'error', message: 'Nội dung XML rỗng.', content: xmlContent || '' };
  }
  const sigRegex = /<((?:[a-zA-Z0-9_-]+:)?)Signature\b[^>]*>[\s\S]*?<\/\1Signature>/;
  const chukySelfClosingRegex = /<CHUKYDONVI\b([^>]*)\/>/;
  const chukyPairedRegex = /<CHUKYDONVI\b([^>]*)>([\s\S]*?)<\/CHUKYDONVI>/;

  const cleaned = xmlContent.replace(/<HOSO\b[^>]*\/>\s*/g, '');
  const removedNil = cleaned !== xmlContent;

  const normalizeSig = (sig) =>
    sig
      .replace(/(<(?:[a-zA-Z0-9_-]+:)?Signature\b[^>]*?)\s+Id="[^"]*"/, '$1')
      .replace(/(<(?:[a-zA-Z0-9_-]+:)?SignatureProperties\b[^>]*?)\s+xmlns=""/, '$1')
      .replace(/(<(?:[a-zA-Z0-9_-]+:)?SignatureProperty\b[^>]*?)\s+Target="[^"]*"/, '$1');

  const pairedMatch = cleaned.match(chukyPairedRegex);
  if (pairedMatch && sigRegex.test(pairedMatch[2])) {
    const existingSig = pairedMatch[2].match(sigRegex)[0];
    const normalizedSig = normalizeSig(existingSig);
    if (normalizedSig !== existingSig || removedNil) {
      return {
        changed: true,
        status: 'done',
        message: removedNil
          ? 'Đã loại bỏ <HOSO nil/> và chuẩn hóa cấu trúc <Signature>.'
          : 'Đã chuẩn hóa cấu trúc <Signature> trong <CHUKYDONVI>.',
        content: cleaned.replace(existingSig, normalizedSig)
      };
    }
    return {
      changed: false,
      status: 'skip',
      message: 'Thẻ <Signature> đã nằm sẵn bên trong <CHUKYDONVI> và đúng cấu trúc.',
      content: cleaned
    };
  }

  const sigMatch = cleaned.match(sigRegex);
  if (!sigMatch) {
    if (removedNil) {
      return {
        changed: true,
        status: 'done',
        message: 'Đã loại bỏ thẻ <HOSO nil/>.',
        content: cleaned
      };
    }
    return {
      changed: false,
      status: 'skip',
      message: 'Không tìm thấy thẻ <Signature> trong file XML.',
      content: cleaned
    };
  }

  const signatureXml = normalizeSig(sigMatch[0]);
  let updated = cleaned.slice(0, sigMatch.index) + cleaned.slice(sigMatch.index + sigMatch[0].length);

  if (chukySelfClosingRegex.test(updated)) {
    updated = updated.replace(chukySelfClosingRegex, (_, attrs) => `<CHUKYDONVI${(attrs || '').trimEnd()}>${signatureXml}</CHUKYDONVI>`);
  } else if (chukyPairedRegex.test(updated)) {
    updated = updated.replace(chukyPairedRegex, (_, attrs, inner) => `<CHUKYDONVI${attrs || ''}>${inner.trim()}${signatureXml}</CHUKYDONVI>`);
  } else if (/<\/GIAMDINHHS>/i.test(updated)) {
    updated = updated.replace(/<\/GIAMDINHHS>/i, (tag) => `<CHUKYDONVI>${signatureXml}</CHUKYDONVI>${tag}`);
  } else {
    return {
      changed: false,
      status: 'error',
      message: 'Không tìm thấy thẻ <CHUKYDONVI> hoặc </GIAMDINHHS> để chèn chữ ký.',
      content: cleaned
    };
  }

  return {
    changed: true,
    status: 'done',
    message: 'Đã chuyển thẻ <Signature> vào trong <CHUKYDONVI> thành công.',
    content: updated
  };
}

function normalizeXmlChukyDonVi(xmlContent) {
  return inspectAndNormalizeXml(xmlContent).content;
}

/**
 * POST /api/xml3176-portal/login
 * Đăng nhập vào cổng Ehis để lấy Bearer token
 */
router.post('/login', async (req, res) => {
  try {
    const baseUrl = sanitizeBaseUrl(req.body.baseUrl);
    const { userName, password } = req.body;
    if (!userName || !password) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập tên đăng nhập và mật khẩu.' });
    }

    const response = await axios.post(
      `${baseUrl}/api/api/auth`,
      { userName, password },
      { headers: { 'Content-Type': 'application/json' }, timeout: 15000 }
    );

    const data = response.data || {};
    if (!data.token) {
      return res.status(401).json({ success: false, message: data.message || 'Đăng nhập thất bại, không nhận được token.' });
    }

    res.json({
      success: true,
      token: data.token,
      user: {
        userName: data.userName || userName,
        fullName: data.fullName || data.hoTen || '',
        maBV: data.maBV || data.maCSKCB || '',
        tenBV: data.tenBV || ''
      }
    });
  } catch (error) {
    const status = error.response?.status || 500;
    const msg = error.response?.data?.message || error.response?.data || error.message;
    res.status(status).json({ success: false, message: typeof msg === 'string' ? msg : JSON.stringify(msg) });
  }
});

/**
 * GET /api/xml3176-portal/list
 * Lấy danh sách hồ sơ báo cáo XML 3176
 */
router.get('/list', async (req, res) => {
  try {
    const token = extractToken(req);
    if (!token) {
      return res.status(401).json({ success: false, message: 'Thiếu token đăng nhập.' });
    }

    const baseUrl = sanitizeBaseUrl(req.query.baseUrl);
    const qs = buildQueryString({
      page: req.query.page || 1,
      pageSize: req.query.pageSize || 10,
      tuNgay: req.query.tuNgay,
      denNgay: req.query.denNgay,
      keyword: req.query.keyword ?? '',
      doiTuongKham: req.query.doiTuongKham,
      doiTuongSuDung: req.query.doiTuongSuDung,
      trangThai: req.query.trangThai
    });

    const response = await axios.get(`${baseUrl}/api/api/xml3176/getbaocaoxml130?${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
      timeout: 30000
    });

    res.json({ success: true, data: response.data });
  } catch (error) {
    const status = error.response?.status || 500;
    const msg = error.response?.data?.message || error.response?.data || error.message;
    res.status(status).json({ success: false, message: typeof msg === 'string' ? msg : JSON.stringify(msg) });
  }
});

/**
 * GET /api/xml3176-portal/download
 * Tải file XML 3176 theo ngày / bộ lọc / mã bệnh nhân
 */
router.get('/download', async (req, res) => {
  try {
    const token = extractToken(req);
    if (!token) {
      return res.status(401).json({ success: false, message: 'Thiếu token đăng nhập.' });
    }

    const baseUrl = sanitizeBaseUrl(req.query.baseUrl);
    const qs = buildQueryString({
      tuNgay: req.query.tuNgay,
      denNgay: req.query.denNgay,
      keyword: req.query.keyword ?? '',
      doiTuongKham: req.query.doiTuongKham,
      doiTuongSuDung: req.query.doiTuongSuDung,
      trangThai: req.query.trangThai,
      maBN: req.query.maBN
    });

    const response = await axios.get(`${baseUrl}/api/api/xml3176/xml130theongay?${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
      responseType: 'arraybuffer',
      timeout: 60000
    });

    let buffer = Buffer.from(response.data);
    if (req.query.fixChuky === '1') {
      const fixedText = normalizeXmlChukyDonVi(buffer.toString('utf8'));
      buffer = Buffer.from(fixedText, 'utf8');
    }

    const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
    const prefix = req.query.maBN ? `xml3176_${req.query.maBN}` : 'xml3176';
    const suffix = req.query.fixChuky === '1' ? '_fixed' : '';
    const filename = `${prefix}_${stamp}${suffix}.xml`;

    if (req.query.preview === '1') {
      return res.json({ success: true, filename, xml: buffer.toString('utf8') });
    }

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (error) {
    const status = error.response?.status || 500;
    let msg = error.message;
    if (error.response?.data) {
      try {
        msg = Buffer.isBuffer(error.response.data) ? error.response.data.toString('utf8') : JSON.stringify(error.response.data);
      } catch (_) {}
    }
    res.status(status).json({ success: false, message: msg });
  }
});

/**
 * GET /api/xml3176-portal/xem-by-maql
 * Lấy/Tải XML 3176 trực tiếp từ màn hình Thanh toán ra viện (theo maQL, ngayVao, ngayRa, loai)
 */
router.get('/xem-by-maql', async (req, res) => {
  try {
    const token = extractToken(req);
    if (!token) {
      return res.status(401).json({ success: false, message: 'Thiếu token đăng nhập.' });
    }

    const baseUrl = sanitizeBaseUrl(req.query.baseUrl);
    const maQL = (req.query.maQL || '').trim();
    const ngayVao = (req.query.ngayVao || '').trim();
    const ngayRa = (req.query.ngayRa || ngayVao).trim();
    const loai = req.query.loai || '3';
    const loaiApi = req.query.loaiApi === 'xml4210' ? 'xml4210' : 'xml3176';

    if (!maQL || !ngayVao) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập đầy đủ maQL và ngayVao.' });
    }

    const qs = buildQueryString({
      ngayVao,
      ngayRa,
      maQL,
      MaVaoVien: maQL,
      loai
    });

    const response = await axios.get(`${baseUrl}/api/api/${loaiApi}/xemxml130?${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
      responseType: 'arraybuffer',
      timeout: 60000
    });

    let buffer = Buffer.from(response.data);
    if (req.query.fixChuky === '1') {
      const fixedText = normalizeXmlChukyDonVi(buffer.toString('utf8'));
      buffer = Buffer.from(fixedText, 'utf8');
    }

    const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
    const suffix = req.query.fixChuky === '1' ? '_fixed' : '';
    const filename = `${loaiApi}_${maQL}_${stamp}${suffix}.xml`;

    if (req.query.preview === '1') {
      return res.json({ success: true, filename, xml: buffer.toString('utf8') });
    }

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (error) {
    const status = error.response?.status || 500;
    let msg = error.message;
    if (error.response?.data) {
      try {
        msg = Buffer.isBuffer(error.response.data) ? error.response.data.toString('utf8') : JSON.stringify(error.response.data);
      } catch (_) {}
    }
    res.status(status).json({ success: false, message: msg });
  }
});

/**
 * GET /api/xml3176-portal/thanh-toan-list
 * Lấy danh sách bệnh nhân màn hình Thanh toán khám bệnh (/api/ThanhToanRaVien)
 */
router.get('/thanh-toan-list', async (req, res) => {
  try {
    const token = extractToken(req);
    if (!token) {
      return res.status(401).json({ success: false, message: 'Thiếu token đăng nhập.' });
    }

    const baseUrl = sanitizeBaseUrl(req.query.baseUrl);
    const tuNgay = (req.query.tuNgay || '').trim();
    const denNgay = (req.query.denNgay || tuNgay).trim();
    if (!tuNgay || !denNgay) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn Từ ngày và Đến ngày.' });
    }

    const qs = buildQueryString({ tuNgay, denNgay });
    const response = await axios.get(`${baseUrl}/api/api/ThanhToanRaVien?${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
      timeout: 30000
    });

    res.json({ success: true, data: Array.isArray(response.data) ? response.data : [] });
  } catch (error) {
    const status = error.response?.status || 500;
    const msg = error.response?.data?.message || error.response?.data || error.message;
    res.status(status).json({ success: false, message: typeof msg === 'string' ? msg : JSON.stringify(msg) });
  }
});

/**
 * GET /api/xml3176-portal/xuat-vien-list
 * Lấy danh sách bệnh nhân màn hình Xuất viện (/api/XuatVien) theo loaiBA (1=Nội trú, 2=Ngoại trú, all=Cả hai)
 */
router.get('/xuat-vien-list', async (req, res) => {
  try {
    const token = extractToken(req);
    if (!token) {
      return res.status(401).json({ success: false, message: 'Thiếu token đăng nhập.' });
    }

    const baseUrl = sanitizeBaseUrl(req.query.baseUrl);
    const tuNgay = (req.query.tuNgay || '').trim();
    const denNgay = (req.query.denNgay || tuNgay).trim();
    const loaiBA = String(req.query.loaiBA || 'all').trim();
    if (!tuNgay || !denNgay) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn Từ ngày và Đến ngày.' });
    }

    const loaiList = loaiBA === '1' ? [1] : (loaiBA === '2' ? [2] : [1, 2]);
    const results = await Promise.all(
      loaiList.map(async (lb) => {
        const qs = buildQueryString({ tuNgay, denNgay, loaiBA: lb });
        const response = await axios.get(`${baseUrl}/api/api/XuatVien?${qs}`, {
          headers: { Authorization: `Bearer ${token}` },
          timeout: 30000
        });
        const rows = Array.isArray(response.data) ? response.data : [];
        return rows.map((item) => ({
          ...item,
          _loaiBA: lb,
          _loaiBAText: lb === 1 ? 'Nội trú' : 'Ngoại trú'
        }));
      })
    );

    res.json({ success: true, data: results.flat() });
  } catch (error) {
    const status = error.response?.status || 500;
    const msg = error.response?.data?.message || error.response?.data || error.message;
    res.status(status).json({ success: false, message: typeof msg === 'string' ? msg : JSON.stringify(msg) });
  }
});

/**
 * GET /api/xml3176-portal/all-patients-list
 * Lấy gộp toàn bộ danh sách: Khám bệnh (ThanhToanRaVien) + Xuất viện Nội trú (loaiBA=1) + Xuất viện Ngoại trú (loaiBA=2)
 */
router.get('/all-patients-list', async (req, res) => {
  try {
    const token = extractToken(req);
    if (!token) {
      return res.status(401).json({ success: false, message: 'Thiếu token đăng nhập.' });
    }

    const baseUrl = sanitizeBaseUrl(req.query.baseUrl);
    const tuNgay = (req.query.tuNgay || '').trim();
    const denNgay = (req.query.denNgay || tuNgay).trim();
    if (!tuNgay || !denNgay) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn Từ ngày và Đến ngày.' });
    }

    const qs = buildQueryString({ tuNgay, denNgay });
    const sources = [
      { url: `${baseUrl}/api/api/ThanhToanRaVien?${qs}`, loaiBA: 3, loaiText: 'Khám bệnh' },
      { url: `${baseUrl}/api/api/XuatVien?${qs}&loaiBA=1`, loaiBA: 1, loaiText: 'Nội trú' },
      { url: `${baseUrl}/api/api/XuatVien?${qs}&loaiBA=2`, loaiBA: 2, loaiText: 'Ngoại trú' }
    ];

    const results = await Promise.all(
      sources.map(async (src) => {
        const response = await axios.get(src.url, {
          headers: { Authorization: `Bearer ${token}` },
          timeout: 30000
        });
        const rows = Array.isArray(response.data) ? response.data : [];
        return rows.map((item) => ({
          ...item,
          _loaiBA: src.loaiBA,
          _loaiBAText: src.loaiText
        }));
      })
    );

    res.json({ success: true, data: results.flat() });
  } catch (error) {
    const status = error.response?.status || 500;
    const msg = error.response?.data?.message || error.response?.data || error.message;
    res.status(status).json({ success: false, message: typeof msg === 'string' ? msg : JSON.stringify(msg) });
  }
});

function getPowerShellPath() {
  const sysRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  const fullPath = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return fs.existsSync(fullPath) ? fullPath : 'powershell.exe';
}

function runPowerShellDialog(script) {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      getPowerShellPath(),
      ['-NoProfile', '-WindowStyle', 'Hidden', '-STA', '-EncodedCommand', encoded],
      { maxBuffer: 2 * 1024 * 1024, timeout: 120000 },
      (err, stdout, stderr) => {
        if (err) {
          console.error('[xml3176 local dialog error]', err.message, stderr);
          return reject(new Error(stderr || err.message));
        }
        resolve((stdout || '').trim());
      }
    );
  });
}

function listXmlFilesInFolder(folderPath) {
  const entries = fs.readdirSync(folderPath, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.xml'))
    .map((e) => ({ name: e.name, path: path.join(folderPath, e.name) }));
}

/**
 * POST /api/xml3176-portal/local-pick-files
 * Mở hộp thoại Windows chọn nhiều file XML (không qua quyền ghi trình duyệt)
 */
router.post('/local-pick-files', async (req, res) => {
  try {
    const ps = `
      [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
      Add-Type -AssemblyName System.Windows.Forms
      Add-Type -AssemblyName System.Drawing
      $owner = New-Object System.Windows.Forms.Form
      $owner.TopMost = $true
      $owner.StartPosition = 'Manual'
      $owner.Location = New-Object System.Drawing.Point(-32000, -32000)
      $owner.Size = New-Object System.Drawing.Size(1, 1)
      $owner.Show()
      $owner.Activate()
      $dlg = New-Object System.Windows.Forms.OpenFileDialog
      $dlg.Title = "Chon nhieu file XML de sua CHUKYDONVI"
      $dlg.Filter = "XML files (*.xml)|*.xml|All files (*.*)|*.*"
      $dlg.Multiselect = $true
      if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
        $dlg.FileNames | ConvertTo-Json -Compress
      }
      $owner.Close()
      $owner.Dispose()
    `;
    const out = await runPowerShellDialog(ps);
    if (!out) {
      return res.json({ success: true, cancelled: true, files: [] });
    }
    const parsed = JSON.parse(out);
    const paths = Array.isArray(parsed) ? parsed : [parsed];
    const files = paths.map((p) => ({ name: path.basename(p), path: p }));
    res.json({ success: true, cancelled: false, files });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Lỗi mở hộp thoại chọn file.' });
  }
});

/**
 * POST /api/xml3176-portal/local-pick-folder
 * Mở hộp thoại Windows chọn thư mục chứa file XML
 */
router.post('/local-pick-folder', async (req, res) => {
  try {
    const ps = `
      [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
      Add-Type -AssemblyName System.Windows.Forms
      $owner = New-Object System.Windows.Forms.Form
      $owner.TopMost = $true
      $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
      $dlg.Description = "Chon thu muc chua cac file XML"
      if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
        Write-Output $dlg.SelectedPath
      }
      $owner.Dispose()
    `;
    const folderPath = await runPowerShellDialog(ps);
    if (!folderPath) {
      return res.json({ success: true, cancelled: true, folderPath: '', files: [] });
    }
    const files = listXmlFilesInFolder(folderPath);
    res.json({ success: true, cancelled: false, folderPath, files });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Lỗi mở hộp thoại chọn thư mục.' });
  }
});

/**
 * POST /api/xml3176-portal/local-scan-folder
 * Quét danh sách file XML theo đường dẫn thư mục
 */
router.post('/local-scan-folder', (req, res) => {
  try {
    const folderPath = (req.body?.folderPath || '').trim();
    if (!folderPath || !fs.existsSync(folderPath)) {
      return res.status(400).json({ success: false, message: 'Đường dẫn thư mục không tồn tại.' });
    }
    const files = listXmlFilesInFolder(folderPath);
    res.json({ success: true, folderPath, files });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Lỗi đọc thư mục.' });
  }
});

/**
 * POST /api/xml3176-portal/local-fix-files
 * Sửa trực tiếp các file XML trên ổ đĩa (không hỏi lại trình duyệt)
 */
router.post('/local-fix-files', (req, res) => {
  try {
    const filePaths = Array.isArray(req.body?.filePaths) ? req.body.filePaths : [];
    if (!filePaths.length) {
      return res.status(400).json({ success: false, message: 'Chưa có file nào để sửa.' });
    }

    let fixedCount = 0;
    let skippedCount = 0;
    let errorCount = 0;
    const results = [];

    for (const filePath of filePaths) {
      const name = path.basename(filePath);
      try {
        if (!fs.existsSync(filePath)) {
          errorCount++;
          results.push({ path: filePath, name, changed: false, status: 'error', message: 'File không tồn tại.' });
          continue;
        }
        const raw = fs.readFileSync(filePath, 'utf8');
        const check = inspectAndNormalizeXml(raw);
        if (check.changed) {
          fs.writeFileSync(filePath, check.content, 'utf8');
          fixedCount++;
          results.push({
            path: filePath,
            name,
            changed: true,
            status: 'done',
            message: `${check.message} (Đã sửa trực tiếp file gốc)`
          });
        } else {
          if (check.status === 'error') errorCount++;
          else skippedCount++;
          results.push({ path: filePath, name, changed: false, status: check.status, message: check.message });
        }
      } catch (fileErr) {
        errorCount++;
        results.push({ path: filePath, name, changed: false, status: 'error', message: fileErr.message || 'Lỗi ghi file.' });
      }
    }

    res.json({ success: true, fixedCount, skippedCount, errorCount, results });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Lỗi sửa file XML.' });
  }
});

/**
 * POST /api/xml3176-portal/local-read-xml
 * Đọc nội dung XML của 1 file local để xem trước
 */
router.post('/local-read-xml', (req, res) => {
  try {
    const filePath = (req.body?.filePath || '').trim();
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy file XML.' });
    }
    const xml = fs.readFileSync(filePath, 'utf8');
    res.json({ success: true, xml });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Không đọc được file XML.' });
  }
});

/**
 * POST /api/xml3176-portal/smartca/login
 * Đăng nhập SmartCA qua OIDC và lấy danh sách chứng thư số
 */
router.post('/smartca/login', async (req, res) => {
  try {
    const username = (req.body?.username || '').trim();
    const password = req.body?.password || '';
    if (!username || !password) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập tài khoản và mật khẩu SmartCA.' });
    }

    const jar = new Map();
    const r1 = await smartcaHttpRequest(jar, 'GET', 'https://smartca.vnpt.vn/sig/signmultiple');
    const html1 = typeof r1.res.data === 'string' ? r1.res.data : '';
    const returnUrlMatch = html1.match(/id="ReturnUrl"[^>]*value="([^"]+)"/);
    const rvtMatch = html1.match(/name="__RequestVerificationToken"[^>]*value="([^"]+)"/);
    if (!returnUrlMatch || !rvtMatch) {
      return res.status(502).json({ success: false, message: 'Không lấy được form đăng nhập SmartCA.' });
    }

    const returnUrl = returnUrlMatch[1].replace(/&amp;/g, '&');
    const rvt = rvtMatch[1];
    const loginOrigin = new URL(r1.url).origin;

    const p1 = new URLSearchParams({
      ReturnUrl: returnUrl,
      Username: username,
      Password: password,
      button: 'login',
      __RequestVerificationToken: rvt
    });

    const r2 = await smartcaHttpRequest(jar, 'POST', r1.url, p1.toString(), {
      'Content-Type': 'application/x-www-form-urlencoded',
      Origin: loginOrigin,
      Referer: r1.url
    });

    const html2 = typeof r2.res.data === 'string' ? r2.res.data : '';
    if (!html2.includes('/signin-oidc')) {
      const errMatch = html2.match(/validation-summary-errors[^>]*>[\s\S]*?<li>([^<]+)<\/li>/i);
      return res.status(401).json({
        success: false,
        message: errMatch ? errMatch[1].trim() : 'Sai tài khoản hoặc mật khẩu SmartCA.'
      });
    }

    const oidcFields = new URLSearchParams();
    for (const m of html2.matchAll(/name='([^']+)'[^>]*value='([^']*)'/g)) {
      oidcFields.append(m[1], m[2].replace(/&amp;/g, '&'));
    }

    await smartcaHttpRequest(jar, 'POST', 'https://smartca.vnpt.vn/signin-oidc', oidcFields.toString(), {
      'Content-Type': 'application/x-www-form-urlencoded',
      Origin: loginOrigin,
      Referer: `${loginOrigin}/`
    });

    const certResp = await smartcaHttpRequest(jar, 'POST', 'https://smartca.vnpt.vn/sig/getCertificateList', '', {
      'X-Requested-With': 'XMLHttpRequest',
      Origin: 'https://smartca.vnpt.vn',
      Referer: 'https://smartca.vnpt.vn/sig/signmultiple'
    });

    const certData = certResp.res.data || {};
    if (certData.code !== 0 || !certData.content?.items) {
      return res.status(400).json({
        success: false,
        message: certData.message || 'Đăng nhập thành công nhưng không lấy được chứng thư số.'
      });
    }

    const now = new Date();
    const certificates = certData.content.items
      .filter((item) => item.status === 0 && item.validFrom && item.validTo && new Date(item.validFrom) <= now && new Date(item.validTo) >= now)
      .map((cer) => ({
        credentialId: cer.id,
        serialNumber: cer.serial,
        subject: cer.subject,
        issuer: cer.issuer,
        validFrom: cer.validFrom,
        validTo: cer.validTo,
        deviceName: cer.device?.deviceName || '-',
        uid: cer.identity?.uid || username,
        usingTOTP: Boolean(cer.usingTOTP),
        totp: cer.totp || ''
      }));

    const sessionId = crypto.randomBytes(16).toString('hex');
    smartcaSessions.set(sessionId, { jar, username, createdAt: Date.now() });

    res.json({ success: true, sessionId, username, certificates });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Lỗi đăng nhập SmartCA.' });
  }
});

/**
 * POST /api/xml3176-portal/smartca/sign
 * Ký nhiều file XML qua SmartCA (/sig/signWithESeal hoặc /sig/signmutiple) và trả về XML đã ký
 */
router.post('/smartca/sign', async (req, res) => {
  try {
    const sessionId = req.body?.sessionId || req.headers['x-smartca-session'] || '';
    const session = smartcaSessions.get(sessionId);
    if (!session) {
      return res.status(401).json({ success: false, message: 'Phiên SmartCA đã hết hạn, vui lòng đăng nhập lại.' });
    }

    const { credentialId, subjectDN, totp, usingTOTP, fixChuky = true, files } = req.body || {};
    if (!credentialId || !Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ success: false, message: 'Thiếu chứng thư số hoặc danh sách file XML cần ký.' });
    }

    const formData = new FormData();
    const cnMatch = String(subjectDN || '').match(/CN=([^,]+)/i);
    const signerLabel = `Ký bởi: ${cnMatch ? cnMatch[1].trim() : (subjectDN || '')}`;

    for (const f of files) {
      const buf = f.contentBase64
        ? Buffer.from(f.contentBase64, 'base64')
        : Buffer.from(f.xmlContent || '', 'utf8');
      formData.append('files', new Blob([buf], { type: 'text/xml' }), f.fileName || 'document.xml');
      formData.append('lstoptions', 'undefined');
      formData.append('credentialId', credentialId);
      formData.append('subjectDN', signerLabel);
      formData.append('totp', totp || '');
    }

    const endpoint = usingTOTP
      ? 'https://smartca.vnpt.vn/sig/signWithESeal'
      : 'https://smartca.vnpt.vn/sig/signmutiple';

    const resp = await fetch(endpoint, {
      method: 'POST',
      body: formData,
      headers: {
        Cookie: getCookieHeaderFromJar(session.jar, 'smartca.vnpt.vn'),
        'X-Requested-With': 'XMLHttpRequest',
        Origin: 'https://smartca.vnpt.vn',
        Referer: 'https://smartca.vnpt.vn/sig/signmultiple',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'
      }
    });

    const data = await resp.json();
    const ok = usingTOTP
      ? data.code === 'signer_esseal_success'
      : (data.code === '0' || data.code === 'SUCCESS' || data.code === 'WAITING_TO_PACK_SIGNED_DOC');

    if (!ok) {
      return res.status(400).json({
        success: false,
        code: data.code,
        message: data.msg || data.message || `Ký số thất bại (${data.code || resp.status}).`
      });
    }

    const rawItems = Array.isArray(data.content)
      ? data.content
      : (Array.isArray(data.transactions) ? data.transactions : []);

    const signedFiles = rawItems.map((item) => {
      let signedXml = item.signedData ? Buffer.from(item.signedData, 'base64').toString('utf8') : '';
      if (signedXml && fixChuky) {
        signedXml = normalizeXmlChukyDonVi(signedXml);
      }
      return {
        fileName: item.fileName,
        code: item.code,
        signedXml,
        signedBase64: signedXml ? Buffer.from(signedXml, 'utf8').toString('base64') : ''
      };
    });

    res.json({
      success: true,
      tranId: data.tranId || '',
      files: signedFiles
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Lỗi khi ký số SmartCA.' });
  }
});

/**
 * POST /api/xml3176-portal/bhxh/login
 * Đăng nhập cổng BHXH (/api/token/take) với mật khẩu MD5
 */
router.post('/bhxh/login', async (req, res) => {
  try {
    const domain = (req.body?.domain || 'https://egw.baohiemxahoi.gov.vn/api').trim().replace(/\/+$/, '');
    const username = (req.body?.username || '').trim();
    const password = req.body?.password || '';
    if (!username || !password) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập tài khoản và mật khẩu cổng BHXH.' });
    }

    const passwordHash = crypto.createHash('md5').update(password).digest('hex').toUpperCase();
    const response = await axios.post(
      `${domain}/token/take`,
      { username, password: passwordHash },
      { headers: { 'Content-Type': 'application/json' }, timeout: 20000, validateStatus: () => true }
    );

    const data = response.data || {};
    if (String(data.maKetQua) !== '200' || !data.APIKey?.access_token) {
      return res.status(401).json({
        success: false,
        maKetQua: data.maKetQua,
        message: data.thongDiep || data.message || `Đăng nhập BHXH thất bại (Mã: ${data.maKetQua || response.status}).`
      });
    }

    res.json({
      success: true,
      username,
      passwordHash,
      accessToken: data.APIKey.access_token,
      idToken: data.APIKey.id_token,
      expiresIn: data.APIKey.expires_in
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Lỗi kết nối cổng BHXH.' });
  }
});

/**
 * POST /api/xml3176-portal/bhxh/send
 * Gửi danh sách file XML lên cổng BHXH (qd130/guiHoSoXmlQD3176 hoặc guiHoSoXmlQD4750)
 */
router.post('/bhxh/send', async (req, res) => {
  try {
    const {
      domain = 'https://egw.baohiemxahoi.gov.vn/api',
      endpoint = 'qd130/guiHoSoXmlQD3176',
      accessToken,
      idToken,
      passwordHash,
      username,
      loaiHoSo = '130',
      maTinh = '',
      maCSKCB = '',
      files = []
    } = req.body || {};

    if (!accessToken || !idToken || !username || !Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ success: false, message: 'Thiếu token đăng nhập BHXH hoặc danh sách file XML.' });
    }

    const cleanDomain = String(domain).trim().replace(/\/+$/, '');
    const cleanEndpoint = String(endpoint).trim().replace(/^\/+/, '');
    const targetUrl = `${cleanDomain}/${cleanEndpoint}`;

    const results = [];
    let successCount = 0;
    let errorCount = 0;

    for (const f of files) {
      const fileName = f.fileName || 'hoso.xml';
      const xmlText = f.xmlContent || '';
      const macskcbMatch = xmlText.match(/<MACSKCB>\s*([^<\s]+)\s*<\/MACSKCB>/i);
      const rowCskcb = (maCSKCB || (macskcbMatch ? macskcbMatch[1] : '') || username.slice(0, 5)).trim();
      const rowTinh = (maTinh || rowCskcb.slice(0, 2)).trim();
      const fileHSBase64 = Buffer.from(xmlText, 'utf8').toString('base64');

      try {
        const bodyParams = new URLSearchParams({
          username,
          loaiHoSo: String(loaiHoSo || '0'),
          maTinh: rowTinh,
          maCSKCB: rowCskcb,
          fileHSBase64
        });

        const resp = await axios.post(targetUrl, bodyParams.toString(), {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            accessToken,
            tokenId: idToken,
            passwordHash: passwordHash || ''
          },
          timeout: 60000,
          validateStatus: () => true
        });

        const data = resp.data || {};
        const ok = String(data.maKetQua) === '200';
        if (ok) successCount++;
        else errorCount++;

        results.push({
          fileName,
          success: ok,
          maKetQua: data.maKetQua ?? resp.status,
          maGiaoDich: data.maGiaoDich || '',
          thoiGianTiepNhan: data.thoiGianTiepNhan || '',
          thongDiep: data.thongDiep || data.message || (ok ? 'Gửi thành công' : `HTTP ${resp.status}`)
        });
      } catch (err) {
        errorCount++;
        results.push({
          fileName,
          success: false,
          maKetQua: 'ERR',
          maGiaoDich: '',
          thoiGianTiepNhan: '',
          thongDiep: err.message || 'Lỗi gửi file lên cổng BHXH.'
        });
      }
    }

    res.json({ success: errorCount === 0, successCount, errorCount, results });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || 'Lỗi gửi hồ sơ lên cổng BHXH.' });
  }
});

module.exports = router;
