import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BODY, BREATH, CLIMAX, colorScript, contrast } from '../src/core/colorScript.js';
import { THEMES, moodFor } from '../src/core/theme.js';

// Intro, couplet, refrain, couplet, refrain, pont, dernier refrain plus fort, fin.
const VERSE = [1, 0.8, 0, 0];
const CHORUS = [0.6, 1, 1, 0.2];
const form = [
  [15, 0.1, [0.2, 0, 0, 0]],
  [30, 0.5, VERSE],
  [30, 0.75, CHORUS],
  [30, 0.52, VERSE],
  [30, 0.76, CHORUS],
  [15, 0.2, [0, 0, 0, 1]],
  [30, 1, [0.8, 1, 1, 1]],
  [10, 0.1, [0.2, 0, 0, 0]],
];
const build = (rows) => {
  let t = 0;
  const sections = rows.map(([d, energy]) => ({ start: t, end: (t += d), energy }));
  return colorScript(sections, rows.map((r) => r[2]));
};
const script = build(form);
const roles = script.map((s) => s.role);

test('un passage qui revient retrouve sa couleur, le refrain a une autre couleur que le couplet', () => {
  assert.equal(roles[1], roles[3]);
  assert.equal(roles[2], roles[4]);
  assert.notEqual(roles[1], roles[2]);
  assert.ok(BODY.includes(roles[1]) && BODY.includes(roles[2]));
});

test('la couleur la plus vive est gardée pour le sommet, la plus sobre pour les passages calmes', () => {
  assert.deepEqual(roles.map((r) => r === CLIMAX), [false, false, false, false, false, false, true, false]);
  for (const i of [0, 5, 7]) assert.equal(roles[i], BREATH);
  for (const s of script) assert.ok(s.role === CLIMAX ? s.vivid === 1 : s.vivid <= 0.8);
  assert.ok(script[0].vivid < script[1].vivid && script[1].vivid < script[2].vivid);
});

test("un passage trop bref ne change pas la couleur, un morceau égal n'a pas de sommet", () => {
  const brief = build([[30, 0.6, VERSE], [8, 0.7, CHORUS], [30, 0.6, VERSE], [20, 1, CHORUS]]);
  assert.equal(brief[1].role, brief[0].role);
  const flat = build([[30, 0.9, VERSE], [30, 0.95, CHORUS]]);
  assert.ok(flat.every((s) => BODY.includes(s.role)));
  assert.equal(build([[30, 1, VERSE]]).length, 1);
  assert.deepEqual(build([]), []);
});

test("un morceau doux ne reste pas d'une seule teinte", () => {
  const soft = build([...Array.from({ length: 6 }, (_, i) => [20, 0.2 + 0.01 * i, i % 2 ? VERSE : CHORUS]), [20, 1, CHORUS]]);
  assert.ok(soft.filter((s) => s.role === BREATH).length <= 3);
});

test('écart d\'orchestration', () => {
  assert.ok(contrast([1, 0], [2, 0]) < 1e-9);
  assert.equal(contrast([1, 0], [0, 1]), 1);
});

test('chaque thème donne une ambiance différente à chacun des cinq rôles', () => {
  for (const t of Object.values(THEMES)) assert.equal(new Set([0, 1, 2, 3, 4].map((r) => moodFor(t, r))).size, 5, t.name);
});
