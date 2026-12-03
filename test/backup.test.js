const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const db = require('../src/db');
const { createBackup, restoreBackup, withTemporary } = require('../src/backup');
const { digest, pdfPath } = require('../src/documents');

test('transfere banco e PDF legado entre perfis, valida a senha e guarda o banco substituído', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'minhafatura-backup-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const origin = path.join(root, 'origem');
  const target = path.join(root, 'destino');
  const archive = path.join(root, 'backup.mfb');
  const pdf = Buffer.from('%PDF-1.4\nDocumento de teste\n%%EOF');
  const passphrase = 'senha de backup de teste';
  await db.open(origin);
  db.run('INSERT INTO usuarios(nome,login,senha_hash) VALUES (?,?,?)', ['Origem', 'origem', `salt:${'a'.repeat(128)}`]);
  db.run('INSERT INTO faturas(id,periodo) VALUES (?,?)', [7, '12/2026']);
  db.run('INSERT INTO categorias(nome) VALUES (?)', ['Educação']);
  db.run('INSERT INTO fatura_arquivos(fatura_id,nome,caminho,hash) VALUES (?,?,?,?)',
    [7, 'teste.pdf', 'Z:\\perfil-antigo\\pdfs\\7.pdf', digest(pdf)]);
  fs.mkdirSync(path.join(origin, 'pdfs'));
  fs.writeFileSync(path.join(origin, 'pdfs', '7.pdf'), pdf);
  const output = await createBackup(origin, archive, passphrase);
  assert.equal(output.pdfs, 1);
  assert.equal(fs.statSync(archive).size, output.size);
  assert.equal(fs.readFileSync(archive).includes(pdf), false);

  await db.open(target);
  db.run('INSERT INTO usuarios(nome,login,senha_hash) VALUES (?,?,?)', ['Destino', 'destino', `salt:${'b'.repeat(128)}`]);
  const original = fs.readFileSync(path.join(target, 'minhafatura.sqlite'));
  const restore = (backup, secret, checkSession = () => {}) => withTemporary(target,
    staging => restoreBackup(target, backup, staging, secret, checkSession));
  await assert.rejects(restore(archive, 'senha de teste errada'), /senha.*incorreta|danificado/i);
  const tampered = path.join(root, 'corrompido.mfb');
  const bytes = fs.readFileSync(archive);
  bytes[50] ^= 1;
  fs.writeFileSync(tampered, bytes);
  await assert.rejects(restore(tampered, passphrase), /senha.*incorreta|danificado/i);
  await assert.rejects(restore(archive, passphrase, () => { throw Error('sessão alterada'); }), /sessão alterada/);
  assert.deepEqual(fs.readFileSync(path.join(target, 'minhafatura.sqlite')), original);
  assert.equal(fs.existsSync(path.join(target, 'pdfs')), false);

  const result = await restore(archive, passphrase);
  assert.deepEqual(fs.readFileSync(path.join(target, 'recuperacao', result.recovery)), original);
  assert.equal(db.get('SELECT login FROM usuarios').login, 'origem');
  assert.equal(db.get('SELECT nome FROM categorias WHERE nome=?', ['Educação']).nome, 'Educação');
  const firstPdf = pdfPath(target, db.get('SELECT * FROM fatura_arquivos'));
  assert.deepEqual(fs.readFileSync(firstPdf), pdf);
  fs.writeFileSync(firstPdf, 'arquivo local danificado');
  await restore(archive, passphrase);
  const repaired = pdfPath(target, db.get('SELECT * FROM fatura_arquivos'));
  assert.notEqual(repaired, firstPdf);
  assert.deepEqual(fs.readFileSync(repaired), pdf);
  assert(!fs.readdirSync(target).some(name => name.startsWith('drive-temporario-')));
});
