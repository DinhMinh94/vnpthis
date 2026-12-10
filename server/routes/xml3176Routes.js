const express = require('express');
const axios = require('axios');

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

function normalizeXmlChukyDonVi(xmlContent) {
  if (!xmlContent || typeof xmlContent !== 'string') return xmlContent;
  const sigRegex = /<((?:[a-zA-Z0-9_-]+:)?)Signature\b[^>]*>[\s\S]*?<\/\1Signature>/;
  const chukySelfClosingRegex = /<CHUKYDONVI\b([^>]*)\/>/;
  const chukyPairedRegex = /<CHUKYDONVI\b([^>]*)>([\s\S]*?)<\/CHUKYDONVI>/;

  let cleaned = xmlContent.replace(/<HOSO\b[^>]*\/>\s*/g, '');

  const normalizeSig = (sig) =>
    sig
      .replace(/(<(?:[a-zA-Z0-9_-]+:)?Signature\b[^>]*?)\s+Id="[^"]*"/, '$1')
      .replace(/(<(?:[a-zA-Z0-9_-]+:)?SignatureProperties\b[^>]*?)\s+xmlns=""/, '$1')
      .replace(/(<(?:[a-zA-Z0-9_-]+:)?SignatureProperty\b[^>]*?)\s+Target="[^"]*"/, '$1');

  const pairedMatch = cleaned.match(chukyPairedRegex);
  if (pairedMatch && sigRegex.test(pairedMatch[2])) {
    const existingSig = pairedMatch[2].match(sigRegex)[0];
    const normalizedSig = normalizeSig(existingSig);
    return normalizedSig !== existingSig ? cleaned.replace(existingSig, normalizedSig) : cleaned;
  }

  const sigMatch = cleaned.match(sigRegex);
  if (!sigMatch) return cleaned;

  const signatureXml = normalizeSig(sigMatch[0]);
  let updated = cleaned.slice(0, sigMatch.index) + cleaned.slice(sigMatch.index + sigMatch[0].length);

  if (chukySelfClosingRegex.test(updated)) {
    updated = updated.replace(chukySelfClosingRegex, (_, attrs) => `<CHUKYDONVI${(attrs || '').trimEnd()}>${signatureXml}</CHUKYDONVI>`);
  } else if (chukyPairedRegex.test(updated)) {
    updated = updated.replace(chukyPairedRegex, (_, attrs, inner) => `<CHUKYDONVI${attrs || ''}>${inner.trim()}${signatureXml}</CHUKYDONVI>`);
  } else if (/<\/GIAMDINHHS>/i.test(updated)) {
    updated = updated.replace(/<\/GIAMDINHHS>/i, (tag) => `<CHUKYDONVI>${signatureXml}</CHUKYDONVI>${tag}`);
  }

  return updated;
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

module.exports = router;
