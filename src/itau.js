const { cents, typeOf } = require('./nubank');

const datePattern = /^(?:0[1-9]|[12][0-9]|3[01])\/(?:0[1-9]|1[0-2])(?:\/\d{4})?$/;
const installmentPattern = /\s+(\d{1,2}\s*\/\s*\d{1,2})$/;

function label(text) {
  return text.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function rows(items) {
  const grouped = [];
  for (const item of [...items].sort((a, b) => b.y - a.y)) {
    if (!grouped.length || grouped.at(-1)[0].y - item.y > 2) grouped.push([]);
    grouped.at(-1).push(item);
  }
  return grouped.map(row => row.sort((a, b) => a.x - b.x));
}

function line(row) {
  return row.map(item => item.text).join(' ');
}

function readSummary(items, heading) {
  const preceding = items.find(item => label(item.text) === 'totaldafaturaanterior' && item.y < heading.y);
  const total = items.find(item => label(item.text) === 'totaldestafatura' && item.y < heading.y);
  const left = preceding?.x ?? total?.x;
  const result = {};
  if (left === undefined) return result;
  for (const row of rows(items.filter(item => item.y < heading.y && item.y >= (total?.y ?? heading.y - 100) - 2 && item.x >= left - 2))) {
    const tail = row.slice(1);
    const amountIndex = tail.findIndex((_, index) => cents(line(tail.slice(index))) !== null);
    if (amountIndex < 0) continue;
    const key = label(line(row.slice(0, amountIndex + 1)));
    result[key] = cents(line(tail.slice(amountIndex)));
  }
  return result;
}

// Find the separate transaction columns from the repeated date and amount headers.
function transactionColumns(items) {
  const columns = [];
  for (const row of rows(items)) {
    for (const [index, date] of row.entries()) {
      if (label(date.text) !== 'data' || columns.some(column => Math.abs(date.x - column.x) <= 3)) continue;
      const value = row.slice(index + 1).find(item =>
        item.x - date.x >= 85 && item.x - date.x <= 215 && label(item.text) === 'valoremr');
      if (value) columns.push({ x: date.x, valueX: value.x });
    }
  }
  return columns.sort((a, b) => a.x - b.x);
}

function parseItau(pages) {
  const firstPage = pages.get(1)?.items || [];
  const summary = firstPage.find(item => label(item.text) === 'resumodafaturaemr');
  if (!summary || !firstPage.some(item => label(item.text).includes('itauunibanco'))) return null;

  const reference = readSummary(firstPage, summary);
  const due = firstPage.map(item => item.text.match(/^vencimento:\s*(\d{2}\/\d{2}\/\d{4})$/i)?.[1])
    .find(date => date && datePattern.test(date)) || '';
  const entries = [];
  const ignored = [];
  const pending = new Set();
  let section = '';
  let card = null;

  for (const [pageNumber, { items }] of pages) {
    const columns = transactionColumns(items);
    for (const [index, { x, valueX }] of columns.entries()) {
      const left = x - 3;
      const right = Math.min(valueX + 65, (columns[index + 1]?.x ?? Infinity) - 3);
      let reading = false;
      for (const row of rows(items.filter(item => item.x >= left && item.x < right))) {
        const raw = line(row);
        const key = label(raw);
        const first = row[0];
        if (/^(?:pagamentosefetuados|lancamentoscomprasesaques|comprasparceladasproximasfaturas)/.test(key)) {
          if (key.startsWith('pagamentosefetuados')) section = 'payments';
          else if (key.startsWith('lancamentoscomprasesaques')) section = 'current';
          else section = 'future';
          reading = false;
          card = null;
          continue;
        }
        if (/^(?:totaldoslancamentosatuais|totaldospagamentos|limitedecredito|limitesdecredito|encargos|proximafatura|demaisfaturas|totalparaproximasfaturas)/.test(key)) {
          section = '';
          reading = false;
          card = null;
          continue;
        }
        if (key.startsWith('lancamentosnocartao')) {
          reading = false;
          card = null;
          continue;
        }
        if (label(first.text) === 'data' && key.includes('valoremr')) {
          reading = section === 'current' || section === 'payments';
          continue;
        }
        if (section === 'current' && !reading) {
          const printedCard = raw.match(/\bfinal\s*[:\s-]*([0-9]{4})\b/i);
          if (printedCard) card = printedCard[1];
        }
        if (!reading || Math.abs(first.x - x) > 3 || !datePattern.test(first.text)) continue;
        const valueIndex = row.findIndex(item => item.x >= valueX - 14);
        const value = valueIndex < 2 ? null : cents(line(row.slice(valueIndex)));
        if (value === null) {
          pending.add(`Revise uma linha datada na página ${pageNumber} que não pôde ser interpretada.`);
          continue;
        }
        const description = line(row.slice(1, valueIndex));
        if (section === 'payments' || /^pagamento(?: efetuado| (?:da|de) fatura)?$/i.test(description)) {
          ignored.push({ pagina: pageNumber, texto: raw, motivo: 'Pagamento anterior' });
          continue;
        }
        const installment = description.match(installmentPattern);
        entries.push({
          data: first.text, estabelecimento: description, parcela: installment?.[1].replace(/\s/g, '') ?? '',
          valor_centavos: value, tipo: typeOf(description, value), pagina: pageNumber, texto_origem: raw,
          cartao_pdf_final: card,
        });
      }
    }
  }
  const sum = entries.reduce((total, entry) => total + entry.valor_centavos, 0);
  const current = reference.lancamentosatuais ?? null;
  const payable = reference.totaldestafatura ?? null;
  const payments = Object.entries(reference).filter(([key, value]) => key.startsWith('pagamentoefetuado') && value !== null);
  if (current === null || payable === null) pending.add('Confira o resumo do Itaú. Alguns totais da fatura não foram identificados.');
  if (current !== null && current !== sum) pending.add('Os lançamentos reconhecidos divergem do líquido do período informado no PDF do Itaú. Confira as linhas e os valores no documento.');
  return {
    lancamentos: entries, ignorados: ignored, pendencias: [...pending],
    metadados: {
      banco: 'Itaú', periodo: due.slice(3), vencimento: due, total_centavos: payable,
      periodo_liquido_centavos: current, saldo_anterior_centavos: reference.totaldafaturaanterior ?? null,
      pagamentos_anteriores_centavos: payments.length ? payments.reduce((total, [, value]) => total + Math.abs(value), 0) : null,
      total_extraido_centavos: sum,
    },
  };
}

module.exports = { parseItau };
