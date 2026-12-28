import test from 'node:test';
import assert from 'node:assert/strict';
import { StageEdit } from '../src/stage/editPose.js';

/** Joue `n` images de 16 ms et rend la hauteur du réseau à chacune. */
function heights(edit, net, n) {
  const real = performance.now;
  let now = edit.wall * 1000;
  performance.now = () => (now += 16);
  try {
    return Array.from({ length: n }, () => (edit.advance(), net.position.y));
  } finally {
    performance.now = real;
  }
}

test('le réseau en place ne bouge pas ; escamoté puis rappelé, il finit exactement à sa place', () => {
  const net = { visible: true, position: { y: 0 } };
  const edit = new StageEdit({ net, ensemble: { instruments: [] }, openPits() {} });
  edit.wall = 1;
  assert.ok(heights(edit, net, 60).every((y) => Math.abs(y) < 1e-12), 'immobile pendant le jeu');
  edit.showNet(false);
  const down = heights(edit, net, 120);
  assert.ok(down.every((y, i) => !i || y <= down[i - 1]), 'il descend sans à-coup');
  assert.equal(net.visible, false);
  assert.equal(down[119], down[118]);
  edit.showNet(true);
  const up = heights(edit, net, 150);
  assert.ok(up.every((y, i) => !i || y >= up[i - 1]), 'il remonte sans à-coup');
  assert.ok(Math.abs(up[149]) < 1e-12 && net.visible);
});
