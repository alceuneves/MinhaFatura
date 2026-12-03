const db = require('./db');
const lifecycle = require('./lifecycle');
const companies = require('./companies');
const { groupConsumption } = require('./ui/report-data');

const typeLabels = { compra: 'Compra', estorno: 'Estorno', credito: 'Crédito', tarifa: 'Tarifa', juros: 'Juros', outro: 'Outros' };

function getReport(id) {
  if (!Number.isSafeInteger(id) || id < 1) throw Error('Selecione uma fatura válida.');
  const invoice = lifecycle.getInvoice(id);
  const reference = lifecycle.review(id);
  const entries = companies.annotate(lifecycle.entriesFor(id));
  const { indicators, people, problems } = lifecycle.assess(invoice, entries, reference);
  const participants = new Map();

  const rows = entries.map(entry => {
    const included = !entry.excluido;
    const allocated = entry.distribuicoes.reduce((sum, share) => sum + share.valor_centavos, 0);
    const shares = {};
    for (const share of entry.distribuicoes) {
      if (!participants.has(share.pessoa_id)) participants.set(share.pessoa_id, 0);
      if (included) {
        shares[share.pessoa_id] = share.valor_centavos;
        participants.set(share.pessoa_id, participants.get(share.pessoa_id) + 1);
      }
    }
    const classified = Object.hasOwn(typeLabels, entry.tipo);
    const valid = classified && entry.distribuicoes.every(share =>
      Math.sign(share.valor_centavos) === Math.sign(entry.valor_centavos));
    return {
      id: entry.id, date: entry.data || '', description: entry.estabelecimento, original: entry.descricao_pdf || '',
      company: entry.empresa_nome || '', category: entry.empresa_categoria || '', installment: entry.parcela || '',
      card: [entry.cartao, entry.cartao_final || entry.cartao_pdf_final ? 'Final ' + (entry.cartao_final || entry.cartao_pdf_final) : ''].filter(Boolean).join(' · '),
      type: classified ? typeLabels[entry.tipo] : 'Sem classificação',
      status: included ? (valid && allocated === entry.valor_centavos ? 'Conferido' : 'Pendente') : 'Excluído',
      included, amount: entry.valor_centavos, considered: included ? entry.valor_centavos : 0,
      allocated: included ? allocated : 0, shares,
      source: entry.origem === 'manual' ? 'Manual' : entry.pagina ? 'PDF · p. ' + entry.pagina : 'PDF',
    };
  });

  const persons = db.all('SELECT id,nome,identificacao,ativo FROM pessoas ORDER BY nome COLLATE NOCASE, id')
    .filter(person => person.ativo || participants.has(person.id))
    .map(person => {
      const identification = person.identificacao?.trim();
      const shortCode = /^\p{L}[\p{L}\p{N}]{0,5}$/u.test(identification || '') ? identification.toLocaleUpperCase('pt-BR') : '';
      return { id: person.id, name: person.nome, shortCode, total: people[person.id] ?? 0, count: participants.get(person.id) ?? 0 };
    });
  const nameCounts = new Map();
  for (const person of persons) nameCounts.set(person.name, (nameCounts.get(person.name) || 0) + 1);
  for (const person of persons) person.label = nameCounts.get(person.name) > 1 ? person.name + ' (#' + person.id + ')' : person.name;

  return {
    id, name: invoice.nome_exibicao, bank: invoice.banco || '', period: invoice.periodo || '', due: invoice.vencimento || '',
    status: invoice.status === 'fechada' ? 'Fechada' : 'Rascunho', reference, indicators, problems,
    rows, persons, consumption: groupConsumption(rows), excluded: rows.filter(row => !row.included).length,
  };
}

module.exports = { getReport };
