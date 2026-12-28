import test from 'node:test';
import assert from 'node:assert/strict';
import { rosaceOf } from '../src/models/rosace.js';

const bar = 2;
const meter = Array.from({ length: 400 }, (_, i) => ({ time: (i * bar) / 4, bar: i % 4 === 0 }));
const song = (n, gap) => Array.from({ length: n }, (_, i) => ({ time: 1 + i * gap, end: 1.2 + i * gap, energy: 0.1 + (i % 5) * 0.05, midi: 48 + ((i * 7) % 36), track: i % 3 }));
const build = (loud) => rosaceOf({ meter, instruments: [{ kind: 'keys', mainTrack: 0, loud }], tower: { crest: 13, half: 14, bays: [{ ring: 0, side: -1, y: 1, height: 9 }, { ring: 0, side: 1, y: 1, height: 4 }] } });

test('rosace : une alvéole par note, aucune ne se touche', () => {
  const r = build(song(1200, 0.12));
  assert.equal(r.seats.length, 1200);
  const at = r.seats.map((s) => [s.r * Math.cos(s.a), s.r * Math.sin(s.a), s.ball]);
  let touching = 0;
  for (let i = 0; i < at.length; i++) for (let j = 0; j < i; j++) if (Math.hypot(at[i][0] - at[j][0], at[i][1] - at[j][1]) < at[i][2] + at[j][2] - 1e-4) touching++;
  assert.equal(touching, 0);
  for (const s of r.seats) assert.ok(s.r <= r.R - 0.2 && s.r > 0.7);
});

test('rosace : à l’instant de la note, l’alvéole est sous sa rigole', () => {
  const r = build(song(300, 0.3));
  for (const s of r.seats) {
    const a = s.a + r.angle(s.time) - r.arm;
    assert.ok(Math.abs(s.r * Math.sin(a) - s.off) < 1e-6);
    assert.ok(Math.abs(s.r * Math.cos(a) - s.along) < 1e-6);
    const u = s.time - s.release;
    const fallen = r.options.lift * u + 0.5 * r.options.fall * u * u;
    assert.ok(Math.abs(r.lanes[s.lane].start - fallen - s.along) < 1e-6);
  }
});

test('rosace : un seul tour, au pas des mesures, et chaque voix dans sa bande', () => {
  const r = build(song(1200, 0.12));
  assert.ok(r.angle(r.last) > -2 * Math.PI && r.angle(r.last) < -2 * Math.PI * 0.9);
  assert.ok(Math.abs(r.angle(20) - r.angle(20 + bar) - (2 * Math.PI) / r.bars) < 1e-9);
  for (const s of r.seats) {
    const [out, into] = r.voices.find((v) => v.track === s.track).band((-r.angle(s.time) / (2 * Math.PI)) * r.bars);
    assert.ok(s.r - s.ball > into - 1e-6 && s.r + s.ball < out + 1e-6);
  }
});

test('rosace : du côté le plus bas de la machine, et rien sans notes', () => {
  assert.equal(build(song(10, 1)).side, 1);
  assert.equal(build([]), null);
});
