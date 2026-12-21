const percent = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2, style: 'percent' });
function patternText(parts) {
  const weight = parts.reduce((sum, part) => sum + part.peso, 0);
  return parts.map(part => `${e(part.nome)} ${percent.format(part.peso / weight)}`).join(' · ');
}

function suggestionForm(entry) {
  const suggestions = state.invoice.sugestoes[entry.id];
  showModal(`<h1>Sugestões de divisão</h1><p>${entryDescription(entry)} · <strong>${money(entry.valor_centavos)}</strong></p>
    <form data-workflow>
      ${suggestions.map(suggestion => `<section class="suggestion">
        <strong>Confiança ${e(suggestion.confianca.toLowerCase())}</strong>
        <p>${e(suggestion.justificativa)} ${suggestion.origem === 'permanente' ? 'Regra permanente.' :
          `Padrão confirmado em ${suggestion.quantidade} ${suggestion.quantidade === 1 ? 'fatura fechada' : 'faturas fechadas'}.`}</p>
        <p class="muted small">Referência: ${e(suggestion.estabelecimento)}${suggestion.cartao ? ' · ' + e(suggestion.cartao) : ''}</p>
        <p>${patternText(suggestion.proporcoes)}</p>
        <ul>${suggestion.distribuicoes.map(share => `<li>${e(share.nome)} · ${money(share.valor_centavos)}</li>`).join('')}</ul>
        <div class="actions"><button type="submit" class="primary" data-rule="${suggestion.id}" value="aceita">Aceitar e aplicar</button>
        <button type="button" data-adjust-rule="${suggestion.id}">Editar divisão</button>
        <button type="submit" data-rule="${suggestion.id}" value="rejeitada">Rejeitar</button>
        <button type="submit" data-rule="${suggestion.id}" value="desativada">Não usar esta regra novamente</button></div>
      </section>`).join('')}
      ${formError}${cancelButton}
    </form>`);
  body.querySelectorAll('[data-adjust-rule]').forEach(button => {
    button.onclick = () => splitForm(entry, suggestions.find(suggestion => suggestion.id === Number(button.dataset.adjustRule)).distribuicoes);
  });
  workflowForm(async (_, button) => {
    if (!button) throw Error('Selecione uma ação para a sugestão.');
    const suggestion = suggestions.find(item => item.id === Number(button.dataset.rule));
    state.invoice = await call('suggestion-decide', {
      id: entry.id, regra: suggestion.id, token: suggestion.token, acao: button.value, confirmado: button.value === 'aceita',
    });
  });
}

function permanentForm(entry) {
  showModal(`<h1>Criar regra permanente</h1>
    <p>${entryDescription(entry)}</p>
    <ul>${entry.distribuicoes.map(share => `<li>${e(share.nome)} · ${money(share.valor_centavos)}</li>`).join('')}</ul>
    <p>Esta divisão será sugerida em faturas futuras do mesmo banco. Cada aplicação pede confirmação.</p>
    <form data-workflow>${formError}<div class="actions">${cancelButton}
    <button class="primary" type="submit">Criar regra permanente</button></div></form>`);
  workflowForm(() => call('memory-permanent', entry.id), renderMemoryFromInvoice);
}

function renderMemoryFromInvoice() {
  state.invoice = null;
  state.view = 'memoria';
  return renderMemory();
}

