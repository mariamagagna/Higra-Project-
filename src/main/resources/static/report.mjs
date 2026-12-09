const MINUTE_MS = 60_000;
const DAY_MINUTES = 1440;
const SVG_NS = 'http://www.w3.org/2000/svg';

const METRICS = [
  { key: 'flowM3h', label: 'Vazão', unit: 'm³/h' },
  { key: 'pressureMca', label: 'Pressão de recalque', unit: 'mca' },
  { key: 'vibrationMmS', label: 'Vibração axial', unit: 'mm/s' },
  { key: 'radialTempC', label: 'Temperatura radial', unit: '°C' },
  { key: 'currentA', label: 'Corrente média', unit: 'A' },
  { key: 'powerKw', label: 'Potência ativa', unit: 'kW' },
];

const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const dateTime = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'UTC',
});

function reportClock(startDate) {
  const origin = Date.parse(startDate + 'T00:00:00Z');
  return {
    date: (minute) => new Date(origin + minute * MINUTE_MS).toISOString().slice(0, 10),
    label: (minute) => dateTime.format(origin + minute * MINUTE_MS),
    minute: (date) => (Date.parse(date + 'T00:00:00Z') - origin) / MINUTE_MS,
  };
}

export function resolveReportRange(period, chartWindow, meta, dates = {}) {
  const { start, end } = chartWindow;
  const last = meta.lastMinute;
  if (period === 'chart') return { start, end };
  if (period === 'month') return { start: 0, end: last };
  if (period === 'day') {
    const dayStart = Math.floor(end / DAY_MINUTES) * DAY_MINUTES;
    return { start: dayStart, end: Math.min(dayStart + DAY_MINUTES - 1, last) };
  }

  const clock = reportClock(meta.startDate);
  const from = clock.minute(dates.start ?? '');
  const to = clock.minute(dates.end ?? '') + DAY_MINUTES - 1;
  if (!Number.isFinite(from) || !Number.isFinite(to)) {
    throw new Error('Preencha as duas datas.');
  }
  if (from < 0 || to > last) {
    throw new Error('Escolha datas dentro do mês disponível no painel.');
  }
  if (to < from) throw new Error('A data final deve ser igual ou posterior à inicial.');
  return { start: from, end: to };
}

export function summarizeReport(model, dataset, range, metricKey) {
  const { start, end } = range;
  const rows = model.records.filter((row) => row.minute >= start && row.minute <= end);
  const metric = METRICS.find((item) => item.key === metricKey) ?? METRICS[0];
  const expected = end - start + 1;
  const span = Math.ceil(expected / 72);
  const buckets = Array.from({ length: Math.ceil(expected / span) }, (_, index) => ({
    start: start + index * span,
    sum: 0,
    count: 0,
  }));
  let operating = 0;
  let alarmReadings = 0;
  for (const row of rows) {
    if (row.rpm > 100 && row.flowM3h > 0) operating += 1;
    if (row.alarm) alarmReadings += 1;
    if (!Number.isFinite(row[metric.key])) continue;
    const bucket = buckets[Math.floor((row.minute - start) / span)];
    bucket.sum += row[metric.key];
    bucket.count += 1;
  }

  const metrics = METRICS.map((item) => {
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    let count = 0;
    for (const row of rows) {
      const value = row[item.key];
      if (!Number.isFinite(value)) continue;
      min = Math.min(min, value);
      max = Math.max(max, value);
      sum += value;
      count += 1;
    }
    return {
      ...item,
      min: count ? min : null,
      mean: count ? sum / count : null,
      max: count ? max : null,
    };
  });

  return {
    ...range,
    readings: rows.length,
    missing: expected - rows.length,
    coverage: (100 * rows.length) / expected,
    operating,
    alarmReadings,
    metrics,
    metric,
    trend: buckets.map(({ start: minute, sum, count }) => ({
      minute,
      mean: count ? sum / count : null,
    })),
    events: model.evaluation
      .filter((event) => event.start <= end && event.end >= start)
      .map((event) => ({
        ...event,
        firstWarning:
          model.episodes.find(
            (episode) =>
              episode.kind === event.kind &&
              episode.start >= Math.max(event.start, start) &&
              episode.start <= Math.min(event.end, end),
          )?.start ?? null,
      })),
    warnings: model.episodes.filter(
      (episode) => episode.start <= end && episode.end >= start,
    ).length,
    gaps: dataset.gaps
      .filter((gap) => gap.start <= end && gap.end >= start)
      .map((gap) => ({
        start: Math.max(gap.start, start),
        end: Math.min(gap.end, end),
      })),
  };
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function svgElement(tag, attributes, text) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes))
    node.setAttribute(name, value);
  if (text != null) node.textContent = text;
  return node;
}

