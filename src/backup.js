const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { promisify } = require('node:util');
const db = require('./db');
const { maxPdf, pdfPath, pdfLocation, validHash, assertPdf } = require('./documents');

const magic = Buffer.from('MFBACK01');
const headerSize = magic.length + 16 + 12;
const tagSize = 16;
const maxManifest = 8 * 1024 * 1024;
const maxDatabase = 128 * 1024 * 1024;
const maxArchive = 2 * 1024 * 1024 * 1024;
const scrypt = promisify(crypto.scrypt);

function checkPassphrase(value) {
  if (typeof value !== 'string' || [...value].length < 12 || Buffer.byteLength(value) > 1024) {
    throw Error('Use uma senha de backup com pelo menos 12 caracteres.');
  }
}

async function keyFor(passphrase, header) {
  return scrypt(passphrase, header.subarray(magic.length, magic.length + 16), 32,
    { N: 65536, r: 8, p: 1, maxmem: 96 * 1024 * 1024 });
}

async function withTemporary(profile, callback) {
  const folder = await fs.promises.mkdtemp(path.join(profile, 'drive-temporario-'));
  try {
    return await callback(folder);
  } finally {
    await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 80 }).catch(() => {});
  }
}

async function createBackup(profile, target, passphrase) {
  checkPassphrase(passphrase);
  const snapshot = db.snapshot();
  if (snapshot.length > maxDatabase) throw Error('O banco excede o limite de 128 MB para backup.');
  const sources = new Map();
  const rows = db.all('SELECT fatura_id, caminho, hash FROM fatura_arquivos ORDER BY id');
  for (const row of rows) {
    const source = pdfPath(profile, row);
    if (!validHash(row.hash)) throw Error(`O PDF da fatura #${row.fatura_id} tem uma identificação inválida.`);
    const stat = fs.statSync(source, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size < 5 || stat.size > maxPdf) throw Error(`PDF indisponível na fatura #${row.fatura_id}.`);
    if (!sources.has(row.hash)) sources.set(row.hash, { source, size: stat.size, hash: row.hash });
  }
  const manifest = Buffer.from(JSON.stringify({ database: snapshot.length,
    pdfs: [...sources.values()].map(({ hash, size }) => ({ hash, size })) }));
  const total = headerSize + tagSize + 4 + manifest.length + snapshot.length +
    [...sources.values()].reduce((sum, item) => sum + item.size, 0);
  if (manifest.length > maxManifest || total > maxArchive) throw Error('O backup excede o limite de 2 GB.');

  const header = Buffer.concat([magic, crypto.randomBytes(16), crypto.randomBytes(12)]);
  const cipher = crypto.createCipheriv('aes-256-gcm', await keyFor(passphrase, header), header.subarray(-12));
  cipher.setAAD(header);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(manifest.length);
  async function* encrypted() {
    yield header;
    yield cipher.update(length);
    yield cipher.update(manifest);
    yield cipher.update(snapshot);
    for (const { source, size, hash } of sources.values()) {
      const bytes = await fs.promises.readFile(source);
      if (bytes.length !== size) throw Error('Um PDF foi alterado durante a preparação do backup.');
      assertPdf(bytes, hash);
      yield cipher.update(bytes);
    }
    yield cipher.final();
    yield cipher.getAuthTag();
  }
  await pipeline(Readable.from(encrypted()), fs.createWriteStream(target, { flags: 'wx' }));
  return { size: total, pdfs: sources.size };
}

async function readExact(file, size, position) {
  const output = Buffer.allocUnsafe(size);
  let filled = 0;
  while (filled < size) {
    const { bytesRead } = await file.read(output, filled, size - filled, position + filled);
    if (bytesRead === 0) throw Error('O arquivo de backup está incompleto.');
    filled += bytesRead;
  }
  return output;
}

