const MONTHS = 'JAN FEV MAR ABR MAI JUN JUL AGO SET OUT NOV DEZ'.split(' ');
const monthPattern = MONTHS.join('|');
const datePattern = new RegExp(`^(\\d{1,2})\\s+(${monthPattern})(?:\\s+(\\d{4}))?$`, 'i');
const referencePattern = new RegExp(`Per[ií]odo vigente:\\s+(\\d{1,2}\\s+(?:${monthPattern}))\\s+a\\s+(\\d{1,2}\\s+(?:${monthPattern}))`, 'i');
const duePattern = new RegExp(`Data de vencimento:\\s+(\\d{1,2}\\s+(?:${monthPattern})\\s+\\d{4})`, 'i');
const issuedPattern = new RegExp(`EMISSÃO E ENVIO\\s+(\\d{1,2}\\s+(?:${monthPattern})\\s+\\d{4})`, 'i');
const moneyPattern = /^([−–-]?)\s*(?:R\$\s*)?(\d+(?:\.\d{3})*),(\d{2})$/u;

function cents(text) {
  const match = text.trim().match(moneyPattern);
  if (!match) return null;
  const number = Number(match[2].replaceAll('.', '') + match[3]);
  if (!Number.isSafeInteger(number)) return null;
  return match[1] ? -number : number;
}

function dateParts(text) {
  const match = text?.trim().match(datePattern);
  return match ? { day: Number(match[1]), month: MONTHS.indexOf(match[2].toUpperCase()) + 1, year: Number(match[3]) || null } : null;
}

function dateText(parts, year = parts?.year) {
  if (!parts) return '';
  const { day, month } = parts;
  if (day < 1 || day > new Date(Date.UTC(year || 2000, month, 0)).getUTCDate()) return '';
  const values = [day, month].map(value => String(value).padStart(2, '0'));
  return year ? [...values, year].join('/') : values.join('/');
}

function inPeriod(date, start, end) {
  if (date.year || !start?.year || !end?.year) return dateText(date);
  for (const year of new Set([start.year, end.year])) {
    const key = year * 10000 + date.month * 100 + date.day;
    if (key >= start.year * 10000 + start.month * 100 + start.day &&
        key <= end.year * 10000 + end.month * 100 + end.day) return dateText(date, year);
  }
  return dateText(date);
}

function rowItems(items, item, tolerance = 2.3) {
  return items.filter(other => Math.abs(item.y - other.y) <= tolerance).sort((a, b) => a.x - b.x);
}

function readReference(summaryItems, label) {
  const header = summaryItems.find(item => label.test(item.text));
  if (!header) return null;
  for (const item of rowItems(summaryItems, header).reverse()) {
    const amount = cents(item.text);
    if (amount !== null) return amount;
  }
  return null;
}

function typeOf(description, value) {
  if (/\bestorno\b/i.test(description)) return 'estorno';
  if (/\bjuros\b/i.test(description)) return 'juros';
  if (/\b(?:tarifa|anuidade|multa|iof)\b/i.test(description)) return 'tarifa';
  return value < 0 ? 'credito' : 'compra';
}

function parseNubank(pages) {
  const fullText = [...pages.values()].flatMap(page => page.items.map(item => item.text)).join('\n');
  if (!/RESUMO DA FATURA ATUAL/i.test(fullText) || !/\b(?:Nubank|Nu Pagamentos)\b/i.test(fullText)) return null;
  const summary = [...pages.values()].find(page => page.items.some(item => /^RESUMO DA FATURA ATUAL$/i.test(item.text)));
  if (!summary) return null;
  const due = dateParts(fullText.match(duePattern)?.[1]);
  const issued = dateParts(fullText.match(issuedPattern)?.[1]);
  const span = fullText.match(referencePattern);
  const end = dateParts(span?.[2]);
  const start = dateParts(span?.[1]);
  const base = issued || due;
  if (base?.year && end) end.year = base.year - Number(end.month > base.month);
  if (start && end?.year) start.year = end.year - Number(start.month > end.month);
  const period = end?.year ? dateText(end).slice(3) : due ? dateText(due).slice(3) : '';

  const compras = readReference(summary.items, /^Total de compras de todos os cart[õo]es\b/i);
  const aPagar = readReference(summary.items, /^Total a pagar$/i);
  const anterior = readReference(summary.items, /^Fatura anterior$/i);
  const pagamento = readReference(summary.items, /^Pagamento recebido$/i);
  const entries = [];
  const ignored = [];
  const pending = [];
  let transactions = false;

  for (const [number, page] of pages) {
    if (page.items.some(item => /^TRANSA[ÇC][ÕO]ES$/i.test(item.text))) transactions = true;
    if (!transactions) continue;
    const items = page.items;
    for (const anchor of items.filter(item => dateParts(item.text))) {
      const row = rowItems(items, anchor).filter(item => item.x > anchor.x + 24);
      const amount = row.at(-1);
      const value = amount && amount.x > anchor.x + 130 ? cents(amount.text) : null;
      const body = amount && value !== null ? row.slice(0, -1) : row;
      const cardToken = body.find(item => item.x < anchor.x + 85 && /^(?:[•*●·]\s*)*\d{4}$/u.test(item.text));
      const description = body.filter(item => item !== cardToken).map(item => item.text).join(' ').trim();
      if (value === null || !description) {
        pending.push(`Revise uma linha datada na página ${number} que não pôde ser interpretada.`);
        continue;
      }
      const date = inPeriod(dateParts(anchor.text), start, end);
      if (!date) {
        pending.push(`Revise a data de uma transação da página ${number}.`);
        continue;
      }
      const original = `${date} ${description} ${amount.text.replace(/[−–]/u, '-')}`;
      if (/^pagamento (?:em|recebido|da fatura)\b/i.test(description)) {
        ignored.push({ pagina: number, texto: original, motivo: 'Pagamento anterior' });
        continue;
      }
      const installment = description.match(/\bparcela\s+(\d{1,2}\s*\/\s*\d{1,2})\s*$/i);
      entries.push({ data: date, estabelecimento: description, parcela: installment ? installment[1].replace(/\s/g, '') : '',
        valor_centavos: value, tipo: typeOf(description, value), pagina: number, texto_origem: original,
        cartao_pdf_final: cardToken?.text.slice(-4) || null });
    }
  }
  const sum = entries.reduce((total, entry) => total + entry.valor_centavos, 0);
  if (compras !== null && sum !== compras) pending.push('Os lançamentos reconhecidos divergem do total de compras declarado no PDF.');
  return {
    lancamentos: entries, ignorados: ignored, pendencias: [...new Set(pending)],
    metadados: {
      banco: 'Nubank', periodo: period, vencimento: dateText(due), total_centavos: aPagar,
      compras_centavos: compras, saldo_anterior_centavos: anterior,
      pagamentos_anteriores_centavos: pagamento === null ? null : Math.abs(pagamento),
      total_extraido_centavos: sum,
    },
  };
}

module.exports = { parseNubank, cents, typeOf };
