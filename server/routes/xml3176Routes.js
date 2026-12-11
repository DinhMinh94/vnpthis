const express = require('express');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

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

module.exports = router;
