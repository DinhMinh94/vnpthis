#!/usr/bin/env node
/**
 * Tool chuyển thẻ <Signature>...</Signature> vào bên trong thẻ <CHUKYDONVI>...</CHUKYDONVI>
 * cho file XML giám định BHXH (GIAMDINHHS).
 *
 * Cách dùng:
 *   node scripts/move-signature-to-chukydonvi.js <input.xml | folder> [--out <output.xml | outDir>] [--in-place]
 */

const fs = require('fs');
const path = require('path');

const SIGNATURE_REGEX = /<((?:[a-zA-Z0-9_-]+:)?)Signature\b[^>]*>[\s\S]*?<\/\1Signature>/;
const CHUKYDONVI_SELF_CLOSING_REGEX = /<CHUKYDONVI\b([^>]*)\/>/;
const CHUKYDONVI_PAIRED_REGEX = /<CHUKYDONVI\b([^>]*)>([\s\S]*?)<\/CHUKYDONVI>/;

function normalizeSignatureStructure(signatureXml) {
  return signatureXml
    .replace(/(<(?:[a-zA-Z0-9_-]+:)?Signature\b[^>]*?)\s+Id="[^"]*"/, '$1')
    .replace(/(<(?:[a-zA-Z0-9_-]+:)?SignatureProperties\b[^>]*?)\s+xmlns=""/, '$1')
    .replace(/(<(?:[a-zA-Z0-9_-]+:)?SignatureProperty\b[^>]*?)\s+Target="[^"]*"/, '$1');
}

/**
 * Di chuyển thẻ Signature vào trong thẻ CHUKYDONVI và chuẩn hóa cấu trúc BHXH.
 * @param {string} xmlContent
 * @returns {{ changed: boolean, status: string, message: string, content: string }}
 */
function moveSignatureToChukydonvi(xmlContent) {
  if (!xmlContent || typeof xmlContent !== 'string') {
    return { changed: false, status: 'error', message: 'Nội dung XML rỗng hoặc không hợp lệ.', content: xmlContent };
  }

  const pairedMatch = xmlContent.match(CHUKYDONVI_PAIRED_REGEX);
  if (pairedMatch && SIGNATURE_REGEX.test(pairedMatch[2])) {
    const existingSig = pairedMatch[2].match(SIGNATURE_REGEX)[0];
    const normalizedExisting = normalizeSignatureStructure(existingSig);
    if (normalizedExisting !== existingSig) {
      return {
        changed: true,
        status: 'moved',
        message: 'Đã chuẩn hóa cấu trúc <Signature> trong <CHUKYDONVI>.',
        content: xmlContent.replace(existingSig, normalizedExisting),
      };
    }
    return {
      changed: false,
      status: 'already_inside',
      message: 'Thẻ <Signature> đã nằm sẵn bên trong <CHUKYDONVI> và đúng cấu trúc.',
      content: xmlContent,
    };
  }

  const sigMatch = xmlContent.match(SIGNATURE_REGEX);
  if (!sigMatch) {
    return {
      changed: false,
      status: 'no_signature',
      message: 'Không tìm thấy thẻ <Signature> trong file XML.',
      content: xmlContent,
    };
  }

  const signatureXml = normalizeSignatureStructure(sigMatch[0]);
  // Xóa thẻ Signature ở vị trí cũ
  let updated = xmlContent.slice(0, sigMatch.index) + xmlContent.slice(sigMatch.index + sigMatch[0].length);

  if (CHUKYDONVI_SELF_CLOSING_REGEX.test(updated)) {
    updated = updated.replace(CHUKYDONVI_SELF_CLOSING_REGEX, (_, attrs) => {
      const cleanAttrs = attrs ? attrs.trimEnd() : '';
      return `<CHUKYDONVI${cleanAttrs}>${signatureXml}</CHUKYDONVI>`;
    });
  } else if (CHUKYDONVI_PAIRED_REGEX.test(updated)) {
    updated = updated.replace(CHUKYDONVI_PAIRED_REGEX, (_, attrs, inner) => {
      const cleanAttrs = attrs || '';
      const trimmedInner = inner.trim();
      return `<CHUKYDONVI${cleanAttrs}>${trimmedInner}${signatureXml}</CHUKYDONVI>`;
    });
  } else if (/<\/GIAMDINHHS>/i.test(updated)) {
    updated = updated.replace(/<\/GIAMDINHHS>/i, (closingTag) => `<CHUKYDONVI>${signatureXml}</CHUKYDONVI>${closingTag}`);
  } else {
    return {
      changed: false,
      status: 'no_chukydonvi',
      message: 'Không tìm thấy thẻ <CHUKYDONVI> hoặc </GIAMDINHHS> để chèn chữ ký.',
      content: xmlContent,
    };
  }

  return {
    changed: true,
    status: 'moved',
    message: 'Đã chuyển thẻ <Signature> vào trong <CHUKYDONVI> thành công.',
    content: updated,
  };
}

