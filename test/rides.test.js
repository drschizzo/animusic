import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildChoreography, ballPosition } from '../src/models/choreography.js';
import { planRide, planCrown, planKitRide, RIDES } from '../src/models/ride.js';
import { vortex } from '../src/models/vortex.js';
import { planCircuit, CIRCUIT_RECIPES } from '../src/models/circuits.js';
import { sizeSpread, smoothLine } from '../src/core/util.js';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Une bille par note, à `rate` notes par seconde sur `n` lames. */
const song = (rate, seconds = 12, n = 14) => Array.from({ length: Math.round(rate * seconds) }, (_, i) => ({ midi: 60 + ((i * 5) % n), time: 2 + i / rate, velocity: 0.8, track: 0 }));

test('vasque : la bille touche la paroi partout, sans y entrer', () => {
  for (const [b, rho0, rho1, depth] of [[0.14, 0.42, 0.044, 0.5], [0.04, 0.25, 0.014, 0.3]]) {
    const v = vortex({ b, rho0, rho1, depth, turns: 2 });
    for (let f = 0; f <= 1; f += 0.02) {
      const q = v.at(f);
      let best = Infinity;
      for (let i = 1; i < v.profile.length; i++)
        for (let k = 0; k <= 20; k++) {
          const [r, y] = [0, 1].map((m) => v.profile[i - 1][m] + ((v.profile[i][m] - v.profile[i - 1][m]) * k) / 20);
          best = Math.min(best, Math.hypot(r - q.rho, y - q.y));
        }
      assert.ok(best > b - 0.002 && best < b + 0.012, `f=${f.toFixed(2)} : ${best.toFixed(4)} pour une bille de ${b}`);
    }
  }
});

test('grand huit : la bille va assez vite pour rester plaquée en haut du looping', () => {
  const ch = buildChoreography(song(2));
  for (const p of ch.returns) {
    const i = (p.loop[0] + p.loop[1]) >> 1;
    const v = dist(p.points[i + 1], p.points[i - 1]) / (p.clock[i + 1] - p.clock[i - 1]);
    const R = (p.points[i][1] - p.points[p.loop[0]][1]) / 2;
    assert.ok(v * v > 9.81 * R * 1.5, `v = ${v.toFixed(1)} m/s pour R = ${R.toFixed(2)} m`);
    // Sur les rails, la vitesse ne vient que de la hauteur perdue : la plus grande est au plus bas.
    assert.ok(p.clock.every((c, k) => k === 0 || c > p.clock[k - 1]), 'le temps avance');
  }
});

test('grand huit : les billes gardent leurs distances, de la gouttière au chargeur', () => {
  for (const rate of [2, 8]) {
    const ch = buildChoreography(song(rate));
    const r = ch.options.ballRadius;
    for (let t = 3; t < 14; t += 0.05) {
      const on = ch.balls.filter((b) => {
        const p = ch.returns[b.path.side];
        const c = b.path.c0 + t - b.path.t0;
        return t >= b.path.t0 && t < b.end - 0.15 && !(c > p.clock[p.bowl[0]] && c < p.clock[p.tube[0] + 8] + b.path.wait);
      });
      const at = on.map((b) => ballPosition(ch, b, t, [0, 0, 0]));
      for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j++) assert.ok(dist(at[i], at[j]) > 1.85 * r, `t=${t.toFixed(2)} (${rate}/s) : ${dist(at[i], at[j]).toFixed(3)} m`);
    }
  }
});

test('machines des rangées : tracés continus, sans se recouper, du sol à la rampe et du collecteur au sol', () => {
  for (const recipe of CIRCUIT_RECIPES) {
    const m = planCircuit({ feedEnd: [-2, 1.6, 0.5], feedSide: -1, backStart: [2, 0.7, 0.6], backSide: 1, ballRadius: 0.04, recipe });
    const name = JSON.stringify(recipe);
    assert.equal(m.feed.points[0][1], 0, name);
    assert.equal(m.back.points.at(-1)[1], 0, name);
    for (const { points } of [m.feed, m.back]) {
      const cum = [0];
      for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + dist(points[i], points[i - 1]));
      for (let i = 0; i < points.length; i += 2) for (let j = i + 1; j < points.length; j += 2) if (cum[j] - cum[i] > 0.3) assert.ok(dist(points[i], points[j]) > 0.082, `${name} : ${points[i]} / ${points[j]}`);
    }
  }
});

test('formes : peu de voix, tailles voisines ; courbe lissée sans dépassement', () => {
  assert.ok(sizeSpread(2) < sizeSpread(5) && sizeSpread(5) < sizeSpread(9) + 1e-9);
  assert.equal(sizeSpread(9), 1);
  const line = smoothLine([[0, 0], [1, 1], [2, 1], [3, 4]], 8);
  for (const [x, y] of line) if (x >= 1 && x <= 2) assert.ok(Math.abs(y - 1) < 1e-9);
});

test('parcours de retour : tous les styles, continus, sans demi-tour brutal, le temps avance', () => {
  for (const style of Object.keys(RIDES))
    for (const end of [3.4, 5, 8]) {
      const r = planRide({ S: [0, 0.6, 0.4], end, z: 0, lane: 0.9, top: 2.6, ball: 0.04, style });
      if (!r) continue;
      const name = `${style}, ${end} m`;
      assert.equal(r.points.length, r.times.length, name);
      for (let i = 1; i < r.points.length; i++) {
        assert.ok(r.points[i].every(Number.isFinite) && r.times[i] > 0, `${name}, pas ${i}`);
        assert.ok(i <= r.crest || dist(r.points[i], r.points[i - 1]) < 0.5, `${name}, saut de ${dist(r.points[i], r.points[i - 1]).toFixed(2)} m au pas ${i}`);
      }
      assert.ok(Math.max(...r.points.map((p) => p[0])) <= end + 0.35, `${name} tient dans sa largeur`);
    }
});

test('parcours de la batterie et couronne des cordes : du plancher au plancher, sans saut', () => {
  const kit = planKitRide({ minX: -1.6, maxX: 1.6, minZ: -1, maxZ: 1 }, [0, 0, 0], 0.06);
  const crown = planCrown({ inner: 1.2, ball: 0.05 });
  for (const [name, r] of [['batterie', kit], ['couronne', crown]]) {
    assert.ok(r.points[0][1] < 0.05 && r.points.at(-1)[1] < 0.3, `${name} : ${r.points[0][1].toFixed(2)} → ${r.points.at(-1)[1].toFixed(2)}`);
    for (let i = 1; i < r.points.length; i++) assert.ok((i <= r.crest || dist(r.points[i], r.points[i - 1]) < 0.5) && r.times[i] > 0, `${name}, pas ${i}`);
  }
});
