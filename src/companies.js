const db = require('./db');
const { normalize } = require('./memory');

function original(entry) {
  const match = entry.texto_origem?.trim().match(/^\d{2}[\/.-]\d{2}(?:[\/.-]\d{2,4})?\s+(.+?)\s+-?\s*(?:R\$\s*)?[\d.]+,\d{2}\s*$/);
  return match?.[1].trim() ?? entry.estabelecimento;
}

function key(description) {
  return normalize(description.trim());
}

function installmentKey(description) {
  return key(description.replace(/\s+(?:[-–—]\s*)?parcela\s+\d{1,2}\s*\/\s*\d{1,2}\s*$/iu, ''));
}

function companyAliases() {
  const rows = db.all(`SELECT d.chave,d.descricao,e.id,e.nome,c.id categoria_id,c.nome categoria
    FROM empresas_descricoes d JOIN empresas e ON e.id=d.empresa_id
    LEFT JOIN empresa_categorias ec ON ec.empresa_id=e.id LEFT JOIN categorias c ON c.id=ec.categoria_id`);
  const aliases = new Map(rows.map(row => [row.chave, row]));
  const installments = new Map();
  for (const row of rows) {
    const group = installmentKey(row.descricao);
    if (!installments.has(group)) installments.set(group, row);
    else if (installments.get(group)?.id !== row.id) installments.set(group, null);
  }
  const unlinked = new Set(db.all('SELECT chave FROM empresas_descricoes_desvinculadas').map(row => row.chave));
  return { aliases, installments, unlinked };
}

function matchAlias(description, { aliases, installments, unlinked }) {
  const normalized = key(description);
  if (unlinked.has(normalized)) return null;
  return aliases.get(normalized) ?? installments.get(installmentKey(description));
}

function annotate(entries) {
  const aliases = companyAliases();
  for (const entry of entries) {
    const description = original(entry);
    const company = matchAlias(description, aliases);
    entry.descricao_pdf = entry.texto_origem ? description : null;
    entry.empresa_id = company?.id ?? null;
    entry.empresa_nome = company?.nome ?? null;
    entry.empresa_categoria = company?.categoria ?? null;
    entry.empresa_categoria_id = company?.categoria_id ?? null;
  }
  return entries;
}

function findOrCreate(name) {
  const known = db.get('SELECT id FROM empresas WHERE chave=?', [key(name)]);
  return known?.id ?? save({ nome: name });
}

function list() {
  const aliases = db.all('SELECT * FROM empresas_descricoes ORDER BY descricao COLLATE NOCASE');
  return db.all(`SELECT e.id,e.nome,c.id categoria_id,c.nome categoria FROM empresas e
    LEFT JOIN empresa_categorias ec ON ec.empresa_id=e.id LEFT JOIN categorias c ON c.id=ec.categoria_id
    ORDER BY e.nome COLLATE NOCASE`)
    .map(company => ({ ...company, descricoes: aliases.filter(item => item.empresa_id === company.id) }));
}

function categories() {
  return db.all('SELECT id,nome FROM categorias').sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

function saveCategory(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ').normalize('NFC') : '';
  const key = normalize(name);
  if (!key || name.length > 80) throw Error('Informe um nome de categoria com até 80 caracteres.');
  if (key === normalize('Sem categoria')) throw Error('Escolha outro nome. “Sem categoria” identifica lançamentos ainda sem classificação.');
  if (categories().some(category => normalize(category.nome) === key)) throw Error('Já existe uma categoria com esse nome.');
  const id = db.run('INSERT INTO categorias(nome) VALUES (?)', [name]);
  return { id, nome: name };
}

function categorize(companyId, categoryId) {
  if (categoryId != null && (!Number.isSafeInteger(categoryId) || !db.get('SELECT id FROM categorias WHERE id=?', [categoryId]))) {
    throw Error('Selecione uma categoria da lista.');
  }
  const previous = db.get('SELECT categoria_id FROM empresa_categorias WHERE empresa_id=?', [companyId])?.categoria_id ?? null;
  if (previous === categoryId) return previous;
  if (categoryId == null) db.run('DELETE FROM empresa_categorias WHERE empresa_id=?', [companyId]);
  else db.run('INSERT OR REPLACE INTO empresa_categorias VALUES (?,?)', [companyId, categoryId]);
  return previous;
}

function save(input) {
  const name = typeof input.nome === 'string' ? input.nome.trim() : '';
  if (!normalize(name) || name.length > 160) throw Error('Informe o nome da empresa, com até 160 caracteres.');
  const existing = db.get('SELECT id FROM empresas WHERE chave=?', [normalize(name)]);
  if (existing && existing.id !== input.id) throw Error('Já existe uma empresa com esse nome. Selecione a empresa cadastrada.');
  if (!input.id) return db.run('INSERT INTO empresas(nome,chave) VALUES (?,?)', [name, normalize(name)]);
  if (!db.get('SELECT id FROM empresas WHERE id=?', [input.id])) throw Error('Empresa não encontrada.');
  db.run('UPDATE empresas SET nome=?,chave=? WHERE id=?', [name, normalize(name), input.id]);
  return input.id;
}

function link(description, companyId) {
  const normalized = key(description);
  if (!normalized || description.length > 500) throw Error('Informe a descrição como aparece na fatura.');
  if (!db.get('SELECT id FROM empresas WHERE id=?', [companyId])) throw Error('Empresa não encontrada.');
  const previous = db.get('SELECT * FROM empresas_descricoes WHERE chave=?', [normalized]);
  db.run('INSERT OR REPLACE INTO empresas_descricoes (chave,descricao,empresa_id) VALUES (?,?,?)',
    [normalized, description.trim(), companyId]);
  db.run('DELETE FROM empresas_descricoes_desvinculadas WHERE chave=?', [normalized]);
  return previous;
}

function unlink(description, companyId) {
  const normalized = key(description);
  if (!normalized) throw Error('Informe a descrição da fatura.');
  const previous = matchAlias(description, companyAliases());
  if (!previous) return null;
  if (previous.id !== companyId) throw Error('O vínculo mudou. Abra os dados da empresa novamente para conferir.');
  db.run('DELETE FROM empresas_descricoes WHERE chave=?', [normalized]);
  // A mesma descrição pode ser reconhecida por outra parcela mesmo sem um vínculo próprio.
  db.run('INSERT INTO empresas_descricoes_desvinculadas (chave) VALUES (?)', [normalized]);
  return { descricao: description.trim(), empresa_id: previous.id, empresa_nome: previous.nome };
}

module.exports = { original, annotate, list, categories, saveCategory, categorize, save, findOrCreate, link, unlink };
