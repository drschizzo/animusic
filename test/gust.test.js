import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GUST, gustAt, planGusts, windAt } from '../src/core/gust.js';

const beats = Array.from({ length: 300 }, (_, i) => ({ time: i * 0.7, force: 0.4 + 0.5 * Math.abs(Math.sin(i * 1.7)) }));
const frights = [{ time: 60, force: 1 }, { time: 130, force: 0.8 }];
const plan = planGusts({ beats, frights, start: 0, last: 210 });

test('les coups de vent sont rares, espacés, et loin des sursauts', () => {
  assert.ok(plan.length >= 3 && plan.length <= GUST.most);
  plan.forEach((g, i) => {
    assert.ok(!i || g.time - plan[i - 1].time >= GUST.gap);
    assert.ok(frights.every((f) => Math.abs(f.time - g.time) > GUST.clear));
  });
});

test('le souffle passe d’un bord à l’autre, et plie chacun à son tour', () => {
  const g = plan[0];
  const peak = (x) => {
    let best = [0, 0];
    for (let t = g.time - 5; t < g.time + 8; t += 0.02) {
      const w = Math.abs(windAt(gustAt(plan, t), x));
      if (w > best[0]) best = [w, t];
    }
    return best[1];
  };
  const seen = [-12, -4, 4, 12].map((x) => peak(x * g.way));
  seen.forEach((t, i) => assert.ok(!i || Math.abs(t - seen[i - 1] - 8 / GUST.speed) < 0.1));
});

test('rien ne saute : ni le vent, ni la brume', () => {
  let last = null;
  for (let t = 0; t < 215; t += 1 / 60) {
    const g = gustAt(plan, t);
    const now = [windAt(g, 0), windAt(g, -14), g.drift];
    if (last) now.forEach((v, i) => assert.ok(Math.abs(v - last[i]) < 0.09, `${t} ${i} ${v} ${last[i]}`));
    last = now;
  }
});