function makeTable(headers, rows) {
  const table = element('table', null, 'report-table');
  const heading = table.createTHead().insertRow();
  for (const label of headers) {
    const cell = element('th', label);
    cell.scope = 'col';
    heading.append(cell);
  }
  const body = table.createTBody();
  for (const row of rows) {
    const entry = body.insertRow();
    for (const value of row) entry.insertCell().textContent = value;
  }
  const scroll = element('div', null, 'report-table-wrap');
  scroll.append(table);
  return scroll;
}

function section(title) {
  const block = element('section', null, 'report-section');
  block.append(element('h3', title));
  return block;
}

function makeTrend(summary, clock) {
  const block = section('Gráfico · ' + summary.metric.label);
  const values = summary.trend
    .map((point) => point.mean)
    .filter((value) => value != null);
  if (!values.length) {
    block.append(element('p', 'Sem leituras disponíveis para este indicador.'));
    return block;
  }
  const width = 620;
  const height = 195;
  const left = 54;
  const right = 15;
  const top = 19;
  const bottom = 32;
  const low = Math.min(...values);
  const high = Math.max(...values);
  const padding = Math.max((high - low) * 0.08, Math.abs(high) * 0.002, 0.01);
  const min = low - padding;
  const max = high + padding;
  const x = (minute) =>
    left +
    ((minute - summary.start) * (width - left - right)) /
      Math.max(1, summary.end - summary.start);
  const y = (value) =>
    height - bottom - ((value - min) * (height - top - bottom)) / (max - min);
  const chart = svgElement('svg', {
    viewBox: `0 0 ${width} ${height}`,
    class: 'report-chart',
    role: 'img',
    'aria-label': summary.metric.label + ' no período selecionado',
  });
  chart.append(svgElement('text', { x: left, y: 12 }, summary.metric.unit));
  for (let step = 0; step < 5; step += 1) {
    const value = min + ((max - min) * step) / 4;
    const axisY = y(value);
    chart.append(
      svgElement('line', {
        x1: left,
        x2: width - right,
        y1: axisY,
        y2: axisY,
        class: 'report-chart-grid',
      }),
      svgElement(
        'text',
        { x: left - 7, y: axisY + 4, 'text-anchor': 'end' },
        number.format(value),
      ),
    );
  }
  for (const [minute, align] of [
    [summary.start, 'start'],
    [summary.end, 'end'],
  ]) {
    if (summary.start === summary.end && align === 'end') continue;
    chart.append(
      svgElement(
        'text',
        { x: x(minute), y: height - 9, 'text-anchor': align },
        clock.label(minute),
      ),
    );
  }
  let path = '';
  let contiguous = false;
  for (const point of summary.trend) {
    if (point.mean == null) {
      contiguous = false;
      continue;
    }
    const cx = x(point.minute);
    const cy = y(point.mean);
    path += `${contiguous ? 'L' : 'M'}${cx.toFixed(2)} ${cy.toFixed(2)} `;
    chart.append(svgElement('circle', { cx, cy, r: 2, class: 'report-chart-dot' }));
    contiguous = true;
  }
  chart.append(svgElement('path', { d: path.trim(), class: 'report-chart-line' }));
  block.append(
    chart,
    element(
      'p',
      'Médias por intervalo, usando somente as leituras disponíveis.',
      'report-note',
    ),
  );
  return block;
}

