import test from 'node:test';
import assert from 'node:assert/strict';
import { omenAt, planEvent } from '../src/core/event.js';

const shots = Array.from({ length: 20 }, (_, i) => ({ type: i % 4 === 2 ? 'wide' : 'bay', start: i * 5, end: i * 5 + 5, side: 1 }));

test('l’événement a son plan, loin du sommet, de la fin et des premières entrées', () => {
  const o = { shots, start: 0, last: 100, apex: 60, frights: [{ time: 60, force: 1 }, { time: 78, force: 0.8 }], entrances: [{ time: 82, first: true }] };
  const e = planEvent(o);
  assert.ok(e.start >= 35 && e.end <= 91 && (e.end <= 53 || e.start >= 70.5));
  assert.ok(!(e.start < 82 && e.end > 82));
  assert.equal(planEvent({ ...o, shots: shots.map((s) => ({ ...s, type: 'finale' })) }), null);
});

test('la lumière part de rien et y revient', () => {
  const e = { start: 40, end: 45, back: 43.3 };
  const rest = omenAt(e, 'aucun', 0);
  for (const world of ['abysses', 'temple', 'papier', 'neon', 'atelier']) {
    for (const t of [20, 60]) assert.deepEqual({ ...omenAt(e, world, t) }, { ...rest });
    const during = omenAt(e, world, 42);
    assert.ok(Object.keys(rest).some((k) => Math.abs(during[k] - rest[k]) > 0.1), world);
  }
});
