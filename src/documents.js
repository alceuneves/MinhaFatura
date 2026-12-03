const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const maxPdf = 25 * 1024 * 1024;
const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function pdfLocation(hash) {
  if (!validHash(hash)) throw Error('Identificação de PDF inválida.');
  return `pdfs/arquivos/${hash}.pdf`;
}

function pdfPath(profile, row) {
  if (validHash(row.hash) && typeof row.caminho === 'string' &&
      new RegExp(`^pdfs/arquivos/${row.hash}(?:-[a-f0-9]{32})?\\.pdf$`).test(row.caminho)) {
    return path.join(profile, row.caminho);
  }
  if (!Number.isSafeInteger(row.fatura_id) || row.fatura_id < 1) throw Error('Identificação de fatura inválida.');
  return path.join(profile, 'pdfs', `${row.fatura_id}.pdf`);
}

function assertPdf(bytes, hash) {
  if (bytes.length > maxPdf || bytes.subarray(0, 5).toString() !== '%PDF-' || digest(bytes) !== hash) {
    throw Error('Um PDF do backup não corresponde ao documento original.');
  }
}

function installPdf(profile, bytes, hash) {
  assertPdf(bytes, hash);
  const destination = path.join(profile, pdfLocation(hash));
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  if (fs.existsSync(destination)) {
    if (fs.statSync(destination).size !== bytes.length || !fs.readFileSync(destination).equals(bytes)) {
      throw Error('Um PDF local com a mesma identificação está danificado.');
    }
    return null;
  }
  const temporary = `${destination}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, bytes, { flag: 'wx' });
    fs.renameSync(temporary, destination);
  } finally {
    try { fs.unlinkSync(temporary); } catch { /* O arquivo temporário já pode ter sido movido. */ }
  }
  return destination;
}

module.exports = { maxPdf, validHash, digest, pdfLocation, pdfPath, assertPdf, installPdf };
