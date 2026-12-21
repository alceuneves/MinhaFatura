const { createHash } = require('crypto');
const db = require('./db');

const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function merchant(entry) {
  const name = entry.estabelecimento.trim();
  const installment = entry.parcela?.trim();
  return normalize(installment && name.endsWith(' ' + installment) ? name.slice(0, -installment.length) : name);
}

function proportions(shares) {
  const values = shares.map(share => Math.abs(share.valor_centavos));
  const gcd = (a, b) => b ? gcd(b, a % b) : a;
  const divisor = values.reduce(gcd);
  return shares.map((share, index) => ({ pessoa_id: share.pessoa_id, peso: values[index] / divisor }))
    .sort((a, b) => a.pessoa_id - b.pessoa_id);
}

function allocate(value, pattern) {
  const amount = BigInt(Math.abs(value));
  const weight = pattern.reduce((sum, part) => sum + BigInt(part.peso), 0n);
  const quotas = pattern.map(part => {
    const numerator = amount * BigInt(part.peso);
    return { ...part, cents: numerator / weight, remainder: numerator % weight };
  });
  const units = Number(amount - quotas.reduce((sum, part) => sum + part.cents, 0n));
  quotas.sort((a, b) => a.remainder === b.remainder ? a.pessoa_id - b.pessoa_id : a.remainder > b.remainder ? -1 : 1);
  for (let index = 0; index < units; index++) quotas[index].cents++;
  return quotas.map(part => ({ pessoa_id: part.pessoa_id, valor_centavos: Number(part.cents) * Math.sign(value) }))
    .filter(part => part.valor_centavos !== 0).sort((a, b) => a.pessoa_id - b.pessoa_id);
}

function log(id, invoiceId, action, details) {
  db.run('INSERT INTO historico_regras (regra_id,fatura_id,acao,detalhes) VALUES (?,?,?,?)',
    [id, invoiceId, action, JSON.stringify(details)]);
}

function addRule(entry, bank, pattern, origin, learnedKey = null) {
  const mode = pattern.length === 1 ? 'integral' : pattern.every(part => part.peso === pattern[0].peso) ? 'igualitaria' : 'proporcional';
  const id = db.run('INSERT INTO regras_distribuicao (estabelecimento_normalizado,cartao_id,modalidade) VALUES (?,?,?)',
    [merchant(entry), entry.cartao_id, mode]);
  db.run('INSERT INTO padroes_distribuicao (regra_id,banco_id,tipo,nome_original,proporcoes,chave_aprendida,origem) VALUES (?,?,?,?,?,?,?)',
    [id, bank, entry.tipo, entry.estabelecimento, JSON.stringify(pattern), learnedKey, origin]);
  return id;
}

function learn(invoice, entries, closureId) {
  for (const entry of entries) {
    const key = merchant(entry);
    if (entry.excluido || !entry.distribuicoes.length || !key) continue;
    const pattern = acceptedPattern(entry) || proportions(entry.distribuicoes);
    const learnedKey = JSON.stringify([invoice.banco_id, entry.cartao_id, entry.tipo, key, pattern]);
    const existing = db.get('SELECT regra_id FROM padroes_distribuicao WHERE chave_aprendida=?', [learnedKey]);
    const id = existing?.regra_id ?? addRule(entry, invoice.banco_id, pattern, 'aprendida', learnedKey);
    db.run('INSERT INTO fontes_distribuicao VALUES (?,?,?,?)', [closureId, entry.id, id, JSON.stringify(entry.distribuicoes)]);
  }
}

const ruleQuery = `SELECT r.*, p.*, b.nome banco, c.nome cartao, c.final cartao_final
  FROM regras_distribuicao r JOIN padroes_distribuicao p ON p.regra_id=r.id
  LEFT JOIN bancos b ON b.id=p.banco_id LEFT JOIN cartoes c ON c.id=r.cartao_id`;
const latestClosure = '(SELECT MAX(id) FROM historico_fechamento WHERE fatura_id=f.id)';

function eligibleRules(bank) {
  const rules = db.all(ruleQuery + ' WHERE p.banco_id IS ? AND r.ativo=1 AND p.excluida=0', [bank]);
  const evidence = db.all(`SELECT s.regra_id, COUNT(DISTINCT h.fatura_id) quantidade
    FROM fontes_distribuicao s JOIN historico_fechamento h ON h.id=s.fechamento_id
    JOIN faturas f ON f.id=h.fatura_id
    WHERE f.banco_id IS ? AND f.status='fechada' AND h.id=` + latestClosure + ' GROUP BY s.regra_id', [bank]);
  const counts = new Map(evidence.map(row => [row.regra_id, row.quantidade]));
  return rules.filter(rule => rule.origem === 'permanente' || counts.has(rule.id))
    .map(rule => ({ ...rule, quantidade: counts.get(rule.id) || 0, proporcoes: JSON.parse(rule.proporcoes) }));
}

