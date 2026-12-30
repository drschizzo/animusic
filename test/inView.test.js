import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { cullSeries, measureShapes } from '../src/render/inView.js';

const frustumAt = (z) => {
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 30);
  camera.position.z = z;
  camera.updateMatrixWorld();
  return new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
};
const series = (places, material = new THREE.MeshBasicMaterial()) => {
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.2, 8, 6), material, places.length);
  places.forEach((p, i) => mesh.setMatrixAt(i, p ? new THREE.Matrix4().makeTranslation(...p) : new THREE.Matrix4().makeScale(0, 0, 0)));
  mesh.frustumCulled = false;
  return mesh;
};

test('une série se dessine dès qu’un exemplaire est dans le champ, et pas autrement', () => {
  const root = new THREE.Group();
  const [seen, behind, folded] = [series([[0, 0, 40], [0, 0, 0]]), series([[0, 0, 40], [50, 0, 0]]), series([null, [0, 0, 40]])];
  root.add(seen, behind, folded);
  cullSeries(root);
  const frustum = frustumAt(10);
  assert.equal(seen.intersectsFrustum(frustum), true);
  assert.equal(behind.intersectsFrustum(frustum), false);
  assert.equal(folded.intersectsFrustum(frustum), false);
  // La série suit son instrument.
  behind.position.x = -50;
  behind.updateMatrixWorld();
  assert.equal(behind.intersectsFrustum(frustum), true);
});

test('une matière qui déplace ses sommets reste toujours dessinée', () => {
  const material = new THREE.MeshBasicMaterial();
  material.positionNode = {};
  const mesh = series([[0, 0, 40]], material);
  cullSeries(mesh);
  assert.equal(mesh.frustumCulled, false);
});

test('de retour dans le champ, une série n’a pas de vitesse', () => {
  const mesh = series([[0, 0, 0]]);
  cullSeries(mesh);
  mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(1, 0, 0));
  mesh.instanceMatrix.needsUpdate = true;
  const previous = { array: new Float32Array(16), version: -1, drawnAt: -5 };
  mesh.instanceMatrix.previous = previous;
  assert.equal(mesh.intersectsFrustum(frustumAt(10)), true);
  assert.deepEqual([...previous.array], [...mesh.instanceMatrix.array]);
  assert.equal(previous.version, mesh.instanceMatrix.version);
});

test('les sphères calculées d’avance sont celles de three', () => {
  const [ours, theirs] = [0, 1].map(() => new THREE.TorusKnotGeometry(1.3, 0.2, 64, 8).translate(3, -2, 5));
  measureShapes(new THREE.Mesh(ours));
  theirs.computeBoundingSphere();
  assert.ok(ours.boundingSphere.center.distanceTo(theirs.boundingSphere.center) < 1e-6);
  assert.ok(Math.abs(ours.boundingSphere.radius - theirs.boundingSphere.radius) < 1e-6);
});
