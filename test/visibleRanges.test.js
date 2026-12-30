import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { clusters, VisibleRanges } from '../src/render/visibleRanges.js';

/** Triangles d'un index, chacun en une clé, triés. */
const triangles = (index) => Array.from({ length: index.count / 3 }, (_, i) => [0, 1, 2].map((k) => index.getX(i * 3 + k)).join()).sort();

test('les lots gardent tous les triangles, et chacun tient dans sa sphère', () => {
  const g = new THREE.BoxGeometry(20, 1, 1, 200, 4, 4);
  const before = triangles(g.index);
  const lots = clusters(g);
  assert.ok(lots.length >= 8);
  assert.deepEqual(triangles(g.index), before);
  assert.equal(lots.reduce((n, l) => n + l.count, 0), g.index.count);
  const p = new THREE.Vector3();
  for (const l of lots) for (let i = l.start; i < l.start + l.count; i++) assert.ok(p.fromBufferAttribute(g.attributes.position, g.index.getX(i)).distanceTo(l.center) <= l.radius + 1e-5);
});

test('seuls partent les lots du champ ; une pièce masquée ne part jamais', () => {
  const lot = (start) => [{ start, count: 3000, center: new THREE.Vector3(), radius: 1 }];
  const ranges = new VisibleRanges([0, 1, 2, 3].map((i) => ({ lots: lot(0), offset: i * 3000 })));
  const at = (x, z) => new THREE.Matrix4().makeTranslation(x, 0, z);
  ranges.place(0, at(0, -5));
  ranges.place(1, at(0, 5)); // derrière la caméra
  ranges.place(2, at(1, -5));
  ranges.place(3, null);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  camera.updateMatrixWorld();
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  assert.equal(ranges.select(frustum), 2);
  assert.deepEqual([...ranges.starts.slice(0, 2)], [0, 6000]);
  ranges.place(1, at(-1, -5));
  assert.equal(ranges.select(frustum), 1); // trois lots qui se suivent : un seul dessin
  assert.equal(ranges.counts[0], 9000);
});

test('une passe d’ombre laisse de côté les pièces qui n’en portent pas', () => {
  const lot = () => [{ start: 0, count: 3000, center: new THREE.Vector3(), radius: 0.5 }];
  const ranges = new VisibleRanges([0, 1, 2, 3].map((i) => ({ lots: lot(), offset: i * 3000, mute: i > 1 })));
  for (let i = 0; i < 4; i++) ranges.place(i, new THREE.Matrix4());
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 50);
  camera.position.z = 5;
  camera.updateMatrixWorld();
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const drawn = (shadow) => Array.from({ length: ranges.select(frustum, null, null, shadow) }, (_, i) => ranges.counts[i]).reduce((a, b) => a + b, 0);
  assert.equal(drawn(false), 12000);
  assert.equal(drawn(true), 6000);
});
