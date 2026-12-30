import test from 'node:test';
import assert from 'node:assert/strict';
import { FILMING, covers, crewAt, framing, planFilming } from '../src/core/filming.js';

const faces = [-6, 0, 6].map((x) => ({ face: [x - 2, 2, x + 2, 4, 0] }));
const shots = Array.from({ length: 12 }, (_, i) => ({ start: i * 6, end: i * 6 + 6, k: i % 3 }));
const see = (t) => {
  const { k } = shots[Math.min(11, Math.max(0, Math.floor(t / 6)))];
  const x = (k - 1) * 6;
  return { position: [x + 1, 4, 9], target: [x, 3, 0], fov: 40, focus: 9, featured: [k] };
};
const seeded = () => {
  let s = 7;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
};
const crew = planFilming({ shots, see, subjects: faces, clear: (x, y, z) => z > 0.6 && y > 0.5, count: 8, next: seeded() });

test('repère : ce qui est projeté revient à sa place', () => {
  const cam = framing(see(1), 16 / 9);
  const p = cam.point(0.4, -0.3, 5);
  cam.project(p).forEach((v, i) => assert.ok(Math.abs(v - [0.4, -0.3, 5][i]) < 1e-9));
});

test('tournage : un drone au moins dans chaque plan, jamais devant l’instrument filmé une fois en place', () => {
  for (const { start, end } of shots) {
    const cam = framing(see(start + 3), 16 / 9);
    const inside = crew.filter((c) => {
      const [x, y, z] = cam.project(crewAt(c, start + 3));
      return z > 0 && Math.abs(x) < 0.95 && Math.abs(y) < 0.95;
    });
    assert.ok(inside.length >= 1, `plan à ${start} s`);
    for (const c of crew) assert.equal(covers(cam, crewAt(c, end - 2), faces, 0.1), false);
  }
});

test('tournage : personne ne saute ni ne se croise de près', () => {
  let last = null;
  for (let t = 0; t < 72; t += 0.05) {
    const now = crew.map((c) => crewAt(c, t));
    now.forEach((p, i) => {
      if (last) assert.ok(Math.hypot(...p.map((v, k) => v - last[i][k])) < 0.05 * FILMING.rush * 2);
      for (let j = 0; j < i; j++) assert.ok(Math.hypot(...p.map((v, k) => v - now[j][k])) > 0.8);
    });
    last = now;
  }
});
