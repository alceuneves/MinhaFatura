const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, nativeImage, safeStorage, Notification } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');
const { extract } = require('./pdf');
const lifecycle = require('./lifecycle');
const memory = require('./memory');
const companies = require('./companies');
const installments = require('./installments');
const { getReport } = require('./reports');
const { selectExport } = require('./exports');
const { maxPdf, pdfLocation, pdfPath, installPdf } = require('./documents');
const { registerDrive } = require('./drive-ipc');
const { startUpdates } = require('./updates');
let window, currentUser = null;
const hash = (password, salt = crypto.randomBytes(16).toString('hex')) => salt + ':' + crypto.scryptSync(password, salt, 64).toString('hex');
const safe = fn => async (_event, ...args) => { try { return { ok:true, data:await fn(...args) }; } catch (error) { return { ok:false, error:error.message }; } };
function auth() { if (!currentUser) throw Error('Faça login novamente.'); }
const audit = (fatura, lancamento, action, before, after) =>
  lifecycle.audit(fatura, lancamento, currentUser.id, action, before, after);

function invoice(id) {
  auth();
  const fatura = lifecycle.getInvoice(id);
  const lancamentos = companies.annotate(lifecycle.entriesFor(id));
  installments.annotate(fatura, lancamentos);
  const referencia = lifecycle.review(id);
  const { indicators, problems } = lifecycle.assess(fatura, lancamentos, referencia);
  const sugestoes = memory.suggestions(fatura, lancamentos);
  const pdfData = db.get('SELECT metadados FROM fatura_dados_pdf WHERE fatura_id=?', [id]);
  return { fatura, lancamentos, referencia, sugestoes, problemas: problems, indicadores: indicators,
    dados_pdf: pdfData ? JSON.parse(pdfData.metadados) : null,
    categorias: companies.categories(),
    arquivo: db.get('SELECT nome FROM fatura_arquivos WHERE fatura_id=? ORDER BY id DESC LIMIT 1', [id]),
    pessoas: db.all('SELECT * FROM pessoas ORDER BY nome'),
    cartoes: db.all('SELECT c.*,b.nome banco,p.nome titular FROM cartoes c LEFT JOIN bancos b ON b.id=c.banco_id LEFT JOIN pessoas p ON p.id=c.titular_id ORDER BY c.id'),
    historico: db.all('SELECT h.*,u.nome usuario FROM historico_alteracoes h LEFT JOIN usuarios u ON u.id=h.usuario_id WHERE h.fatura_id=? ORDER BY h.id DESC', [id]),
    ciclos: lifecycle.history(id),
  };
}

function readInvoiceFile(source) {
  const stat = fs.statSync(source);
  if (!stat.isFile() || stat.size > maxPdf) throw Error('Selecione um arquivo PDF de até 25 MB.');
  const bytes = fs.readFileSync(source);
  if (bytes.subarray(0, 5).toString() !== '%PDF-') throw Error('Arquivo não é um PDF válido.');
  return bytes;
}

function getEntry(id) {
  const entry = db.get('SELECT * FROM lancamentos WHERE id=?', [id]);
  if (!entry) throw Error('Lançamento não encontrado.');
  return entry;
}

function entryValues(entry) {
  const description = typeof entry.estabelecimento === 'string' ? entry.estabelecimento.trim() : '';
  if (!description || !Number.isSafeInteger(entry.valor_centavos) || Math.abs(entry.valor_centavos) > 999999999999) {
    throw Error('Informe uma descrição e um valor válido.');
  }
  if (!lifecycle.types.includes(entry.tipo)) throw Error('Classifique o lançamento.');
  return [entry.data || '', description, entry.parcela || '', entry.valor_centavos, entry.cartao_id || null, entry.tipo];
}

function linkEntryCompany(entry, inputName, categoryId) {
  const name = typeof inputName === 'string' ? inputName.trim() : '';
  if (!name) {
    if (categoryId != null) throw Error('Informe o nome da empresa para salvar a categoria.');
    return;
  }
  const descricao = companies.original(entry);
  const companyId = companies.findOrCreate(name);
  const previous = companies.link(descricao, companyId);
  if (previous?.empresa_id !== companyId) {
    audit(entry.fatura_id, entry.id, 'empresa_vinculada', previous, { descricao, empresa_id: companyId });
  }
  if (categoryId != null) saveCompanyCategory(companyId, categoryId, entry);
}