async function renderMemory() {
  const rules = await call('memory-list');
  if (state.view !== 'memoria' || state.invoice) return;
  const cards = rules.map(rule => {
    const status = rule.excluida ? 'Excluída' : rule.ativo ? 'Ativa' : 'Desativada';
    const label = rule.origem === 'permanente' ? 'Permanente' : `${rule.quantidade} fatura(s) fechada(s) de origem`;
    const activity = { criada: 'Criada', criada_por_edicao: 'Criada por edição', substituida: 'Substituída',
      desativada: 'Desativada', reativada: 'Reativada', excluida: 'Excluída', aceita: 'Sugestão aceita', rejeitada: 'Sugestão rejeitada' };
    return `<article class="panel workflow-card"><h3>${e(rule.nome_original)}</h3>
      <p class="muted">${e(rule.banco)} · ${e(rule.cartao || 'Cartão não identificado')} · ${e(typeLabels[rule.tipo])}</p>
      <p>${patternText(rule.proporcoes)}</p><p>${status} · ${label}</p>
      ${rule.excluida ? '' : `<div class="actions"><button data-edit-rule="${rule.id}">Editar divisão</button>
        <button data-rule-status="${rule.id}" value="${rule.ativo ? 'desativada' : 'reativada'}">${rule.ativo ? 'Desativar' : 'Reativar'}</button>
        <button class="danger" data-rule-status="${rule.id}" value="excluida">Excluir</button></div>`}
      <details><summary>Origem e histórico</summary><ul>
        ${rule.fontes.map(source => `<li><button data-source-invoice="${source.fatura_id}">Fatura #${source.fatura_id}</button>
          · lançamento #${source.lancamento_id} · ${timestamp(source.criado_em)} · ${source.vigente ? 'Vigente' : 'Fechamento anterior'}</li>`).join('')}
        ${rule.historico.map(item => `<li>${e(activity[item.acao] || item.acao)} · ${timestamp(item.criado_em)}${item.fatura_id ?
          ` · <button data-source-invoice="${item.fatura_id}">Fatura #${item.fatura_id}</button>` : ''}</li>`).join('')}
      </ul></details></article>`;
  }).join('');
  shell('Memória de Decisões', `<p class="muted">Sugestões aprendidas com as faturas fechadas e regras permanentes cadastradas por você.</p>
    ${cards || '<div class="panel">As regras aprendidas aparecem aqui após o primeiro fechamento.</div>'}`);
  app.querySelectorAll('[data-source-invoice]').forEach(button => {
    button.onclick = () => { state.view = 'faturas'; return openInvoice(Number(button.dataset.sourceInvoice)); };
  });
  app.querySelectorAll('[data-rule-status]').forEach(button => {
    button.onclick = () => ruleStatusForm(rules.find(rule => rule.id === Number(button.dataset.ruleStatus)), button.value);
  });
  app.querySelectorAll('[data-edit-rule]').forEach(button => {
    button.onclick = () => ruleEditForm(rules.find(rule => rule.id === Number(button.dataset.editRule)));
  });
}

function ruleStatusForm(rule, action) {
  const verb = { desativada: 'Desativar', reativada: 'Reativar', excluida: 'Excluir' }[action];
  showModal(`<h1>${verb} regra</h1><p>${e(rule.nome_original)} · ${patternText(rule.proporcoes)}</p>
    <form data-workflow>${formError}<div class="actions">${cancelButton}<button type="submit" class="primary">${verb} regra</button></div></form>`);
  workflowForm(() => call('memory-status', { id: rule.id, acao: action }), renderMemory);
}

function ruleEditForm(rule) {
  const people = state.overview.pessoas.filter(person => person.ativo);
  const weight = rule.proporcoes.reduce((sum, part) => sum + part.peso, 0);
  const amounts = rule.proporcoes.map(part => Math.floor(part.peso / weight * 10000));
  amounts[0] += 10000 - amounts.reduce((sum, value) => sum + value, 0);
  showModal(`<h1>Editar divisão da regra</h1><p>${e(rule.nome_original)}. A regra anterior ficará desativada e disponível no histórico.</p>
    <form data-workflow>${people.map(person => `<label for="pct-${person.id}">${e(person.nome)} (%)</label>
      <input id="pct-${person.id}" name="${person.id}" inputmode="decimal" value="${fmt(amounts[rule.proporcoes.findIndex(part => part.pessoa_id === person.id)] || 0)}">`).join('')}
    ${formError}<div class="actions">${cancelButton}<button type="submit" class="primary">Salvar nova regra</button></div></form>`);
  workflowForm(data => call('memory-edit', { id: rule.id, shares: people.map(person => ({
    pessoa_id: person.id, valor_centavos: parseMoney(data.get(String(person.id)) || '0'),
  })).filter(part => part.valor_centavos !== 0) }), renderMemory);
}

async function renderCompanies(created = '') {
  const [companies, categories] = await Promise.all([call('companies-list'), call('company-categories')]);
  if (state.view !== 'empresas' || state.invoice) return;
  const cards = companies.map(company => `<article class="panel workflow-card"><h3>${e(company.nome)}</h3>
    <p class="muted small">${e(company.categoria || 'Sem categoria')}</p>
    ${company.descricoes.length ? `<ul class="plain-list">${company.descricoes.map((alias, index) => `<li class="actions">
      <span>${e(alias.descricao)}</span><button type="button" data-unlink-company="${company.id}" data-unlink-alias="${index}"
        aria-label="Desvincular ${e(alias.descricao)} de ${e(company.nome)}">Desvincular</button></li>`).join('')}</ul>` : '<p class="muted">Nenhuma descrição vinculada.</p>'}
    <div class="actions"><button data-rename="${company.id}">Editar empresa</button><button data-alias="${company.id}">Vincular descrição</button></div></article>`).join('');
  shell('Empresas', `<div class="actions invoice-toolbar"><button class="primary" id="new-company">Cadastrar empresa</button></div>
    <section class="panel workflow-card" aria-labelledby="company-categories-title">
      <h2 id="company-categories-title">Categorias de consumo</h2>
      <ul class="actions company-categories">${categories.map(category => `<li class="badge">${e(category.nome)}</li>`).join('')}</ul>
      <button type="button" id="new-category">Cadastrar categoria</button>
      ${created ? `<p class="small" role="status">Categoria ${e(created)} cadastrada.</p>` : ''}
    </section>
    ${cards || '<div class="panel">Cadastre empresas aqui ou use Identificar empresa em um lançamento.</div>'}`);
  app.querySelector('#new-company').onclick = () => companySaveForm(categories);
  app.querySelector('#new-category').onclick = categoryForm;
  if (created) app.querySelector('#new-category').focus();
  app.querySelectorAll('[data-rename]').forEach(button => {
    button.onclick = () => companySaveForm(categories, companies.find(company => company.id === Number(button.dataset.rename)));
  });
  app.querySelectorAll('[data-alias]').forEach(button => {
    button.onclick = () => aliasForm(companies.find(company => company.id === Number(button.dataset.alias)));
  });
  app.querySelectorAll('[data-unlink-company]').forEach(button => {
    button.onclick = () => {
      const company = companies.find(item => item.id === Number(button.dataset.unlinkCompany));
      companyUnlinkForm(company, company.descricoes[Number(button.dataset.unlinkAlias)].descricao);
    };
  });
}

function categoryForm() {
  showModal(`<h1>Cadastrar categoria</h1><form data-workflow aria-labelledby="modal-title">
    <label for="category-name">Nome da categoria</label>
    <input id="category-name" name="nome" maxlength="80" required autofocus aria-describedby="category-feedback">
    <div role="alert" class="form-feedback" id="category-feedback"></div>
    <div class="actions"><button type="button" data-cancel>Cancelar</button>
      <button type="submit" class="primary">Salvar categoria</button></div></form>`);
  const input = body.querySelector('#category-name');
  input.oninput = () => {
    input.removeAttribute('aria-invalid');
    const feedback = body.querySelector('#category-feedback');
    feedback.textContent = '';
    feedback.classList.remove('error');
  };
  let created;
  workflowForm(async data => {
    try { created = await call('category-create', data.get('nome')); }
    catch (error) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      throw error;
    }
  }, () => renderCompanies(created.nome));
}

function categoryOptions(categories, selected) {
  return `<option value="">Sem categoria</option>${categories.map(category =>
    `<option value="${category.id}" ${category.id === selected ? 'selected' : ''}>${e(category.nome)}</option>`).join('')}`;
}

function companySaveForm(categories, company = {}) {
  showModal(`<h1>${company.id ? 'Editar empresa' : 'Cadastrar empresa'}</h1>
    <form data-workflow><label for="company-name">Nome cadastrado</label>
      <input id="company-name" name="nome" value="${e(company.nome)}" maxlength="160" required autofocus>
      <label for="company-category">Categoria do estabelecimento</label>
      <select id="company-category" name="categoria_id">${categoryOptions(categories, company.categoria_id)}</select>
      ${formError}<div class="actions"><button type="submit" class="primary">Salvar empresa</button></div></form>`);
  workflowForm(data => call('company-save', {
    id: company.id, nome: data.get('nome'), categoria_id: Number(data.get('categoria_id')) || null,
  }), renderCompanies);
}

function aliasForm(company) {
  showModal(`<h1>Vincular descrição da fatura</h1><p>${e(company.nome)}</p>
    <form data-workflow><label for="alias">Descrição como aparece na fatura</label>
      <input id="alias" name="descricao" maxlength="500" required autofocus>
      <p class="muted small">Se já houver uma empresa vinculada a essa descrição, o vínculo será atualizado.</p>
      ${formError}<button type="submit" class="primary">Vincular descrição</button></form>`);
  workflowForm(data => call('company-link', { empresa_id: company.id, descricao: data.get('descricao') }), renderCompanies);
}

function companyUnlinkForm(company, description, entry = null) {
  const invoiceId = entry ? state.invoice.fatura.id : null;
  showModal(`<h1>Desvincular empresa</h1>
    <p>Remover o vínculo entre <strong>${e(description)}</strong> e <strong>${e(company.nome)}</strong>?</p>
    <p>Essa descrição ficará sem empresa nas faturas já importadas e nas próximas importações, até você vinculá-la novamente.
      A empresa continuará no cadastro.</p>
    <form data-workflow aria-labelledby="modal-title">
      ${formError}<div class="actions"><button type="submit" class="danger">Confirmar desvinculação</button>${cancelButton}</div>
    </form>`);
  workflowForm(async () => {
    await call('company-unlink', { lancamento_id: entry?.id, descricao: description, empresa_id: company.id });
    if (entry) state.invoice = await call('invoice-get', invoiceId);
  }, async () => {
    if (entry) {
      renderInvoice();
      app.querySelector(`[data-company="${entry.id}"]`)?.focus();
    } else {
      await renderCompanies();
      app.querySelector(`[data-alias="${company.id}"]`)?.focus();
    }
  });
}

async function companyLinkForm(entry) {
  try {
    const [companies, categories] = await Promise.all([call('companies-list'), call('company-categories')]);
    const description = entry.descricao_pdf || entry.estabelecimento;
    showModal(`<h1>${entry.empresa_id ? 'Editar empresa do lançamento' : 'Identificar empresa'}</h1><p>Descrição da fatura: <strong>${e(description)}</strong></p>
      <p class="muted">O nome cadastrado aparecerá entre parênteses ao lado da descrição quando ela for reconhecida nas próximas faturas.</p>
      <form data-workflow><label for="existing-company">Empresa cadastrada</label><select id="existing-company" name="empresa_id" autofocus>
        <option value="">Cadastrar nova empresa</option>
        ${companies.map(company => `<option value="${company.id}" ${entry.empresa_id === company.id ? 'selected' : ''}>${e(company.nome)}</option>`).join('')}</select>
        <div id="new-company-field"><label for="company-name">Nome da nova empresa</label><input id="company-name" name="nome" maxlength="160"></div>
        <label for="link-category">Categoria do estabelecimento</label>
        <select id="link-category" name="categoria_id">${categoryOptions(categories, entry.empresa_categoria_id)}</select>
        ${formError}<div class="actions"><button type="submit" class="primary">Salvar para próximas faturas</button>
          ${entry.empresa_id ? '<button type="button" id="unlink-entry-company">Desvincular empresa</button>' : ''}</div></form>`);
    const unlink = body.querySelector('#unlink-entry-company');
    if (unlink) unlink.onclick = () => companyUnlinkForm({ id: entry.empresa_id, nome: entry.empresa_nome }, description, entry);
    const select = body.querySelector('#existing-company');
    const update = () => {
      body.querySelector('#new-company-field').hidden = Boolean(select.value);
      body.querySelector('#company-name').required = !select.value;
      const selected = companies.find(company => company.id === Number(select.value));
      body.querySelector('#link-category').value = selected?.categoria_id ?? '';
    };
    select.onchange = update;
    update();
    const id = state.invoice.fatura.id;
    workflowForm(async data => {
      await call('company-link', { lancamento_id: entry.id, empresa_id: Number(data.get('empresa_id')),
        nome: data.get('nome'), categoria_id: Number(data.get('categoria_id')) || null });
      state.invoice = await call('invoice-get', id);
    });
  } catch (error) { notice(error); }
}
