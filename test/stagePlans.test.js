import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STAGE_PLANS, planStage, overlaps } from '../src/core/stagePlans.js';
import { buildEnsemble } from '../src/core/arranger.js';

const hall = { w: 8, d: 5 };
/** Une formation de `n` instruments, de tailles variées, avec ou sans batterie. */
const band = (n, drums = true) => [
  ...(drums ? [{ kind: 'drums', seatW: 5.2, seatD: 4.6, tier: 1, height: 2, n: 500 }] : []),
  ...Array.from({ length: n }, (_, i) => ({ kind: ['keys', 'winds', 'bowed', 'bells', 'laser'][i % 5], seatW: 3.4 + ((i * 7) % 5) * 0.9, seatD: 3 + ((i * 3) % 4) * 0.6, tier: i % 3, height: 1.5 + ((i * 5) % 4), n: 40 + ((i * 53) % 300) })),
];
const rect = (p) => ({ center: [p.x, p.z], yaw: p.yaw, halfW: p.it.seatW / 2, halfD: p.it.seatD / 2 });

test('plans de scène : aucun instrument n’en chevauche un autre, ni une salle des machines', () => {
  for (const plan of Object.keys(STAGE_PLANS)) {
    for (const n of [3, 5, 8, 12, 17]) {
      for (const drums of [true, false]) {
        for (const mirror of [false, true]) {
          const items = band(n, drums);
          const s = planStage(items, { plan, hall, mirror });
          assert.equal(s.seats.length, items.length, `${plan} ${n} : tout le monde a sa place`);
          const all = [...s.seats.map(rect), ...s.halls];
          all.forEach((a, i) => all.slice(i + 1).forEach((b) => assert.ok(!overlaps(a, b), `${plan} ${n} : chevauchement`)));
          assert.ok(s.seats.every((p) => [p.x, p.z, p.yaw, p.y].every(Number.isFinite)));
        }
      }
    }
  }
});

test('plans de scène : la batterie regarde le public, la scène reste d’une taille raisonnable', () => {
  for (const plan of Object.keys(STAGE_PLANS)) {
    const s = planStage(band(12), { plan, hall });
    assert.equal(s.plan, plan);
    assert.equal(s.seats.find((p) => p.it.kind === 'drums').yaw, 0);
    assert.ok(Math.max(...s.seats.map((p) => Math.hypot(p.x, p.z))) < 32, plan);
  }
});

test('plans de scène : le morceau choisit le plan, toujours le même, et tous servent', () => {
  const seen = new Set();
  for (let i = 0; i < 50; i++) seen.add(planStage(band(12), { seed: i / 50, hall }).plan);
  assert.equal(seen.size, Object.keys(STAGE_PLANS).length);
  assert.deepEqual(planStage(band(9), { seed: 0.4, hall }), planStage(band(9), { seed: 0.4, hall }));
});

test('ensemble : pas de marimba imposée ; le plan demandé est suivi', () => {
  const part = (base, track) => Array.from({ length: 24 }, (_, i) => ({ midi: base + ((i * 5) % 12), time: 1 + i * 0.25, duration: 0.2, velocity: 0.8, track }));
  const parts = { keys: part(60, 0), plucked: part(55, 1), bass: part(34, 2), bells: part(76, 3), winds: part(65, 4), laser: part(70, 5), glass: part(72, 6), drums: part(36, 7) };
  for (const style of ['arms', 'balls']) {
    const e = buildEnsemble(parts, [], [], { style, plan: 'ziggurat' });
    assert.equal(e.plan, 'ziggurat');
    assert.ok(!e.instruments.some((i) => i.kind === 'balls' || i.kind === 'marimba'));
  }
});
