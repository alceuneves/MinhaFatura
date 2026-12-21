const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseItau } = require('../src/itau');

const page = cells => ({ items: cells.map(([x, y, text]) => ({ x, y, text })) });
const header = (x, y) => [[x, y, 'DATA'], [x + 27, y, 'ESTABELECIMENTO'], [x + 156, y, 'VALOR EM R$']];
const transaction = (x, y, date, name, amount) => [[x, y, date], [x + 27, y + 0.6, name], [x + 177, y, amount]];
const fixture = (liquid = '45,50') => new Map([
  [1, page([
    [140, 540, 'ITAU UNIBANCO HOLDING S.A.'], [430, 737, 'Resumo da fatura em R$'],
    [365, 722, 'Total da fatura anterior'], [530, 722, '100,00'],
    [365, 708, 'Pagamento efetuado em 08/02/2025'], [519, 708, '–'], [528, 708, '80,00'],
    [365, 695, 'Saldo financiado'], [530, 695, '20,00'],
    [365, 681, 'Lan'], [377, 681, 'ç'], [381, 681, 'amentos atuais'], [530, 681, liquid],
    [230, 667, 'Vencimento: 15/03/2025'], [365, 667, 'Total desta fatura'], [530, 667, '65,50'],
    [370, 550, 'Total a pagar'], [530, 550, '79,90'],
  ])],
  [2, page([
    [130, 720, 'Pagamentos efetuados'], ...header(130, 710),
    ...transaction(130, 700, '08/02', 'Pagamento', '−80,00'),
    [130, 685, 'Total dos pagamentos'], [310, 685, '−80,00'],
    [130, 680, 'Lan'], [145, 680, 'ç'], [149, 680, 'amentos: compras e saques'],
    [130, 670, 'Cliente de Teste (final 1234)'], ...header(130, 660),
    ...transaction(130, 650, '09/02', 'Loja fictícia 01/02', '20,00'),
    ...transaction(130, 625, '09/02', 'Loja fictícia 01/02', '20,00'),
    [350, 720, 'Lançamentos: compras e saques'], ...header(350, 710),
    ...transaction(350, 700, '10/02', 'Outro comércio', '10,50'),
    ...transaction(350, 650, '11/02', 'Estorno de teste', '−5,00'),
    [350, 630, 'Total dos lançamentos atuais'], [528, 630, liquid],
    [350, 615, 'Compras parceladas - pr'], [455, 615, 'ó'], [460, 615, 'ximas faturas'],
    ...header(350, 605), ...transaction(350, 595, '09/02', 'Loja fictícia 02/02', '20,00'),
  ])],
  [3, page([
    ...header(140, 770), ...transaction(140, 755, '10/02', 'Outro comércio 02/02', '30,00'),
    [140, 743, 'Próxima fatura'], [317, 743, '50,00'],
  ])],
]);

test('separa colunas, pagamentos e parcelas futuras do Itaú, mantendo compras repetidas', () => {
  const parsed = parseItau(fixture());
  assert.deepEqual(parsed.lancamentos.map(row => [row.valor_centavos, row.parcela, row.cartao_pdf_final, row.tipo]), [
    [2000, '01/02', '1234', 'compra'], [2000, '01/02', '1234', 'compra'],
    [1050, '', null, 'compra'], [-500, '', null, 'estorno'],
  ]);
  assert.deepEqual(parsed.ignorados.map(row => row.motivo), ['Pagamento anterior']);
  assert.deepEqual(parsed.metadados, {
    banco: 'Itaú', periodo: '03/2025', vencimento: '15/03/2025', total_centavos: 6550,
    periodo_liquido_centavos: 4550, saldo_anterior_centavos: 10000,
    pagamentos_anteriores_centavos: 8000, total_extraido_centavos: 4550,
  });
  assert.deepEqual(parsed.pendencias, []);
});

test('sinaliza divergência entre o resumo impresso e os lançamentos sem ajustar valores', () => {
  const parsed = parseItau(fixture('50,50'));
  assert.equal(parsed.metadados.periodo_liquido_centavos, 5050);
  assert.equal(parsed.metadados.total_extraido_centavos, 4550);
  assert.match(parsed.pendencias.join(' '), /divergem do líquido do período/);
});