async function decryptBackup(source, plain, passphrase) {
  const file = await fs.promises.open(source, 'r');
  try {
    const { size } = await file.stat();
    if (size < headerSize + tagSize + 4 || size > maxArchive) throw Error('O arquivo tem um tamanho de backup inválido.');
    const header = await readExact(file, headerSize, 0);
    if (!header.subarray(0, magic.length).equals(magic)) throw Error('Formato de backup incompatível com esta versão.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', await keyFor(passphrase, header), header.subarray(-12));
    decipher.setAAD(header);
    decipher.setAuthTag(await readExact(file, tagSize, size - tagSize));
    await pipeline(fs.createReadStream(source, { start: headerSize, end: size - tagSize - 1 }), decipher,
      fs.createWriteStream(plain, { flags: 'wx' })).catch(error => {
      if (!error.code) throw Error('Senha do backup incorreta ou arquivo danificado.');
      throw error;
    });
  } finally {
    await file.close();
  }
}

async function readContents(plain, staging) {
  const file = await fs.promises.open(plain, 'r');
  try {
    const size = (await file.stat()).size;
    const length = (await readExact(file, 4, 0)).readUInt32BE(0);
    if (!length || length > maxManifest || 4 + length > size) throw Error('O índice do backup está inválido.');
    let manifest;
    try { manifest = JSON.parse(await readExact(file, length, 4)); }
    catch { throw Error('O índice do backup está inválido.'); }
    const { database, pdfs } = manifest ?? {};
    const validSize = (value, max) => Number.isSafeInteger(value) && value > 0 && value <= max;
    if (!validSize(database, maxDatabase) || !Array.isArray(pdfs) || pdfs.some(item =>
      !validHash(item?.hash) || !validSize(item.size, maxPdf)) || new Set(pdfs.map(item => item.hash)).size !== pdfs.length) {
      throw Error('O índice do backup está inválido.');
    }
    let position = 4 + length;
    if (position + database + pdfs.reduce((sum, pdf) => sum + pdf.size, 0) !== size) {
      throw Error('O conteúdo do backup está incompleto.');
    }
    const sqlite = await readExact(file, database, position);
    position += database;
    const files = new Map();
    for (const { hash, size: length } of pdfs) {
      const bytes = await readExact(file, length, position);
      position += length;
      assertPdf(bytes, hash);
      const source = path.join(staging, `${hash}.pdf`);
      await fs.promises.writeFile(source, bytes, { flag: 'wx' });
      files.set(hash, source);
    }
    return { sqlite, files };
  } finally {
    await file.close();
  }
}

async function restoreBackup(profile, archive, staging, passphrase, assertSession) {
  checkPassphrase(passphrase);
  const plain = path.join(staging, 'conteudo.tmp');
  await decryptBackup(archive, plain, passphrase);
  const { sqlite, files } = await readContents(plain, staging);
  await fs.promises.unlink(plain);
  const locations = new Map();
  const moves = [];
  for (const [hash, source] of files) {
    let location = pdfLocation(hash);
    let destination = path.join(profile, location);
    if (fs.existsSync(destination)) {
      const matchingSize = fs.statSync(destination).size === fs.statSync(source).size;
      if (matchingSize && fs.readFileSync(destination).equals(fs.readFileSync(source))) {
        locations.set(hash, location);
        continue;
      }
      // Keep the old file available to the recovery database.
      location = location.replace(/\.pdf$/, `-${crypto.randomUUID().replaceAll('-', '')}.pdf`);
      destination = path.join(profile, location);
    }
    locations.set(hash, location);
    moves.push({ source, destination });
  }
  const incoming = db.prepareRestore(sqlite, locations);
  const installed = [];
  try {
    assertSession();
    for (const { source, destination } of moves) {
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.renameSync(source, destination);
      installed.push(destination);
    }
    return { recovery: db.commitRestore(incoming), pdfs: files.size };
  } catch (error) {
    incoming.close();
    for (const filename of installed) {
      try { fs.unlinkSync(filename); } catch { /* Arquivo sem referência no banco antigo. */ }
    }
    throw error;
  }
}

module.exports = { maxArchive, checkPassphrase, withTemporary, createBackup, restoreBackup };
