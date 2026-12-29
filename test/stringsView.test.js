import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { StringsView } from '../src/views/stringsView.js';

test('une corde jamais jouée est posée droite, à sa place', () => {
  const joints = [0, 0.25, 0.5, 0.75, 1];
  const core = joints.slice(1).map(() => new THREE.Object3D());
  const v = { joints, core, len: 2, axis: 0.1, foot: new THREE.Vector3(1, 0, 0), along: new THREE.Vector3(0, 1, 0), station: { shots: [] } };
  StringsView.prototype.bendString.call({}, v, 0, Infinity, 0);
  core.forEach((strand, i) => {
    assert.deepEqual(strand.position.toArray().map((x) => +x.toFixed(6)), [1, 0.25 + 0.5 * i, 0.1]);
    assert.ok(Math.abs(strand.scale.y - 1) < 1e-6);
  });
});
