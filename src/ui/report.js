async function openReport(id) {
  const previous = state.invoice;
  const view = state.view;
  try {
    const report = await call('invoice-report', id);
    if (state.invoice !== previous || state.view !== view || !state.overview) return;
    renderReport(report, previous ? renderInvoice : render);
    app.querySelector('main h1')?.focus();
  } catch (error) {
    notice(error);
  }
}

function reportDistribution(people, interaction = '') {
  if (!people.length) return '<p class="muted">Cadastre pessoas para acompanhar as divisões.</p>';
  const ordered = [...people].sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
  const max = ordered.reduce((largest, person) => Math.max(largest, Math.abs(person.total)), 1);
  const signed = ordered.some(person => person.total < 0);
  return `<ul class="report-distribution">${ordered.map(person => {
    const width = Math.abs(person.total) / max * (signed ? 50 : 100);
    const description = interaction ? `chart-person-${person.id}` : '';
    const label = `<span class="report-member-label"><strong>${e(person.label)}</strong>
      <span class="muted">${person.count} ${person.count === 1 ? 'lançamento' : 'lançamentos'}</span>
      ${interaction ? '<span class="report-selection-mark" aria-hidden="true">✓ Selecionada</span>' : ''}</span>`;
    const bar = `<span class="report-track ${signed ? 'signed' : ''}" aria-hidden="true"><span
      class="report-bar ${person.total < 0 ? 'negative' : ''}" style="--share:${width}%" ${person.total === 0 ? 'hidden' : ''}></span></span>`;
    const amount = `<span class="report-member-amount" ${description ? `id="${description}"` : ''}>${money(person.total)}</span>`;
    if (!interaction) return `<li class="report-member">${label}${bar}${amount}</li>`;
    return `<li class="report-member-item"><button type="button" class="report-member report-member-filter"
      ${interaction === 'report' ? 'data-filter-person' : 'data-invoice-person'}="${person.id}"
      aria-label="${e(person.label)}" aria-describedby="${description}" aria-pressed="false"
      aria-controls="${interaction === 'report' ? 'report-rows' : 'invoice-entries'}">${label}${bar}${amount}</button></li>`;
  }).join('')}</ul>`;
}

function reportRows(rows, person) {
  return rows.map(row => `<tr data-report-row="${row.id}">
    <th scope="row">${row.original ? e(row.original) : e(row.description)}
      ${row.company ? `<span class="company-name"> (${e(row.company)})</span>` : ''}
      ${row.original && row.description !== row.original ? `<div class="muted small">Descrição corrigida: ${e(row.description)}</div>` : ''}
      <div class="report-row-id">#${row.id}${row.installment ? ' · Parcela ' + e(row.installment) : ''}
        ${row.category ? ' · ' + e(row.category) : ''}</div>
    </th>
    <td>${e(row.date || '—')}</td><td>${e(row.type)}</td>
    <td class="right report-money">${money(row.amount)}</td>
    <td class="right report-money">${person ? money(row.shares[person.id]) : row.included ? money(row.allocated) : '—'}</td>
    <td><span class="badge ${row.status === 'Pendente' ? 'pending' : row.included ? '' : 'report-excluded'}">${row.status}</span></td>
  </tr>`).join('') || '<tr><td colspan="6">Nenhum lançamento encontrado.</td></tr>';
}

