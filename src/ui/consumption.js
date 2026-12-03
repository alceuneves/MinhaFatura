const pieColors = ['#36b59a', '#558de6', '#ecaf59', '#bf7ddd', '#90acc2', '#6abc80', '#df7978'];
const piePercent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });

function pieSector(from, to) {
  if (to - from >= .999999) return 'circle(50% at 50% 50%)';
  const steps = Math.max(1, Math.ceil((to - from) * 84));
  const arc = Array.from({ length: steps + 1 }, (_, i) => {
    const angle = (from + (to - from) * i / steps) * 2 * Math.PI;
    return `${(50 + 50 * Math.sin(angle)).toFixed(3)}% ${(50 - 50 * Math.cos(angle)).toFixed(3)}%`;
  });
  return `polygon(50% 50%, ${arc.join(', ')})`;
}

function consumptionSlices(groups, colors) {
  const total = groups.reduce((sum, group) => sum + group.spent, 0);
  let position = 0;
  const slices = groups.map((group, index) => {
    const from = total ? position / total : 0;
    position += group.spent;
    const to = total ? position / total : 0;
    return { ...group, index, from, to, color: colors?.get(group.name) ?? pieColors[index % pieColors.length] };
  });
  return { total, slices };
}

function slicePercentage(slice) {
  return piePercent.format(slice.to - slice.from);
}

function consumptionPeople(persons) {
  const reserved = new Set(persons.map(person => person.shortCode).filter(Boolean));
  const used = new Set();
  const counters = new Map();
  return persons.map(person => {
    const words = person.name.match(/[\p{L}\p{N}]+/gu) ?? [];
    const useful = words.filter(word => !/^(de|da|das|do|dos|e)$/iu.test(word));
    const initials = (useful.length ? useful : words).slice(0, 2).map(word => Array.from(word)[0]).join('');
    const code = person.shortCode || initials.toLocaleUpperCase('pt-BR') || `#${person.id}`;
    if (!used.has(code) && (person.shortCode || !reserved.has(code))) {
      used.add(code);
      return { ...person, code };
    }
    const suffix = (counters.get(code) ?? 1) + 1;
    counters.set(code, suffix);
    return { ...person, code: `${code} ${suffix}` };
  });
}

function consumptionFilters(columns) {
  const button = (id, code, label) => `<button type="button" class="consumption-filter" data-consumption-person="${id}"
    aria-label="${e(label)}" aria-pressed="${id === 0}" aria-controls="consumption-figure consumption-categories report-rows">${e(code)}</button>`;
  return columns.map(person => button(person.id, person.code, `${person.code} — ${person.label}`)).join('') + button(0, 'Total', 'Total');
}

function renderConsumption(host, { groups, matrix, columns, selected, comparing, preview, colors }) {
  preview(null);
  const { total, slices } = consumptionSlices(groups, colors);
  const available = new Map(matrix.map((category, index) => [category.name, { category, index }]));
  const activeSlices = new Map(slices.map(slice => [slice.name, slice]));
  const positives = slices.filter(slice => slice.spent > 0);
  const stops = positives.map(slice => `${slice.color} ${slice.from * 100}% ${slice.to * 100}%`).join(', ');
  const plot = host.querySelector('#consumption-plot');
  const cards = host.querySelector('#consumption-categories');
  plot.innerHTML = total ? `<div class="pie-stage">
        <div class="pie-tilt" style="--pie:conic-gradient(${stops})" role="group" aria-label="Pizza de gastos por categoria">
          ${positives.map(slice => `<button type="button" class="pie-slice" data-category-preview="${available.get(slice.name).index}"
            aria-controls="report-rows" aria-pressed="false" aria-label="${e(`${slice.name}, ${money(slice.spent)} em gastos, ${slicePercentage(slice)}`)}"
            style="--slice:${slice.color};--sector:${pieSector(slice.from, slice.to)}"></button>`).join('')}
        </div>
      </div>` : '<p class="muted consumption-empty-plot">Sem gastos positivos nesta lista.</p>';
  const shown = comparing ? matrix : slices;
  cards.innerHTML = shown.map(category => {
    const { index, category: aggregate } = available.get(category.name);
    const slice = activeSlices.get(category.name);
    const fraction = slice ? slice.to - slice.from : 0;
    const credit = slice?.credits ? `<small class="consumption-net">Líquido ${money(slice.net)}</small>` : '';
    const shares = comparing ? `<div class="consumption-shares">${columns.map(person => {
      const group = aggregate.shares[person.id];
      return `<span class="consumption-share${person.id === selected ? ' consumption-share-selected' : ''}">
        <abbr title="${e(person.label)}">${e(person.code)}</abbr> ${money(group?.spent)}
        ${group?.credits ? `<small>Líquido ${money(group.net)}</small>` : ''}</span>`;
    }).join('')}</div>` : '';
    return `<li class="consumption-card" data-category-preview="${index}"
      style="--slice:${colors.get(category.name) ?? pieColors[index % pieColors.length]};--consumption-percent:${fraction * 100}%">
      <button type="button" class="consumption-category" aria-pressed="false" aria-controls="report-rows">
        <span class="pie-swatch" aria-hidden="true"></span><strong>${e(category.name)}</strong>
        <span class="consumption-value">${money(slice?.spent ?? 0)} <small>· ${piePercent.format(fraction)}</small>${credit}</span>
        <span class="consumption-meter" aria-hidden="true"></span>
      </button>${shares}</li>`;
  }).join('') || '<li class="muted consumption-empty">Nenhum lançamento ativo nesta lista.</li>';
  const controls = [...host.querySelectorAll('[data-category-preview]')];
  const focusTarget = control => control.querySelector('button') ?? control;
  const tooltip = host.querySelector('.pie-tooltip');
  let pinned = null;
  let hovered = null;
  function update() {
    const active = hovered ?? pinned;
    const name = matrix[active]?.name;
    const slice = activeSlices.get(name);
    controls.forEach(control => {
      const id = Number(control.dataset.categoryPreview);
      control.classList.toggle('pie-active', id === active);
      focusTarget(control).setAttribute('aria-pressed', String(id === pinned));
    });
    tooltip.classList.toggle('has-category', Boolean(name));
    tooltip.textContent = slice ? `${slice.name} · ${money(slice.spent)} · ${slicePercentage(slice)}`
      : name ? `${name} · Sem participação` : shown.length ? 'Passe o mouse ou selecione uma categoria' : '';
    tooltip.hidden = !tooltip.textContent;
    preview(name ?? null);
  }
  bindChartPreview(controls, 'categoryPreview', index => { hovered = index; update(); }, focusTarget);
  controls.forEach(control => {
    focusTarget(control).onclick = () => {
      const index = Number(control.dataset.categoryPreview);
      pinned = pinned === index ? null : index;
      update();
    };
  });
  host.onkeydown = event => {
    if (event.key === 'Escape' && (pinned !== null || hovered !== null)) {
      pinned = null;
      hovered = null;
      update();
    }
  };
  update();
}
