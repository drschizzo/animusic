import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEnsemble } from '../src/core/arranger.js';
import { tankPressure, airWaves, along, AIR_DEFAULTS } from '../src/models/air.js';
import { stationBall } from '../src/models/ballistics.js';

const line = (midi0, track, n = 120, step = 0.5) => Array.from({ length: n }, (_, i) => ({ midi: midi0 + (i % 7), time: 1 + i * step, duration: 0.3, velocity: 0.8, track }));
const e = buildEnsemble({ balls: line(60, 0), plucked: line(55, 1), bass: line(36, 2), keys: line(64, 3, 100, 0.4) }, [], [], { style: 'balls' });
const air = e.air;

test('air : trois cuves de zone hors du plateau, chaque consommateur relié à la sienne par le plancher', () => {
  assert.ok(air.consumers.length >= 4);
  assert.equal(air.zones.length, 3);
  for (const z of air.zones) {
    // Au pied du mur, derrière le bord du plateau, sous sa descente du collecteur.
    const r = Math.hypot(...z.tank);
    assert.ok(r - AIR_DEFAULTS.tankR > e.stageRadius, 'cuve sur le plateau');
    assert.ok(r + AIR_DEFAULTS.tankR < air.wallR, 'cuve dans le mur');
    assert.equal(z.drop[0][1], air.headerY);
    assert.ok(z.drop[0][0] === z.tank[0] && z.drop[1][2] === z.tank[1], 'descente à l\'aplomb de la cuve');
  }
  for (const c of air.consumers) {
    const z = air.zones[c.zone];
    // La conduite file au ras du sol, de la cuve au consommateur.
    assert.ok(c.path.every((p) => p[1] === 0), 'conduite hors du plancher');
    assert.deepEqual(c.path[0], [z.tank[0], 0, z.tank[1]]);
    if (c.kind === 'row' || c.kind === 'kit') {
      // Bloc de soupapes contre l'estrade, hors des tapis.
      assert.ok(c.block);
      assert.ok(!e.trunks.occupied(c.block.center[0], c.block.center[1], 0.05), 'tapis sous un bloc de soupapes');
    }
  }
  // Chaque zone tire autant que ses consommateurs ensemble.
  assert.equal(air.zones.reduce((n, z) => n + z.shots.length, 0), air.consumers.reduce((n, c) => n + c.shots.length, 0));
});

test('air : aucune descente ne frôle un lob de batterie', () => {
  const p = [0, 0, 0];
  for (const tube of e.passes.cannons) {
    const st = tube.stations.find(Boolean);
    for (let dt = -st.flightIn; dt < st.flightOut; dt += 0.01) {
      stationBall(st, dt, p);
      for (const z of air.zones) assert.ok(Math.hypot(p[0] - z.tank[0], p[2] - z.tank[1]) > AIR_DEFAULTS.tankR + st.ballRadius, 'lob dans une descente');
    }
  }
});

test('air : la pression baisse au tir et remonte quand l\'onde arrive à la cuve', () => {
  const c = air.consumers.find((x) => x.kind === 'row' && x.shots.length && x.length > 1);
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
