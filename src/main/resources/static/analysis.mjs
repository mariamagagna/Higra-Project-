export const FLAGS = Object.freeze({
  cavitation: 1,
  electrical: 2,
  bearing: 4,
  wear: 8,
  sensor: 16,
  spikePending: 32,
  spikeCleared: 64,
});

export const RULES = Object.freeze({
  cavitation: {
    title: 'Oscilação hidráulica com vibração',
    detail:
      'Mediana de vibração em 5 leituras acima da referência em 0,8 mm/s, subindo mais de 0,4 mm/s frente às 5 anteriores; variação de pressão maior que 1,2 mca e vazão média abaixo de 97% da referência. Confirmação por 3 minutos.',
  },
  electrical: {
    title: 'Uma fase se afasta das demais',
    detail:
      'Na mesma fase: tensão pelo menos 2% menor e estator pelo menos 2 °C mais quente que as outras fases; relação entre correntes pelo menos 4% acima da relação normal daquele horário. Confirmação por 10 minutos.',
  },
  bearing: {
    title: 'Temperatura radial e vibração em alta',
    detail:
      'Em 30 leituras: mediana radial menos axial acima de 4 °C e mediana de vibração 0,35 mm/s acima da referência. Confirmação por 20 minutos.',
  },
  wear: {
    title: 'Menos vazão, mais esforço',
    detail:
      'Em 60 leituras: vazão média abaixo de 95%, corrente acima de 104% e potência acima de 103% das referências do horário. Confirmação por 30 minutos.',
  },
});

