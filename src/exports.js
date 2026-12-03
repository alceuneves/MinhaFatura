const ExcelJS = require('exceljs');

const currency = '"R$" #,##0.00;-"R$" #,##0.00';
const column = (label, key, width, kind = 'text') => ({ label, key, width, kind });
const entryColumns = [
  column('ID', 'id', 10, 'integer'), column('Data', 'date', 14, 'date'),
  column('Estabelecimento', 'description', 34), column('Descrição no PDF', 'original', 34),
  column('Empresa cadastrada', 'company', 29), column('Parcela', 'installment', 12),
  column('Cartão', 'card', 30), column('Tipo', 'type', 16), column('Situação', 'status', 16),
  column('Origem', 'source', 14), column('Valor do lançamento (R$)', 'amount', 27, 'money'),
];
const consolidated = [
  ...entryColumns, column('Valor considerado (R$)', 'considered', 26, 'money'),
  column('Distribuído considerado (R$)', 'allocated', 29, 'money'),
];

function detail(report, person) {
  const people = person ? [person] : report.persons;
  const columns = [...(person ? entryColumns : consolidated), ...people.map(member =>
    column(person ? 'Participação (R$)' : member.label + ' (R$)', member.id, 23, 'share')),
    column('Categoria', 'category', 26)];
  const rows = person ? report.rows.filter(row => Object.hasOwn(row.shares, person.id)) : report.rows;
  return { columns, rows };
}

function rawValue(row, field) {
  return field.kind === 'share' ? row.shares[field.key] : row[field.key];
}

function formatCents(cents) {
  const digits = String(Math.abs(cents)).padStart(3, '0');
  return (cents < 0 ? '-' : '') + digits.slice(0, -2) + ',' + digits.slice(-2);
}