function similar(left, right) {
  const [a, b] = [left.replace(/ /g, ''), right.replace(/ /g, '')].sort((x, y) => x.length - y.length);
  return a.length >= 10 && b.startsWith(a) && a.length / b.length >= 0.65 && !/\d/.test(b.slice(a.length));
}

const context = entry => JSON.stringify([merchant(entry), entry.cartao_id, entry.tipo, entry.valor_centavos]);

function acceptedPattern(entry) {
  const lastSplit = db.get(`SELECT acao FROM historico_alteracoes WHERE lancamento_id=?
    AND acao IN ('distribuicao','sugestao_aceita') ORDER BY id DESC LIMIT 1`, [entry.id]);
  if (lastSplit?.acao !== 'sugestao_aceita') return null;
  const accepted = db.get(`SELECT d.contexto,d.detalhes FROM decisoes_sugestao d
    JOIN sugestoes_distribuicao s ON s.id=d.sugestao_id
    WHERE s.lancamento_id=? AND s.status='aceita' ORDER BY s.id DESC LIMIT 1`, [entry.id]);
  if (!accepted || accepted.contexto !== context(entry)) return null;
  const { proporcoes } = JSON.parse(accepted.detalhes);
  const pattern = proporcoes.map(({ pessoa_id, peso }) => ({ pessoa_id, peso }));
  const shares = allocate(entry.valor_centavos, pattern);
  return shares.length === entry.distribuicoes.length && shares.every((part, index) =>
    part.pessoa_id === entry.distribuicoes[index].pessoa_id &&
    part.valor_centavos === entry.distribuicoes[index].valor_centavos) ? pattern : null;
}

function suggestions(invoice, entries) {
  if (invoice.status !== 'rascunho') return {};
  const rules = eligibleRules(invoice.banco_id);
  const people = new Map(db.all('SELECT id,nome FROM pessoas WHERE ativo=1').map(person => [person.id, person.nome]));
  const decisions = db.all(`SELECT s.lancamento_id,s.regra_id,d.contexto FROM sugestoes_distribuicao s
    JOIN decisoes_sugestao d ON d.sugestao_id=s.id JOIN lancamentos l ON l.id=s.lancamento_id
    WHERE l.fatura_id=? AND s.status='rejeitada'`, [invoice.id]);
  const dismissed = new Set(decisions.map(row => JSON.stringify([row.lancamento_id, row.regra_id, row.contexto])));
  const result = {};
  for (const entry of entries) {
    if (entry.excluido || entry.distribuicoes.length || !entry.valor_centavos) continue;
    const name = merchant(entry);
    const candidates = [];
    for (const rule of rules) {
      if (rule.tipo !== entry.tipo || (rule.cartao_id != null && entry.cartao_id != null && rule.cartao_id !== entry.cartao_id)) continue;
      const exact = name === rule.estabelecimento_normalizado;
      if (!exact && !similar(name, rule.estabelecimento_normalizado)) continue;
      if (dismissed.has(JSON.stringify([entry.id, rule.id, context(entry)]))) continue;
      if (rule.proporcoes.some(part => !people.has(part.pessoa_id))) continue;
      const sameCard = entry.cartao_id != null && entry.cartao_id === rule.cartao_id;
      let confidence = 'Baixa';
      if (exact || rule.quantidade >= 2) confidence = 'Média';
      if (exact && sameCard && rule.quantidade >= 2) confidence = 'Alta';
      const shares = allocate(entry.valor_centavos, rule.proporcoes);
      const token = createHash('sha256').update(JSON.stringify([rule.id, context(entry), shares, rule.quantidade])).digest('hex');
      candidates.push({
        id: rule.id, token, confianca: confidence, quantidade: rule.quantidade,
        origem: rule.origem, estabelecimento: rule.nome_original, cartao: rule.cartao,
        proporcoes: rule.proporcoes.map(part => ({ ...part, nome: people.get(part.pessoa_id) })),
        justificativa: (exact ? 'Mesmo estabelecimento' : 'Descrição semelhante') + (sameCard ? ' e mesmo cartão.' : ' no mesmo banco.'),
        distribuicoes: shares.map(share => ({ ...share, nome: people.get(share.pessoa_id) })),
        rank: (exact ? 100 : 0) + (sameCard ? 50 : 0) + (rule.origem === 'permanente' ? 20 : 0) + Math.min(rule.quantidade, 19),
      });
    }
    if (candidates.length) result[entry.id] = candidates.sort((a, b) => b.rank - a.rank || b.id - a.id).slice(0, 3);
  }
  return result;
}

