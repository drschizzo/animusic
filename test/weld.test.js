import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { still, weld, weldSteps } from '../src/views/weld.js';

/** Suite des triangles, sommet par sommet, avec tous leurs attributs. */
const spelled = (g) => {
  const names = Object.keys(g.attributes).sort();
  const at = (i) => names.map((k) => Array.from({ length: g.attributes[k].itemSize }, (_, c) => g.attributes[k].array[i * g.attributes[k].itemSize + c]).join()).join('|');
  return g.index ? Array.from(g.index.array, at) : Array.from({ length: g.attributes.position.count }, (_, i) => at(i));
};

const loose = () => {
  const g = new THREE.SphereGeometry(1, 40, 24).toNonIndexed();
  g.setAttribute('slot', new THREE.Float32BufferAttribute(Float32Array.from({ length: g.attributes.position.count }, (_, i) => (i < 300 ? 0 : 1)), 1));
  return g;
};

test('soudure : mêmes triangles, dans le même ordre, au bit près, avec bien moins de sommets', () => {
  const g = loose();
  const before = spelled(g);
  const n = g.attributes.position.count;
  const removed = weld(g);
  assert.equal(g.attributes.position.count, n - removed);
  assert.ok(g.attributes.position.count < n / 3, `${g.attributes.position.count} sommets sur ${n}`);
  assert.deepEqual(spelled(g), before);
  assert.equal(weld(g), 0, 'déjà soudée');
});

test('soudure : une géométrie indexée le reste, et une fusion plus longue qu’une fenêtre garde ses triangles', () => {
  const g = new THREE.TorusGeometry(1, 0.3, 90, 90).toNonIndexed(); // 48 600 sommets
  g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
  const before = spelled(g);
  assert.ok(weld(g) > 0);
  assert.deepEqual(spelled(g), before);
});

test('soudure : ce qui bouge ou se dessine en plusieurs exemplaires par attribut d’instance reste intact', () => {
  const moving = loose();
  moving.attributes.position.setUsage(THREE.DynamicDrawUsage);
  assert.equal(weld(moving), 0);
  const crowd = loose();
  crowd.setAttribute('glow', new THREE.InstancedBufferAttribute(new Float32Array(9), 3));
  assert.equal(weld(crowd), 0);
  const root = new THREE.Group();
  const [fixed, free] = [new THREE.Mesh(still(loose())), new THREE.Mesh(loose())];
  root.add(fixed, free);
  for (const _ of weldSteps(root));
  assert.ok(fixed.geometry.index && !free.geometry.index, 'seules les géométries marquées fixes');
});
