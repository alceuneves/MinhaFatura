const pdf = require('pdf-parse');
const { parseNubank, cents } = require('./nubank');
const { parseItau } = require('./itau');
async function extract(buffer) {
  const pages = new Map();
  const document = await pdf(Uint8Array.from(buffer), { pagerender: async page => {
    const content = await page.getTextContent();
    const rows = new Map();
    const items = [];
    for (const item of content.items) {
      const text = item.str.trim();
      if (!text) continue;
      const [x, y] = item.transform.slice(4, 6);
      items.push({ x, y, text });
      const row = Math.round(y / 3) * 3;
      if (!rows.has(row)) rows.set(row, []);
      rows.get(row).push({ x, text });
    }
    pages.set(page.pageNumber, { items, text: [...rows].sort((a,b) => b[0]-a[0])
      .map(([,items]) => items.sort((a,b)=>a.x-b.x).map(i=>i.text).join(' ')).join('\n') });
    return '';
  }});
  const entries = [], skipped = [];
  const pattern = /^(\d{2}[\/.-]\d{2}(?:[\/.-]\d{2,4})?)\s+(.+?)\s+(-?\s*(?:R\$\s*)?[\d.]+,\d{2})\s*$/;
  const parsed = parseNubank(pages) ?? parseItau(pages);
  if (!parsed) pages.forEach((page, index) => page.text.split('\n').forEach(line => {
    const match = line.trim().match(pattern);
    if (!match) return;
    const description = match[2].trim();
    if (/pagamento|limite (?:total|dispon[ií]vel)|simula[cç][aã]o|saldo anterior/i.test(description)) { skipped.push({ pagina:index, texto:line }); return; }
    const value = cents(match[3].replace(/\s|R\$/g,''));
    if (!Number.isSafeInteger(value)) { skipped.push({ pagina:index, texto:line }); return; }
    const installment = description.match(/\b(\d{1,2})\s*[\/ ]\s*(\d{1,2})\b/);
    entries.push({ data:match[1], estabelecimento:description, parcela:installment ? installment[0] : '', valor_centavos:value, tipo: value < 0 ? 'credito' : 'compra', pagina:index, texto_origem:line });
  }));
  const unreadable = Array.from({ length: document.numpages }, (_, index) => index + 1)
    .filter(number => !pages.get(number)?.text.trim());
  const pending = parsed?.pendencias || [];
  const lancamentos = parsed?.lancamentos || entries;
  if (unreadable.length) pending.push('Páginas sem texto extraído: ' + unreadable.join(', ') + '. Confira o PDF. Páginas digitalizadas podem exigir OCR.');
  if (!lancamentos.length) pending.push('Nenhum lançamento reconhecido. Confira se o formato é suportado.');
  return { paginas: document.numpages, lancamentos, ignorados: parsed?.ignorados || skipped,
    metadados: parsed?.metadados || null, pendencia: pending.join(' ') || null };
}
module.exports = { extract };
