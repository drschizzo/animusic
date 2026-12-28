import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arcOf } from '../src/core/arc.js';
import { groupShot, lens } from '../src/core/groupShot.js';

const at = (x, z, radius = 1.5) => ({ focus: { center: [x, 2, z], radius }, riser: 1, footprint: { top: 4 }, onsets: [0, 30, 60], kind: 'winds' });

test('la tension monte jusqu’à la fin du mouvement, puis retombe sans revenir au départ', () => {
  const arc = arcOf({ instruments: [at(0, 0)], end: 60 });
  const steps = [0, 10, 20, 30, 40, 44].map(arc);
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i] >= steps[i - 1]);
  assert.ok(arc(0) < 0.05 && arc(44.3) > 0.95);
  assert.ok(arc(46) < 0.6 && arc(46) > arc(5));
});

test('un plan large cadre ceux qui jouent, et de moins en moins de monde', () => {
  const instruments = [at(0, 0), at(5, -1), at(-5, -2), at(9, -6), at(-10, -7), at(0, -8)];
  const heard = [1, 0.8, 0, 0.5, 0.4, 0.6];
  const shoot = (tension, past = []) => groupShot({ instruments, heard, tension, past, stand: () => 0, hides: () => false });
  for (const tension of [0, 0.5, 1]) {
    const shot = shoot(tension);
    assert.ok(shot.group.every((k) => heard[k] > 0));
    assert.ok(shot.group.length >= 2 && shot.group.length <= (tension === 1 ? 3 : 5));
    const eye = [shot.center[0] + Math.sin(shot.angle) * shot.dist, shot.center[1] + shot.height, shot.center[2] + Math.cos(shot.angle) * shot.dist];
    const see = lens(eye, shot.center, shot.fov);
    for (const k of shot.group) {
      const [x, y, z] = see(instruments[k].focus.center);
      assert.ok(z > 0 && Math.abs(x) < 1.1 && Math.abs(y) < 1.1, `instrument ${k} hors du cadre`);
    }
  }
  const first = shoot(0.5);
  const next = shoot(0.5, [first]);
  assert.ok(next.angle !== first.angle || next.group.join() !== first.group.join(), 'jamais deux fois le même cadre');
  assert.equal(groupShot({ instruments, heard: heard.map(() => 0), stand: () => 0, hides: () => false }), null);
});
