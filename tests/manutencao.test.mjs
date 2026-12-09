import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewsDue } from '../src/main/resources/static/manutencao.mjs';

test('alertas distinguem atraso, hoje e o limite de sete dias', () => {
  const pumps = ['2026-12-09', '2026-12-08', '2026-12-01', '2026-11-30', null].map(
    (nextReview) => ({ maintenance: [{ date: '2026-11-20', nextReview }] }),
  );
  const due = reviewsDue(pumps, '2026-12-01');
  assert.deepEqual(
    due.map((item) => item.status),
    ['Revisão atrasada', 'Revisão hoje', 'Revisão próxima'],
  );
});

test('o serviço mais recente define o prazo, inclusive em lançamentos retroativos', () => {
  const pump = {
    maintenance: [
      { date: '2026-11-30', nextReview: '2026-12-05' },
      { date: '2026-10-01', nextReview: '2026-10-15' },
    ],
  };
  assert.equal(reviewsDue([pump], '2026-12-01')[0].due, '2026-12-05');
  pump.maintenance.push({ date: '2026-11-30', nextReview: null });
  assert.deepEqual(reviewsDue([pump, {}], '2026-12-01'), []);
});