function renderReport(container, summary, clock, sections, meta) {
  const header = element('header', null, 'report-document-heading');
  header.append(
    element('p', 'HIGRA  /  MONITORAMENTO DE EQUIPAMENTOS', 'report-document-brand'),
    element('h2', 'Relatório operacional'),
    element('p', (meta.displayEquipment ?? 'Bomba 01') + ' · Base: ' + meta.machine),
    element(
      'p',
      clock.label(summary.start) + ' a ' + clock.label(summary.end),
      'report-document-period',
    ),
  );
  container.replaceChildren(header);

  const totals = element('div', null, 'report-totals');
  for (const [label, value] of [
    ['Leituras', number.format(summary.readings)],
    ['Cobertura', number.format(summary.coverage) + '%'],
    ['Minutos em operação', number.format(summary.operating)],
    ['Leituras com alarme', number.format(summary.alarmReadings)],
  ]) {
    const item = element('div');
    item.append(element('span', label), element('strong', value));
    totals.append(item);
  }
  container.append(totals);

  if (sections.has('metrics')) {
    const block = section('Indicadores do período');
    const value = (amount) => (amount == null ? '—' : number.format(amount));
    block.append(
      makeTable(
        ['Indicador', 'Mínimo', 'Média', 'Máximo', 'Unidade'],
        summary.metrics.map((item) => [
          item.label,
          value(item.min),
          value(item.mean),
          value(item.max),
          item.unit,
        ]),
      ),
      element(
        'p',
        'Os valores incluem todas as leituras disponíveis no período, inclusive com a bomba parada.',
        'report-note',
      ),
    );
    container.append(block);
  }

  if (sections.has('trend')) container.append(makeTrend(summary, clock));

  if (sections.has('events')) {
    const block = section('Ocorrências do período');
    const labelInRange = (minute) =>
      minute != null && minute >= summary.start && minute <= summary.end
        ? clock.label(minute)
        : '—';
    if (summary.events.length) {
      block.append(
        makeTable(
          ['Cenário na base', 'Primeiro aviso no recorte', 'Alarme no recorte'],
          summary.events.map((event) => [
            event.title,
            labelInRange(event.firstWarning),
            labelInRange(event.alarm),
          ]),
        ),
      );
    } else {
      block.append(
        element('p', 'Nenhum cenário de falha anotado na base cruza o período.'),
      );
    }
    block.append(
      element(
        'p',
        `Episódios de aviso calculado que cruzam o período: ${summary.warnings}.`,
        'report-note',
      ),
    );
    container.append(block);
  }

  if (sections.has('quality')) {
    const block = section('Qualidade dos dados');
    block.append(
      element(
        'p',
        summary.missing
          ? `${number.format(summary.missing)} min sem leitura no período.`
          : 'O período tem leitura em todos os minutos.',
      ),
    );
    if (summary.gaps.length) {
      block.append(
        makeTable(
          ['Início da lacuna', 'Fim da lacuna', 'Minutos sem leitura'],
          summary.gaps.map((gap) => [
            clock.label(gap.start),
            clock.label(gap.end),
            number.format(gap.end - gap.start + 1),
          ]),
        ),
      );
    }
    container.append(block);
  }

  container.append(
    element(
      'p',
      (meta.historyNote ? meta.historyNote + ' ' : '') +
        'Fonte: base de demonstração do SAAE Linhares, com sinais e cenários simulados. Horários conforme a planilha, sem fuso informado. As regras foram ajustadas e avaliadas nesta mesma amostra.',
      'report-document-footer',
    ),
  );
}

export function attachReports({
  dataset,
  model,
  getChartWindow,
  pause,
  exportReadings,
}) {
  const get = (id) => document.getElementById(id);
  const button = get('reportButton');
  const dialog = get('reportDialog');
  const form = get('reportForm');
  const preview = get('reportPreview');
  const period = get('reportPeriod');
  const startDate = get('reportStart');
  const endDate = get('reportEnd');
  const metric = get('reportMetric');
  const print = get('reportPrint');
  const csv = get('reportCsv');
  const error = get('reportError');
  const clock = reportClock(dataset.meta.startDate);
  let selection;
  let printable;

  for (const input of [startDate, endDate]) {
    input.min = clock.date(0);
    input.max = clock.date(dataset.meta.lastMinute);
  }

  function refresh() {
    const custom = period.value === 'custom';
    get('reportDates').hidden = !custom;
    startDate.disabled = !custom;
    endDate.disabled = !custom;
    const sections = new Set(new FormData(form).getAll('sections'));
    get('reportMetricField').hidden = !sections.has('trend');
    try {
      selection = resolveReportRange(period.value, getChartWindow(), dataset.meta, {
        start: startDate.value,
        end: endDate.value,
      });
    } catch (problem) {
      selection = null;
      error.textContent = problem.message;
      error.hidden = false;
      preview.hidden = true;
      print.disabled = true;
      csv.disabled = true;
      return;
    }
    error.hidden = true;
    preview.hidden = false;
    const summary = summarizeReport(model, dataset, selection, metric.value);
    renderReport(preview, summary, clock, sections, dataset.meta);
    print.disabled = false;
    csv.disabled = !summary.readings;
  }

  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('change', refresh);
  button.addEventListener('click', () => {
    pause();
    const chart = getChartWindow();
    if (!startDate.value) startDate.value = clock.date(chart.start);
    if (!endDate.value) endDate.value = clock.date(chart.end);
    refresh();
    dialog.showModal();
    dialog.scrollTop = 0;
  });
  csv.addEventListener('click', () => {
    if (!selection) return;
    const { start, end } = selection;
    exportReadings(
      start,
      end,
      `higra-leituras-${clock.date(start)}-a-${clock.date(end)}.csv`,
    );
  });
  print.addEventListener('click', () => {
    if (!selection) return;
    printable?.remove();
    printable = preview.cloneNode(true);
    printable.id = 'printReport';
    document.body.append(printable);
    document.body.classList.add('printing-report');
    window.print();
  });
  window.addEventListener('afterprint', () => {
    document.body.classList.remove('printing-report');
    printable?.remove();
    printable = null;
  });
  button.disabled = false;
}
