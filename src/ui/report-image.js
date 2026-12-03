function wrapImageText(ctx, value, width) {
  const lines = [];
  let current = '';
  for (const word of value.trim().split(/\s+/u)) {
    const next = current ? `${current} ${word}` : word;
    if (ctx.measureText(next).width <= width) {
      current = next;
      continue;
    }
    if (current) lines.push(current);
    current = '';
    for (const letter of word) {
      if (current && ctx.measureText(current + letter).width > width) {
        lines.push(current);
        current = '';
      }
      current += letter;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function imageSurface(width) {
  const scale = 1.5;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('Não foi possível preparar a imagem do relatório.');
  const measure = (size, weight, value, maxWidth) => {
    ctx.font = `${weight} ${size}px "Segoe UI", sans-serif`;
    return wrapImageText(ctx, value, maxWidth);
  };
  const start = height => {
    canvas.width = width * scale;
    canvas.height = height * scale;
    ctx.scale(scale, scale);
    ctx.textBaseline = 'top';
  };
  const text = (value, x, y, size, weight, color, align = 'left') => {
    ctx.font = `${weight} ${size}px "Segoe UI", sans-serif`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(value, x, y);
  };
  const fill = (x, y, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  const png = async () => {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw Error('Não foi possível gerar a imagem do relatório.');
    return new Uint8Array(await blob.arrayBuffer());
  };
  return { ctx, measure, start, text, fill, png, maxHeight: 18000 / scale };
}

async function renderPersonImage(report, person, entries, groups, colors) {
  const width = 840;
  const pad = 34;
  const content = width - pad * 2;
  const { ctx, measure, start, text, fill, png, maxHeight } = imageSurface(width);
  const names = measure(29, 700, person.label, content);
  const context = [report.name, report.period, `Fatura #${report.id}`, report.status].filter(Boolean).join(' · ');
  const contextLines = measure(15, 400, context, content);
  const lines = entries.map(entry => {
    const label = entry.original || entry.description;
    const merchant = [label, entry.company ? `(${entry.company})` : ''].filter(Boolean).join(' ');
    const meta = [entry.date, entry.type, entry.category, entry.installment && !label.includes(entry.installment)
      ? 'Parcela ' + entry.installment : ''].filter(Boolean).join(' · ');
    const heading = measure(17, 600, merchant, content - 162);
    const details = measure(14, 400, meta, content - 162);
    return { heading, details, total: entry.shares[person.id], height: 25 + heading.length * 23 + details.length * 19 };
  });
  const { total: spending, slices } = consumptionSlices(groups, colors);
  const legendLeft = pad + 296;
  const legendRight = width - pad - 13;
  const legend = slices.map(slice => {
    const names = measure(15, 650, slice.name, legendRight - legendLeft - 208);
    return { slice, names, height: Math.max(43, 22 + 19 * names.length) };
  });
  const chartTop = 67 + names.length * 37 + contextLines.length * 21;
  const chartHeight = 47 + Math.max(spending ? 158 : 42, legend.reduce((sum, item) => sum + item.height, 0)) + 10;
  const header = chartTop + chartHeight + 51;
  const height = header + lines.reduce((sum, row) => sum + row.height, 0) + 90;
  if (height > maxHeight) throw Error('A lista é longa demais para uma imagem. Use a busca para reduzir a lista ou baixe o CSV individual.');
  start(height);

  fill(0, 0, width, height, '#ffffff');
  fill(0, 0, width, 8, '#137c68');
  text('MinhaFatura', pad, 27, 17, 700, '#11644f');
  text('Lançamentos por pessoa', width - pad, 28, 15, 600, '#456177', 'right');
  names.forEach((name, index) => text(name, pad, 60 + index * 37, 29, 700, '#162d42'));
  contextLines.forEach((line, index) => text(line, pad, 65 + names.length * 37 + index * 21, 15, 400, '#456177'));

  fill(pad, chartTop, content, chartHeight, '#f1f7f9');
  text('Consumo por categoria', pad + 13, chartTop + 13, 18, 700, '#162d42');
  text(`Gastos positivos · ${money(spending)}`, legendRight, chartTop + 15, 15, 650, '#144d40', 'right');
  if (spending) drawConsumptionPie(ctx, slices, pad + 147, chartTop + 121, .72);
  else text('Sem gastos positivos', pad + 147, chartTop + 58, 15, 600, '#456177', 'center');
  let legendY = chartTop + 43;
  for (const { slice, names: labels, height: rowHeight } of legend) {
    fill(legendLeft, legendY + 4, 10, 10, slice.color);
    labels.forEach((line, index) => text(line, legendLeft + 18, legendY + index * 19, 15, 650, '#162d42'));
    text(`${slicePercentage(slice)} dos gastos`, legendLeft + 18, legendY + labels.length * 19, 13, 400, '#456177');
    text(money(slice.spent), legendRight, legendY, 16, 700, '#162d42', 'right');
    if (slice.credits) text(`Líquido ${money(slice.net)}`, legendRight, legendY + 20, 13, 600, '#456177', 'right');
    legendY += rowHeight;
  }

  fill(pad, header - 34, content, 34, '#eaf4f4');
  text('Estabelecimento', pad + 12, header - 24, 14, 700, '#274958');
  text('Participação', width - pad - 12, header - 24, 14, 700, '#274958', 'right');
  let y = header;
  for (const [index, row] of lines.entries()) {
    if (index % 2) fill(pad, y, content, row.height, '#f6fafc');
    row.heading.forEach((line, i) => text(line, pad + 12, y + 10 + i * 23, 17, 600, '#162d42'));
    row.details.forEach((line, i) => text(line, pad + 12, y + 12 + row.heading.length * 23 + i * 19, 14, 400, '#456177'));
    text(money(row.total), width - pad - 12, y + 10, 18, 700, row.total < 0 ? '#92384b' : '#162d42', 'right');
    y += row.height;
    fill(pad, y - 1, content, 1, '#d9e6ec');
  }
  const total = lines.reduce((sum, row) => sum + row.total, 0);
  fill(pad, y + 13, content, 48, '#e2f3ed');
  text('Total da lista · ' + lines.length + (lines.length === 1 ? ' lançamento' : ' lançamentos'), pad + 12, y + 28, 16, 700, '#144d40');
  text(money(total), width - pad - 12, y + 24, 22, 700, '#144d40', 'right');
  return png();
}

function drawConsumptionPie(ctx, slices, x, y, scale = 1) {
  const visible = slices.filter(slice => slice.spent > 0);
  const rx = 171 * scale;
  const ry = 82 * scale;
  const depth = Math.round(28 * scale);
  const angle = fraction => fraction * 2 * Math.PI - Math.PI / 2;
  function face(slice, offset) {
    ctx.beginPath();
    ctx.moveTo(x, y + offset);
    ctx.ellipse(x, y + offset, rx, ry, 0, angle(slice.from), angle(slice.to));
    ctx.closePath();
    ctx.fillStyle = slice.color;
    ctx.fill();
  }

  // Paint the stacked faces from back to front, then shade only the exposed edge.
  for (let offset = depth; offset >= 1; offset--) {
    for (const slice of visible) face(slice, offset);
  }
  const edge = ctx.createLinearGradient(x - rx, 0, x + rx, 0);
  edge.addColorStop(0, '#132b4b96');
  edge.addColorStop(.52, '#132b4b30');
  edge.addColorStop(1, '#132b4ba8');
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI);
  ctx.lineTo(x - rx, y + depth);
  ctx.ellipse(x, y + depth, rx, ry, 0, Math.PI, 0, true);
  ctx.closePath();
  ctx.fillStyle = edge;
  ctx.fill();
  for (const slice of visible) face(slice, 0);
}

async function renderConsumptionImage(report, groups, person, query, colors) {
  const { total, slices } = consumptionSlices(groups, colors);
  const width = 840;
  const pad = 34;
  const content = width - pad * 2;
  const { ctx, measure, start, text, fill, png, maxHeight } = imageSurface(width);
  const context = [report.name, report.period, `Fatura #${report.id}`].filter(Boolean).join(' · ');
  const scope = [person ? `Participação de ${person.label}` : 'Todas as pessoas', query && `Busca: ${query}`].filter(Boolean).join(' · ');
  const contextLines = measure(16, 600, context, content);
  const scopeLines = measure(15, 400, scope, content);
  const legend = slices.map(slice => {
    const names = measure(17, 600, slice.name, content - 270);
    return { slice, names, height: Math.max(56, 33 + names.length * 23) };
  });
  const chartTop = 119 + (contextLines.length + scopeLines.length) * 21;
  const legendTop = chartTop + (total ? 247 : 68);
  const legendEnd = legendTop + 36 + legend.reduce((sum, row) => sum + row.height, 0);
  const height = legendEnd + 132;
  if (height > maxHeight) throw Error('O relatório é longo demais para uma imagem. Use a busca para reduzir a lista.');
  start(height);
  const dark = '#162d42';
  const muted = '#456177';
  const green = '#144d40';
  const right = width - pad - 12;
  const credits = slices.reduce((sum, slice) => sum + slice.credits, 0);

  fill(0, 0, width, height, '#ffffff');
  fill(0, 0, width, 8, '#137c68');
  text('MinhaFatura', pad, 27, 17, 700, '#11644f');
  text('Consumo por categoria', pad, 57, 29, 700, dark);
  contextLines.forEach((line, i) => text(line, pad, 96 + i * 21, 16, 600, dark));
  scopeLines.forEach((line, i) => text(line, pad, 96 + (contextLines.length + i) * 21, 15, 400, muted));
  if (total) drawConsumptionPie(ctx, slices, width / 2, chartTop + 104);
  else text('Sem gastos positivos nesta lista', width / 2, chartTop + 22, 17, 600, muted, 'center');

  fill(pad, legendTop, content, 36, '#eaf4f4');
  text('Categoria e participação nos gastos', pad + 12, legendTop + 10, 14, 700, '#274958');
  text('Valores em reais', right, legendTop + 10, 14, 700, '#274958', 'right');
  let y = legendTop + 36;
  for (const [index, { slice, names, height: rowHeight }] of legend.entries()) {
    if (index % 2) fill(pad, y, content, rowHeight, '#f6fafc');
    fill(pad + 13, y + 14, 13, 13, slice.color);
    names.forEach((line, i) => text(line, pad + 35, y + 10 + i * 23, 17, 600, dark));
    text(`${slicePercentage(slice)} dos gastos`, pad + 35, y + 11 + names.length * 23, 14, 400, muted);
    text(money(slice.spent), right, y + 9, 18, 700, dark, 'right');
    if (slice.credits) text(`Líquido ${money(slice.net)}`, right, y + 33, 14, 600, muted, 'right');
    y += rowHeight;
    fill(pad, y - 1, content, 1, '#d9e6ec');
  }

  fill(pad, y + 14, content, 62, '#e2f3ed');
  text('Gastos positivos', pad + 12, y + 25, 16, 700, green);
  text(money(total), right, y + 23, 19, 700, green, 'right');
  text('Total líquido', pad + 12, y + 50, 16, 700, green);
  text(money(total + credits), right, y + 48, 19, 700, green, 'right');
  if (credits) text(`Créditos e estornos da lista: ${money(credits)}`, pad + 12, y + 87, 14, 400, muted);
  return png();
}
