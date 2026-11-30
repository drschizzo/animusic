import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEnsemble } from '../src/core/arranger.js';
import { tankPressure, airWaves, along, AIR_DEFAULTS } from '../src/models/air.js';
import { stationBall } from '../src/models/ballistics.js';

const line = (midi0, track, n = 120, step = 0.5) => Array.from({ length: n }, (_, i) => ({ midi: midi0 + (i % 7), time: 1 + i * step, duration: 0.3, velocity: 0.8, track }));
const e = buildEnsemble({ balls: line(60, 0), plucked: line(55, 1), bass: line(36, 2), keys: line(64, 3, 100, 0.4) }, [], [], { style: 'balls' });
const air = e.air;

const inside = (g, x, z, pad = 0) => {
  const [dx, dz] = [x - g.center[0], z - g.center[1]];
  const [c, s] = [Math.cos(g.yaw), Math.sin(g.yaw)];
  return Math.abs(c * dx - s * dz) < g.halfW + pad && Math.abs(s * dx + c * dz) < g.halfD + pad;
};

test('air : chaque consommateur a sa cuve, hors des estrades et des tapis, sa branche au-dessus de tout', () => {
  assert.ok(air.consumers.length >= 4);
  const tops = Math.max(...e.instruments.map((i) => i.footprint?.top ?? 0));
  for (const c of air.consumers) {
    assert.ok(c.tank, `${c.kind} sans cuve`);
    assert.ok(c.y > tops + 0.5, 'branche au-dessus des instruments');
    if (c.kind === 'tower') continue;
    for (const ins of e.instruments) if (ins.footprint) assert.ok(!inside(ins.footprint, c.tank[0], c.tank[1]), `cuve sur l'estrade de ${ins.kind}`);
    assert.ok(!e.trunks.occupied(c.tank[0], c.tank[1], AIR_DEFAULTS.tankR), 'tapis sous une cuve');
    // La branche part du collecteur (au mur), descend à sa hauteur, file au-dessus de la cuve, puis descend sur elle.
    const [a, b, d, f] = c.path;
    assert.equal(a[1], air.headerY);
    assert.ok(b[1] === d[1] && a[0] === b[0] && b[0] === d[0] && d[0] === f[0] && d[2] === f[2], 'tracé en peigne');
  }
  // Deux branches au même niveau ne se touchent pas.
  for (const c of air.consumers)
    for (const d of air.consumers) if (c !== d && c.level === d.level) assert.ok(Math.abs(c.tank[0] - d.tank[0]) >= AIR_DEFAULTS.apart);
});

test('air : aucune descente ne frôle un lob de batterie', () => {
  const p = [0, 0, 0];
  for (const tube of e.passes.cannons) {
    const st = tube.stations.find(Boolean);
    for (let dt = -st.flightIn; dt < st.flightOut; dt += 0.01) {
      stationBall(st, dt, p);
      for (const c of air.consumers) {
        if (!c.path || c.kind === 'tower') continue;
        const [x, , z] = c.path[3];
        if (p[1] < c.y) assert.ok(Math.hypot(p[0] - x, p[2] - z) > AIR_DEFAULTS.tankR + st.ballRadius, `lob dans la descente de ${c.kind}`);
      }
    }
  }
});

test('air : la pression baisse au tir et remonte quand l\'onde arrive à la cuve', () => {
  const c = air.consumers.find((x) => x.kind === 'row' && x.shots.length);
  const t0 = c.shots[0];
  assert.equal(tankPressure(c, t0 - 0.01), 1);
  const arrive = c.length / AIR_DEFAULTS.speed;
  const after = tankPressure(c, t0 + arrive * 0.5);
  assert.ok(after < 1, 'baisse au tir');
  const waves = [];
  airWaves(c, t0 + arrive * 0.5, AIR_DEFAULTS, (f) => waves.push(f));
  assert.ok(waves.some((f) => Math.abs(f - 0.5) < 1e-9), 'onde à mi-chemin');
  const end = along(c.path, 1);
  assert.deepEqual(end.map((v) => +v.toFixed(6)), c.path[c.path.length - 1].map((v) => +v.toFixed(6)));
});