function csvText(value) {
  if (value == null) return '';
  let text = String(value);
  if (/^[\s\uFEFF]*[=+\-@＝＋－＠]/u.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

function csvValue(value, field) {
  if (value == null) return '';
  if (field.kind === 'money' || field.kind === 'share') return formatCents(value);
  if (field.kind === 'integer') return String(value);
  return csvText(value);
}

function csv(report, person) {
  const { columns, rows } = detail(report, person);
  const meta = ['Fatura', 'Banco', 'Período', 'Situação da fatura'];
  const names = person ? [...meta, 'Pessoa'] : meta;
  const prefix = [String(report.id), csvText(report.bank), csvText(report.period), csvText(report.status)];
  if (person) prefix.push(csvText(person.label));
  const lines = [[...names, ...columns.map(field => field.label)].map(csvText).join(';')];
  for (const row of rows) lines.push([...prefix, ...columns.map(field => csvValue(rawValue(row, field), field))].join(';'));
  return Buffer.from('\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8');
}

function excelDate(value) {
  const match = String(value).match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (!match) return value;
  const [, day, month, year] = match.map(Number);
  if (year < 1900) return value;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCDate() === day && date.getUTCMonth() === month - 1 ? date : value;
}

function setCell(cell, value, kind = 'text') {
  const monetary = kind === 'money' || kind === 'share';
  cell.value = value == null || value === '' ? null : monetary ? value / 100 : kind === 'date' ? excelDate(value) : value;
  cell.font = { name: 'Helvetica Neue', size: 10, color: { argb: 'FF233B50' } };
  cell.alignment = { vertical: 'middle', horizontal: monetary || kind === 'integer' ? 'right' : 'left' };
  if (monetary) cell.numFmt = currency;
  if (cell.value instanceof Date) cell.numFmt = 'dd/mm/yyyy';
}

function row(sheet, index, values, kinds = []) {
  values.forEach((value, i) => setCell(sheet.getCell(index, i + 2), value, kinds[i]));
  sheet.getRow(index).height = 14;
}

function header(sheet, index, values) {
  row(sheet, index, values);
  for (let i = 2; i <= values.length + 1; i++) {
    const cell = sheet.getCell(index, i);
    cell.font = { ...cell.font, bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
    const long = values[i - 2].length > sheet.getColumn(i).width;
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: long };
    if (long) sheet.getRow(index).height = 28;
  }
}

function baseSheet(workbook, name, title, widths, frozen = false) {
  const sheet = workbook.addWorksheet(name, {
    views: [{ showGridLines: false, ...(frozen ? { state: 'frozen', ySplit: 7, xSplit: 2 } : {}) }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      margins: { left: 0.25, right: 0.25, top: 0.25, bottom: 0.25, header: 0, footer: 0 } },
  });
  if (frozen) sheet.pageSetup.printTitlesRow = '1:7';
  sheet.getColumn(1).width = 2;
  widths.forEach((width, i) => { sheet.getColumn(i + 2).width = width; });
  row(sheet, 2, [title]);
  sheet.getRow(2).height = 23;
  const first = sheet.getCell('B2');
  first.font = { ...first.font, size: 14, bold: true };
  for (let i = 2; i <= widths.length + 1; i++) {
    sheet.getCell(2, i).border = { bottom: { style: 'thin', color: { argb: 'FFBDD0DC' } } };
  }
  row(sheet, 3, [name]);
  return sheet;
}

function summary(workbook, report) {
  const sheet = baseSheet(workbook, 'Resumo', 'Conferência da fatura #' + report.id, [45, 38, 23, 24]);
  const ref = report.reference;
  const totals = report.indicators;
  header(sheet, 5, ['Dados da fatura', 'Registro']);
  row(sheet, 6, ['Banco', report.bank]);
  row(sheet, 7, ['Período', report.period]);
  row(sheet, 8, ['Vencimento', report.due], ['text', 'date']);
  row(sheet, 9, ['Situação', report.status]);
  row(sheet, 10, ['Nome da fatura', report.name]);
  header(sheet, 11, ['Conferência', 'Valor (R$)']);
  const values = [
    ['Líquido do período no PDF', ref?.periodo_liquido],
    ['Lançamentos ativos', totals.soma],
    ['Diferença do período', totals.diferenca],
    ['Compras no PDF', ref?.compras],
    ['Lançamentos do tipo compra', totals.tipos.compra],
    ['Créditos e estornos', totals.tipos.credito + totals.tipos.estorno],
    ['Distribuído', totals.distribuido],
    ['Ainda a distribuir (líquido)', totals.soma - totals.distribuido],
    ['Saldo anterior no PDF', ref?.saldo_anterior],
    ['Pagamentos anteriores no PDF', ref?.pagamentos_anteriores],
    ['Outros ajustes fora do período', ref?.ajustes_externos],
    ['Total a pagar no PDF', ref?.a_pagar],
    ['Diferença do total a pagar', totals.diferenca_a_pagar],
  ];
  values.forEach(([label, value], i) => row(sheet, i + 12,
    [label, value ?? 'Não informado'], ['text', value == null ? 'text' : 'money']));
  row(sheet, 26, ['Lançamentos pendentes', totals.pendentes], ['text', 'integer']);
  row(sheet, 27, ['Lançamentos excluídos', report.excluded], ['text', 'integer']);
  header(sheet, 29, ['Pessoa', 'Total distribuído (R$)', 'Lançamentos']);
  report.persons.forEach((person, i) => row(sheet, i + 30, [person.label, person.total, person.count],
    ['text', 'money', 'integer']));
  const categoriesRow = 31 + report.persons.length;
  header(sheet, categoriesRow, ['Consumo por categoria', 'Gastos (R$)', 'Créditos e estornos (R$)', 'Líquido (R$)']);
  report.consumption.forEach((category, index) => row(sheet, categoriesRow + index + 1,
    [category.name, category.spent, category.credits, category.net], ['text', 'money', 'money', 'money']));
  const noteRow = categoriesRow + report.consumption.length + 2;
  row(sheet, noteRow, ['Valores registrados no MinhaFatura no momento da exportação.']);
  sheet.getCell(noteRow, 2).font = { ...sheet.getCell(noteRow, 2).font, italic: true };
}

function sheetName(name, used) {
  const clean = name.replace(/[\u0000-\u001f\\/?*:[\]]/gu, ' ').replace(/^[ '\s]+|[ '\s]+$/gu, '') || 'Pessoa';
  const fit = (value, length) => value.slice(0, length).replace(/[\uD800-\uDBFF]$/, '').replace(/[' ]+$/, '');
  let tab = fit(clean, 31);
  for (let i = 2; used.has(tab.toUpperCase()); i++) {
    const suffix = ' (' + i + ')';
    tab = fit(clean, 31 - suffix.length) + suffix;
  }
  used.add(tab.toUpperCase());
  return tab;
}

function detailSheet(workbook, name, report, person) {
  const { columns, rows } = detail(report, person);
  const sheet = baseSheet(workbook, name, person ? 'Divisão de ' + person.label : 'Lançamentos da fatura #' + report.id,
    columns.map(field => field.width), true);
  const total = person ? person.total : report.indicators.distribuido;
  row(sheet, 5, ['Fatura #' + report.id, report.status, report.bank, report.period]);
  row(sheet, 6, ['', '', person ? 'Total da pessoa (R$)' : 'Total distribuído (R$)', total], ['text', 'text', 'text', 'money']);
  header(sheet, 7, columns.map(field => field.label));
  const kinds = columns.map(field => field.kind);
  rows.forEach((item, i) => row(sheet, i + 8, columns.map(field => rawValue(item, field)), kinds));
  if (rows.length) sheet.autoFilter = { from: { row: 7, column: 2 }, to: { row: 7 + rows.length, column: columns.length + 1 } };
  else row(sheet, 8, ['', '', 'Nenhum lançamento nesta aba.']);
}

async function xlsx(report) {
  const book = new ExcelJS.Workbook();
  book.creator = 'MinhaFatura';
  summary(book, report);
  detailSheet(book, 'Lançamentos', report);
  const used = new Set(['RESUMO', 'LANÇAMENTOS', 'HISTORY']);
  for (const person of report.persons) detailSheet(book, sheetName(person.name, used), report, person);
  return Buffer.from(await book.xlsx.writeBuffer());
}

function selectExport(report, format, personId) {
  if (!['xlsx', 'csv', 'csv-person'].includes(format)) throw Error('Formato de exportação inválido.');
  const person = format === 'csv-person' ? report.persons.find(member => member.id === personId) : null;
  if (format === 'csv-person' && !person) throw Error('Selecione uma pessoa do relatório.');
  const extension = format === 'xlsx' ? 'xlsx' : 'csv';
  const basename = 'fatura-' + report.id + (person ? '-pessoa-' + person.id : '');
  return { extension, filename: basename + '.' + extension, generate: () => extension === 'xlsx' ? xlsx(report) : csv(report, person) };
}

module.exports = { selectExport };
