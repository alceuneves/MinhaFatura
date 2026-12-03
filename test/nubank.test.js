const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseNubank } = require('../src/nubank');

test('extrai colunas do Nubank e confere um período que cruza o ano', () => {
  const page = content => ({ items: content.map(([x, y, text]) => ({ x, y, text })) });
  const parsed = parseNubank(new Map([
    [1, page([[100, 200, 'Data de vencimento: 09 JAN 2027'], [100, 190, 'Período vigente: 02 DEZ a 02 JAN'],
      [100, 180, 'Nubank']])],
    [2, page([[50, 750, 'RESUMO DA FATURA ATUAL'], [120, 700, 'Total de compras de todos os cartões, 02 DEZ a 02 JAN'], [500, 700, '80,01'],
      [120, 680, 'Fatura anterior'], [500, 680, '123,12'], [120, 660, 'Pagamento recebido'], [500, 660, '−123,12'],
      [120, 630, 'Total a pagar'], [500, 630, '80,01']])],
    [3, page([[50, 750, 'TRANSAÇÕES'],
      [123, 700.3, '31 DEZ'], [172, 699.1, '•••• 1234'], [214, 699.1, 'Loja fictícia - Parcela 02/03'], [500, 699.1, '100,01'],
      [123, 680.3, '02 JAN'], [172, 679.1, '•••• 4567'], [214, 679.1, 'Estorno de teste'], [500, 679.1, '−20,00'],
      [123, 640.3, '09 DEZ'], [185, 639.1, 'Pagamento em'], [500, 639.1, '−123,12']])],
  ]));
  assert.deepEqual(parsed.lancamentos.map(row => [row.data, row.valor_centavos, row.cartao_pdf_final, row.parcela, row.tipo]), [
    ['31/12/2026', 10001, '1234', '02/03', 'compra'],
    ['02/01/2027', -2000, '4567', '', 'estorno'],
  ]);
  assert.equal(parsed.ignorados[0].motivo, 'Pagamento anterior');
  assert.deepEqual(parsed.pendencias, []);
  assert.equal(parsed.metadados.total_extraido_centavos, 8001);
  assert.equal(parsed.metadados.compras_centavos, 8001);
  assert.equal(parsed.metadados.pagamentos_anteriores_centavos, 12312);
  assert.equal(parsed.metadados.vencimento, '09/01/2027');
});