function saveCompanyCategory(companyId, categoryId, entry = null) {
  const previous = companies.categorize(companyId, categoryId);
  if (previous !== categoryId) audit(entry?.fatura_id ?? null, entry?.id ?? null, 'empresa_categoria',
    { empresa_id: companyId, categoria_id: previous }, { empresa_id: companyId, categoria_id: categoryId });
}

async function saveExport(output) {
  const user = currentUser;
  const selection = await dialog.showSaveDialog(window, {
    title: output.title,
    defaultPath: output.filename,
    filters: [{ name: output.label, extensions: [output.extension] }],
  });
  if (selection.canceled || !selection.filePath) return { canceled: true };
  if (user !== currentUser) throw Error('Faça login novamente para exportar.');
  if (path.extname(selection.filePath).toLowerCase() !== '.' + output.extension) {
    throw Error('Use a extensão .' + output.extension + ' ao salvar este arquivo.');
  }
  const data = await output.generate();
  if (user !== currentUser) throw Error('Faça login novamente para exportar.');
  const temporary = path.join(path.dirname(selection.filePath), '.minhafatura-' + crypto.randomUUID() + '.tmp');
  await fs.promises.writeFile(temporary, data, { flag: 'wx' }).catch(async error => {
    if (error.code !== 'EEXIST') await fs.promises.unlink(temporary).catch(() => {});
    throw error;
  });
  try {
    await fs.promises.rename(temporary, selection.filePath);
  } finally {
    await fs.promises.unlink(temporary).catch(() => {});
  }
  return { canceled: false, filename: path.basename(selection.filePath) };
}