function record(entry, suggestion, userId, action) {
  const id = db.run('INSERT INTO sugestoes_distribuicao (lancamento_id,regra_id,status) VALUES (?,?,?)',
    [entry.id, suggestion.id, action]);
  db.run('INSERT INTO decisoes_sugestao VALUES (?,?,?,?)', [id, userId, context(entry), JSON.stringify(suggestion)]);
  log(suggestion.id, entry.fatura_id, action, { usuario_id: userId, lancamento_id: entry.id, sugestao: suggestion });
}

function list() {
  const people = new Map(db.all('SELECT id,nome FROM pessoas').map(person => [person.id, person.nome]));
  return db.all(ruleQuery + ' ORDER BY p.nome_original, r.id').map(rule => {
    const sources = db.all(`SELECT h.id fechamento_id,h.fatura_id,f.periodo,h.criado_em,s.lancamento_id,
      f.status='fechada' AND h.id=` + latestClosure + ` vigente
      FROM fontes_distribuicao s JOIN historico_fechamento h ON h.id=s.fechamento_id
      JOIN faturas f ON f.id=h.fatura_id WHERE s.regra_id=? ORDER BY h.id DESC`, [rule.id]);
    return { ...rule, proporcoes: JSON.parse(rule.proporcoes).map(part => ({ ...part, nome: people.get(part.pessoa_id) })),
      fontes: sources,
      quantidade: new Set(sources.filter(source => source.vigente).map(source => source.fatura_id)).size,
      historico: db.all('SELECT * FROM historico_regras WHERE regra_id=? ORDER BY id DESC', [rule.id]) };
  });
}

function setStatus(id, action, userId, invoiceId = null) {
  const current = db.get(ruleQuery + ' WHERE r.id=? AND p.excluida=0', [id]);
  if (!current) throw Error('Regra indisponível.');
  db.run('UPDATE regras_distribuicao SET ativo=? WHERE id=?', [action === 'reativada' ? 1 : 0, id]);
  if (action === 'excluida') db.run('UPDATE padroes_distribuicao SET excluida=1 WHERE regra_id=?', [id]);
  log(id, invoiceId, action, { usuario_id: userId });
}

function makePermanent(invoice, entry, userId) {
  if (invoice.status !== 'fechada' || entry.excluido || !entry.distribuicoes.length || !merchant(entry)) {
    throw Error('Escolha um lançamento distribuído de uma fatura fechada.');
  }
  const id = addRule(entry, invoice.banco_id, proportions(entry.distribuicoes), 'permanente');
  log(id, invoice.id, 'criada', { usuario_id: userId, lancamento_id: entry.id });
}

function editRule(id, shares, userId) {
  const rule = db.get(ruleQuery + ' WHERE r.id=? AND p.excluida=0', [id]);
  if (!rule) throw Error('Regra indisponível.');
  if (!Array.isArray(shares) || !shares.length || new Set(shares.map(share => share.pessoa_id)).size !== shares.length ||
      shares.some(share => !Number.isInteger(share.valor_centavos) || share.valor_centavos < 1 ||
        !db.get('SELECT id FROM pessoas WHERE id=? AND ativo=1', [share.pessoa_id])) ||
      shares.reduce((sum, share) => sum + share.valor_centavos, 0) !== 10000) {
    throw Error('Selecione pessoas ativas e informe percentuais que somem 100%.');
  }
  const entry = { estabelecimento: rule.estabelecimento_normalizado, cartao_id: rule.cartao_id, tipo: rule.tipo };
  const replacement = addRule(entry, rule.banco_id, proportions(shares), 'permanente');
  db.run('UPDATE padroes_distribuicao SET nome_original=? WHERE regra_id=?', [rule.nome_original, replacement]);
  setStatus(id, 'substituida', userId);
  log(replacement, null, 'criada_por_edicao', { usuario_id: userId, regra_anterior: id });
}

module.exports = { normalize, allocate, proportions, learn, suggestions, record, list, setStatus, makePermanent, editRule };
