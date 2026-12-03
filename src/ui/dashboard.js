const brand = () => `<div class="brand"><img data-theme-logo src="${appearance.logo()}" width="44" height="44" alt="">
  <span>Minha<b>Fatura</b></span></div>`;

function bindChartPreview(controls, dataKey, highlight, focusTarget = control => control) {
  let hovered = null;
  let focused = null;
  let latest = 'pointer';
  const update = () => highlight(latest === 'pointer' ? hovered ?? focused : focused ?? hovered);
  for (const control of controls) {
    const id = Number(control.dataset[dataKey]);
    const target = focusTarget(control);
    control.addEventListener('pointerenter', event => {
      if (event.pointerType === 'touch') return;
      hovered = id;
      latest = 'pointer';
      update();
    });
    control.addEventListener('pointerleave', () => {
      if (hovered === id) { hovered = null; update(); }
    });
    target.addEventListener('focus', () => { focused = id; latest = 'focus'; update(); });
    target.addEventListener('blur', () => {
      if (focused === id) { focused = null; update(); }
    });
  }
}

function helpBubble(key, label, text) {
  return `<span class="help"><button type="button" popovertarget="help-${key}" aria-label="${e(label)}">?</button>
    <span class="help-bubble" id="help-${key}" popover="auto">${e(text)}</span></span>`;
}

function renderList() {
  const invoices = state.overview.faturas;
  const latest = invoices[0];
  const closed = invoices.filter(fatura => fatura.status === 'fechada').length;
  const rows = invoices.map(fatura => `<tr data-dashboard-invoice="${fatura.id}">
    <td><div class="invoice-list-id"><span class="invoice-glyph" aria-hidden="true">▤</span>
      <span><strong>${e(fatura.nome_exibicao)}</strong><span class="muted small">Fatura #${fatura.id}</span></span></div></td>
    <td>${e(fatura.periodo || '—')}</td><td class="dashboard-value">${money(fatura.total_centavos)}</td>
    <td>${fatura.quantidade}</td><td><span class="badge ${fatura.status === 'fechada' ? '' : 'pending'}">${invoiceStatus(fatura.status)}</span></td>
    <td><div class="actions"><button data-open="${fatura.id}">Abrir</button><button class="dashboard-plain" data-report="${fatura.id}">Relatório</button></div></td>
  </tr>`).join('');
  shell('Visão geral', `<section class="dashboard">
    <div class="dashboard-toolbar"><h2>Minhas faturas</h2><button class="primary" id="import"><span aria-hidden="true">＋</span> Importar PDF</button></div>
    <section class="dashboard-feature">
      <div class="dashboard-focus">
        ${latest ? `<div class="label-with-help"><span>Fatura mais recente</span>${helpBubble('featured', 'Sobre o total informado',
          'Este é o valor informado na importação. Abra a fatura para conferir as compras e separar o total a pagar.')}</div>
        <h3>${e(latest.nome_exibicao)}</h3>
        <p class="dashboard-period">${latest.periodo ? e(latest.periodo) + ' · ' : ''}Fatura #${latest.id}</p>
        <strong class="dashboard-amount">${money(latest.total_centavos)}</strong>
        <span class="dashboard-amount-label">Total informado na importação</span>
        <div class="dashboard-focus-actions"><span class="badge ${latest.status === 'fechada' ? '' : 'pending'}">${invoiceStatus(latest.status)}</span>
          <button data-open="${latest.id}" class="accent">Ver fatura <span aria-hidden="true">→</span></button></div>` :
        `<h3>Importe sua primeira fatura</h3><p class="muted">Escolha um PDF para conferir os lançamentos e dividir os valores entre as pessoas.</p>`}
      </div>
      ${dashboardChart(invoices)}
    </section>
    <dl class="dashboard-metrics">
      <div><dt>Faturas cadastradas</dt><dd>${invoices.length}</dd></div>
      <div><dt>Rascunhos</dt><dd>${invoices.length - closed}</dd></div>
      <div><dt>Faturas fechadas</dt><dd>${closed}</dd></div>
      <div><dt>Lançamentos ativos</dt><dd>${invoices.reduce((sum, invoice) => sum + invoice.quantidade, 0)}</dd></div>
    </dl>
    <section class="panel dashboard-list">
      <div class="dashboard-list-heading"><h2 id="invoice-list-title">Todas as faturas</h2><span class="muted small">${invoices.length} ${invoices.length === 1 ? 'registro' : 'registros'}</span></div>
      <div class="table-wrap" tabindex="0" role="region" aria-labelledby="invoice-list-title">
        <table class="table"><thead><tr>${['Fatura', 'Período', 'Total informado', 'Lançamentos', 'Situação', 'Ações']
          .map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead>
        <tbody>${rows || '<tr><td colspan="6">Nenhuma fatura importada.</td></tr>'}</tbody></table>
      </div>
    </section>
  </section>`);
  app.querySelector('#import').onclick = pickPdf;
  app.querySelectorAll('[data-open]').forEach(button => { button.onclick = () => openInvoice(Number(button.dataset.open)); });
  app.querySelectorAll('[data-report]').forEach(button => { button.onclick = () => openReport(Number(button.dataset.report)); });
  const controls = app.querySelectorAll('[data-chart-invoice]');
  const invoiceRows = app.querySelectorAll('[data-dashboard-invoice]');
  bindChartPreview(controls, 'chartInvoice', id => {
    invoiceRows.forEach(row => row.classList.toggle('chart-match', Number(row.dataset.dashboardInvoice) === id));
  });
  controls.forEach(button => { button.onclick = () => openInvoice(Number(button.dataset.chartInvoice)); });
}

function dashboardChart(invoices) {
  const data = invoices.filter(invoice => invoice.total_centavos != null).slice(0, 4).reverse();
  const max = Math.max(...data.map(invoice => Math.abs(invoice.total_centavos)), 1);
  const signed = data.some(invoice => invoice.total_centavos < 0);
  return `<figure class="dashboard-chart"><figcaption class="title-with-help">
    <div><h3>Valores por fatura</h3><p class="muted">Quatro registros recentes com total informado</p></div>
    ${helpBubble('chart', 'Como ler o gráfico', 'Cada barra usa o valor informado de uma fatura. As barras separam valores positivos e negativos quando necessário. A lista de faturas mostra as mesmas referências.')}</figcaption>
    ${data.length ? `<ul class="chart-columns ${signed ? 'signed' : ''}" style="--count:${data.length}">
      ${data.map((invoice, index) => {
        const value = invoice.total_centavos;
        const height = Math.abs(value) / max * (signed ? 46 : 89);
        return `<li ${index === data.length - 1 ? 'class="latest"' : ''}>
          <button type="button" class="chart-invoice-option" data-chart-invoice="${invoice.id}"
            aria-label="Abrir fatura #${invoice.id}, ${e(money(value))}">
          <strong class="chart-value">${money(value)}</strong>
          <span class="chart-lane" aria-hidden="true"><span class="chart-prism ${value < 0 ? 'negative' : ''}"
            style="--i:${index};--size:${height}%" ${value === 0 ? 'hidden' : ''}></span></span>
          <span class="chart-label">${e(invoice.periodo || 'Fatura')} <small>#${invoice.id}</small></span>
          </button></li>`;
      }).join('')}</ul>` : '<p class="chart-empty muted">O gráfico aparece quando uma fatura tem valor informado.</p>'}
    </figure>`;
}
