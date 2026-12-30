import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { updateWorld, movedNow } from '../src/render/worldPoses.js';

test('une pièce longtemps immobile repart au plus tard à l’image suivante, et tout de suite après un saut', () => {
  const scene = new THREE.Scene();
  const parts = [0, 1].map(() => new THREE.Object3D());
  scene.add(...parts);
  const sleep = () => { for (let i = 0; i < 300; i++) updateWorld(scene, false); };
  sleep();
  for (const p of parts) p.position.x = 2;
  updateWorld(scene, false);
  updateWorld(scene, false);
  for (const p of parts) assert.equal(p.matrixWorld.elements[12], 2);
  sleep();
  for (const p of parts) p.position.x = 3;
  updateWorld(scene);
  for (const p of parts) assert.ok(movedNow(p) && p.matrixWorld.elements[12] === 3);
  // Portée par son parent, elle suit sans délai.
  sleep();
  scene.position.y = 1;
  updateWorld(scene, false);
  for (const p of parts) assert.equal(p.matrixWorld.elements[13], 1);
});
