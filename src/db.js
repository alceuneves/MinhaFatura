const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const { randomUUID } = require('node:crypto');
const { validHash } = require('./documents');

let db, file, SQL;
let inTransaction = false;
async function open(directory) {
  fs.mkdirSync(directory, { recursive: true });
  file = path.join(directory, 'minhafatura.sqlite');
  SQL = await initSqlJs({ locateFile: name => require.resolve('sql.js/dist/' + name) });
  db = fs.existsSync(file) ? new SQL.Database(fs.readFileSync(file)) : new SQL.Database();
  db.run('PRAGMA foreign_keys=ON');
  db.run(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  save();
}
function save() {
  const tmp = file + '.tmp';
  const data = snapshot();
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function snapshot() {
  const data = Buffer.from(db.export());
  db.run('PRAGMA foreign_keys=ON');
  return data;
}

function schemaObjects(database) {
  return new Map(database.exec(`SELECT type, name, sql FROM sqlite_master
    WHERE sql IS NOT NULL ORDER BY name`)[0].values.map(([type, name, sql]) => [`${type}:${name}`, sql]));
}

function prepareRestore(data, pdfs) {
  const incoming = new SQL.Database(data);
  const expected = new SQL.Database();
  try {
    const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    expected.run(schema);
    const known = schemaObjects(expected);
    for (const [key, definition] of schemaObjects(incoming)) {
      if (known.get(key) !== definition) throw Error('A estrutura do backup não é compatível com esta versão do MinhaFatura.');
    }
    if (incoming.exec('PRAGMA quick_check')[0]?.values[0]?.[0] !== 'ok' || incoming.exec('PRAGMA foreign_key_check').length) {
      throw Error('O banco do backup tem problemas de integridade.');
    }
    const users = incoming.exec('SELECT senha_hash FROM usuarios WHERE ativo=1')[0]?.values ?? [];
    if (!users.some(([hash]) => typeof hash === 'string' && /^.{1,128}:[a-f0-9]{128}$/i.test(hash))) {
      throw Error('O backup não contém um acesso local ativo.');
    }
    incoming.run(schema);
    const attachments = incoming.exec('SELECT DISTINCT hash FROM fatura_arquivos')[0]?.values.flat() ?? [];
    if (attachments.length !== pdfs.size || attachments.some(hash => !validHash(hash) || !pdfs.has(hash))) {
      throw Error('O conjunto de PDFs não corresponde ao banco do backup.');
    }
    for (const hash of attachments) incoming.run('UPDATE fatura_arquivos SET caminho=? WHERE hash=?', [pdfs.get(hash), hash]);
    return incoming;
  } catch (error) {
    incoming.close();
    throw error;
  } finally {
    expected.close();
  }
}

function commitRestore(incoming) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  const data = Buffer.from(incoming.export());
  incoming.run('PRAGMA foreign_keys=ON');
  let recovery = null;
  try {
    if (get('SELECT id FROM usuarios LIMIT 1')) {
      const directory = path.join(path.dirname(file), 'recuperacao');
      fs.mkdirSync(directory, { recursive: true });
      recovery = `antes-de-restaurar-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}.sqlite`;
      fs.copyFileSync(file, path.join(directory, recovery), fs.constants.COPYFILE_EXCL);
    }
    fs.writeFileSync(temporary, data, { flag: 'wx', flush: true });
    fs.renameSync(temporary, file);
  } finally {
    try { fs.unlinkSync(temporary); } catch { /* O arquivo temporário já pode ter sido movido. */ }
  }
  const previous = db;
  db = incoming;
  previous.close();
  return recovery;
}
function all(sql, args = []) {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(args);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}
function get(sql, args = []) { return all(sql, args)[0] || null; }
function run(sql, args = []) {
  if (!inTransaction) return transaction(() => run(sql, args));
  db.run(sql, args);
  return get('SELECT last_insert_rowid() AS id').id;
}
function transaction(fn) {
  if (inTransaction) return fn();
  db.run('BEGIN');
  inTransaction = true;
  try {
    const value = fn();
    db.run('COMMIT');
    try {
      save();
    } catch (error) {
      const previous = new SQL.Database(fs.readFileSync(file));
      db.close();
      db = previous;
      db.run('PRAGMA foreign_keys=ON');
      throw error;
    }
    return value;
  } catch (error) {
    try { db.run('ROLLBACK'); } catch { /* O COMMIT pode já ter sido executado. */ }
    throw error;
  } finally {
    inTransaction = false;
  }
}
module.exports = { open, all, get, run, transaction, snapshot, prepareRestore, commitRestore };