function renderReport(report, back) {
  const { reference, indicators, persons, excluded } = report;
  const columns = consumptionPeople(persons);
  const included = report.rows.length - excluded;
  const subtitle = [report.bank, report.period, report.due ? 'Vencimento ' + report.due : ''].filter(Boolean).map(e).join(' · ');
  const difference = indicators.diferenca == null ? 'Referência não informada'
    : indicators.diferenca === 0 ? 'Sem diferença no período' : 'Diferença de ' + money(indicators.diferenca);
  const context = (label, value, note, help = '') => `<article class="report-stat">
    <div class="label-with-help"><span>${label}</span>${help}</div><strong>${money(value)}</strong><small>${e(note)}</small></article>`;
  shell('Relatórios e exportações', `<section class="report-page">
    <div class="report-intro">
      <div><button id="report-back" class="report-back">← ${state.invoice ? 'Voltar à fatura' : 'Voltar às faturas'}</button>
      <div class="report-invoice"><h3>${e(report.name)} · Fatura #${report.id}</h3><span class="badge ${report.status === 'Fechada' ? '' : 'pending'}">${e(report.status)}</span></div>
      ${subtitle ? `<p>${subtitle}</p>` : ''}</div>
    </div>
    <div class="report-stats">
      ${context('Lançamentos ativos', indicators.soma, included + (included === 1 ? ' lançamento' : ' lançamentos') + ' no período')}
      ${context('Total distribuído', indicators.distribuido, money(indicators.soma - indicators.distribuido) + ' a distribuir')}
      ${context('Líquido no PDF', reference?.periodo_liquido, difference,
        helpBubble('period', 'O que é o líquido no PDF?', 'Valor de referência para conferir os lançamentos ativos do período. O saldo anterior e os pagamentos anteriores ficam em campos separados.'))}
      ${context('Total a pagar no PDF', reference?.a_pagar, indicators.diferenca_a_pagar == null ? 'Conferência a pagar indisponível' :
        indicators.diferenca_a_pagar === 0 ? 'Composição conferida' : 'Diferença de ' + money(indicators.diferenca_a_pagar))}
    </div>
    <div class="report-grid">
      <section class="panel report-panel">
        <div class="title-with-help"><h3>Divisão por pessoa</h3>${helpBubble('sharing', 'Como ler a divisão por pessoa',
          'As barras usam valores líquidos. Estornos e créditos reduzem o total da pessoa conforme a divisão registrada.')}</div>
        <p class="muted">Clique no nome de uma pessoa para ver os lançamentos dela na lista abaixo.</p>
        ${reportDistribution(persons, 'report')}
        ${issueList(report.problems, 'Ver pendências de conferência')}
      </section>
      <section class="panel report-panel report-options">
        <div class="title-with-help"><h3>Exportar fatura</h3>${helpBubble('exports', 'Quais lançamentos são exportados?',
          'O Excel e o CSV consolidado incluem todas as linhas com sua situação. O CSV individual reúne as participações da pessoa escolhida em lançamentos ativos.')}</div>
        <p class="muted">Escolha o formato e onde salvar o arquivo.</p>
        <button class="primary report-export" data-format="xlsx"><strong>Baixar Excel</strong><span>Resumo, lançamentos e abas por pessoa</span></button>
        <button class="report-export report-secondary" data-format="csv"><strong>Baixar CSV consolidado</strong><span>Todos os lançamentos e suas divisões</span></button>
        <div class="report-person-export">
          <label for="report-person">Pessoa para o CSV individual</label>
          <div class="report-picker"><select id="report-person" ${persons.length ? '' : 'disabled'}>
            ${persons.length ? persons.map(person => `<option value="${person.id}">${e(person.label)}</option>`).join('') : '<option>Nenhuma pessoa</option>'}
          </select><button data-format="csv-person" class="report-secondary" ${persons.length ? '' : 'disabled'}>Baixar CSV</button></div>
        </div>
        <p id="export-status" class="small" role="status"></p>
      </section>
    </div>
    <section class="panel report-panel" aria-labelledby="consumption-title">
      <h3 id="consumption-title">Consumo por categoria</h3>
      <p class="muted">A pizza soma os gastos positivos. A legenda mostra o líquido quando há créditos ou estornos.</p>
      <div class="consumption-controls">
        <div class="consumption-filters" role="group" aria-label="Filtrar consumo por pessoa">${consumptionFilters(columns)}</div>
        <button type="button" id="consumption-compare" class="consumption-compare" aria-expanded="false"
          aria-controls="consumption-categories" ${columns.length ? '' : 'hidden'}>Comparar pessoas</button>
      </div>
      <div id="report-consumption"><div class="consumption-grid">
        <figure class="consumption-graph" id="consumption-figure">
          <figcaption role="status"><span id="consumption-scope" class="consumption-scope"></span>
            <strong id="consumption-amount" class="consumption-amount"></strong>
            <small id="consumption-net" class="consumption-net" hidden></small></figcaption>
          <div id="consumption-plot"></div>
          <div class="pie-tooltip" aria-hidden="true" hidden></div>
        </figure>
        <ul class="consumption-cards" id="consumption-categories" role="list" aria-label="Valores por categoria"></ul>
      </div></div>
      <div id="consumption-photo" class="actions report-photo consumption-photo">
        <button type="button" class="accent" data-photo="copy" aria-label="Copiar imagem do consumo">Copiar imagem</button>
        <button type="button" class="accent" data-photo="save" aria-label="Salvar imagem PNG do consumo">Salvar imagem PNG</button>
        <span class="report-photo-status small" role="status"></span>
      </div>
    </section>
    <section class="panel report-panel">
      <div class="report-table-top">
        <div><h3 id="report-entries-title" tabindex="-1">Lançamentos da fatura</h3>
          <p class="muted" id="report-visible-summary" role="status"></p></div>
        <search><input id="report-search" type="search" aria-label="Buscar estabelecimento ou empresa" placeholder="Buscar estabelecimento ou empresa"></search>
      </div>
      <div id="report-photo" class="actions report-photo" hidden>
        <button type="button" id="report-clear-person">Todas as pessoas</button>
        <button type="button" class="accent" data-photo="copy" aria-label="Copiar imagem da lista por pessoa">Copiar imagem</button>
        <button type="button" class="accent" data-photo="save" aria-label="Salvar imagem PNG da lista por pessoa">Salvar imagem PNG</button>
        <span id="report-photo-status" class="report-photo-status small" role="status"></span>
      </div>
      <div class="report-scroll" tabindex="0" role="region" aria-labelledby="report-entries-title">
        <table class="report-table">
          <thead><tr><th scope="col">Estabelecimento</th><th scope="col">Data</th><th scope="col">Tipo</th>
            <th scope="col">Valor do lançamento</th><th scope="col" id="report-share-heading">Distribuído</th>
            <th scope="col">Situação</th></tr></thead>
          <tbody id="report-rows"></tbody>
        </table>
      </div>
    </section>
  </section>`);
  app.querySelector('#report-back').onclick = back;
  bindIssues(report.problems, problem => openInvoice(report.id, problem));
  bindPersonReport(report, columns);
  bindExports(report);
}