function collectXmlFiles(targetPath) {
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    return [targetPath];
  }
  if (stat.isDirectory()) {
    return fs
      .readdirSync(targetPath)
      .filter((name) => name.toLowerCase().endsWith('.xml'))
      .map((name) => path.join(targetPath, name));
  }
  return [];
}

function parseArgs(argv) {
  const args = argv.slice(2);
  let input = null;
  let out = null;
  let inPlace = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--in-place' || arg === '-i') {
      inPlace = true;
    } else if (arg === '--out' || arg === '-o') {
      out = args[++i];
    } else if (arg === '--help' || arg === '-h') {
      return { help: true };
    } else if (!input) {
      input = arg;
    }
  }
  return { input, out, inPlace, help: false };
}

function buildDefaultOutPath(filePath) {
  const parsed = path.parse(filePath);
  return path.join(parsed.dir, `${parsed.name}_fixed${parsed.ext || '.xml'}`);
}

function main() {
  const { input, out, inPlace, help } = parseArgs(process.argv);
  if (help || !input) {
    console.log(
      'Cách dùng:\n' +
        '  node scripts/move-signature-to-chukydonvi.js <file.xml | thư_mục> [--out <file_đích | thư_mục_đích>] [--in-place]'
    );
    process.exit(help ? 0 : 1);
  }

  const resolvedInput = path.resolve(input);
  if (!fs.existsSync(resolvedInput)) {
    console.error(`Không tìm thấy đường dẫn: ${resolvedInput}`);
    process.exit(1);
  }

  const inputIsDir = fs.statSync(resolvedInput).isDirectory();
  const files = collectXmlFiles(resolvedInput);
  if (files.length === 0) {
    console.log('Không tìm thấy file .xml nào.');
    return;
  }

  let outDir = null;
  if (out && inputIsDir) {
    outDir = path.resolve(out);
    fs.mkdirSync(outDir, { recursive: true });
  }

  let movedCount = 0;
  for (const filePath of files) {
    const raw = fs.readFileSync(filePath, 'utf8');
    const result = moveSignatureToChukydonvi(raw);

    if (!result.changed) {
      console.log(`[SKIP] ${path.basename(filePath)}: ${result.message}`);
      continue;
    }

    let targetOut;
    if (inPlace) {
      targetOut = filePath;
    } else if (out && !inputIsDir) {
      targetOut = path.resolve(out);
    } else if (outDir) {
      targetOut = path.join(outDir, path.basename(filePath));
    } else {
      targetOut = buildDefaultOutPath(filePath);
    }

    fs.mkdirSync(path.dirname(targetOut), { recursive: true });
    fs.writeFileSync(targetOut, result.content, 'utf8');
    movedCount++;
    console.log(`[OK] ${path.basename(filePath)} -> ${targetOut}`);
  }

  console.log(`Hoàn tất: đã xử lý ${movedCount}/${files.length} file.`);
}

if (require.main === module) {
  main();
}

module.exports = { moveSignatureToChukydonvi };
