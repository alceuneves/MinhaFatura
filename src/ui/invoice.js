const dateTime = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo',
});
const timestamp = value => dateTime.format(new Date(value.replace(' ', 'T') + 'Z'));
const sumShares = entry => entry.distribuicoes.reduce((sum, share) => sum + share.valor_centavos, 0);
const invoiceStatus = value => value === 'fechada' ? 'Fechada' : 'Rascunho';
const statuses = { fechamento: 'Fechamento', reabertura: 'Reabertura', edicao: 'Edição de lançamento',
  adicao: 'Lançamento manual', exclusao: 'Exclusão', restauracao: 'Restauração', distribuicao: 'Divisão manual',
  conferencia_pdf: 'Conferência do PDF', sugestao_aceita: 'Sugestão aceita', sugestao_rejeitada: 'Sugestão rejeitada',
  sugestao_desativada: 'Sugestão desativada', empresa_vinculada: 'Empresa vinculada', empresa_desvinculada: 'Empresa desvinculada',
  parcelas_autorizadas: 'Repetição de divisão autorizada', parcelas_desativadas: 'Repetição de divisão desativada',
  parcela_distribuida: 'Divisão copiada de parcela anterior',
  empresa_categoria: 'Categoria da empresa', fatura_nome: 'Nome da fatura', importacao: 'Importação' };
const typeLabels = { compra: 'Compra', estorno: 'Estorno', credito: 'Crédito', tarifa: 'Tarifa', juros: 'Juros', outro: 'Outros' };

function entryDescription(entry) {
  const source = entry.descricao_pdf || entry.estabelecimento;
  const company = entry.empresa_nome ? ` <span class="company-name">(${e(entry.empresa_nome)})</span>` : '';
  const correction = source === entry.estabelecimento ? '' : `<div class="muted small">Descrição corrigida: ${e(entry.estabelecimento)}</div>`;
  const category = entry.empresa_categoria ? `<div class="muted small">${e(entry.empresa_categoria)}</div>` : '';
  return e(source) + company + category + correction;
}

const invoiceCard = (label, value) => `<div class="card">${e(label)}<strong>${e(value)}</strong></div>`;