const median = (values) => {
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const mean = (rows, getter) =>
  rows.reduce((sum, row) => sum + getter(row), 0) / rows.length;
const running = (row) => row.rpm > 100 && row.flowM3h > 0;
const slotFor = (minute) => Math.floor((minute % 1440) / 5);

export function analyzeDataset(dataset) {
  const records = dataset.rows.map((values) =>
    Object.fromEntries(dataset.columns.map((column, index) => [column, values[index]])),
  );
  const reference = records.filter(
    (row) => row.minute < dataset.meta.referenceEnd && running(row),
  );
  if (!reference.length)
    throw new Error('O período de referência não contém leituras em operação.');
  const groups = Array.from(
    {
      length: 288,
    },
    () => [],
  );
  reference.forEach((row) => groups[slotFor(row.minute)].push(row));
  const baseline = groups.map((group, slot) => {
    const source = group.length
      ? group
      : reference.filter(
          (row) => Math.floor((row.minute % 1440) / 60) === Math.floor(slot / 12),
        );
    const values = source.length ? source : reference;
    return {
      flow: median(values.map((row) => row.flowM3h)),
      power: median(values.map((row) => row.powerKw)),
      current: median(values.map((row) => row.currentA)),
      vibration: median(values.map((row) => row.vibrationMmS)),
      phaseCurrent: ['R', 'S', 'T'].map((phase) =>
        median(
          values.map((row) => {
            const others = ['R', 'S', 'T'].filter((value) => value !== phase);
            return (
              row['current' + phase] /
              ((row['current' + others[0]] + row['current' + others[1]]) / 2)
            );
          }),
        ),
      ),
    };
  });
  const flags = new Uint16Array(records.length);
  const features = new Array(records.length);
  const history = [];
  const streak = {
    cavitation: 0,
    electrical: 0,
    bearing: 0,
    wear: 0,
  };
  let equalStator = [1, 1, 1];
  let operatingMinutes = 0;
  let previous;
  let spikePending = false;
  let previousPhase = -1;

  for (let index = 0; index < records.length; index += 1) {
    const row = records[index];
    const normal = baseline[slotFor(row.minute)];
    const continuous = previous && row.minute - previous.minute === 1;
    if (!continuous || !running(row)) {
      history.length = 0;
      operatingMinutes = 0;
      Object.keys(streak).forEach((key) => {
        streak[key] = 0;
      });
      if (!continuous) equalStator = [1, 1, 1];
      spikePending = false;
    }
    const stator = [row.statorR, row.statorS, row.statorT];
    if (continuous)
      equalStator = stator.map((value, phase) =>
        value === [previous.statorR, previous.statorS, previous.statorT][phase]
          ? equalStator[phase] + 1
          : 1,
      );
    const sensorMinutes = Math.max(...equalStator);
    let bits = 0;
    let phaseName = '';
    let phaseDelta = 0;
    let bearingDelta = row.radialTempC - row.axialTempC;
    let flowRatio = row.flowM3h / normal.flow;
    let currentRatio = row.currentA / normal.current;
    let powerRatio = row.powerKw / normal.power;

    if (running(row)) {
      operatingMinutes += 1;
      history.push(row);
      if (history.length > 60) history.shift();
      if (row.minute >= dataset.meta.referenceEnd) {
        if (sensorMinutes >= 30) bits |= FLAGS.sensor;
        const newSpike =
          continuous &&
          operatingMinutes > 10 &&
          (row.vibrationMmS - previous.vibrationMmS > 4 ||
            row.radialTempC - previous.radialTempC > 15);
        if (newSpike) bits |= FLAGS.spikePending;
        if (
          spikePending &&
          !newSpike &&
          row.vibrationMmS < normal.vibration + 1 &&
          bearingDelta < 5
        )
          bits |= FLAGS.spikeCleared;
        spikePending = newSpike;

        const last5 = history.slice(-5);
        const last30 = history.slice(-30);
        const has5 = last5.length === 5 && operatingMinutes >= 10;
        const has30 = last30.length === 30;
        const has60 = history.length === 60;
        const pressureRange =
          Math.max(...last5.map((item) => item.pressureMca)) -
          Math.min(...last5.map((item) => item.pressureMca));
        const previous5 = history.slice(-10, -5);
        const fastVibrationRise =
          previous5.length === 5 &&
          median(last5.map((item) => item.vibrationMmS)) -
            median(previous5.map((item) => item.vibrationMmS)) >
            0.4;
        const cavitation =
          has5 &&
          fastVibrationRise &&
          median(last5.map((item) => item.vibrationMmS)) > normal.vibration + 0.8 &&
          pressureRange > 1.2 &&
          mean(last5, (item) => item.flowM3h / baseline[slotFor(item.minute)].flow) <
            0.97;

        const voltage = [row.voltageR, row.voltageS, row.voltageT];
        const current = [row.currentR, row.currentS, row.currentT];
        let electricalPhase = -1;
        for (let phase = 0; phase < 3; phase += 1) {
          const others = [0, 1, 2].filter((value) => value !== phase);
          const otherVoltage = (voltage[others[0]] + voltage[others[1]]) / 2;
          const otherCurrent = (current[others[0]] + current[others[1]]) / 2;
          const otherTemperature = (stator[others[0]] + stator[others[1]]) / 2;
          if (stator[phase] - otherTemperature > phaseDelta) {
            phaseDelta = stator[phase] - otherTemperature;
            phaseName = ['R', 'S', 'T'][phase];
          }
          if (
            operatingMinutes >= 10 &&
            voltage[phase] < otherVoltage * 0.98 &&
            current[phase] / otherCurrent > normal.phaseCurrent[phase] * 1.04 &&
            stator[phase] - otherTemperature >= 2
          )
            electricalPhase = phase;
        }
        if (electricalPhase !== previousPhase) streak.electrical = 0;
        previousPhase = electricalPhase;

        bearingDelta = median(last30.map((item) => item.radialTempC - item.axialTempC));
        const bearing =
          has30 &&
          bearingDelta > 4 &&
          median(last30.map((item) => item.vibrationMmS)) > normal.vibration + 0.35;
        flowRatio = mean(
          history,
          (item) => item.flowM3h / baseline[slotFor(item.minute)].flow,
        );
        currentRatio = mean(
          history,
          (item) => item.currentA / baseline[slotFor(item.minute)].current,
        );
        powerRatio = mean(
          history,
          (item) => item.powerKw / baseline[slotFor(item.minute)].power,
        );
        const wear =
          has60 && flowRatio < 0.95 && currentRatio > 1.04 && powerRatio > 1.03;
        const conditions = {
          cavitation,
          electrical: electricalPhase !== -1,
          bearing,
          wear,
        };
        const persistence = {
          cavitation: 3,
          electrical: 10,
          bearing: 20,
          wear: 30,
        };
        for (const [kind, active] of Object.entries(conditions)) {
          streak[kind] = active ? streak[kind] + 1 : 0;
          if (streak[kind] >= persistence[kind]) bits |= FLAGS[kind];
        }
      }
    }
    flags[index] = bits;
    features[index] = {
      flowRatio,
      currentRatio,
      powerRatio,
      bearingDelta,
      phaseName,
      phaseDelta,
      sensorMinutes,
    };
    previous = row;
  }

  const episodes = [];
  for (const kind of Object.keys(RULES)) {
    let open;
    for (let index = 0; index < records.length; index += 1) {
      const active = Boolean(flags[index] & FLAGS[kind]);
      const continuous =
        index > 0 && records[index].minute - records[index - 1].minute === 1;
      if (open && (!active || !continuous)) {
        open.end = records[index - 1].minute;
        episodes.push(open);
        open = undefined;
      }
      if (active && !open)
        open = {
          kind,
          start: records[index].minute,
          end: records[index].minute,
        };
    }
    if (open) {
      open.end = records.at(-1).minute;
      episodes.push(open);
    }
  }
  const evaluation = dataset.events.map((event) => {
    const match = episodes.find(
      (episode) =>
        episode.kind === event.kind &&
        episode.start >= event.start &&
        episode.start <= event.end,
    );
    return {
      ...event,
      detectedAt: match?.start ?? null,
      leadMinutes: match ? event.alarm - match.start : null,
    };
  });
  const outside = episodes.filter(
    (episode) =>
      !dataset.events.some(
        (event) =>
          event.kind === episode.kind &&
          episode.start >= event.start &&
          episode.start <= event.end,
      ),
  );
  return {
    records,
    baseline,
    flags,
    features,
    episodes,
    evaluation,
    outside,
    referenceCount: reference.length,
  };
}

export function rowIndexAt(records, minute) {
  let low = 0;
  let high = records.length - 1;
  let result = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (records[middle].minute <= minute) {
      result = middle;
      low = middle + 1;
    } else high = middle - 1;
  }
  return result;
}
