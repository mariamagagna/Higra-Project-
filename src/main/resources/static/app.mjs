import { analyzeDataset, FLAGS, RULES, rowIndexAt } from './analysis.mjs';
import { attachReports } from './report.mjs';

const $ = (selector) => document.querySelector(selector);
const NS = 'http://www.w3.org/2000/svg';
const ORIGIN = Date.UTC(2026, 5, 1);
const number = (value, digits = 1) =>
  Number(value).toLocaleString('pt-BR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
const dateTime = (minute) =>
  new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'UTC',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(new Date(ORIGIN + minute * 60000))
    .replace(', ', ' · ');
const timeOnly = (minute) =>
  new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'UTC',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ORIGIN + minute * 60000));
const duration = (value) => {
  if (value == null) return 'Sem aviso';
  const minutes = Math.abs(Math.round(value));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  return [
    days ? `${days}d` : '',
    hours ? `${hours}h` : '',
    rest || !minutes ? `${rest}min` : '',
  ]
    .filter(Boolean)
    .join(' ');
};
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
};
const svgNode = (tag, attributes = {}, text) => {
  const element = document.createElementNS(NS, tag);
  Object.entries(attributes).forEach(([key, value]) =>
    element.setAttribute(key, String(value)),
  );
  if (text !== undefined) element.textContent = text;
  return element;
};

let dataset;
let equipment;
let model;
let scenes;
let selectedScene = 'bearing';
let cursor = 0;
let lookback = 1440;
let rangeStart = 0;
let rangeEnd = 43199;
let playing = false;
let timer;
let lastTick = 0;
let plotBounds;
let currentSeries = [];

const sceneCopy = {
  cavitation: {
    description: 'Oscilação de pressão com aumento de vibração e queda de vazão.',
    metric: 'vibration',
    lookback: 60,
    padding: 20,
  },
  electrical: {
    description: 'Desvio na fase S em relação às demais fases do motor.',
    metric: 'electrical',
    lookback: 360,
    padding: 60,
  },
  bearing: {
    description: 'Aumento gradual da temperatura radial e da vibração.',
    metric: 'temperature',
    lookback: 1440,
    padding: 720,
  },
  wear: {
    description: 'Redução de vazão com aumento de corrente e potência.',
    metric: 'flow',
    lookback: 4320,
    padding: 1440,
  },
};

function pause() {
  playing = false;
  clearInterval(timer);
  $('#playButton').setAttribute('aria-label', 'Reproduzir histórico');
  $('#playButton').innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 10 7-10 7z"/></svg>';
}