function bindPersonReport(report, columns) {
  const list = app.querySelector('#report-rows');
  const search = app.querySelector('#report-search');
  const title = app.querySelector('#report-entries-title');
  const toolbar = app.querySelector('#report-photo');
  const categoryToolbar = app.querySelector('#consumption-photo');
  const people = [...app.querySelectorAll('[data-filter-person]')];
  const summary = app.querySelector('#report-visible-summary');
  const shareHeading = app.querySelector('#report-share-heading');
  const csvPicker = app.querySelector('#report-person');
  const consumption = app.querySelector('#report-consumption');
  const scope = app.querySelector('#consumption-scope');
  const amount = app.querySelector('#consumption-amount');
  const net = app.querySelector('#consumption-net');
  const compare = app.querySelector('#consumption-compare');
  const filters = [...app.querySelectorAll('[data-consumption-person]')];
  const colors = new Map(consumptionSlices(report.consumption).slices.map(slice => [slice.name, slice.color]));
  const indexed = new Map(report.rows.map(row => [row.id, row]));
  let person;
  let rows;
  let groups;
  let busy = false;
  let chartPerson = null;
  let chartCategory = null;
  let categoryDigest;
  let comparing = false;

  function highlightRows() {
    list.querySelectorAll('[data-report-row]').forEach(node => {
      const row = indexed.get(Number(node.dataset.reportRow));
      const match = chartCategory !== null ? row.included && (row.category || 'Sem categoria') === chartCategory
        : chartPerson !== null && Object.hasOwn(row.shares, chartPerson);
      node.classList.toggle('chart-match', match);
    });
  }

  function renderSelection() {
    const query = search.value.trim().toLocaleLowerCase('pt-BR');
    const matches = report.rows.filter(row => [row.description, row.original, row.company]
      .some(value => value.toLocaleLowerCase('pt-BR').includes(query)));
    rows = person ? matches.filter(row => Object.hasOwn(row.shares, person.id)) : matches;
    title.textContent = person ? 'Lançamentos de ' + person.label : 'Lançamentos da fatura';
    shareHeading.textContent = person ? 'Parte da pessoa' : 'Distribuído';
    const count = rows.length + (rows.length === 1 ? ' lançamento' : ' lançamentos');
    const excluded = rows.filter(row => !row.included).length;
    summary.textContent = person ? `${count} · Total da lista ${money(rows.reduce((sum, row) => sum + row.shares[person.id], 0))}`
      : `${count} · ${excluded} ${excluded === 1 ? 'excluído' : 'excluídos'}`;
    list.innerHTML = reportRows(rows, person);
    const matrix = groupConsumption(matches, null, true);
    groups = person ? groupConsumption(rows, person.id) : matrix;
    const selected = person?.id ?? 0;
    const digest = JSON.stringify([selected, comparing, matrix]);
    const scopeLabel = person ? `Gastos de ${person.label}` : query ? 'Total da busca' : 'Total da fatura';
    if (scope.textContent !== scopeLabel) scope.textContent = scopeLabel;
    if (categoryDigest !== digest) {
      categoryDigest = digest;
      const totals = groups.reduce((sum, group) => ({ spent: sum.spent + group.spent, credits: sum.credits + group.credits }),
        { spent: 0, credits: 0 });
      if (amount.textContent !== money(totals.spent)) amount.textContent = money(totals.spent);
      net.hidden = totals.credits === 0;
      const netLabel = net.hidden ? '' : `Líquido ${money(totals.spent + totals.credits)}`;
      if (net.textContent !== netLabel) net.textContent = netLabel;
      renderConsumption(consumption, { groups, matrix, columns, selected, comparing, colors,
        preview: category => { chartCategory = category; highlightRows(); } });
    }
    highlightRows();
    toolbar.hidden = !person;
    updateImageButtons();
  }

  const imageExports = [
    { toolbar, ready: () => person && rows.length, render: () => renderPersonImage(report, person, rows, groups, colors), kind: 'person' },
    { toolbar: categoryToolbar, ready: () => groups.length,
      render: () => renderConsumptionImage(report, groups, person, search.value.trim(), colors), kind: 'consumption' },
  ].map(output => ({ ...output, buttons: [...output.toolbar.querySelectorAll('[data-photo]')],
    status: output.toolbar.querySelector('[role="status"]') }));

  function updateImageButtons() {
    for (const output of imageExports) {
      for (const button of output.buttons) button.setAttribute('aria-disabled', String(busy || !output.ready()));
    }
  }

  function clearImageStatus() {
    for (const output of imageExports) output.status.textContent = '';
  }

  function selectPerson(id, fromConsumption = false) {
    person = report.persons.find(member => member.id === id);
    for (const button of people) button.setAttribute('aria-pressed', String(Number(button.dataset.filterPerson) === id));
    for (const button of filters) button.setAttribute('aria-pressed', String(Number(button.dataset.consumptionPerson) === (person?.id ?? 0)));
    if (person) csvPicker.value = String(id);
    clearImageStatus();
    renderSelection();
    if (!fromConsumption) title.focus();
  }

  for (const button of filters) button.onclick = () => selectPerson(Number(button.dataset.consumptionPerson), true);
  compare.onclick = () => {
    comparing = !comparing;
    compare.setAttribute('aria-expanded', String(comparing));
    renderSelection();
  };
  bindChartPreview(people, 'filterPerson', id => { chartPerson = id; highlightRows(); });
  for (const button of people) button.onclick = () => {
    const id = Number(button.dataset.filterPerson);
    selectPerson(person?.id === id ? null : id);
  };
  toolbar.querySelector('#report-clear-person').onclick = () => selectPerson(null);
  search.oninput = () => { clearImageStatus(); renderSelection(); };
  for (const output of imageExports) {
    for (const button of output.buttons) {
      button.onclick = async () => {
        if (busy || !output.ready()) return;
        const personId = person?.id;
        busy = true;
        updateImageButtons();
        output.status.classList.remove('report-export-error');
        output.status.textContent = '';
        try {
          const png = await output.render();
          const result = await call('report-image', { id: report.id, personId, kind: output.kind, action: button.dataset.photo, png });
          output.status.textContent = result.copied ? 'Imagem copiada. Você já pode colar.'
            : result.canceled ? '' : 'Imagem salva em ' + result.filename;
        } catch (error) {
          output.status.classList.add('report-export-error');
          output.status.textContent = error.message;
        } finally {
          busy = false;
          updateImageButtons();
        }
      };
    }
  }
  renderSelection();
}

function bindExports(report) {
  const actions = [...app.querySelectorAll('[data-format]')].filter(button => !button.disabled);
  const status = app.querySelector('#export-status');
  const picker = app.querySelector('#report-person');
  actions.forEach(button => {
    button.onclick = async () => {
      actions.forEach(action => { action.disabled = true; });
      status.classList.remove('report-export-error');
      status.textContent = '';
      try {
        const result = await call('invoice-export', {
          id: report.id, format: button.dataset.format, personId: Number(picker.value),
        });
        status.textContent = result.canceled ? '' : 'Arquivo salvo: ' + result.filename;
      } catch (error) {
        status.classList.add('report-export-error');
        status.textContent = error.message;
      } finally {
        actions.forEach(action => { action.disabled = false; });
      }
    };
  });
}
