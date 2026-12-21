const db = require('./db');
const memory = require('./memory');

const types = ['compra', 'estorno', 'credito', 'tarifa', 'juros', 'outro'];
const fields = ['periodo_liquido', 'compras', 'a_pagar', 'saldo_anterior', 'pagamentos_anteriores', 'ajustes_externos'];
const sum = (rows, key = 'valor_centavos') => rows.reduce((total, row) => total + row[key], 0);
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const brl = (cents) => money.format(cents / 100);

const invoiceQuery = `SELECT f.*, b.nome banco, n.nome nome_personalizado,
  (SELECT COUNT(*) FROM lancamentos l WHERE l.fatura_id=f.id AND l.excluido=0) quantidade,
  (SELECT CASE WHEN COUNT(DISTINCT c.id)=1 THEN MAX(c.nome) END
    FROM lancamentos l JOIN cartoes c ON c.id=l.cartao_id WHERE l.fatura_id=f.id AND l.excluido=0) cartao_nome
  FROM faturas f LEFT JOIN bancos b ON b.id=f.banco_id LEFT JOIN fatura_nomes n ON n.fatura_id=f.id`;

function nameInvoice(invoice) {
  const month = value => Number(value?.trim().match(/(?:^|\/)(0[1-9]|1[0-2])\/\d{4}$/)?.[1]);
  const number = month(invoice.periodo) || month(invoice.vencimento);
  const months = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const label = invoice.cartao_nome || invoice.banco;
  const standard = [months[number - 1] || `Fatura #${invoice.id}`, label].filter(Boolean).join(' - ');
  return { ...invoice, nome_padrao: standard, nome_exibicao: invoice.nome_personalizado || standard };
}

function listInvoices() {
  return db.all(invoiceQuery + ' ORDER BY f.id DESC').map(nameInvoice);
}

function getInvoice(id) {
  const invoice = db.get(invoiceQuery + ' WHERE f.id=?', [id]);
  if (!invoice) throw Error('Fatura não encontrada.');
  return nameInvoice(invoice);
}

function rename(id, input, userId) {
  db.transaction(() => {
    const invoice = getInvoice(id);
    const name = typeof input === 'string' ? input.trim() : '';
    if (name.length > 100) throw Error('O nome da fatura pode ter até 100 caracteres.');
    if (name === (invoice.nome_personalizado || '')) return;
    if (name) db.run('INSERT OR REPLACE INTO fatura_nomes VALUES (?,?)', [id, name]);
    else db.run('DELETE FROM fatura_nomes WHERE fatura_id=?', [id]);
    audit(id, null, userId, 'fatura_nome', { nome: invoice.nome_exibicao }, { nome: getInvoice(id).nome_exibicao });
  });
}

function requireDraft(id) {
  const invoice = getInvoice(id);
  if (invoice.status !== 'rascunho') throw Error('Reabra a fatura para fazer alterações.');
  return invoice;
}

function review(id) {
  return db.get('SELECT * FROM conferencia_fatura WHERE fatura_id=?', [id]);
}

function audit(invoiceId, entryId, userId, action, before, after) {
  db.run(`INSERT INTO historico_alteracoes (fatura_id,lancamento_id,usuario_id,acao,antes,depois)
    VALUES (?,?,?,?,?,?)`, [invoiceId, entryId, userId, action, JSON.stringify(before), JSON.stringify(after)]);
}

function saveReview(id, input, userId) {
  return db.transaction(() => {
    requireDraft(id);
    const amounts = fields.map(field => input[field] ?? null);
    if (amounts[0] === null || amounts.some(value => value !== null && (!Number.isSafeInteger(value) || Math.abs(value) > 999999999999))) {
      throw Error('Informe o total líquido do período e use valores válidos nos demais campos.');
    }
    if (input.pagamentos_anteriores < 0) throw Error('Informe os pagamentos anteriores como valor positivo.');
    const notes = typeof input.revisao_pdf === 'string' ? input.revisao_pdf.trim() : '';
    const adjustment = typeof input.justificativa_ajustes === 'string' ? input.justificativa_ajustes.trim() : '';
    if (!notes || input.confirmado !== true) throw Error('Confirme a revisão do documento e descreva como conferiu as páginas e pendências.');
    if (input.ajustes_externos && !adjustment) throw Error('Descreva a origem dos ajustes externos.');
    const before = review(id);
    db.run('INSERT OR REPLACE INTO conferencia_fatura VALUES (?,?,?,?,?,?,?,?,?)', [id, ...amounts, adjustment, notes]);
    audit(id, null, userId, 'conferencia_pdf', before, review(id));
  });
}

