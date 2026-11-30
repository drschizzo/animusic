import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planPipeWall, columnPulses, WALL_DEFAULTS } from '../src/models/pipeWall.js';

const cols = [0, 1, 2].map((k) => ({ instrument: k, track: k, onsets: [1 + k, 1.3 + k, 5] }));

test('tuyauterie murale : un mur chargé, à angles droits, dans son cadre, toujours le même', () => {
  const w = planPipeWall(30, cols);
  assert.ok(w.runs.length >= 30, `${w.runs.length} conduites`);
  for (const run of w.runs) {
    assert.ok(run.pts.length >= 2);
    assert.ok(run.r < run.d - 0.15, 'le tuyau ne touche pas la paroi');
    for (let i = 1; i < run.pts.length; i++) {
      const [a, b] = [run.pts[i - 1], run.pts[i]];
      assert.ok(a[0] === b[0] || a[1] === b[1], 'tronçons verticaux ou horizontaux');
    }
    for (const [s, y] of run.pts) assert.ok(Math.abs(s) <= w.width / 2 + 1e-9 && y >= 0 && y <= w.height);
  }
  assert.deepEqual(planPipeWall(30, cols), w, 'tracé déterministe');
  assert.equal(w.columns.length, 3);
});

test('colonnes de verre : une lueur par note récente, qui monte avec le temps', () => {
  const w = planPipeWall(30, cols);
  const c = w.columns[0];
  const at = (t) => {
    const ys = [];
    columnPulses(c, t, WALL_DEFAULTS, (y) => ys.push(y));
    return ys;
  };
  assert.deepEqual(at(0.5), []);
  assert.equal(at(1.4).length, 2);
  assert.ok(at(1.2)[0] < at(1.25)[0], 'la lueur monte');
  assert.deepEqual(at(1 + (c.riseTo - c.y0) / WALL_DEFAULTS.pulseSpeed + 0.4), [], 'arrivée en haut, elle s\'éteint');
});
