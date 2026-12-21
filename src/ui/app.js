const app=document.querySelector('#app'),modal=document.querySelector('#modal'),body=document.querySelector('#modal-body');
let state={view:'faturas',overview:null,invoice:null,preview:null};
const e=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=c=>c==null?'—':new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(c/100);
function parseMoney(value) {
  const text = String(value).trim().replace(/R\$|\s/g, '');
  if (!/^-?(?:\d{1,3}(?:\.\d{3})*|\d+)(?:,\d{1,2})?$/.test(text)) throw Error('Valor inválido. Use 123,45.');
  const [whole, fraction = ''] = text.replace(/^\-/, '').replace(/\./g, '').split(',');
  const cents = Number(whole + fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) throw Error('Valor fora do limite.');
  return text.startsWith('-') ? -cents : cents;
}
const fmt=c=>(c/100).toFixed(2).replace('.',',');
async function call(name,arg){const r=await window.api[name](arg);if(!r.ok)throw Error(r.error);return r.data}
function notice(err){alert(err.message||err)}
function showModal(html, layout = '') {
  modal.dataset.layout = layout;
  body.innerHTML = html.replace(/^<h3>(.*?)<\/h3>/s, '<h1>$1</h1>');
  body.querySelector('h1').id = 'modal-title';
  body.querySelectorAll('[data-cancel]').forEach(button => { button.onclick = close; });
  if (!modal.open) modal.showModal();
  else (body.querySelector('[autofocus]') || modal.querySelector('.close')).focus();
}
function close(){modal.close()}
function shell(title, html) {
  const destinations = [
    ['faturas', 'Faturas', '▤'], ['pessoas', 'Pessoas', '♙'], ['cartoes', 'Cartões', '▱'],
    ['empresas', 'Empresas', '▦'], ['memoria', 'Memória de Decisões', '◇'],
    ['drive', 'Backup no Drive', '⇅'],
  ];
  const name = state.overview.user.nome;
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  app.innerHTML = `<div class="shell"><aside class="sidebar">${brand()}
    <nav aria-label="Navegação principal">${destinations.map(([view, label, icon]) =>
      `<button class="menu-item" data-view="${view}" ${state.view === view ? 'aria-current="page"' : ''}>
        <span class="nav-symbol" aria-hidden="true">${icon}</span>${label}</button>`).join('')}</nav>
    <div class="sidebar-footer"><button class="menu-item" id="logout"><span aria-hidden="true" class="nav-symbol">↗</span>Sair</button></div>
    </aside><main class="workspace"><header class="workspace-header"><h1 tabindex="-1">${e(title)}</h1>
      <div class="workspace-controls">${appearance.picker()}
        <div class="user-block"><span class="user-avatar" aria-hidden="true">${e(initials)}</span><span class="user-name">${e(name)}</span></div>
      </div>
    </header><div class="workspace-content">${html}</div></main></div>`;
  app.querySelectorAll('[data-view]').forEach(button => {
    button.onclick = async () => {
      state.view = button.dataset.view;
      state.invoice = null;
      try {
        await render();
        app.querySelector('main h1')?.focus();
      } catch (error) { notice(error); }
    };
  });
  app.querySelector('#logout').onclick = async () => {
    try {
      await call('logout');
      state.overview = null;
      state.invoice = null;
      state.view = 'faturas';
      auth();
    } catch (error) { notice(error); }
  };
}
async function refresh(){state.overview=await call('overview');render()}
function auth(setup = false, restored = '') {
  app.innerHTML = `<main class="panel auth"><div class="auth-controls">${brand()}${appearance.picker()}</div>
    <h1>${setup ? 'Criar acesso' : 'Acessar o MinhaFatura'}</h1>
    <p class="muted">${setup ? 'Cadastre seu usuário neste computador.' : 'Entre para gerenciar suas faturas locais.'}</p>
    ${restored ? `<p class="drive-success" role="status">${e(restored)}</p>` : ''}
    <form id="auth">
      ${setup ? '<label for="auth-name">Nome</label><input id="auth-name" name="nome" autocomplete="name" required>' : ''}
      <label for="auth-login">Login</label><input id="auth-login" name="login" required autocomplete="username">
      <label for="auth-password">Senha</label><input id="auth-password" name="senha" type="password" required minlength="8"
        autocomplete="${setup ? 'new-password' : 'current-password'}">
      <div role="alert" class="form-feedback" id="auth-error"></div>
      <p><button class="primary" type="submit">${setup ? 'Criar acesso' : 'Entrar'}</button></p>
    </form>${setup ? '<button type="button" id="restore-first-access">Restaurar backup do Google Drive</button>' : ''}</main>`;
  if (setup) app.querySelector('#restore-first-access').onclick = () => renderDrive(true);
  app.querySelector('#auth').onsubmit = async event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target));
    const feedback = app.querySelector('#auth-error');
    try {
      if (setup) { await call('setup', data); auth(); }
      else { await call('login', data); await refresh(); }
    } catch (error) { feedback.textContent = error.message; feedback.classList.add('error'); }
  };
}
function render(){if(state.invoice)return renderInvoice();if(state.view==='pessoas')return renderPeople();if(state.view==='cartoes')return renderCards();if(state.view==='memoria')return renderMemory();if(state.view==='empresas')return renderCompanies();if(state.view==='drive')return renderDrive();renderList()}
function renderPeople(){shell('Pessoas',`<div class="panel"><button class="primary" id="add-person">Adicionar pessoa</button><div class="table-wrap"><table class="table"><thead><tr><th>Nome</th><th>Identificação</th><th>Situação</th><th></th></tr></thead><tbody>${state.overview.pessoas.map(p=>`<tr><td>${e(p.nome)}</td><td>${e(p.identificacao)}</td><td>${p.ativo?'Ativa':'Inativa'}</td><td><button data-person="${p.id}">Editar</button></td></tr>`).join('')}</tbody></table></div></div>`);document.querySelector('#add-person').onclick=()=>personForm();document.querySelectorAll('[data-person]').forEach(b=>b.onclick=()=>personForm(state.overview.pessoas.find(p=>p.id==b.dataset.person)))}
function personForm(p={}){showModal(`<h3>${p.id?'Editar':'Nova'} pessoa</h3><form id="person-form"><label for="person-name">Nome</label><input id="person-name" name="nome" value="${e(p.nome)}" required><label for="person-id">Identificação</label><input id="person-id" name="identificacao" value="${e(p.identificacao)}"><label><input type="checkbox" name="ativo" style="width:auto" ${p.ativo!==0?'checked':''}> Ativa</label><p><button class="primary">Salvar</button></p></form>`);document.querySelector('#person-form').onsubmit=async ev=>{ev.preventDefault();try{const f=ev.target;await call('person-save',{id:p.id,nome:f.nome.value,identificacao:f.identificacao.value,ativo:f.ativo.checked});close();await refresh()}catch(err){notice(err)}}}
function personOptions(selected){return state.overview.pessoas.filter(p=>p.ativo||p.id===selected).map(p=>`<option value="${p.id}" ${p.id===selected?'selected':''}>${e(p.nome)}</option>`).join('')}
function renderCards(){shell('Cartões',`<div class="panel"><button class="primary" id="add-card">Adicionar cartão</button><div class="table-wrap"><table class="table"><thead><tr><th>Banco</th><th>Cartão</th><th>Final</th><th>Titular</th><th>Situação</th><th></th></tr></thead><tbody>${state.overview.cartoes.map(c=>`<tr><td>${e(c.banco)}</td><td>${e(c.nome)}</td><td>•••• ${e(c.final)}</td><td>${e(c.titular)}</td><td>${c.ativo?'Ativo':'Inativo'}</td><td><button data-card="${c.id}">Editar</button></td></tr>`).join('')}</tbody></table></div></div>`);document.querySelector('#add-card').onclick=()=>cardForm();document.querySelectorAll('[data-card]').forEach(b=>b.onclick=()=>cardForm(state.overview.cartoes.find(c=>c.id==b.dataset.card)))}
function cardForm(c={}){if(!state.overview.pessoas.length)return notice('Cadastre uma pessoa primeiro.');showModal(`<h3>${c.id?'Editar':'Novo'} cartão</h3><form id="card-form"><div class="grid"><div><label for="card-bank">Banco</label><input id="card-bank" name="banco" value="${e(c.banco)}" required></div><div><label for="card-name">Nome do cartão</label><input id="card-name" name="nome" value="${e(c.nome)}" required></div><div><label for="card-final">Final (4 dígitos)</label><input id="card-final" name="final" value="${e(c.final)}" pattern="[0-9]{4}" required></div><div><label for="card-owner">Titular</label><select id="card-owner" name="titular_id">${personOptions(c.titular_id)}</select></div></div><label>Outras pessoas autorizadas</label>${state.overview.pessoas.filter(p=>p.ativo).map(p=>`<label><input type="checkbox" name="people" value="${p.id}" style="width:auto"> ${e(p.nome)}</label>`).join('')}<label><input type="checkbox" name="ativo" style="width:auto" ${c.ativo!==0?'checked':''}> Ativo</label><p><button class="primary">Salvar</button></p></form>`);document.querySelector('#card-form').onsubmit=async ev=>{ev.preventDefault();try{const f=ev.target;await call('card-save',{id:c.id,banco:f.banco.value,nome:f.nome.value,final:f.final.value,titular_id:Number(f.titular_id.value),pessoas:[...f.querySelectorAll('[name=people]:checked')].map(x=>Number(x.value)),ativo:f.ativo.checked});close();await refresh()}catch(err){notice(err)}}}
async function pickPdf() {
  try {
    const selection = await call('pdf-pick');
    if (!selection) return;
    const { result: preview, name } = selection;
    const meta = preview.metadados || {};
    const reference = meta.periodo_liquido_centavos ?? meta.compras_centavos;
    const referenceLabel = meta.periodo_liquido_centavos == null ? 'Compras no PDF' : 'Líquido do período no PDF';
    const totalLabel = meta.total_centavos == null ? 'Total informado (R$)' : 'Total a pagar no PDF (R$)';
    const cards = state.overview.cartoes.filter(card => card.ativo);
    const mayAssignCard = cards.length && preview.lancamentos.some(entry => !entry.cartao_pdf_final);
    const knownIgnored = preview.ignorados.filter(row => row.motivo === 'Pagamento anterior').length;
    const otherIgnored = preview.ignorados.length - knownIgnored;
    const pending = [preview.pendencia, otherIgnored ? 'Revise as linhas ignoradas e confira o total com o PDF.' : null].filter(Boolean).join(' ');
    showModal(`<h1 tabindex="-1">Prévia da importação</h1><p class="muted">${e(name)} · ${preview.paginas} pág. · ${preview.lancamentos.length} lançamentos reconhecidos</p>
      ${pending ? `<div class="warning">${e(pending)}</div>` : ''}
      ${knownIgnored ? `<p class="muted">Pagamentos anteriores separados dos lançamentos: ${knownIgnored}.</p>` : ''}
      <form data-workflow>
        <div class="grid">
          <div><label for="import-bank">Instituição financeira</label><input id="import-bank" name="banco" value="${e(meta.banco)}" required></div>
          <div><label for="import-period">Período da fatura</label><input id="import-period" name="periodo" value="${e(meta.periodo)}" placeholder="MM/AAAA"></div>
          <div><label for="import-due">Vencimento</label><input id="import-due" name="vencimento" value="${e(meta.vencimento)}" placeholder="DD/MM/AAAA"></div>
          <div><label for="import-total">${totalLabel}</label><input id="import-total" name="total" inputmode="decimal"
            value="${meta.total_centavos == null ? '' : fmt(meta.total_centavos)}" placeholder="0,00"></div>
        </div>
        ${mayAssignCard ? `<label for="import-card">Cartão dos lançamentos sem final no PDF</label>
        <select id="import-card" name="cartao_sem_final" aria-describedby="import-card-help"></select>
        <p class="muted small" id="import-card-help">Selecione se todos os lançamentos sem final pertencem ao mesmo cartão.</p>` : ''}
        ${reference == null ? '' : `<p class="muted small">${referenceLabel} ${money(reference)} · Lançamentos extraídos ${money(meta.total_extraido_centavos)}</p>`}
        <div class="preview table-wrap" tabindex="0" role="region" aria-label="Lançamentos extraídos">
          <table class="table import-table"><thead><tr>${['Pág.', 'Data', 'Estabelecimento', 'Cartão', 'Parcela', 'Valor']
            .map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>
          ${preview.lancamentos.map(entry => `<tr><td>${entry.pagina}</td><td>${e(entry.data)}</td><td>${entryDescription(entry)}</td>
            <td>${entry.cartao_pdf_final ? 'Final ' + e(entry.cartao_pdf_final) : '—'}</td><td>${e(entry.parcela || '—')}</td>
            <td class="right">${money(entry.valor_centavos)}</td></tr>`).join('') || '<tr><td colspan="6">Nenhum lançamento reconhecido.</td></tr>'}
          </tbody></table>
        </div>
        ${formError}<p><button type="submit" class="primary" ${preview.lancamentos.length ? '' : 'disabled'}>Salvar rascunho</button></p>
      </form>`);
    body.querySelector('h1').focus();
    if (mayAssignCard) {
      const bank = body.querySelector('#import-bank');
      const select = body.querySelector('#import-card');
      const updateCards = () => {
        const selected = select.value;
        select.innerHTML = '<option value="">Deixar sem cartão</option>' + cards
          .filter(card => card.banco?.toLowerCase() === bank.value.trim().toLowerCase())
          .map(card => `<option value="${card.id}">${e(card.nome)} · Final ${e(card.final)}</option>`).join('');
        if ([...select.options].some(option => option.value === selected)) select.value = selected;
      };
      bank.oninput = updateCards;
      updateCards();
    }
    let id;
    workflowForm(async form => {
      const total = String(form.get('total') || '').trim();
      id = await call('invoice-import', {
        source: selection.source, hash: selection.hash, meta: {
          banco: form.get('banco'), periodo: form.get('periodo'), vencimento: form.get('vencimento'),
          total_centavos: total ? parseMoney(total) : null,
          cartao_sem_final: Number(form.get('cartao_sem_final')) || null,
        },
      });
    }, async () => { await refresh(); await openInvoice(id); });
  } catch (error) { notice(error); }
}
async function openInvoice(id, issue) {
  try {
    state.invoice = await call('invoice-get', id);
    renderInvoice();
    if (issue) await openInvoiceIssue(issue);
    else app.querySelector('main h1')?.focus();
  } catch (error) { notice(error); }
}
function entryForm(entry = {}, focusField) {
  const cards = state.invoice.cartoes;
  showModal(`<h1>${entry.id ? 'Editar lançamento' : 'Adicionar lançamento'}</h1>
    ${entry.texto_origem ? `<p class="muted small">Origem: página ${entry.pagina} · ${e(entry.texto_origem)}</p>` : ''}
    <form data-workflow>
      <div class="grid">
        <div><label for="edit-data">Data</label><input id="edit-data" name="data" value="${e(entry.data)}" placeholder="DD/MM/AAAA"></div>
        <div><label for="edit-description">Descrição deste lançamento</label>
          <input id="edit-description" name="estabelecimento" value="${e(entry.estabelecimento)}" required></div>
        <div><label for="edit-parcela">Parcela</label><input id="edit-parcela" name="parcela" value="${e(entry.parcela)}"></div>
        <div><label for="edit-valor">Valor (R$)</label><input id="edit-valor" name="valor" inputmode="decimal"
          value="${entry.valor_centavos == null ? '' : fmt(entry.valor_centavos)}" required></div>
        <div><label for="edit-cartao">Cartão</label><select id="edit-cartao" name="cartao">
          <option value="">Não identificado</option>${cards.map(card => `<option value="${card.id}" ${card.id === entry.cartao_id ? 'selected' : ''}>
            ${e(card.nome)} •••• ${e(card.final)}</option>`).join('')}</select></div>
        <div><label for="edit-tipo">Tipo</label><select id="edit-tipo" name="tipo" required>
          ${entry.id && !Object.hasOwn(typeLabels, entry.tipo) ? '<option value="">Selecione o tipo</option>' : ''}
          ${Object.entries(typeLabels).map(([value, label]) =>
            `<option value="${value}" ${entry.tipo === value ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
      </div>
      ${entry.id ? `<div class="company-memory-field"><label for="edit-company">Nome da empresa para próximas faturas</label>
        <p id="edit-company-hint" class="muted small">Ao salvar, esse nome aparecerá entre parênteses ao lado de
          <strong>${e(entry.descricao_pdf || entry.estabelecimento)}</strong> nas próximas importações em que a descrição for reconhecida.</p>
        <input id="edit-company" name="empresa_nome" maxlength="160" value="${e(entry.empresa_nome)}"
          aria-describedby="edit-company-hint" placeholder="Ex.: Mercado do Bairro">
        <label for="edit-category">Categoria do estabelecimento</label>
        <select id="edit-category" name="categoria_id">${categoryOptions(state.invoice.categorias, entry.empresa_categoria_id)}</select></div>` : ''}
      ${formError}<p class="actions">${cancelButton}<button type="submit" class="primary">Salvar</button></p>
    </form>
    ${entry.id ? `<details><summary>Histórico de alterações</summary>
      ${historyItems(state.invoice.historico.filter(item => item.lancamento_id === entry.id))}</details>` : ''}`);
  if (focusField) document.getElementById(focusField)?.focus();
  const category = body.querySelector('#edit-category');
  if (category) {
    const companyName = body.querySelector('#edit-company');
    const requireName = () => { companyName.required = Boolean(category.value); };
    category.onchange = requireName;
    requireName();
  }
  workflowForm(async form => {
    const input = Object.fromEntries(form);
    state.invoice = await call(entry.id ? 'entry-save' : 'entry-add', {
      ...input, id: entry.id, fatura_id: state.invoice.fatura.id, valor_centavos: parseMoney(input.valor),
      cartao_id: input.cartao ? Number(input.cartao) : null,
      categoria_id: Number(input.categoria_id) || null,
    });
  });
}
function splitForm(entry, preset = entry.distribuicoes) {
  const people = state.invoice.pessoas.filter(person => person.ativo || entry.distribuicoes.some(share => share.pessoa_id === person.id));
  if (!people.length) return notice('Cadastre pessoas primeiro.');
  showModal(`<h1>Dividir lançamento</h1>
    <p>${e(entry.estabelecimento)} · <strong>${money(entry.valor_centavos)}</strong></p>
    <form data-workflow>
      <p><button id="equal" type="button">Dividir igualmente</button></p>
      ${people.map(person => `<div class="split-row"><label for="split-${person.id}">${e(person.nome)}</label>
        <div class="split-amount"><input id="split-${person.id}" inputmode="decimal" data-person="${person.id}"
          value="${fmt(preset.find(share => share.pessoa_id === person.id)?.valor_centavos || 0)}">
        <button data-all="${person.id}" type="button" aria-label="Atribuir total a ${e(person.nome)}">Usar total</button></div></div>`).join('')}
      <div id="split-total" class="split-meter" role="status"></div>
      ${formError}<div class="actions">${cancelButton}<button type="submit" class="primary" id="save-split">Salvar divisão</button></div>
    </form>`);
  const inputs = [...body.querySelectorAll('[data-person]')];
  const shares = () => inputs.map(input => ({ pessoa_id: Number(input.dataset.person), valor_centavos: parseMoney(input.value || '0') }));
  const feedback = body.querySelector('#split-total');
  const submit = body.querySelector('#save-split');
  const update = () => {
    try {
      const amounts = shares();
      const total = amounts.reduce((sum, share) => sum + share.valor_centavos, 0);
      const difference = entry.valor_centavos - total;
      const invalidSign = amounts.some(share => share.valor_centavos && Math.sign(share.valor_centavos) !== Math.sign(entry.valor_centavos));
      submit.disabled = difference !== 0 || invalidSign;
      feedback.textContent = invalidSign ? 'Use o mesmo sinal do lançamento em todas as participações.' :
        `Distribuído ${money(total)}${difference ? ' · Diferença de ' + money(difference) : ' · Valor completo'}`;
    } catch {
      submit.disabled = true;
      feedback.textContent = 'Confira os valores informados.';
    }
  };
  inputs.forEach(input => { input.oninput = update; });
  body.querySelector('#equal').onclick = () => {
    const base = Math.trunc(entry.valor_centavos / inputs.length);
    const remainder = entry.valor_centavos - base * inputs.length;
    inputs.forEach((input, index) => { input.value = fmt(base + (index < Math.abs(remainder) ? Math.sign(remainder) : 0)); });
    update();
  };
  body.querySelectorAll('[data-all]').forEach(button => {
    button.onclick = () => {
      inputs.forEach(input => { input.value = fmt(input.dataset.person === button.dataset.all ? entry.valor_centavos : 0); });
      update();
    };
  });
  workflowForm(async () => { state.invoice = await call('split-save', { id: entry.id, shares: shares() }); });
  update();
}
function personView() {
  const invoice = state.invoice;
  const editable = invoice.fatura.status !== 'fechada';
  showModal(`<h1>Distribuição por pessoa</h1>
    <label for="choose-person">Pessoa</label><select id="choose-person" autofocus>
      ${invoice.pessoas.map(person => `<option value="${person.id}">${e(person.nome)}</option>`).join('')}
    </select><div id="person-lines"></div>`, 'person-view');
  const selector = body.querySelector('#choose-person');
  const list = body.querySelector('#person-lines');
  function renderPerson() {
    const id = Number(selector.value);
    const rows = invoice.lancamentos.filter(entry => !entry.excluido && entry.distribuicoes.some(share => share.pessoa_id === id))
      .map(entry => `<tr><th scope="row">${entryDescription(entry)}</th>
        <td class="person-value">${money(entry.distribuicoes.find(share => share.pessoa_id === id).valor_centavos)}</td>
        ${editable ? `<td class="person-action"><button data-adjust="${entry.id}" aria-label="Ajustar lançamento #${entry.id}">Ajustar</button></td>` : ''}</tr>`);
    if (!rows.length) {
      list.innerHTML = '<p class="muted">Nenhum lançamento atribuído.</p>';
      return;
    }
    list.innerHTML = `<table class="table person-table" aria-label="Lançamentos atribuídos"><thead><tr>
      <th scope="col">Estabelecimento</th><th scope="col" class="person-value">Participação</th>
      ${editable ? '<th scope="col" class="person-action">Ações</th>' : ''}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
    list.querySelectorAll('[data-adjust]').forEach(button => {
      button.onclick = () => splitForm(invoice.lancamentos.find(entry => entry.id === Number(button.dataset.adjust)));
    });
  }
  selector.onchange = renderPerson;
  renderPerson();
}
document.addEventListener('DOMContentLoaded', async () => {
  try { const setup = await call('setup-status'); auth(setup.needsSetup); } catch (error) { notice(error); }
});
