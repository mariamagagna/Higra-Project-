import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { analyzeDataset, FLAGS, rowIndexAt } from '../src/main/resources/static/analysis.mjs';
import { resolveReportRange, summarizeReport } from '../src/main/resources/static/report.mjs';

const dataset = JSON.parse(await readFile(new URL('../src/main/resources/data/dados.json', import.meta.url), 'utf8'));
const model = analyzeDataset(dataset);
const at = (minute) => rowIndexAt(model.records, minute);

test('a base conserva os 43.152 registros, 21 campos e a lacuna de 48 minutos', () => {
  assert.equal(dataset.rows.length, 43152);
  assert.equal(dataset.columns.length, 21);
  assert.equal(dataset.meta.expectedRecords - dataset.rows.length, 48);
  for (let i = 0; i < dataset.rows.length; i += 1) {
    assert.equal(dataset.rows[i].length, dataset.columns.length);
    assert.ok(dataset.rows[i].every(Number.isFinite));
    if (i > 0) assert.ok(dataset.rows[i][0] > dataset.rows[i - 1][0]);
  }
  assert.deepEqual(dataset.gaps, [{ start: 32280, end: 32327, minutes: 48 }]);
  assert.equal(model.records[at(32327)].minute, 32279);
  assert.equal(model.records[at(32328)].minute, 32328);
});

test('a integração mantém as antecedências calculadas no laboratório', () => {
  assert.deepEqual(model.evaluation.map(({ kind, detectedAt, leadMinutes }) => ({ kind, detectedAt, leadMinutes })), [
    { kind: 'cavitation', detectedAt: 12381, leadMinutes: 8 },
    { kind: 'electrical', detectedAt: 15051, leadMinutes: 72 },
    { kind: 'bearing', detectedAt: 18453, leadMinutes: 2279 },
    { kind: 'wear', detectedAt: 35013, leadMinutes: 2843 },
  ]);
  assert.equal(model.outside.length, 0);
  assert.equal(model.referenceCount, 10776);
});

test('alarmes e rótulos de eventos não são usados para calcular os avisos', () => {
  const alarmColumn = dataset.columns.indexOf('alarm');
  const result = analyzeDataset({
    ...dataset,
    events: [],
    rows: dataset.rows.map((row) => row.map((value, column) => column === alarmColumn ? 0 : value)),
  });
  assert.deepEqual(result.flags, model.flags);
  assert.deepEqual(result.episodes, model.episodes);
});

test('após formar a referência, retirar o futuro não muda os avisos anteriores', () => {
  const result = analyzeDataset({ ...dataset, events: [], rows: dataset.rows.filter((row) => row[0] <= 18453) });
  assert.deepEqual(result.flags, model.flags.slice(0, result.records.length));
});

test('paradas e referência não geram avisos de falha em operação', () => {
  model.records.forEach((row, index) => {
    if (row.minute < dataset.meta.referenceEnd || row.rpm <= 100 || row.flowM3h <= 0) {
      assert.equal(model.flags[index] & 15, 0);
    }
  });
  assert.equal(model.flags[at(32328)] & 15, 0);
});

test('sensor travado e pico isolado continuam classificados como qualidade de dados', () => {
  assert.equal(model.flags[at(24720)], FLAGS.sensor);
  assert.equal(model.flags[at(29477)], FLAGS.spikePending);
  assert.equal(model.flags[at(29478)], FLAGS.spikeCleared);
});

test('relatório mensal reconcilia cobertura e extremos com os registros', () => {
  const range = resolveReportRange('month', { start: 100, end: 200 }, dataset.meta);
  const summary = summarizeReport(model, dataset, range, 'flowM3h');
  assert.equal(summary.readings, 43152);
  assert.equal(summary.missing, 48);
  assert.equal(summary.coverage, 100 * 43152 / 43200);
  assert.equal(summary.events.length, 4);
  assert.equal(summary.warnings, model.episodes.length);
  const flow = dataset.rows.map((row) => row[dataset.columns.indexOf('flowM3h')]);
  const metric = summary.metrics.find((item) => item.key === 'flowM3h');
  assert.equal(metric.min, Math.min(...flow));
  assert.equal(metric.max, Math.max(...flow));
  assert.equal(metric.mean, flow.reduce((a, b) => a + b, 0) / flow.length);
});

test('relatório de uma lacuna não transforma ausência de dados em zero medido', () => {
  const summary = summarizeReport(model, dataset, { start: 32280, end: 32327 }, 'flowM3h');
  assert.equal(summary.readings, 0);
  assert.equal(summary.missing, 48);
  assert.equal(summary.coverage, 0);
  assert.ok(summary.metrics.every((item) => item.min === null && item.mean === null && item.max === null));
  assert.ok(summary.trend.every((item) => item.mean === null));
});

test('datas personalizadas incluem o dia inteiro e rejeitam recortes inválidos', () => {
  const chart = { start: 0, end: 100 };
  assert.deepEqual(resolveReportRange('custom', chart, dataset.meta, { start: '2026-06-30', end: '2026-06-30' }),
    { start: 41760, end: 43199 });
  assert.deepEqual(resolveReportRange('day', { start: 0, end: 43199 }, dataset.meta),
    { start: 41760, end: 43199 });
  for (const dates of [
    { start: '', end: '' },
    { start: '2026-05-31', end: '2026-06-02' },
    { start: '2026-06-30', end: '2026-07-01' },
    { start: '2026-06-20', end: '2026-06-19' },
  ]) assert.throws(() => resolveReportRange('custom', chart, dataset.meta, dates));
});
