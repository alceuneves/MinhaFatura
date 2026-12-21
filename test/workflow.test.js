const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { test } = require('node:test');
const ExcelJS = require('exceljs');
const db = require('../src/db');
const { allocate } = require('../src/memory');
const { groupConsumption } = require('../src/ui/report-data');

function pdf(description, { amount = '100,00', duplicate = false } = {}) {
  const row = `(03/12/2026 ${description} ${amount}) Tj`;
  const content = `BT /F1 12 Tf 40 700 Td ${row}${duplicate ? ` 0 -20 Td ${row}` : ''} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [6 0 R 3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
  ];
  let output = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = output.length;
    output += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = output.length;
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`;
  return output + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
}

test('fechamento, memória e empresas pelo IPC da aplicação', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'minhafatura-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'ficticia.pdf');
  fs.writeFileSync(file, pdf('LOJA EXEMPLO'));
  const SQL = await require('sql.js')();
  const previous = new SQL.Database();
  const schema = fs.readFileSync(path.join(__dirname, '../src/schema.sql'), 'utf8');
  previous.run(schema.split('CREATE TABLE IF NOT EXISTS conferencia_fatura')[0]);
  previous.run("INSERT INTO faturas(id, periodo, total_centavos) VALUES (1, '11/2026', 5000)");
  fs.writeFileSync(path.join(directory, 'minhafatura.sqlite'), previous.export());
  previous.close();
  const handlers = new Map();
  const openedPaths = [];
  const mock = {
    app: { requestSingleInstanceLock: () => true, on() {}, whenReady: async () => {}, getPath: () => directory },
    dialog: {
      showOpenDialog: async () => ({ filePaths: [file] }),
      showSaveDialog: async (_window, options) => ({ filePath: path.join(directory, options.defaultPath) }),
    },
    shell: { openPath: async pathname => { openedPaths.push(pathname); return ''; } },
    BrowserWindow: class { setMenuBarVisibility() {} loadFile() {} },
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
  };
  const load = Module._load;
  try {
    Module._load = function (name, ...args) {
      return name === 'electron' ? mock : load.call(this, name, ...args);
    };
    require('../src/main');
  } finally {
    Module._load = load;
  }
  for (let attempt = 0; attempt < 100 && !handlers.has('company-link'); attempt++) await sleep(20);
  const invoke = (channel, input) => handlers.get(channel)(null, input);
  const call = async (channel, input) => {
    const result = await invoke(channel, input);
    assert.equal(result.ok, true, result.error);
    return result.data;
  };
  const reject = async (channel, input, message) => {
    const result = await invoke(channel, input);
    assert.equal(result.ok, false);
    assert.match(result.error, message);
  };
  await reject('memory-list', undefined, /login/);
  await reject('category-create', 'Educação', /login/);
  await reject('company-unlink', { descricao: 'LOJA EXEMPLO', empresa_id: 1 }, /login/);
  const user = { nome: 'Operador de teste', login: 'teste', senha: 'senha somente teste' };
  await call('setup', user);
  await call('login', user);
  const category = await call('category-create', '  Educação  ');
  assert.equal(category.nome, 'Educação');
  await reject('category-create', 'educacao', /Já existe/);
  await reject('category-create', 'Sem categoria', /Escolha outro nome/);
  const legacy = await call('invoice-get', 1);
  assert.equal(legacy.fatura.total_centavos, 5000);
  assert.equal(legacy.referencia, null);
  assert.equal(legacy.indicadores.diferenca, null);
  await call('person-save', { nome: 'Alceu', identificacao: 'AS' });
  await call('person-save', { nome: 'Tayara', identificacao: '12345678900' });
  await call('card-save', { banco: 'Banco Teste', nome: 'Cartão Teste', final: '1234', titular_id: 1, pessoas: [2] });
  const importInvoice = async () => {
    const preview = await call('pdf-pick');
    assert.equal(preview.result.lancamentos.length, 1);
    assert.equal(preview.result.paginas, 2);
    assert.equal(preview.result.lancamentos[0].pagina, 2);
    assert.match(preview.result.pendencia, /Páginas sem texto extraído: 1/);
    const id = await call('invoice-import', { ...preview, entries: preview.result.lancamentos,
      pendencia: 'Revisar documento de teste.', meta: { banco: 'Banco Teste', periodo: '12/2026', total_centavos: 25000 } });
    const data = await call('invoice-get', id);
    const [entry] = data.lancamentos;
    await call('entry-save', { ...entry, cartao_id: 1 });
    return { id, entry: entry.id, preview: preview.result.lancamentos[0] };
  };
  const first = await importInvoice();
  db.run('UPDATE fatura_arquivos SET caminho=? WHERE fatura_id=?', ['C:\\OutroPC\\pdfs\\' + first.id + '.pdf', first.id]);
  await call('invoice-pdf', first.id);
  assert.deepEqual(openedPaths, [path.join(directory, 'pdfs', first.id + '.pdf')]);
  await call('company-link', { lancamento_id: first.entry, nome: 'Loja da Família' });
  const second = await importInvoice();
  assert.equal(second.preview.descricao_pdf, 'LOJA EXEMPLO');
  assert.equal(second.preview.empresa_nome, 'Loja da Família');
  const split = ({ entry }, value) => call('split-save', { id: entry,
    shares: [{ pessoa_id: 1, valor_centavos: value }, { pessoa_id: 2, valor_centavos: 10000 - value }] });
  const review = ({ id }, total = 10000) => call('invoice-review', { id, confirmado: true, revisao_pdf: 'Conferida página 1.',
    periodo_liquido: total, compras: 10000, a_pagar: 25000, saldo_anterior: 20000, pagamentos_anteriores: 5000, ajustes_externos: 0 });
  const close = ({ id }) => call('invoice-close', { id, confirmado: true });
  const read = ({ id }) => call('invoice-get', id);
  const candidate = async target => (await read(target)).sugestoes[target.entry]?.[0];
  await reject('invoice-close', { id: first.id, confirmado: true }, /pendência|documento/i);
  await split(first, 6000);
  assert.deepEqual(await call('memory-list'), []);
  assert.equal(await candidate(second), undefined);
  await review(first, 10001);
  await reject('invoice-close', { id: first.id, confirmado: true }, /total líquido/);
  await review(first);
  await call('invoice-review', { id: first.id, confirmado: true, revisao_pdf: 'Dados sintéticos.', periodo_liquido: 10000,
    a_pagar: 24999, saldo_anterior: 20000, pagamentos_anteriores: 5000, ajustes_externos: 0 });
  await reject('invoice-close', { id: first.id, confirmado: true }, /composição/);
  await review(first);
  await reject('invoice-close', { id: first.id }, /Confirme/);
  await close(first);
  await reject('entry-toggle', first.entry, /Reabra/);
  await reject('split-save', { id: first.entry, shares: [] }, /Reabra/);
  assert.equal((await candidate(second)).quantidade, 1);
  assert.equal((await read(second)).lancamentos[0].distribuicoes.length, 0);
  const suggest = async (target, acao, confirmado) => {
    const { id, token } = await candidate(target);
    return { id: target.entry, regra: id, token, acao, confirmado };
  };
  await reject('suggestion-decide', await suggest(second, 'aceita', false), /Confirme/);
  await call('suggestion-decide', await suggest(second, 'rejeitada'));
  assert.equal(await candidate(second), undefined);
  assert.equal((await read(second)).lancamentos[0].distribuicoes.length, 0);
  assert.equal((await call('memory-list'))[0].quantidade, 1);
  const third = await importInvoice();
  const stale = await suggest(third, 'aceita', true);
  await reject('invoice-reopen', { id: first.id, confirmado: true, justificativa: '  ' }, /motivo/);
  await call('invoice-reopen', { id: first.id, confirmado: true, justificativa: 'Corrigir participantes.' });
  assert.equal(await candidate(third), undefined);
  await reject('suggestion-decide', stale, /mudou/);
  await split(first, 5000);
  await close(first);
  const closed = await read(first);
  assert.equal(closed.fatura.id, first.id);
  assert.deepEqual(closed.ciclos.map(cycle => cycle.acao), ['fechamento', 'reabertura', 'fechamento']);
  assert.equal(closed.ciclos[0].totais.antes.pessoas[1], 6000);
  assert.equal(closed.ciclos[0].totais.depois.pessoas[1], 5000);
  assert.equal(closed.ciclos[1].justificativa, 'Corrigir participantes.');
  await call('suggestion-decide', await suggest(third, 'aceita', true));
  assert.deepEqual((await read(third)).lancamentos[0].distribuicoes.map(share => share.valor_centavos), [5000, 5000]);
  assert.deepEqual((await call('memory-list')).map(rule => rule.quantidade).sort(), [0, 1]);
  await review(third);
  await close(third);
  assert.equal((await call('memory-list')).find(rule => rule.quantidade === 2).fontes.length, 2);
  await db.open(directory);
  assert.equal((await read(first)).fatura.status, 'fechada');
  assert.equal((await read(third)).lancamentos[0].empresa_nome, 'Loja da Família');
  assert.equal(db.get('PRAGMA foreign_keys').foreign_keys, 1);

  const discarded = await call('entry-add', { fatura_id: second.id, estabelecimento: '=ESTAB; "A"',
    valor_centavos: -1800, tipo: 'credito' });
  await call('entry-toggle', discarded.lancamentos.at(-1).id);
  await split(second, 6000);
  await call('invoice-review', { id: second.id, confirmado: true, revisao_pdf: 'Conferência de teste.',
    periodo_liquido: 10000, a_pagar: 10000, saldo_anterior: 0, pagamentos_anteriores: 0 });
  const report = await call('invoice-report', second.id);
  assert.equal(report.status, 'Rascunho');
  assert.equal(report.rows.length, 2);
  assert.equal(report.indicators.soma, 10000);
  assert.equal(report.excluded, 1);
  assert.deepEqual(report.persons.map(person => person.total), [6000, 4000]);
  assert.deepEqual(report.persons.map(person => person.shortCode), ['AS', '']);
  const [comparison] = groupConsumption(report.rows, null, true);
  assert.equal(comparison.spent, 10000);
  assert.equal(comparison.shares[1].spent, 6000);
  assert.equal(comparison.shares[2].spent, 4000);
  assert.deepEqual(report.problems.map(({ target, field }) => [target, field]), [['review', 'ajustes_externos']]);
  assert.match(report.problems[0].message, /Outros ajustes fora do período/);
  await reject('invoice-export', { id: second.id, format: 'csv-person', personId: 999 }, /pessoa/);

  const exported = async (format, personId) => {
    const result = await call('invoice-export', { id: second.id, format, personId });
    assert.equal(result.canceled, false);
    return fs.readFileSync(path.join(directory, result.filename));
  };
  const xlsx = await exported('xlsx');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(xlsx);
  assert.deepEqual(book.worksheets.map(sheet => sheet.name), ['Resumo', 'Lançamentos', 'Alceu', 'Tayara']);
  assert.equal(book.getWorksheet('Resumo').getCell('C13').value, 100);
  assert.equal(book.getWorksheet('Lançamentos').getCell('D9').value, '=ESTAB; "A"');
  assert.equal(book.getWorksheet('Lançamentos').getCell('M9').value, 0);
  assert.equal(book.getWorksheet('Alceu').getCell('M8').value, 60);
  const consolidated = await exported('csv');
  assert.deepEqual([...consolidated.subarray(0, 3)], [239, 187, 191]);
  const csv = consolidated.toString('utf8');
  assert.match(csv, /;"'=ESTAB; ""A""";/);
  assert.match(csv, /;"Excluído";"Manual";-18,00;0,00;0,00;/);
  const individual = (await exported('csv-person', 2)).toString('utf8');
  assert.match(individual, /"Tayara".*;40,00;""\r\n/);
  assert.doesNotMatch(individual, /Excluído|ESTAB/);

  fs.writeFileSync(file, pdf('COMERCIO DE TESTE - Parcela 02/03'));
  const installment = await importInvoice();
  const entry = (await read(installment)).lancamentos[0];
  const categories = await call('company-categories');
  assert(categories.some(category => category.nome === 'Combustível'));
  const market = categories.find(category => category.nome === 'Mercado');
  const edited = await call('entry-save', { ...entry, estabelecimento: 'Descrição corrigida', empresa_nome: 'Empresa de Teste',
    categoria_id: market.id });
  assert.equal(edited.lancamentos[0].descricao_pdf, 'COMERCIO DE TESTE - Parcela 02/03');
  assert.equal(edited.lancamentos[0].empresa_nome, 'Empresa de Teste');
  assert.equal(edited.lancamentos[0].empresa_categoria, 'Mercado');
  const spending = await call('invoice-report', installment.id);
  assert.deepEqual(spending.consumption, [{ name: 'Mercado', spent: 10000, credits: 0, net: 10000, count: 1 }]);
  fs.writeFileSync(file, pdf('COMERCIO DE TESTE - Parcela 03/03'));
  const next = await call('pdf-pick');
  assert.equal(next.result.lancamentos[0].empresa_nome, 'Empresa de Teste');
  assert.equal(next.result.lancamentos[0].empresa_categoria, 'Mercado');
  const named = await call('invoice-rename', { id: first.id, nome: 'Fatura da casa' });
  assert.equal(named.fatura.status, 'fechada');
  assert.equal(named.fatura.nome_exibicao, 'Fatura da casa');
  assert.equal((await call('invoice-report', first.id)).name, 'Fatura da casa');
  const reset = await call('invoice-rename', { id: first.id, nome: '' });
  assert.equal(reset.fatura.nome_exibicao, 'Dezembro - Cartão Teste');

  const family = (await call('companies-list')).find(company => company.nome === 'Loja da Família');
  const merchant = edited.lancamentos[0].empresa_id;
  await reject('company-unlink', { lancamento_id: first.entry, empresa_id: merchant }, /vínculo mudou/);
  await call('company-unlink', { lancamento_id: first.entry, empresa_id: family.id });
  const unlinked = await read(first);
  assert.equal(unlinked.fatura.status, 'fechada');
  assert.equal(unlinked.lancamentos[0].empresa_id, null);
  assert.equal(unlinked.lancamentos[0].descricao_pdf, 'LOJA EXEMPLO');
  assert.equal(unlinked.indicadores.soma, closed.indicadores.soma);
  assert.deepEqual(unlinked.lancamentos[0].distribuicoes, closed.lancamentos[0].distribuicoes);
  assert.equal(unlinked.historico[0].acao, 'empresa_desvinculada');
  assert.equal((await read(second)).lancamentos[0].empresa_id, null);
  assert.deepEqual((await call('companies-list')).find(company => company.id === family.id).descricoes, []);

  const inheritedId = await call('invoice-import', { ...next, meta: { banco: 'Banco Teste' } });
  const [inherited] = (await call('invoice-get', inheritedId)).lancamentos;
  assert.equal(inherited.empresa_id, merchant);
  await call('company-unlink', { lancamento_id: inherited.id, empresa_id: merchant });
  await db.open(directory);
  assert.equal((await call('pdf-pick')).result.lancamentos[0].empresa_id, null);
  assert.equal((await read(installment)).lancamentos[0].empresa_id, merchant);
  assert.equal((await call('invoice-get', inheritedId)).lancamentos[0].empresa_id, null);
  await call('company-link', { lancamento_id: inherited.id, empresa_id: family.id });
  assert.equal((await call('pdf-pick')).result.lancamentos[0].empresa_id, family.id);
  await call('company-unlink', { descricao: inherited.descricao_pdf, empresa_id: family.id });
  assert.equal((await call('pdf-pick')).result.lancamentos[0].empresa_id, null);

  fs.writeFileSync(file, pdf('LOJA EXEMPLO'));
  assert.equal((await call('pdf-pick')).result.lancamentos[0].empresa_id, null);

  const importInstallments = async (index, period, card = 1, options) => {
    fs.writeFileSync(file, pdf(`Compra parcelada de teste - Parcela ${index}/03`, options));
    return call('invoice-import', { ...await call('pdf-pick'), meta: {
      banco: 'Banco Teste', periodo: period, total_centavos: 10000, cartao_sem_final: card,
    } });
  };
  const authorizedSource = await importInstallments('01', '12/2026');
  const [source] = (await call('invoice-get', authorizedSource)).lancamentos;
  await reject('installments-authorize', { id: source.id, autorizado: true }, /fatura fechada/);
  await split({ entry: source.id }, 6000);
  await call('invoice-review', { id: authorizedSource, confirmado: true, revisao_pdf: 'Conferência da compra parcelada.',
    periodo_liquido: 10000, a_pagar: 10000, saldo_anterior: 0, pagamentos_anteriores: 0, ajustes_externos: 0 });
  await close({ id: authorizedSource });
  const beforeConsent = await importInstallments('02', '01/2027');
  assert.deepEqual((await call('invoice-get', beforeConsent)).lancamentos[0].distribuicoes, []);
  const enabled = await call('installments-authorize', { id: source.id, autorizado: true });
  assert.equal(enabled.lancamentos[0].repeticao_parcelas_autorizada, true);

  await call('card-save', { banco: 'Banco Teste', nome: 'Outro Cartão', final: '4567', titular_id: 1 });
  for (const id of [
    await importInstallments('02', '01/2027', 2),
    await importInstallments('02', '01/2027', null),
    await importInstallments('02', '02/2027'),
    await importInstallments('02', '01/2027', 1, { duplicate: true }),
  ]) assert((await call('invoice-get', id)).lancamentos.every(row => !row.distribuicoes.length));

  const copiedId = await importInstallments('02', '01/2027', 1, { amount: '100,01' });
  const copied = await call('invoice-get', copiedId);
  assert.equal(copied.fatura.status, 'rascunho');
  assert.deepEqual(copied.lancamentos[0].distribuicoes.map(part => part.valor_centavos), [6001, 4000]);
  assert.equal(copied.historico[0].acao, 'parcela_distribuida');
  assert.equal(JSON.parse(copied.historico[0].depois).origem.lancamento_id, source.id);
  assert.deepEqual((await call('invoice-get', beforeConsent)).lancamentos[0].distribuicoes, []);

  await call('invoice-reopen', { id: authorizedSource, confirmado: true, justificativa: 'Conferência temporária.' });
  const whileReopened = await importInstallments('03', '02/2027');
  assert.deepEqual((await call('invoice-get', whileReopened)).lancamentos[0].distribuicoes, []);
  await close({ id: authorizedSource });
  const last = await importInstallments('03', '02/2027');
  assert.deepEqual((await call('invoice-get', last)).lancamentos[0].distribuicoes.map(part => part.valor_centavos), [6000, 4000]);
  await call('installments-authorize', { id: source.id, autorizado: false });
  await db.open(directory);
  const afterRevoke = await importInstallments('03', '02/2027');
  assert.deepEqual((await call('invoice-get', afterRevoke)).lancamentos[0].distribuicoes, []);
  assert.equal((await call('invoice-get', copiedId)).lancamentos[0].distribuicoes.length, 2);
});

test('redistribui um estorno de três participantes sem perder centavos', () => {
  const result = allocate(-10001, [{ pessoa_id: 1, peso: 1 }, { pessoa_id: 2, peso: 1 }, { pessoa_id: 3, peso: 1 }]);
  assert.deepEqual(result.map(share => share.valor_centavos), [-3334, -3334, -3333]);
});
