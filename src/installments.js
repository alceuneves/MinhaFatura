const db = require('./db');
const { original } = require('./companies');
const { normalize, allocate, proportions } = require('./memory');

function installment(invoice, entry) {
  const number = (entry.parcela || '').trim().match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
  const date = (entry.data || '').trim().match(/^(\d{2})\/(\d{2})(?:\/(\d{4}))?$/);
  const period = (invoice.periodo || '').trim().match(/^(0[1-9]|1[0-2])\/(\d{4})$/);
  if (!number || !date || !period || entry.excluido || entry.tipo !== 'compra' || entry.valor_centavos <= 0 ||
      !entry.cartao_ativo || entry.cartao_banco_id !== invoice.banco_id) return null;

  const [, step, count] = number.map(Number);
  const [, day, month, year] = date.map(Number);
  if (step < 1 || step > count || month < 1 || month > 12 ||
      day < 1 || day > new Date(Date.UTC(year || 2000, month, 0)).getUTCDate()) return null;

  const description = original(entry);
  const suffix = description.match(/\s+(?:[-–—]\s*)?(?:parcela\s+)?(\d{1,2})\s*\/\s*(\d{1,2})\s*$/iu);
  const name = normalize(suffix && Number(suffix[1]) === step && Number(suffix[2]) === count
    ? description.slice(0, suffix.index) : description);
  if (!name) return null;
  const initialMonth = Number(period[2]) * 12 + Number(period[1]) - step;
  return {
    key: JSON.stringify([invoice.banco_id, entry.cartao_id, entry.cartao_final, initialMonth, day, month, name, count]),
    step, count, year: year || null, value: entry.valor_centavos,
  };
}

function matches(left, right) {
  return right && left.key === right.key && (!left.year || !right.year || left.year === right.year) &&
    Math.abs(left.value - right.value) <= 1;
}

function signature(detail, shares) {
  if (!shares.length || shares.some(share => share.valor_centavos <= 0) ||
      shares.reduce((total, share) => total + share.valor_centavos, 0) !== detail.value) return null;
  return JSON.stringify([detail, proportions(shares)]);
}

function describe(invoice, entries) {
  const authorized = new Map(db.all(`SELECT a.* FROM autorizacoes_parcelas a
    JOIN lancamentos l ON l.id=a.lancamento_id WHERE l.fatura_id=?`, [invoice.id])
    .map(row => [row.lancamento_id, row.assinatura]));
  const details = entries.map(entry => installment(invoice, entry));
  const groups = new Map();
  for (const detail of details) {
    if (!detail) continue;
    if (!groups.has(detail.key)) groups.set(detail.key, []);
    groups.get(detail.key).push(detail);
  }
  return entries.map((entry, index) => {
    const detail = details[index];
    const unique = detail && groups.get(detail.key).filter(other => matches(detail, other)).length === 1;
    const current = invoice.status === 'fechada' && unique && detail.step < detail.count
      ? signature(detail, entry.distribuicoes) : null;
    return { entry, detail, unique, current, authorized: authorized.get(entry.id) ?? null };
  });
}

function annotate(invoice, entries) {
  for (const { entry, current, authorized } of describe(invoice, entries)) {
    entry.repeticao_parcelas_disponivel = current !== null;
    entry.repeticao_parcelas_autorizada = Boolean(current && current === authorized);
    entry.repeticao_parcelas_registrada = authorized !== null;
  }
}

function authorize(invoice, entries, entryId, enable) {
  const row = describe(invoice, entries).find(item => item.entry.id === entryId);
  if (!row) throw Error('Lançamento não encontrado.');
  if (!enable) {
    db.run('DELETE FROM autorizacoes_parcelas WHERE lancamento_id=?', [entryId]);
    return;
  }
  if (!row.current) throw Error('Escolha uma parcela identificada, com cartão e divisão completa, em uma fatura fechada.');
  db.run('INSERT OR REPLACE INTO autorizacoes_parcelas VALUES (?,?)', [entryId, row.current]);
}

function repeat(invoice, entries, loadEntries, apply) {
  const targets = describe(invoice, entries).filter(row => row.unique && row.detail.step > 1 && !row.entry.distribuicoes.length);
  if (!targets.length) return;
  const sources = db.all(`SELECT DISTINCT f.* FROM faturas f JOIN lancamentos l ON l.fatura_id=f.id
    JOIN autorizacoes_parcelas a ON a.lancamento_id=l.id WHERE f.banco_id=? AND f.status='fechada'`, [invoice.banco_id])
    .flatMap(source => describe(source, loadEntries(source.id))
      .filter(row => row.current && row.authorized === row.current));
  if (!sources.length) return;

  const active = new Set(db.all('SELECT id FROM pessoas WHERE ativo=1').map(person => person.id));
  for (const target of targets) {
    const candidates = sources.filter(source =>
      source.detail.step < target.detail.step && matches(target.detail, source.detail));
    if (!candidates.length) continue;
    const newest = Math.max(...candidates.map(row => row.detail.step));
    const latest = candidates.filter(row => row.detail.step === newest);
    if (latest.length !== 1) continue;
    const source = latest[0].entry;
    if (source.distribuicoes.some(share => !active.has(share.pessoa_id))) continue;
    apply(target.entry, allocate(target.detail.value, proportions(source.distribuicoes)), source);
  }
}

module.exports = { annotate, authorize, repeat };