function assess(invoice, entries, reference) {
  const active = entries.filter(entry => !entry.excluido);
  const totals = Object.fromEntries(types.map(type => [type, sum(active.filter(entry => entry.tipo === type))]));
  const total = sum(active);
  const allocated = active.reduce((value, entry) => value + sum(entry.distribuicoes), 0);
  const problems = [];
  const issue = (message, target, extra = {}) => { problems.push({ message, target, ...extra }); };
  const pending = new Set();
  const people = new Map();
  if (!active.length) issue('Adicione pelo menos um lançamento ativo.', 'add');
  for (const entry of active) {
    const label = `#${entry.id} ${entry.estabelecimento}`;
    if (!types.includes(entry.tipo)) {
      issue(`${label}: escolha o tipo do lançamento.`, 'edit', { entryId: entry.id });
      pending.add(entry.id);
    }
    const difference = entry.valor_centavos - sum(entry.distribuicoes);
    const invalidSign = entry.distribuicoes.some(share => Math.sign(share.valor_centavos) !== Math.sign(entry.valor_centavos));
    if (difference || invalidSign) {
      issue(invalidSign ? `${label}: use o mesmo sinal do lançamento nas participações.` :
        `${label}: valor do lançamento ${brl(entry.valor_centavos)}, distribuído ${brl(sum(entry.distribuicoes))}.`,
      'split', { entryId: entry.id });
      pending.add(entry.id);
    }
    for (const share of entry.distribuicoes) {
      people.set(share.pessoa_id, (people.get(share.pessoa_id) || 0) + share.valor_centavos);
    }
  }
  const difference = reference ? total - reference.periodo_liquido : null;
  let payableDifference = null;
  if (!reference) {
    if (invoice.pendencia) issue(invoice.pendencia, 'review', { field: 'pdf-notes', label: 'Registrar revisão do PDF' });
    issue('Informe o total líquido do período com base no documento.', 'review', {
      field: 'periodo_liquido', label: 'Informar total líquido',
    });
  } else {
    if (difference) issue(`Os lançamentos ativos somam ${brl(total)} e o total líquido do período é ${brl(reference.periodo_liquido)}. Revise as linhas do PDF e os valores de referência.`,
      'review', { field: 'periodo_liquido', label: 'Conferir total líquido' });
    if (reference.compras != null && totals.compra !== reference.compras) {
      issue(`Os lançamentos classificados como compra somam ${brl(totals.compra)}. Confira a referência de compras de ${brl(reference.compras)} e as classificações.`,
        'review', { field: 'compras', label: 'Conferir total de compras' });
    }
    if (reference.a_pagar != null) {
      const components = [
        ['saldo_anterior', 'Saldo anterior'],
        ['pagamentos_anteriores', 'Pagamentos anteriores'],
        ['ajustes_externos', 'Outros ajustes fora do período'],
      ];
      const missing = components.filter(([key]) => reference[key] == null);
      if (missing.length) {
        for (const [field, label] of missing) {
          issue(`O campo “${label}” está em branco. Informe o valor da fatura ou 0,00 se esse item não constar no PDF.`,
            'review', { field, label: 'Preencher ' + label.toLocaleLowerCase('pt-BR') });
        }
      } else {
        const expected = reference.periodo_liquido + reference.saldo_anterior - reference.pagamentos_anteriores + reference.ajustes_externos;
        payableDifference = expected - reference.a_pagar;
        if (payableDifference) issue(`A composição indica ${brl(expected)} a pagar. Confira o total a pagar informado de ${brl(reference.a_pagar)} e seus componentes.`,
          'review', { field: 'a_pagar', label: 'Conferir total a pagar' });
      }
    }
  }
  return {
    problems,
    indicators: { soma: total, distribuido: allocated, pendentes: pending.size, diferenca: difference, diferenca_a_pagar: payableDifference, tipos: totals },
    people: Object.fromEntries(people),
  };
}

function entriesFor(id) {
  const entries = db.all(`SELECT l.*, c.nome cartao, c.final cartao_final, c.ativo cartao_ativo, c.banco_id cartao_banco_id,
    lp.cartao_final cartao_pdf_final
    FROM lancamentos l LEFT JOIN cartoes c ON c.id=l.cartao_id
    LEFT JOIN lancamento_dados_pdf lp ON lp.lancamento_id=l.id WHERE l.fatura_id=? ORDER BY l.id`, [id]);
  const shares = db.all(`SELECT d.*, p.nome FROM distribuicoes d JOIN pessoas p ON p.id=d.pessoa_id
    JOIN lancamentos l ON l.id=d.lancamento_id WHERE l.fatura_id=? ORDER BY d.pessoa_id`, [id]);
  const byEntry = new Map(entries.map(entry => [entry.id, Object.assign(entry, { distribuicoes: [] })]));
  for (const share of shares) byEntry.get(share.lancamento_id).distribuicoes.push(share);
  return entries;
}

function history(id) {
  return db.all(`SELECT h.*, u.nome usuario FROM historico_fechamento h
    LEFT JOIN usuarios u ON u.id=h.usuario_id WHERE h.fatura_id=? ORDER BY h.id DESC`, [id])
    .map(row => ({ ...row, totais: JSON.parse(row.totais) }));
}

function transition(id, action, userId, reason) {
  return db.transaction(() => {
    const invoice = action === 'fechamento' ? requireDraft(id) : getInvoice(id);
    const entries = entriesFor(id);
    const reference = review(id);
    const result = assess(invoice, entries, reference);
    if (action === 'fechamento' && result.problems.length) throw Error(result.problems.map(problem => problem.message).join('\n'));
    if (action === 'reabertura' && invoice.status !== 'fechada') throw Error('Somente uma fatura fechada pode ser reaberta.');
    const justification = typeof reason === 'string' ? reason.trim() : '';
    if (action === 'reabertura' && !justification) throw Error('Informe o motivo da reabertura.');

    const previous = db.get('SELECT totais FROM historico_fechamento WHERE fatura_id=? ORDER BY id DESC LIMIT 1', [id]);
    const snapshot = { ...result.indicators, referencia: reference, total_original: invoice.total_centavos, pessoas: result.people };
    const totals = { antes: previous ? JSON.parse(previous.totais).depois : snapshot, depois: snapshot };
    const closureId = db.run(`INSERT INTO historico_fechamento (fatura_id,usuario_id,acao,justificativa,totais)
      VALUES (?,?,?,?,?)`, [id, userId, action, justification, JSON.stringify(totals)]);
    db.run('UPDATE faturas SET status=? WHERE id=?', [action === 'fechamento' ? 'fechada' : 'rascunho', id]);
    if (action === 'fechamento') memory.learn(invoice, entries, closureId);
  });
}

module.exports = { types, getInvoice, listInvoices, rename, requireDraft, review, saveReview, assess, entriesFor, history, transition, audit };
