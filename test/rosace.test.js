import test from 'node:test';
import assert from 'node:assert/strict';
import { rosaceOf } from '../src/models/rosace.js';
import { buildEnsemble } from '../src/core/arranger.js';
import { planShots, cameraAt } from '../src/core/director.js';
import { riggingLayout } from '../src/core/rigging.js';
import { captureStage, emptyEdits } from '../src/core/edits.js';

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

test('rosace : dans l’orchestre, entre le plateau et la conque, et le pont passe au-dessus', () => {
  const D = 60;
  const seq = (m0, track, step, dur) => Array.from({ length: Math.floor(D / step) }, (_, i) => ({ midi: m0 + ((i * 5) % 12), time: i * step, duration: dur, velocity: 0.8, track }));
  const e = buildEnsemble({ balls: seq(60, 0, 0.8, 0.4), bass: seq(36, 1, 1.5, 1), keys: seq(67, 2, 0.6, 0.3) });
  const { site, hub, R, lanes, center } = e.rosace;
  assert.ok(Math.hypot(site.x, site.z) > e.stageRadius + 0.5, 'hors du plateau');
  const rig = riggingLayout(e);
  const far = (x, z) => Math.hypot(site.x + Math.cos(site.yaw) * x + Math.sin(site.yaw) * z, site.z - Math.sin(site.yaw) * x + Math.cos(site.yaw) * z);
  const inner = rig.wallR - e.air.options.wallInset - e.air.options.tankR;
  for (const [x, z] of [[lanes.at(-1).start, 0], [-lanes.at(-1).start, 0], [R, -0.2], [-R, -0.2], [2.6, -1.2], [-2.6, -1.2]]) assert.ok(far(x, z) < inner, 'devant la conque et ses cuves');
  assert.ok(rig.rigY > center[1] + R - 0.7, 'le pont ne la barre pas');
  assert.ok(Math.abs(hub[0] - site.x) < 1e-9 && hub[1] === center[1]);
  // Le réalisateur la montre, et finit sur elle.
  const plan = planShots(e);
  const kinds = plan.shots.map((s) => s.rosace).filter(Boolean);
  assert.ok(kinds.includes('rose') && kinds.at(-1) === 'finale' && plan.shots.at(-1).rosace === 'finale');
  assert.ok(plan.shots.at(-1).end > e.rosace.last + 12);
  assert.ok(cameraAt(plan, e.rosace.last + 5).rose);
});

test('rosace : une scène retouchée la garde où elle était', () => {
  const seq = (m0, track) => Array.from({ length: 60 }, (_, i) => ({ midi: m0 + (i % 9), time: i * 0.5, duration: 0.3, velocity: 0.8, track }));
  const parts = { bass: seq(36, 0), keys: seq(67, 1) };
  const e = buildEnsemble(parts);
  assert.deepEqual(captureStage(e).rose, [e.rosace.aside, e.rosace.R, e.rosace.center[1]]);
  const held = { ...emptyEdits(), stage: { ...captureStage(e), rose: [-0.3, 5, 9] } };
  const again = buildEnsemble(parts, [], [], { edits: held });
  assert.deepEqual([again.rosace.aside, again.rosace.R, again.rosace.center[1]], [-0.3, 5, 9]);
});