function selectScene(kind) {
  pause();
  selectedScene = kind;
  const scene = scenes.find((item) => item.kind === kind);
  rangeStart = Math.max(0, scene.start - scene.padding);
  rangeEnd = Math.min(dataset.meta.lastMinute, scene.end + scene.padding);
  cursor = scene.preview;
  lookback = scene.lookback;
  $('#metricSelect').value = scene.metric;
  $('#timeline').min = rangeStart;
  $('#timeline').max = rangeEnd;
  $('#timelineStart').textContent = dateTime(rangeStart);
  $('#timelineEnd').textContent = dateTime(rangeEnd);
  $('#timelineContext').textContent = scene.title;
  document.querySelectorAll('[data-scene]').forEach((button) => {
    const selected = button.dataset.scene === kind;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
  render();
}

function render() {
  const minute = Math.round(cursor);
  const index = rowIndexAt(model.records, minute);
  const row = model.records[Math.max(0, index)];
  const stale = minute - row.minute > 2;
  $('#timeline').value = minute;
  $('#cursorLabel').textContent = dateTime(minute);
  document.querySelectorAll('[data-window]').forEach((button) => {
    const selected = Number(button.dataset.window) === lookback;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
  renderEquipment(row, index, stale);
  renderChart();
}

function renderEquipment(row, index, stale) {
  const bits = model.flags[index];
  const feature = model.features[index];
  const operating = row.rpm > 100 && row.flowM3h > 0;
  $('#operatingState').textContent = stale
    ? 'Sem dados'
    : operating
      ? 'Operação'
      : 'Parada';
  $('#operatingState').classList.toggle('stopped', stale || !operating);
  let title = 'Sem aviso confirmado';
  let description =
    'Sem alteração persistente identificada pelas regras neste instante.';
  let className = '';
  if (cursor < dataset.meta.referenceEnd) {
    title = 'Período de referência';
    description =
      'As leituras de 01 a 08/06 formam a referência. Os avisos começam em 09/06.';
  } else if (stale) {
    title = 'Aguardando nova leitura';
    description = `Último registro em ${dateTime(row.minute)}. Não há medições disponíveis para este intervalo.`;
    className = 'offline';
  } else if (!operating) {
    title = 'Equipamento parado';
    description =
      'Rotação e vazão indicam parada. As regras de falha em operação ficam suspensas.';
  } else if (bits & 15) {
    const healthKinds = Object.keys(RULES).filter((kind) => bits & FLAGS[kind]);
    const kind = healthKinds.includes(selectedScene) ? selectedScene : healthKinds[0];
    title = {
      bearing: 'Tendência de aquecimento',
      cavitation: 'Oscilação hidráulica',
      electrical: 'Desvio entre as fases',
      wear: 'Perda de desempenho',
    }[kind];
    description = {
      bearing: `Diferença radial/axial de ${number(feature.bearingDelta)} °C na janela, acompanhada de vibração elevada.`,
      cavitation:
        'A vibração sobe rapidamente, junto de oscilação de pressão e queda de vazão.',
      electrical: `A fase ${feature.phaseName || 'S'} se afasta das demais. Diferença de temperatura de ${number(feature.phaseDelta)} °C.`,
      wear: `Vazão em ${number(feature.flowRatio * 100, 0)}% e corrente em ${number(feature.currentRatio * 100, 0)}% das referências na janela.`,
    }[kind];
    className = 'warning';
  } else if (bits & FLAGS.sensor) {
    title = 'Sensor a conferir';
    description = `Um canal do estator permanece com o mesmo valor há ${feature.sensorMinutes} leituras. Confira o sensor.`;
    className = 'quality';
  } else if (bits & FLAGS.spikePending) {
    title = 'Pico em observação';
    description =
      'Variação pontual na leitura. Aguardando os próximos registros para confirmar a alteração.';
    className = 'quality';
  } else if (bits & FLAGS.spikeCleared) {
    title = 'Pico sem confirmação';
    description =
      'A leitura seguinte voltou à faixa habitual, sem confirmar uma alteração persistente.';
    className = 'quality';
  }
  $('#statusBox').className = `status-box ${className}`;
  $('#statusTitle').textContent = title;
  $('#statusDescription').textContent = description;
  const sensors = [
    ['Vazão', 'flowM3h', 'm³/h', 1],
    ['Pressão', 'pressureMca', 'mca', 1],
    ['Vibração', 'vibrationMmS', 'mm/s', 2],
    ['Corrente média', 'currentA', 'A', 1],
    ['Potência ativa', 'powerKw', 'kW', 1],
    ['Rotação', 'rpm', 'rpm', 0],
  ];
  $('#sensorGrid').replaceChildren(
    ...sensors.map(([label, key, unit, digits]) => {
      const sensor = node('div');
      const value = node('div', stale ? '—' : number(row[key], digits), 'sensor-value');
      value.append(node('small', unit));
      sensor.append(value, node('span', label, 'sensor-label'));
      return sensor;
    }),
  );
  $('#recordedAlarm').textContent = stale
    ? 'Sem leitura'
    : row.alarm
      ? 'Ativo'
      : 'Não registrado';
  $('#recordedAlarm').classList.toggle('on', !stale && Boolean(row.alarm));
  $('#lastReading').textContent = `Medição: ${dateTime(row.minute)} · horário da fonte`;
  $('#gapNotice').hidden = !stale;
}

function metricDefinition() {
  const normalFlow = (row) => model.baseline[Math.floor((row.minute % 1440) / 5)].flow;
  const definitions = {
    temperature: {
      title: 'Temperaturas do equipamento',
      unit: '°C',
      series: [
        {
          label: 'Radial',
          color: '#e59b32',
          get: (row) => row.radialTempC,
        },
        {
          label: 'Axial',
          color: '#38a3d4',
          get: (row) => row.axialTempC,
        },
      ],
    },
    flow: {
      title: 'Vazão e referência do horário',
      unit: 'm³/h',
      series: [
        {
          label: 'Vazão',
          color: '#2267b2',
          get: (row) => row.flowM3h,
        },
        {
          label: 'Referência',
          color: '#b7c5d9',
          get: normalFlow,
          dashed: true,
        },
      ],
    },
    vibration: {
      title: 'Vibração axial',
      unit: 'mm/s',
      series: [
        {
          label: 'Vibração',
          color: '#2679ba',
          get: (row) => row.vibrationMmS,
        },
      ],
    },
    electrical: {
      title: 'Temperatura do estator por fase',
      unit: '°C',
      series: ['R', 'S', 'T'].map((phase, index) => ({
        label: `Fase ${phase}`,
        color: ['#2b6db4', '#e09b3b', '#50b5bf'][index],
        get: (row) => row['stator' + phase],
      })),
    },
    current: {
      title: 'Corrente por fase',
      unit: 'A',
      series: ['R', 'S', 'T'].map((phase, index) => ({
        label: `Fase ${phase}`,
        color: ['#2b6db4', '#e09b3b', '#50b5bf'][index],
        get: (row) => row['current' + phase],
      })),
    },
    pressure: {
      title: 'Pressão de recalque',
      unit: 'mca',
      series: [
        {
          label: 'Recalque',
          color: '#2679ba',
          get: (row) => row.pressureMca,
        },
      ],
    },
    power: {
      title: 'Potência ativa média',
      unit: 'kW',
      series: [
        {
          label: 'Potência',
          color: '#2679ba',
          get: (row) => row.powerKw,
        },
      ],
    },
  };
  return definitions[$('#metricSelect').value];
}

function downsample(rows, getter, maximum = 350) {
  if (rows.length <= maximum) return rows;
  const result = [];
  const size = Math.ceil(rows.length / maximum);
  for (let index = 0; index < rows.length; index += size) {
    const group = rows.slice(index, index + size);
    let minimum = group[0];
    let maximumRow = group[0];
    for (const row of group) {
      if (getter(row) < getter(minimum)) minimum = row;
      if (getter(row) > getter(maximumRow)) maximumRow = row;
    }
    result.push(
      ...new Set(
        [group[0], minimum, maximumRow, group.at(-1)].sort(
          (a, b) => a.minute - b.minute,
        ),
      ),
    );
  }
  return result;
}

function renderChart() {
  const plot = $('#plot');
  const chart = $('#chart');
  const width = Math.max(240, plot.clientWidth);
  const height = plot.clientHeight;
  const margin = {
    left: 43,
    right: 18,
    top: 27,
    bottom: 32,
  };
  const end = Math.max(1, Math.round(cursor));
  const start = Math.max(0, end - lookback);
  const startIndex = Math.max(0, rowIndexAt(model.records, start));
  const endIndex = rowIndexAt(model.records, end);
  const rows = model.records
    .slice(startIndex, endIndex + 1)
    .filter((row) => row.minute >= start);
  const definition = metricDefinition();
  currentSeries = definition.series;
  $('#chartTitle').textContent = definition.title;
  chart.setAttribute('viewBox', `0 0 ${width} ${height}`);
  chart.setAttribute(
    'aria-label',
    `${definition.title}, de ${dateTime(start)} a ${dateTime(end)}. Unidade: ${definition.unit}.`,
  );
  $('#legend').replaceChildren(
    ...definition.series.map((series) => {
      const item = node('span', undefined, 'legend-item');
      const marker = node('i', undefined, 'legend-line');
      marker.style.background = series.color;
      item.append(marker, node('span', series.label));
      return item;
    }),
  );
  let minimum = Infinity;
  let maximum = -Infinity;
  for (const row of rows)
    for (const series of definition.series) {
      minimum = Math.min(minimum, series.get(row));
      maximum = Math.max(maximum, series.get(row));
    }
  if (!Number.isFinite(minimum)) {
    minimum = 0;
    maximum = 1;
  }
  const padding = Math.max(1, (maximum - minimum) * 0.12);
  minimum = Math.max(0, minimum - padding);
  maximum += padding;
  const x = (minute) =>
    margin.left +
    ((minute - start) / Math.max(1, end - start)) *
      (width - margin.left - margin.right);
  const y = (value) =>
    height -
    margin.bottom -
    ((value - minimum) / Math.max(1, maximum - minimum)) *
      (height - margin.top - margin.bottom);
  plotBounds = {
    start,
    end,
    x,
    y,
    margin,
    width,
    height,
    rows,
  };
  const elements = [
    svgNode(
      'text',
      {
        x: margin.left,
        y: 13,
        fill: '#7a8aa0',
        'font-size': 10,
      },
      definition.unit,
    ),
  ];
  for (let index = 0; index < 5; index += 1) {
    const value = minimum + ((maximum - minimum) * index) / 4;
    const position = y(value);
    elements.push(
      svgNode('line', {
        x1: margin.left,
        x2: width - margin.right,
        y1: position,
        y2: position,
        stroke: '#e9eef5',
        'stroke-dasharray': '3 5',
      }),
    );
    elements.push(
      svgNode(
        'text',
        {
          x: margin.left - 9,
          y: position + 3,
          'text-anchor': 'end',
          fill: '#8291a5',
          'font-size': 10,
        },
        number(value, maximum - minimum < 10 ? 1 : 0),
      ),
    );
  }
  const ticks = width < 420 ? 3 : 5;
  for (let index = 0; index < ticks; index += 1) {
    const minute = start + ((end - start) * index) / (ticks - 1);
    const label = lookback >= 1440 ? dateTime(minute) : timeOnly(minute);
    elements.push(
      svgNode(
        'text',
        {
          x: x(minute),
          y: height - 10,
          'text-anchor': index === 0 ? 'start' : index === ticks - 1 ? 'end' : 'middle',
          fill: '#8291a5',
          'font-size': width < 420 ? 9 : 10,
        },
        label,
      ),
    );
  }
  for (const gap of dataset.gaps) {
    if (gap.end < start || gap.start > end) continue;
    elements.push(
      svgNode('rect', {
        x: x(Math.max(start, gap.start)),
        y: margin.top,
        width: Math.max(
          1,
          x(Math.min(end, gap.end + 1)) - x(Math.max(start, gap.start)),
        ),
        height: height - margin.top - margin.bottom,
        fill: '#eef1f6',
      }),
    );
  }
  for (const series of definition.series) {
    const sampled = downsample(rows, series.get);
    let path = '';
    let previous;
    for (const row of sampled) {
      const missingBetween =
        previous &&
        dataset.gaps.some((gap) => gap.start > previous.minute && gap.end < row.minute);
      path += `${!previous || missingBetween ? 'M' : 'L'}${x(row.minute).toFixed(2)},${y(series.get(row)).toFixed(2)} `;
      previous = row;
    }
    elements.push(
      svgNode('path', {
        d: path,
        fill: 'none',
        stroke: series.color,
        'stroke-width': series.dashed ? 1.5 : 1.8,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        ...(series.dashed
          ? {
              'stroke-dasharray': '5 5',
            }
          : {}),
      }),
    );
  }
  const selected = model.evaluation.find((event) => event.kind === selectedScene);
  if (selected) {
    for (const marker of [
      {
        minute: selected.detectedAt,
        color: '#ce9b43',
        label: 'Aviso',
      },
      {
        minute: selected.alarm,
        color: '#b97178',
        label: 'Alarme',
      },
    ]) {
      if (marker.minute === null || marker.minute < start || marker.minute > end)
        continue;
      elements.push(
        svgNode('line', {
          x1: x(marker.minute),
          x2: x(marker.minute),
          y1: margin.top,
          y2: height - margin.bottom,
          stroke: marker.color,
          'stroke-dasharray': '4 4',
        }),
      );
      elements.push(
        svgNode(
          'text',
          {
            x: Math.min(x(marker.minute) + 4, width - 48),
            y: 16,
            fill: marker.color,
            'font-size': 8,
          },
          marker.label,
        ),
      );
    }
  }
  elements.push(
    svgNode('line', {
      id: 'hoverLine',
      x1: 0,
      x2: 0,
      y1: margin.top,
      y2: height - margin.bottom,
      stroke: '#a5b5cb',
      'stroke-dasharray': '2 3',
      visibility: 'hidden',
    }),
  );
  chart.replaceChildren(...elements);
  $('#tooltip').hidden = true;
}

function buildScenes() {
  scenes = model.evaluation.map((event) => ({
    ...event,
    ...sceneCopy[event.kind],
    preview: event.detectedAt ?? event.alarm,
  }));
  scenes.push(
    {
      kind: 'sensor',
      title: 'Sensor travado',
      start: 17 * 1440 + 180,
      end: 17 * 1440 + 419,
      preview: 17 * 1440 + 240,
      metric: 'electrical',
      lookback: 360,
      padding: 60,
    },
    {
      kind: 'spike',
      title: 'Pico isolado',
      start: 20 * 1440 + 677,
      end: 20 * 1440 + 678,
      preview: 20 * 1440 + 678,
      metric: 'vibration',
      lookback: 60,
      padding: 30,
    },
    {
      kind: 'communication',
      title: 'Intervalo sem dados',
      start: dataset.gaps[0].start,
      end: dataset.gaps[0].end,
      preview: dataset.gaps[0].start + 20,
      metric: 'flow',
      lookback: 60,
      padding: 30,
    },
    {
      kind: 'normal',
      title: 'Operação normal',
      start: 8 * 1440 + 6 * 60,
      end: 8 * 1440 + 12 * 60,
      preview: 8 * 1440 + 10 * 60,
      metric: 'flow',
      lookback: 360,
      padding: 0,
    },
  );
  $('#scenarioGrid').replaceChildren(
    ...scenes
      .filter((scene) => scene.id)
      .map((scene, index) => {
        const button = node('button', undefined, 'scenario-card');
        button.dataset.scene = scene.kind;
        const top = node('div', undefined, 'scenario-index');
        top.append(
          node('span', `0${index + 1} · ${dateTime(scene.start).slice(0, 5)}`),
          node('span', '→', 'scenario-arrow'),
        );
        const result =
          scene.leadMinutes !== null && scene.leadMinutes > 0
            ? `${duration(scene.leadMinutes)} antes`
            : scene.detectedAt === null
              ? 'Sem aviso da regra'
              : 'Aviso após o alarme';
        button.append(
          top,
          node('strong', scene.title),
          node('p', scene.description),
          node(
            'span',
            result,
            `scenario-result ${scene.leadMinutes > 0 ? '' : 'missed'}`,
          ),
        );
        button.addEventListener('click', () => selectScene(scene.kind));
        return button;
      }),
  );
  $('#qualityScenarios').replaceChildren(
    ...scenes
      .filter((scene) => !scene.id)
      .map((scene) => {
        const button = node('button', scene.title, 'quality-button');
        button.dataset.scene = scene.kind;
        button.addEventListener('click', () => selectScene(scene.kind));
        return button;
      }),
  );
  $('#resultsBody').replaceChildren(
    ...model.evaluation.map((event) => {
      const row = node('tr');
      const name = node('td');
      name.append(
        node('span', undefined, 'event-dot'),
        document.createTextNode(event.title),
      );
      const lead = node('td');
      lead.append(
        node(
          'span',
          event.leadMinutes === null
            ? 'Sem aviso'
            : event.leadMinutes > 0
              ? `${duration(event.leadMinutes)} antes`
              : `${duration(event.leadMinutes)} depois`,
          `lead-tag ${event.leadMinutes > 0 ? '' : 'missed'}`,
        ),
      );
      row.append(
        name,
        node('td', event.detectedAt === null ? '—' : dateTime(event.detectedAt)),
        node('td', dateTime(event.alarm)),
        lead,
      );
      return row;
    }),
  );
  $('#recordCount').textContent = number(dataset.meta.records, 0);
  $('#coverage').textContent =
    `${number((dataset.meta.records / dataset.meta.expectedRecords) * 100, 2)}% dos minutos com registro`;
  $('#earlyCount').textContent =
    `${model.evaluation.filter((event) => event.leadMinutes > 0).length} / ${model.evaluation.length}`;
  $('#outsideCount').textContent =
    model.outside.length === 0
      ? 'Nenhum aviso começou fora das janelas de falha desta amostra.'
      : `${model.outside.length} ${model.outside.length === 1 ? 'aviso começou' : 'avisos começaram'} fora das janelas de falha desta amostra.`;
  $('#rulesList').replaceChildren(
    ...Object.values(RULES).map((rule) => {
      const item = node('div', undefined, 'rule-item');
      item.append(node('strong', rule.title), node('p', rule.detail));
      return item;
    }),
  );
  $('#sourceDescription').textContent =
    `Fonte: ${dataset.meta.sourceFile}, aba ${dataset.meta.sourceSheet}. ${dataset.meta.provenance}`;
}

function exportReadings(start, end, filename) {
  const rows = model.records.filter((row) => row.minute >= start && row.minute <= end);
  const lines = [
    'horario_fonte_sem_fuso;vazao_m3h;pressao_mca;temperatura_axial_c;temperatura_radial_c;vibracao_mms;corrente_a;potencia_kw;alarme_arquivo;avisos_calculados;equipamento_contexto;base_exemplo',
  ];
  for (const row of rows) {
    const index = rowIndexAt(model.records, row.minute);
    const warnings = Object.keys(RULES)
      .filter((kind) => model.flags[index] & FLAGS[kind])
      .join(',');
    const clock = new Date(ORIGIN + row.minute * 60000).toISOString().slice(0, 19);
    lines.push(
      [
        clock,
        row.flowM3h,
        row.pressureMca,
        row.axialTempC,
        row.radialTempC,
        row.vibrationMmS,
        row.currentA,
        row.powerKw,
        row.alarm,
        warnings,
        equipment?.id ?? '',
        'SAAE Linhares - historico ilustrativo compartilhado',
      ].join(';'),
    );
  }
  const url = URL.createObjectURL(
    new Blob(['\uFEFF' + lines.join('\r\n')], {
      type: 'text/csv;charset=utf-8',
    }),
  );
  const link = node('a');
  link.href = url;
  link.download = equipment
    ? filename.replace('higra-', 'higra-' + equipment.id + '-')
    : filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportWindow() {
  const end = Math.round(cursor);
  const start = Math.max(0, end - lookback);
  exportReadings(start, end, 'higra-recorte-junho-2026.csv');
}

$('#playButton').addEventListener('click', () => {
  if (playing) {
    pause();
    return;
  }
  if (cursor >= rangeEnd) cursor = rangeStart;
  playing = true;
  $('#playButton').setAttribute('aria-label', 'Pausar reprodução');
  $('#playButton').innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM15 5h4v14h-4z"/></svg>';
  lastTick = performance.now();
  timer = setInterval(() => {
    const now = performance.now();
    cursor = Math.min(
      rangeEnd,
      cursor + ((now - lastTick) / 1000) * Number($('#speedSelect').value),
    );
    lastTick = now;
    render();
    if (cursor >= rangeEnd) pause();
  }, 250);
});
$('#timeline').addEventListener('input', (event) => {
  pause();
  cursor = Number(event.target.value);
  render();
});
$('#previousButton').addEventListener('click', () => {
  pause();
  cursor = Math.max(rangeStart, Math.round(cursor) - 1);
  render();
});
$('#nextButton').addEventListener('click', () => {
  pause();
  cursor = Math.min(rangeEnd, Math.round(cursor) + 1);
  render();
});
$('#metricSelect').addEventListener('change', renderChart);
document.querySelectorAll('[data-window]').forEach((button) =>
  button.addEventListener('click', () => {
    lookback = Number(button.dataset.window);
    render();
  }),
);
$('#monthButton').addEventListener('click', () => {
  pause();
  selectedScene = 'month';
  rangeStart = 0;
  rangeEnd = dataset.meta.lastMinute;
  $('#timeline').min = rangeStart;
  $('#timeline').max = rangeEnd;
  $('#timelineStart').textContent = dateTime(rangeStart);
  $('#timelineEnd').textContent = dateTime(rangeEnd);
  $('#timelineContext').textContent = 'Mês inteiro';
  document.querySelectorAll('[data-scene]').forEach((button) => {
    button.classList.remove('selected');
    button.setAttribute('aria-pressed', 'false');
  });
  render();
  $('#inicio').scrollIntoView({
    behavior: 'smooth',
  });
});
$('#exportButton').addEventListener('click', exportWindow);
document.querySelectorAll('[data-open-method]').forEach((button) =>
  button.addEventListener('click', () => {
    pause();
    $('#methodDialog').showModal();
  }),
);
$('#closeMethod').addEventListener('click', () => $('#methodDialog').close());
$('#methodDialog').addEventListener('click', (event) => {
  if (event.target === $('#methodDialog')) {
    const rect = event.target.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      event.target.close();
  }
});
document.querySelectorAll('nav a').forEach((link) =>
  link.addEventListener('click', () => {
    document
      .querySelectorAll('nav a')
      .forEach((item) => item.classList.toggle('active', item === link));
  }),
);

$('#plot').addEventListener('pointermove', (event) => {
  if (!plotBounds || !model) return;
  const { start, end, margin, width, height } = plotBounds;
  const rect = $('#plot').getBoundingClientRect();
  const position = Math.max(
    margin.left,
    Math.min(width - margin.right, event.clientX - rect.left),
  );
  const minute = Math.round(
    start +
      ((position - margin.left) / (width - margin.left - margin.right)) * (end - start),
  );
  const row = model.records[Math.max(0, rowIndexAt(model.records, minute))];
  const tooltip = $('#tooltip');
  tooltip.replaceChildren(node('strong', dateTime(minute)));
  if (minute - row.minute > 2) tooltip.append(node('div', 'Sem medição disponível'));
  else
    currentSeries.forEach((series) =>
      tooltip.append(node('div', `${series.label}: ${number(series.get(row), 2)}`)),
    );
  tooltip.hidden = false;
  tooltip.style.left = `${Math.min(width - tooltip.offsetWidth - 8, Math.max(4, position + 12))}px`;
  tooltip.style.top = `${Math.max(19, Math.min(height - tooltip.offsetHeight - 20, event.clientY - rect.top - 35))}px`;
  const line = $('#hoverLine');
  if (line) {
    line.setAttribute('x1', position);
    line.setAttribute('x2', position);
    line.setAttribute('visibility', 'visible');
  }
});
$('#plot').addEventListener('pointerleave', () => {
  $('#tooltip').hidden = true;
  $('#hoverLine')?.setAttribute('visibility', 'hidden');
});
$('#plot').addEventListener('click', (event) => {
  if (!plotBounds) return;
  const { start, end, width, margin } = plotBounds;
  const rect = $('#plot').getBoundingClientRect();
  const position = event.clientX - rect.left;
  pause();
  cursor = Math.max(
    rangeStart,
    Math.min(
      rangeEnd,
      Math.round(
        start +
          ((position - margin.left) / (width - margin.left - margin.right)) *
            (end - start),
      ),
    ),
  );
  render();
});
new ResizeObserver(() => {
  if (model) renderChart();
}).observe($('#plot'));
addEventListener('pagehide', pause);

async function initialize() {
  try {
    const parameters = new URLSearchParams(location.search);
    const id = parameters.get('bomba') || 'anfibia';
    const catalogResponse = await fetch('/api/equipment');
    if (!catalogResponse.ok) throw new Error('Catálogo indisponível.');
    const catalog = await catalogResponse.json();
    equipment = catalog.find((item) => item.id === id);
    if (!equipment)
      throw new Error('Equipamento não encontrado. Volte à lista de equipamentos.');
    document.title = equipment.name + ' · Higra';
    for (const selector of [
      '#equipmentTitle',
      '#equipmentName',
      '#equipmentBreadcrumb',
    ]) {
      $(selector).textContent = equipment.name;
    }
    $('#equipmentId').textContent = equipment.id;
    $('#equipmentDescription').textContent = equipment.description;
    if (!equipment.exampleLocation) {
      $('#maintenanceLink').href = '/#manutencao?bomba=' + encodeURIComponent(equipment.id);
      $('#maintenanceLink').hidden = false;
    }
    $('#equipmentImage').src = equipment.image;
    $('#equipmentImage').alt = 'Ilustração de ' + equipment.name;
    $('#historyContext').textContent = equipment.historyNote;
    $('#reportTitle').textContent = 'Relatório · ' + equipment.name;
    $('#equipmentSelect').replaceChildren(
      ...catalog.map((item) => {
        const option = node('option', item.name);
        option.value = item.id;
        return option;
      }),
    );
    $('#equipmentSelect').value = equipment.id;
    $('#equipmentSelect').disabled = false;
    $('#equipmentSelect').addEventListener('change', (event) => {
      location.assign(
        '/equipamento.html?bomba=' + encodeURIComponent(event.target.value),
      );
    });
    const embedded = document.querySelector('#embeddedDataset');
    if (embedded) {
      dataset = JSON.parse(embedded.textContent);
    } else {
      const response = await fetch('/api/replay');
      if (!response.ok) throw new Error(`A API retornou HTTP ${response.status}.`);
      dataset = await response.json();
    }
    await new Promise((resolve) => requestAnimationFrame(resolve));
    dataset.meta = {
      ...dataset.meta,
      displayEquipment: equipment.name,
      historyNote: equipment.historyNote,
    };
    model = analyzeDataset(dataset);
    buildScenes();
    $('#loading').hidden = true;
    $('#dashboard').hidden = false;
    $('#exportButton').disabled = false;
    selectScene('bearing');
    attachReports({
      dataset,
      model,
      getChartWindow: () => ({
        end: Math.round(cursor),
        start: Math.max(0, Math.round(cursor) - lookback),
      }),
      pause,
      exportReadings,
    });
    if (parameters.get('relatorio') === '1') $('#reportButton').click();
  } catch (error) {
    $('#loading').hidden = true;
    $('#error').hidden = false;
    $('#error').textContent =
      `Não foi possível carregar o histórico. Verifique se o Spring Boot está em execução e se a rota api/replay está disponível. ${error.message}`;
  }
}
void initialize();
