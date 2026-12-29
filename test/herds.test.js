import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { flocksOf, visibleFlocks } from '../src/render/herds.js';

const sphere = new THREE.Sphere(new THREE.Vector3(0, 0.5, 0), 0.6);
const field = Array.from({ length: 300 }, (_, i) => new THREE.Matrix4().makeTranslation(((i * 7919) % 400) / 10 - 20, 0, ((i * 104729) % 400) / 10 - 20));

test('les bouquets gardent chaque exemplaire une fois, et le contiennent', () => {
  const { order, flocks } = flocksOf(field, sphere);
  assert.deepEqual([...order].sort((a, b) => a - b), field.map((_, i) => i));
  assert.equal(flocks.reduce((n, f) => n + f.count, 0), field.length);
  for (const { first, count, center, radius } of flocks)
    for (let i = first; i < first + count; i++) assert.ok(sphere.center.clone().applyMatrix4(field[order[i]]).distanceTo(center) + sphere.radius <= radius + 1e-6);
});

test('tout exemplaire du champ est dessiné, et la plupart des autres non', () => {
  const { order, flocks } = flocksOf(field, sphere);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  camera.updateMatrixWorld();
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const drawn = new Set();
  for (const { first, count } of visibleFlocks({ userData: { flocks }, matrixWorld: new THREE.Matrix4() }, frustum)) for (let i = first; i < first + count; i++) drawn.add(order[i]);
  field.forEach((m, i) => {
    if (frustum.intersectsSphere(sphere.clone().applyMatrix4(m))) assert.ok(drawn.has(i));
  });
  assert.ok(drawn.size < field.length / 2);
});