function saveSplit(entry, shares, action, source = null) {
  if (entry.excluido) throw Error('Lançamento indisponível.');
  const before = db.all('SELECT pessoa_id,valor_centavos FROM distribuicoes WHERE lancamento_id=?', [entry.id]);
  const previousPeople = new Set(before.map(part => part.pessoa_id));
  const values = shares.filter(part => part.valor_centavos !== 0)
    .map(({ pessoa_id, valor_centavos }) => ({ pessoa_id, valor_centavos }));
  if (values.some(part => !Number.isSafeInteger(part.valor_centavos) ||
      Math.sign(part.valor_centavos) !== Math.sign(entry.valor_centavos) ||
      !db.get('SELECT id FROM pessoas WHERE id=? AND (ativo=1 OR ?)', [part.pessoa_id, previousPeople.has(part.pessoa_id) ? 1 : 0]))) {
    throw Error('Verifique as pessoas e o sinal dos valores distribuídos.');
  }
  if (new Set(values.map(part => part.pessoa_id)).size !== values.length) throw Error('Pessoa duplicada.');
  if (values.reduce((sum, part) => sum + part.valor_centavos, 0) !== entry.valor_centavos) {
    throw Error('A soma da distribuição deve ser exatamente igual ao lançamento.');
  }
  db.run('DELETE FROM distribuicoes WHERE lancamento_id=?', [entry.id]);
  for (const part of values) {
    db.run('INSERT INTO distribuicoes(lancamento_id,pessoa_id,valor_centavos) VALUES (?,?,?)',
      [entry.id, part.pessoa_id, part.valor_centavos]);
  }
  audit(entry.fatura_id, entry.id, action, before, source ? { origem: source, distribuicoes: values } : values);
}
function register() {
  registerDrive({ handle: (name, handler) => ipcMain.handle(name, safe(handler)), profile: app.getPath('userData'),
    safeStorage, openExternal: url => shell.openExternal(url), getUser: () => currentUser, logout: () => { currentUser = null; },
    async pickClient() {
      const result = await dialog.showOpenDialog(window, { title: 'Importar cliente OAuth do Google', properties: ['openFile'],
        filters: [{ name: 'JSON', extensions: ['json'] }] });
      return result.canceled ? null : result.filePaths[0];
    },
  });
  ipcMain.handle('setup-status', safe(()=>({ needsSetup:!db.get('SELECT id FROM usuarios LIMIT 1') })));
  ipcMain.handle('setup', safe(({nome,login,senha})=>{ if(db.get('SELECT id FROM usuarios LIMIT 1')) throw Error('Usuário inicial já criado.'); if(!nome||!login||!senha||senha.length<8) throw Error('Informe nome, login e senha com ao menos 8 caracteres.'); db.run('INSERT INTO usuarios(nome,login,senha_hash) VALUES (?,?,?)',[nome,login,hash(senha)]); return true; }));
  ipcMain.handle('login', safe(({login,senha})=>{const u=db.get('SELECT * FROM usuarios WHERE login=? AND ativo=1',[login]); if(!u) throw Error('Credenciais inválidas.'); const [salt,digest]=u.senha_hash.split(':'); const supplied=crypto.scryptSync(senha,salt,64); if(!crypto.timingSafeEqual(supplied,Buffer.from(digest,'hex'))) throw Error('Credenciais inválidas.'); currentUser={id:u.id,nome:u.nome}; return currentUser;}));
  ipcMain.handle('logout',safe(()=>{currentUser=null;return true;}));
  ipcMain.handle('overview',safe(()=>{auth();return {user:currentUser,pessoas:db.all('SELECT * FROM pessoas ORDER BY nome'),cartoes:db.all('SELECT c.*,b.nome banco,p.nome titular FROM cartoes c LEFT JOIN bancos b ON b.id=c.banco_id LEFT JOIN pessoas p ON p.id=c.titular_id ORDER BY c.id'),faturas:lifecycle.listInvoices()};}));
  ipcMain.handle('person-save',safe(p=>{auth();if(!p.nome||!p.nome.trim()) throw Error('Informe o nome.'); if(p.id) db.run('UPDATE pessoas SET nome=?,identificacao=?,ativo=? WHERE id=?',[p.nome.trim(),p.identificacao||'',p.ativo?1:0,p.id]); else db.run('INSERT INTO pessoas(nome,identificacao) VALUES (?,?)',[p.nome.trim(),p.identificacao||'']);return true;}));
  ipcMain.handle('card-save',safe(c=>{auth();if(!c.banco||!c.nome||!/^\d{4}$/.test(c.final)||!c.titular_id) throw Error('Preencha banco, nome, quatro dígitos finais e titular.');let b=db.get('SELECT id FROM bancos WHERE nome=?',[c.banco.trim()]);const bankId=b?b.id:db.run('INSERT INTO bancos(nome) VALUES (?)',[c.banco.trim()]);const id=c.id||db.run('INSERT INTO cartoes(banco_id,nome,final,titular_id) VALUES (?,?,?,?)',[bankId,c.nome.trim(),c.final,c.titular_id]);if(c.id)db.run('UPDATE cartoes SET banco_id=?,nome=?,final=?,titular_id=?,ativo=? WHERE id=?',[bankId,c.nome.trim(),c.final,c.titular_id,c.ativo?1:0,id]);db.run('DELETE FROM cartao_pessoas WHERE cartao_id=?',[id]);for(const person of new Set([Number(c.titular_id),...(c.pessoas||[]).map(Number)]))db.run('INSERT INTO cartao_pessoas(cartao_id,pessoa_id) VALUES (?,?)',[id,person]);return true;}));
  ipcMain.handle('pdf-pick', safe(async () => {
    auth();
    const user = currentUser;
    const selection = await dialog.showOpenDialog(window, { properties: ['openFile'], filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (selection.canceled) return null;
    const source = selection.filePaths[0];
    const bytes = readInvoiceFile(source);
    const result = await extract(bytes);
    if (user !== currentUser) throw Error('Faça login novamente para importar.');
    companies.annotate(result.lancamentos);
    return { source, name: path.basename(source), hash: crypto.createHash('sha256').update(bytes).digest('hex'), result };
  }));
  ipcMain.handle('invoice-import', safe(async ({ source, hash: pdfHash, meta, pendencia }) => {
    auth();
    const user = currentUser;
    const bytes = readInvoiceFile(source);
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== pdfHash) throw Error('O PDF foi alterado após a prévia.');
    const result = await extract(bytes);
    if (user !== currentUser) throw Error('Faça login novamente para importar.');
    if (!result.lancamentos.length) throw Error('O PDF precisa ter pelo menos um lançamento reconhecido.');
    const bank = typeof meta.banco === 'string' ? meta.banco.trim() : '';
    if (!bank) throw Error('Informe o banco.');
    if (meta.total_centavos != null && !Number.isSafeInteger(meta.total_centavos)) throw Error('Informe um total válido.');
    const notes = [result.pendencia,
      result.ignorados.some(row => !row.motivo) ? 'Revise as linhas ignoradas e confira o total com o PDF.' : null,
      typeof pendencia === 'string' ? pendencia.trim() : null,
    ].filter(Boolean).join(' ') || null;
    const filename = path.basename(source);
    let savedFile;
    try {
      return db.transaction(() => {
        const registered = db.get('SELECT id FROM bancos WHERE nome=? COLLATE NOCASE', [bank]);
        const bankId = registered?.id ?? db.run('INSERT INTO bancos(nome) VALUES (?)', [bank]);
        const missingCard = meta.cartao_sem_final ?? null;
        if (missingCard !== null && (!Number.isSafeInteger(missingCard) ||
            !db.get('SELECT id FROM cartoes WHERE id=? AND banco_id=? AND ativo=1', [missingCard, bankId]))) {
          throw Error('Selecione um cartão ativo da instituição informada.');
        }
        const id = db.run('INSERT INTO faturas(banco_id,periodo,vencimento,total_centavos,pendencia) VALUES (?,?,?,?,?)',
          [bankId, meta.periodo || '', meta.vencimento || '', meta.total_centavos ?? null, notes]);
        savedFile = installPdf(app.getPath('userData'), bytes, pdfHash);
        db.run('INSERT INTO fatura_arquivos(fatura_id,nome,caminho,hash) VALUES (?,?,?,?)', [id, filename, pdfLocation(pdfHash), pdfHash]);
        if (result.metadados) db.run('INSERT INTO fatura_dados_pdf VALUES (?,?)', [id, JSON.stringify(result.metadados)]);
        for (const entry of result.lancamentos) {
          const cards = entry.cartao_pdf_final
            ? db.all('SELECT id FROM cartoes WHERE banco_id=? AND final=? AND ativo=1', [bankId, entry.cartao_pdf_final]) : [];
          const card = entry.cartao_pdf_final ? (cards.length === 1 ? cards[0].id : null) : missingCard;
          const entryId = db.run(`INSERT INTO lancamentos
            (fatura_id,data,estabelecimento,parcela,valor_centavos,tipo,pagina,texto_origem,cartao_id) VALUES (?,?,?,?,?,?,?,?,?)`,
          [id, entry.data, entry.estabelecimento, entry.parcela, entry.valor_centavos, entry.tipo, entry.pagina, entry.texto_origem, card]);
          if (entry.cartao_pdf_final) db.run('INSERT INTO lancamento_dados_pdf VALUES (?,?)', [entryId, entry.cartao_pdf_final]);
        }
        audit(id, null, 'importacao', null, { quantidade: result.lancamentos.length, arquivo: filename });
        installments.repeat(lifecycle.getInvoice(id), lifecycle.entriesFor(id), lifecycle.entriesFor, (entry, shares, origin) => {
          saveSplit(entry, shares, 'parcela_distribuida', { fatura_id: origin.fatura_id, lancamento_id: origin.id, parcela: origin.parcela });
        });
        return id;
      });
    } catch (error) {
      if (savedFile) { try { fs.unlinkSync(savedFile); } catch {} }
      throw error;
    }
  }));
  ipcMain.handle('invoice-get',safe(invoice));
  ipcMain.handle('invoice-rename', safe(({ id, nome }) => {
    auth();
    lifecycle.rename(id, nome, currentUser.id);
    return invoice(id);
  }));
  ipcMain.handle('invoice-report', safe(id => {
    auth();
    return getReport(id);
  }));
  ipcMain.handle('invoice-export', safe(async ({ id, format, personId }) => {
    auth();
    const output = selectExport(getReport(id), format, personId);
    return saveExport({ ...output, title: 'Salvar relatório da fatura', label: output.extension === 'xlsx' ? 'Planilha Excel' : 'Arquivo CSV' });
  }));
  ipcMain.handle('report-image', safe(async ({ id, personId, kind = 'person', action, png }) => {
    auth();
    const validId = value => Number.isSafeInteger(value) && value > 0;
    if (!['copy', 'save'].includes(action) || !['person', 'consumption'].includes(kind) || !validId(id) ||
        ((kind === 'person' || personId != null) && !validId(personId)) ||
        !(png instanceof Uint8Array) || png.byteLength < 24 || png.byteLength > 12 * 1024 * 1024) {
      throw Error('Não foi possível receber a imagem do relatório.');
    }
    const data = Buffer.from(png);
    const width = data.readUInt32BE(16);
    const height = data.readUInt32BE(20);
    if (!data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
        width < 1 || width > 1600 || height < 1 || height > 18000) {
      throw Error('A imagem do relatório é inválida.');
    }
    if (action === 'copy') {
      const image = nativeImage.createFromBuffer(data);
      if (image.isEmpty()) throw Error('Não foi possível copiar a imagem.');
      clipboard.writeImage(image);
      return { copied: true };
    }
    const personSuffix = personId == null ? '' : `-pessoa-${personId}`;
    const consumption = kind === 'consumption';
    return saveExport({ title: consumption ? 'Salvar imagem do consumo' : 'Salvar imagem dos lançamentos',
      label: 'Imagem PNG', extension: 'png',
      filename: `fatura-${id}${consumption ? '-consumo' : ''}${personSuffix}.png`, generate: () => data });
  }));
  const entryMutation = fn => safe(payload => {
    auth();
    const entry = getEntry(typeof payload === 'number' ? payload : payload.id);
    db.transaction(() => {
      lifecycle.requireDraft(entry.fatura_id);
      fn(entry, payload);
    });
    return invoice(entry.fatura_id);
  });
  ipcMain.handle('entry-save', entryMutation((entry, input) => {
    db.run('UPDATE lancamentos SET data=?,estabelecimento=?,parcela=?,valor_centavos=?,cartao_id=?,tipo=? WHERE id=?',
      [...entryValues(input), entry.id]);
    const updated = getEntry(entry.id);
    audit(entry.fatura_id, entry.id, 'edicao', entry, updated);
    linkEntryCompany(updated, input.empresa_nome, input.categoria_id);
  }));
  ipcMain.handle('entry-add', safe(input => {
    auth();
    db.transaction(() => {
      lifecycle.requireDraft(input.fatura_id);
      const id = db.run('INSERT INTO lancamentos(fatura_id,data,estabelecimento,parcela,valor_centavos,cartao_id,tipo,origem) VALUES (?,?,?,?,?,?,?,?)',
        [input.fatura_id, ...entryValues(input), 'manual']);
      audit(input.fatura_id, id, 'adicao', null, getEntry(id));
    });
    return invoice(input.fatura_id);
  }));
  ipcMain.handle('entry-toggle', entryMutation(entry => {
    db.run('UPDATE lancamentos SET excluido=? WHERE id=?', [entry.excluido ? 0 : 1, entry.id]);
    audit(entry.fatura_id, entry.id, entry.excluido ? 'restauracao' : 'exclusao', entry, getEntry(entry.id));
  }));
  ipcMain.handle('split-save', entryMutation((entry, input) => saveSplit(entry, input.shares, 'distribuicao')));
  ipcMain.handle('installments-authorize', safe(({ id, autorizado }) => {
    auth();
    if (typeof autorizado !== 'boolean') throw Error('Confirme a opção de repetir a divisão.');
    const entry = getEntry(id);
    db.transaction(() => {
      const fatura = lifecycle.getInvoice(entry.fatura_id);
      installments.authorize(fatura, lifecycle.entriesFor(entry.fatura_id), id, autorizado);
      audit(entry.fatura_id, id, autorizado ? 'parcelas_autorizadas' : 'parcelas_desativadas', null, { parcela: entry.parcela });
    });
    return invoice(entry.fatura_id);
  }));
  ipcMain.handle('invoice-review', safe(({ id, ...input }) => {
    auth();
    lifecycle.saveReview(id, input, currentUser.id);
    return invoice(id);
  }));
  ipcMain.handle('invoice-pdf', safe(async id => {
    auth();
    const file = db.get('SELECT fatura_id, caminho, hash FROM fatura_arquivos WHERE fatura_id=? ORDER BY id DESC LIMIT 1', [id]);
    if (!file) throw Error('PDF original indisponível.');
    const message = await shell.openPath(pdfPath(app.getPath('userData'), file));
    if (message) throw Error('Não foi possível abrir o PDF original.');
  }));
  for (const [channel, action] of [['invoice-close', 'fechamento'], ['invoice-reopen', 'reabertura']]) {
    ipcMain.handle(channel, safe(({ id, justificativa, confirmado }) => {
      auth();
      if (confirmado !== true) throw Error('Confirme a operação.');
      lifecycle.transition(id, action, currentUser.id, justificativa);
      return invoice(id);
    }));
  }

  ipcMain.handle('suggestion-decide', entryMutation((entry, input) => {
    const choices = invoice(entry.fatura_id).sugestoes[entry.id] || [];
    const suggestion = choices.find(choice => choice.id === input.regra && choice.token === input.token);
    if (!suggestion) throw Error('A sugestão mudou. Abra a fatura novamente para revisá-la.');
    if (!['aceita', 'rejeitada', 'desativada'].includes(input.acao)) throw Error('Ação inválida.');
    if (input.acao === 'aceita') {
      if (input.confirmado !== true) throw Error('Confirme a divisão sugerida.');
      saveSplit(entry, suggestion.distribuicoes, 'sugestao_aceita');
    } else {
      audit(entry.fatura_id, entry.id, 'sugestao_' + input.acao, null, suggestion);
    }
    memory.record(entry, suggestion, currentUser.id, input.acao);
    if (input.acao === 'desativada') memory.setStatus(suggestion.id, 'desativada', currentUser.id, entry.fatura_id);
  }));
  ipcMain.handle('memory-list', safe(() => { auth(); return memory.list(); }));
  ipcMain.handle('memory-status', safe(({ id, acao }) => {
    auth();
    if (!['desativada', 'reativada', 'excluida'].includes(acao)) throw Error('Ação inválida.');
    db.transaction(() => memory.setStatus(id, acao, currentUser.id));
  }));
  ipcMain.handle('memory-edit', safe(({ id, shares }) => {
    auth();
    db.transaction(() => memory.editRule(id, shares, currentUser.id));
  }));
  ipcMain.handle('memory-permanent', safe(id => {
    auth();
    const entry = getEntry(id);
    const { fatura, lancamentos } = invoice(entry.fatura_id);
    db.transaction(() => memory.makePermanent(fatura, lancamentos.find(row => row.id === id), currentUser.id));
  }));

  ipcMain.handle('companies-list', safe(() => { auth(); return companies.list(); }));
  ipcMain.handle('company-categories', safe(() => { auth(); return companies.categories(); }));
  ipcMain.handle('category-create', safe(name => {
    auth();
    return db.transaction(() => {
      const category = companies.saveCategory(name);
      audit(null, null, 'categoria_criada', null, category);
      return category;
    });
  }));
  ipcMain.handle('company-save', safe(input => {
    auth();
    return db.transaction(() => {
      const before = input.id ? db.get('SELECT * FROM empresas WHERE id=?', [input.id]) : null;
      const id = companies.save(input);
      if (Object.hasOwn(input, 'categoria_id')) saveCompanyCategory(id, input.categoria_id);
      audit(null, null, 'empresa_salva', before, db.get('SELECT * FROM empresas WHERE id=?', [id]));
      return id;
    });
  }));
  ipcMain.handle('company-link', safe(input => {
    auth();
    return db.transaction(() => {
      const entry = input.lancamento_id ? getEntry(input.lancamento_id) : null;
      const description = entry ? companies.original(entry) : input.descricao;
      if (typeof description !== 'string') throw Error('Informe a descrição da fatura.');
      const companyId = input.empresa_id || companies.findOrCreate(typeof input.nome === 'string' ? input.nome : '');
      const previous = companies.link(description, companyId);
      if (input.categoria_id != null) saveCompanyCategory(companyId, input.categoria_id, entry);
      audit(entry?.fatura_id ?? null, entry?.id ?? null, 'empresa_vinculada', previous,
        { descricao: description, empresa_id: companyId });
    });
  }));
  ipcMain.handle('company-unlink', safe(({ lancamento_id, descricao, empresa_id }) => {
    auth();
    const entry = lancamento_id == null ? null : getEntry(lancamento_id);
    const description = entry ? companies.original(entry) : descricao;
    if (typeof description !== 'string' || !Number.isSafeInteger(empresa_id) || empresa_id < 1) {
      throw Error('Selecione a descrição e a empresa vinculada.');
    }
    return db.transaction(() => {
      const previous = companies.unlink(description, empresa_id);
      if (previous) audit(entry?.fatura_id ?? null, entry?.id ?? null, 'empresa_desvinculada', previous, null);
    });
  }));
}
if (app.isPackaged && process.platform === 'win32') {
  app.setAppUserModelId('br.minhafatura.desktop');
  const customProfile = app.commandLine.getSwitchValue('user-data-dir');
  const profile = customProfile ? path.resolve(customProfile) : path.join(app.getPath('appData'), 'minha-fatura');
  fs.mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => { if (window?.isMinimized()) window.restore(); window?.focus(); });
  app.whenReady().then(async () => {
    await db.open(app.getPath('userData'));
    register();
    window = new BrowserWindow({
      width: 1400, height: 900, minWidth: 550, minHeight: 600, backgroundColor: '#09121c',
      icon: path.join(__dirname, 'ui', 'assets', 'minhafatura.png'),
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    window.setMenuBarVisibility(false);
    window.loadFile(path.join(__dirname, 'ui', 'index.html'));
    startUpdates(app, window, Notification);
  });
} else {
  app.quit();
}
app.on('window-all-closed',()=>app.quit());