function issueList(problems, title) {
  if (!problems.length) return '';
  return `<details class="warning issue-list" ${problems.length === 1 ? 'open' : ''}>
    <summary>${e(title)} (${problems.length})</summary><ul>${problems.map((problem, index) => {
      const label = problem.label || {
        add: 'Adicionar lançamento', edit: `Classificar lançamento #${problem.entryId}`,
        split: `Dividir lançamento #${problem.entryId}`,
      }[problem.target];
      return `<li><span>${e(problem.message)}</span> <button type="button" class="issue-link" data-issue="${index}">${e(label)}</button></li>`;
    }).join('')}</ul></details>`;
}

function bindIssues(problems, open) {
  app.querySelectorAll('[data-issue]').forEach(button => {
    button.onclick = () => open(problems[Number(button.dataset.issue)]);
  });
}

async function openInvoiceIssue(problem) {
  if (state.invoice.fatura.status === 'fechada') return transitionForm(true);
  if (problem.target === 'review') return reviewForm(problem.field);
  if (problem.target === 'add') return entryForm({}, 'edit-description');
  const entry = state.invoice.lancamentos.find(row => row.id === problem.entryId);
  if (!entry || entry.excluido) return notice('O lançamento já mudou. Confira a lista atual.');
  if (problem.target === 'edit') return entryForm(entry, 'edit-tipo');
  if (!state.invoice.pessoas.some(person => person.ativo || entry.distribuicoes.some(share => share.pessoa_id === person.id))) {
    state.invoice = null;
    state.view = 'pessoas';
    await render();
    app.querySelector('#add-person')?.focus();
    return;
  }
  splitForm(entry);
  body.querySelector('.split-amount input')?.focus();
}

function renderInvoice() {
  const { fatura, lancamentos, indicadores, pessoas, referencia, problemas, sugestoes, arquivo, dados_pdf: imported } = state.invoice;
  const closed = fatura.status === 'fechada';
  const personTotals = new Map();
  for (const entry of lancamentos.filter(item => !item.excluido)) {
    for (const share of entry.distribuicoes) {
      const member = personTotals.get(share.pessoa_id) || { total: 0, count: 0 };
      member.total += share.valor_centavos;
      member.count += 1;
      personTotals.set(share.pessoa_id, member);
    }
  }
  const rows = lancamentos.map(entry => {
    const allocated = sumShares(entry);
    const complete = allocated === entry.valor_centavos && entry.distribuicoes.every(share =>
      Math.sign(share.valor_centavos) === Math.sign(entry.valor_centavos));
    const actions = closed
      ? `<button data-source="${entry.id}">Detalhes</button>${!entry.excluido && entry.distribuicoes.length ? `<button data-permanent="${entry.id}">Criar regra</button>` : ''}`
      : `<button data-edit="${entry.id}">Editar</button>
         <button data-split="${entry.id}" ${entry.excluido ? 'disabled' : ''}>Dividir</button>
         <button data-toggle="${entry.id}">${entry.excluido ? 'Restaurar' : 'Excluir'}</button>
         ${sugestoes[entry.id] ? `<button class="accent" data-suggest="${entry.id}">Ver sugestão</button>` : ''}`;
    const canRepeat = entry.repeticao_parcelas_disponivel || entry.repeticao_parcelas_registrada;
    const repeatLabel = entry.repeticao_parcelas_disponivel && !entry.repeticao_parcelas_autorizada
      ? 'Repetir divisão' : 'Desativar repetição';
    return `<tr data-entry-row="${entry.id}" class="${entry.excluido ? 'excluded' : ''}">
      <td>${e(entry.data)}</td><td>${entryDescription(entry)}
      <div class="muted small">#${entry.id} · ${e(typeLabels[entry.tipo] || 'Sem classificação')}${entry.pagina ? ' · p. ' + entry.pagina : ''}</div></td>
      <td>${e(entry.parcela)}</td><td>${e(entry.cartao || (entry.cartao_pdf_final ? 'Final ' + entry.cartao_pdf_final : '—'))}</td>
      <td>${e(entry.distribuicoes.map(share => share.nome).join(', ') || '—')}
        <span class="chart-portion small" hidden></span></td>
      <td>${money(entry.valor_centavos)}</td><td>${money(allocated)}</td>
      <td><span class="badge ${complete ? '' : 'pending'}">${entry.excluido ? 'Excluído' : complete ? 'Conferido' : 'Pendente'}</span></td>
      <td><div class="actions">${actions}<button data-company="${entry.id}">${entry.empresa_nome ? 'Editar empresa' : 'Identificar empresa'}</button>
        ${canRepeat ? `<button type="button" data-repeat="${entry.id}">${repeatLabel}</button>` : ''}</div></td></tr>`;
  }).join('');
  const issues = !closed ? issueList(problemas, 'Pendências para fechar') : '';
  const distribution = pessoas.filter(person => person.ativo || personTotals.has(person.id))
    .map(person => ({ id: person.id, label: person.nome, ...(personTotals.get(person.id) || { total: 0, count: 0 }) }));
  shell(`${fatura.nome_exibicao} · Fatura #${fatura.id}`, `
    <div class="actions invoice-toolbar">
      <button id="back">← Faturas</button>
      <span class="badge ${closed ? '' : 'pending'}">${invoiceStatus(fatura.status)}</span>
      <button id="rename-invoice">Renomear fatura</button>
      ${closed ? '' : '<button id="add-entry">Adicionar lançamento</button><button id="review">Conferir PDF e valores</button>'}
      ${arquivo ? '<button id="source-pdf">Abrir PDF original</button>' : ''}
      <button id="person-view">Por pessoa</button><button id="cycles">Histórico</button>
      <button id="invoice-report" class="accent">Relatório e exportações</button>
      ${closed ? '<button class="primary" id="reopen-invoice">Reabrir fatura</button>'
        : `<button class="primary" id="close-invoice" ${problemas.length ? 'disabled' : ''}>Fechar fatura</button>`}
    </div>${issues}
    <div class="cards invoice-overview">
      ${invoiceCard('Lançamentos ativos', money(indicadores.soma))}
      ${invoiceCard('Distribuído', money(indicadores.distribuido))}
      <div class="card"><div class="label-with-help"><span>Diferença do período</span>${helpBubble('difference', 'Sobre a diferença do período',
        'Este indicador compara os lançamentos ativos com o total líquido registrado na conferência do PDF.')}</div><strong>${money(indicadores.diferenca)}</strong></div>
      ${invoiceCard('Total a pagar no PDF', money(referencia ? referencia.a_pagar : imported?.total_centavos))}
    </div>
    <details class="panel invoice-extra"><summary>Conferência detalhada</summary><div class="cards">
      ${invoiceCard('Líquido do período no PDF', money(referencia ? referencia.periodo_liquido : imported?.periodo_liquido_centavos))}
      ${invoiceCard('Ainda a distribuir (líquido)', money(indicadores.soma - indicadores.distribuido))}
      ${invoiceCard('Compras no PDF', money(referencia?.compras))}
      ${invoiceCard('Créditos e estornos', money(indicadores.tipos.credito + indicadores.tipos.estorno))}
      ${invoiceCard('Pagamentos anteriores no PDF', money(referencia ? referencia.pagamentos_anteriores : imported?.pagamentos_anteriores_centavos))}
      ${invoiceCard('Diferença do total a pagar', money(indicadores.diferenca_a_pagar))}
      ${invoiceCard('Lançamentos pendentes', indicadores.pendentes)}
      ${invoiceCard('Lançamentos com sugestões', Object.keys(sugestoes).length)}
    </div></details>
    <section class="panel invoice-person-panel">
      <div class="title-with-help"><h3>Divisão por pessoa</h3>${helpBubble('invoice-shares', 'Como alterar a pessoa responsável',
        'Use Dividir na linha do lançamento. Você pode atribuir o total a uma pessoa ou informar as participações de várias pessoas.')}</div>
      <p class="muted small">Passe sobre uma pessoa para localizar os lançamentos. Clique para manter o destaque.</p>
      ${reportDistribution(distribution, 'invoice')}
    </section>
    <div class="panel"><div class="top"><h3>Lançamentos</h3>
      <search><input type="search" class="filter" id="filter" aria-label="Filtrar lançamentos" placeholder="Filtrar estabelecimento ou empresa"></search></div>
      <div class="table-wrap"><table class="table"><thead><tr>
        ${['Data', 'Estabelecimento', 'Parcela', 'Cartão', 'Pessoas', 'Valor', 'Distribuído', 'Situação', 'Ações']
          .map(label => `<th scope="col">${label}</th>`).join('')}
      </tr></thead><tbody id="invoice-entries">${rows || '<tr><td colspan="9">Nenhum lançamento.</td></tr>'}</tbody></table></div>
    </div>`);
  const bind = (id, callback) => {
    const button = app.querySelector('#' + id);
    if (button) button.onclick = callback;
  };
  bind('back', async () => { state.invoice = null; await refresh(); });
  bind('add-entry', () => entryForm());
  bind('rename-invoice', renameInvoiceForm);
  bind('review', () => reviewForm());
  bind('cycles', showCycles);
  bind('close-invoice', () => transitionForm(false));
  bind('reopen-invoice', () => transitionForm(true));
  bind('person-view', personView);
  bind('invoice-report', () => openReport(fatura.id));
  bind('source-pdf', () => openSource(fatura.id));
  bindIssues(problemas, problem => openInvoiceIssue(problem).catch(notice));
  bindInvoiceChart(lancamentos);
  app.querySelector('#filter').oninput = event => {
    const query = event.target.value.toLocaleLowerCase('pt-BR');
    app.querySelectorAll('tbody tr').forEach(row => { row.hidden = !row.textContent.toLocaleLowerCase('pt-BR').includes(query); });
  };
  const actions = {
    edit: entryForm, split: entry => splitForm(entry), source: entryDetails, permanent: permanentForm, company: companyLinkForm,
    suggest: suggestionForm, repeat: repeatInstallmentForm,
    toggle: async entry => {
      try { state.invoice = await call('entry-toggle', entry.id); renderInvoice(); } catch (error) { notice(error); }
    },
  };
  for (const [action, callback] of Object.entries(actions)) {
    app.querySelectorAll('[data-' + action + ']').forEach(button => {
      button.onclick = () => callback(lancamentos.find(entry => entry.id === Number(button.dataset[action])));
    });
  }
}

function bindInvoiceChart(entries) {
  const controls = [...app.querySelectorAll('[data-invoice-person]')];
  const indexed = new Map(entries.map(entry => [entry.id, entry]));
  const rows = [...app.querySelectorAll('[data-entry-row]')].map(row => ({
    row, entry: indexed.get(Number(row.dataset.entryRow)), portion: row.querySelector('.chart-portion'),
  }));
  let selected = null;
  let preview = null;
  function highlight() {
    const person = preview ?? selected;
    for (const { row, entry, portion } of rows) {
      const share = entry.excluido ? null : entry.distribuicoes.find(item => item.pessoa_id === person);
      row.classList.toggle('chart-match', Boolean(share));
      portion.hidden = !share;
      portion.textContent = share ? `${share.nome} · ${money(share.valor_centavos)}` : '';
    }
  }
  bindChartPreview(controls, 'invoicePerson', person => { preview = person; highlight(); });
  for (const control of controls) {
    control.onclick = () => {
      const id = Number(control.dataset.invoicePerson);
      selected = selected === id ? null : id;
      for (const button of controls) button.setAttribute('aria-pressed', String(Number(button.dataset.invoicePerson) === selected));
      highlight();
    };
  }
}

function workflowForm(callback, onSuccess = renderInvoice) {
  const form = body.querySelector('form[data-workflow]');
  form.onsubmit = async event => {
    event.preventDefault();
    const submitters = [...form.querySelectorAll('button[type=submit]')];
    submitters.forEach(button => { button.disabled = true; });
    const feedback = form.querySelector('[role=alert]');
    feedback.textContent = '';
    feedback.classList.remove('error');
    try {
      await callback(new FormData(form), event.submitter);
    } catch (error) {
      feedback.textContent = error.message;
      feedback.classList.add('error');
      submitters.forEach(button => { button.disabled = false; });
      return;
    }
    close();
    await onSuccess();
  };
}

const formError = '<div role="alert" class="form-feedback"></div>';
const cancelButton = '<button type="button" data-cancel autofocus>Cancelar</button>';

function repeatInstallmentForm(entry) {
  const enable = entry.repeticao_parcelas_disponivel && !entry.repeticao_parcelas_autorizada;
  showModal(`<h1>${enable ? 'Repetir divisão nas próximas parcelas' : 'Desativar repetição de divisão'}</h1>
    <p><strong>${e(entry.estabelecimento)}</strong> · Parcela ${e(entry.parcela)} · ${e(entry.cartao)}</p>
    <p>${enable
      ? 'Ao importar novas faturas do mesmo cartão, o MinhaFatura usará esta divisão quando identificar com segurança as próximas parcelas desta compra. Você poderá revisar a divisão no rascunho.'
      : 'As próximas importações deixarão de usar esta autorização. As divisões já salvas continuarão disponíveis.'}</p>
    <form data-workflow aria-labelledby="modal-title">
      ${formError}<div class="actions">
        <button type="submit" class="${enable ? 'primary' : 'danger'}">${enable ? 'Autorizar repetição' : 'Desativar repetição'}</button>
        ${cancelButton}</div>
    </form>`);
  workflowForm(async () => {
    state.invoice = await call('installments-authorize', { id: entry.id, autorizado: enable });
  }, () => {
    renderInvoice();
    (app.querySelector(`[data-repeat="${entry.id}"]`) || app.querySelector('main h1'))?.focus();
  });
}

function renameInvoiceForm() {
  const fatura = state.invoice.fatura;
  showModal(`<h1>Renomear fatura</h1><form data-workflow>
    <label for="invoice-name">Nome da fatura</label>
    <p id="invoice-name-hint" class="muted small">Apague o nome para voltar ao padrão: ${e(fatura.nome_padrao)}.</p>
    <input id="invoice-name" name="nome" value="${e(fatura.nome_personalizado || fatura.nome_padrao)}"
      maxlength="100" aria-describedby="invoice-name-hint" autofocus>
    ${formError}<p class="actions"><button type="button" data-cancel>Cancelar</button>
      <button type="submit" class="primary">Salvar nome</button></p>
    </form>`);
  workflowForm(async form => {
    const value = form.get('nome').trim();
    state.invoice = await call('invoice-rename', { id: fatura.id, nome: value === fatura.nome_padrao ? '' : value });
  });
}
async function openSource(id) {
  try { await call('invoice-pdf', id); } catch (error) { notice(error); }
}

function reviewForm(focusField) {
  const { fatura, referencia, arquivo, dados_pdf: imported } = state.invoice;
  const referenceFields = referencia || {
    periodo_liquido: imported?.periodo_liquido_centavos ?? imported?.compras_centavos,
    compras: imported?.compras_centavos,
    a_pagar: imported?.total_centavos,
    saldo_anterior: imported?.saldo_anterior_centavos,
    pagamentos_anteriores: imported?.pagamentos_anteriores_centavos,
  };
  const input = (key, label, required = false) => `<div><label for="${key}">${label}</label>
    <input id="${key}" name="${key}" inputmode="decimal" ${required ? 'required autofocus' : ''}
      value="${referenceFields[key] == null ? '' : fmt(referenceFields[key])}"></div>`;
  showModal(`<h1>Conferir PDF e valores</h1>
    <p>Confira todas as páginas e informe os valores do documento. Use o líquido dos lançamentos do período, incluindo créditos, estornos e encargos do período.</p>
    ${imported && !referencia ? '<p class="muted">Os valores identificados no PDF foram preenchidos para sua revisão.</p>' : ''}
    ${fatura.total_centavos == null ? '' : `<p class="muted">Total informado na importação, sem classificação: ${money(fatura.total_centavos)}</p>`}
    ${fatura.pendencia ? `<p class="warning">${e(fatura.pendencia)}</p>` : ''}
    ${arquivo ? '<button type="button" id="review-pdf">Abrir PDF original</button>' : ''}
    <form data-workflow>
      <div class="grid">
        ${input('periodo_liquido', 'Total líquido do período (R$, obrigatório)', true)}
        ${input('compras', 'Compras do período (R$, opcional)')}
        ${input('a_pagar', 'Total a pagar (R$, opcional)')}
        ${input('saldo_anterior', 'Saldo anterior (R$)')}
        ${input('pagamentos_anteriores', 'Pagamentos anteriores (R$, positivo)')}
        ${input('ajustes_externos', 'Outros ajustes fora do período (R$, com sinal)')}
      </div>
      <p class="small muted">Total a pagar = líquido do período + saldo anterior − pagamentos anteriores + ajustes fora do período. Ao informar o total a pagar, preencha todos os componentes. Use zero quando não se aplicarem.</p>
      <label for="adjustment-notes">Origem dos ajustes fora do período</label>
      <textarea id="adjustment-notes" name="justificativa_ajustes" rows="2">${e(referencia?.justificativa_ajustes)}</textarea>
      <label for="pdf-notes">Como você conferiu o PDF e resolveu as pendências?</label>
      <textarea id="pdf-notes" name="revisao_pdf" rows="3" required>${e(referencia?.revisao_pdf)}</textarea>
      <label class="check"><input type="checkbox" name="confirmado" required> Conferi todas as páginas e resolvi as pendências de importação.</label>
      ${formError}<div class="actions"><button type="submit" class="primary">Salvar conferência</button></div>
    </form>`);
  const pdf = body.querySelector('#review-pdf');
  if (pdf) pdf.onclick = () => openSource(fatura.id);
  if (focusField) document.getElementById(focusField)?.focus();
  workflowForm(async data => {
    const input = Object.fromEntries(data);
    for (const key of ['periodo_liquido', 'compras', 'a_pagar', 'saldo_anterior', 'pagamentos_anteriores', 'ajustes_externos']) {
      input[key] = input[key].trim() ? parseMoney(input[key]) : null;
    }
    state.invoice = await call('invoice-review', { ...input, id: fatura.id, confirmado: data.has('confirmado') });
  });
}

function transitionForm(reopen) {
  const { fatura, indicadores } = state.invoice;
  const description = reopen ? 'A fatura volta a ser editável. O fechamento anterior permanece no histórico.'
    : `O total líquido conferido é ${money(indicadores.soma)}. Ao confirmar, a fatura fica bloqueada para edição e as divisões passam a alimentar sugestões.`;
  showModal(`<h1>${reopen ? 'Reabrir fatura' : 'Fechar fatura'}</h1><p>${description}</p>
    <form data-workflow>
      ${reopen ? '<label for="reason">Justificativa da reabertura</label><textarea id="reason" name="justificativa" rows="3" required autofocus></textarea>' : ''}
      ${formError}<div class="actions">${reopen ? '<button type="button" data-cancel>Cancelar</button>' : cancelButton}
        <button type="submit" class="primary">${reopen ? 'Confirmar reabertura' : 'Confirmar fechamento'}</button>
      </div>
    </form>`);
  workflowForm(async data => {
    state.invoice = await call(reopen ? 'invoice-reopen' : 'invoice-close', {
      id: fatura.id, justificativa: data.get('justificativa'), confirmado: true,
    });
  });
}

function showCycles() {
  const { ciclos, historico, pessoas } = state.invoice;
  const total = snapshot => {
    const shares = pessoas.filter(person => Object.hasOwn(snapshot.pessoas || {}, person.id))
      .map(person => `${e(person.nome)} ${money(snapshot.pessoas[person.id])}`);
    return [`Lançamentos ${money(snapshot.soma)}`, `Distribuído ${money(snapshot.distribuido)}`,
      `A pagar ${money(snapshot.referencia?.a_pagar)}`, ...shares].join(' · ');
  };
  showModal(`<h1>Histórico da fatura</h1><h2>Fechamentos e reaberturas</h2>
    ${ciclos.length ? `<ol class="plain-list">${ciclos.map(cycle => `<li class="history-item">
      <strong>${statuses[cycle.acao]}</strong> · ${timestamp(cycle.criado_em)} · ${e(cycle.usuario)}
      ${cycle.justificativa ? `<p>${e(cycle.justificativa)}</p>` : ''}
      <div>Antes: ${total(cycle.totais.antes)}</div><div>Depois: ${total(cycle.totais.depois)}</div>
      </li>`).join('')}</ol>` : '<p>Nenhum fechamento registrado.</p>'}
    <h2>Alterações</h2>${historyItems(historico)}`);
}

function historyItems(items) {
  return items.length ? `<ul class="plain-list">${items.map(item => `<li class="history-item">
    <strong>${e(statuses[item.acao] || item.acao)}</strong>${item.lancamento_id ? ' · lançamento #' + item.lancamento_id : ''}
    <div class="small muted">${timestamp(item.criado_em)} · ${e(item.usuario)}</div>
    <details><summary>Ver registro</summary><pre>${e(JSON.stringify({
      antes: JSON.parse(item.antes), depois: JSON.parse(item.depois),
    }, null, 2))}</pre></details></li>`).join('')}</ul>` : '<p>Nenhuma alteração registrada.</p>';
}

function entryDetails(entry) {
  showModal(`<h1>Detalhes do lançamento #${entry.id}</h1>
    <p>${entryDescription(entry)} · ${money(entry.valor_centavos)}</p>
    ${entry.texto_origem ? `<p>Página ${entry.pagina} · ${e(entry.texto_origem)}</p>` : ''}
    <ul>${entry.distribuicoes.map(share => `<li>${e(share.nome)} · ${money(share.valor_centavos)}</li>`).join('')}</ul>
    <h2>Alterações</h2>${historyItems(state.invoice.historico.filter(item => item.lancamento_id === entry.id))}`);
}
