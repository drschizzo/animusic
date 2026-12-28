import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { simplifyLots, ERRORS } from '../src/render/lodCore.js';
import { versionOfInstances } from '../src/render/lod.js';
import { clusters, VisibleRanges, grainOf } from '../src/render/visibleRanges.js';

const lean = (g, errors = ERRORS, lots = [{ start: 0, count: g.index?.count ?? g.attributes.position.count }]) =>
  simplifyLots({
    attributes: Object.entries(g.attributes).map(([name, a]) => ({ name, size: a.itemSize, array: a.array })),
    index: g.index?.array ?? null,
    count: g.attributes.position.count,
    lots,
    errors,
  });
const bare = (g) => (g.deleteAttribute('uv'), g);

test('une version simplifiée garde l’emprise de la pièce à sa tolérance près', async () => {
  for (const g of [bare(new THREE.CylinderGeometry(0.03, 0.03, 1, 40, 12)), bare(new THREE.CylinderGeometry(0.03, 0.03, 1, 40, 12)).toNonIndexed()]) {
    const { array, lots } = await lean(g);
    assert.ok(lots[0].length >= 1);
    const p = new THREE.Vector3();
    for (const { error, start, count } of lots[0]) {
      const box = new THREE.Box3();
      for (let i = start; i < start + count; i++) box.expandByPoint(p.fromBufferAttribute(g.attributes.position, array[i]));
      assert.ok(count < 40 * 12 * 6 * 0.5);
      for (const [k, r] of [['x', 0.03], ['y', 0.5], ['z', 0.03]]) assert.ok(box.max[k] > r - error * 1.5 && box.min[k] < -r + error * 1.5, `${k} ${error}`);
    }
  }
});

test('de près la pièce entière, de loin une version plus légère, prise dans l’autre index', async () => {
  const g = bare(new THREE.CylinderGeometry(0.05, 0.05, 6, 48, 60));
  const cut = clusters(g);
  assert.ok(cut.length > 1);
  const made = await lean(g, ERRORS, cut);
  assert.equal(made.lots.length, cut.length);
  const ranges = new VisibleRanges([{ lots: cut, offset: 0 }]);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 200);
  camera.updateMatrixWorld();
  const frustum = new THREE.Frustum().setFromProjectionMatrix(camera.projectionMatrix);
  const drawn = (z) => {
    ranges.place(0, new THREE.Matrix4().makeTranslation(0, 0, -z));
    const n = ranges.select(frustum, grainOf(camera, 1080), made);
    return { split: ranges.split, sum: [...ranges.counts.slice(0, n)].reduce((a, b) => a + b, 0) };
  };
  const [near, mid, far] = [drawn(0.4), drawn(25), drawn(100)];
  assert.ok(near.split > 0);
  assert.ok(mid.sum < g.index.count && far.sum <= mid.sum);
  assert.equal(far.split, 0);
});

test('un objet répété prend la version de son exemplaire le plus proche ; un exemplaire escamoté ne compte pas', () => {
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.05, 16, 12), new THREE.MeshBasicMaterial(), 3);
  mesh.geometry.computeBoundingSphere();
  const versions = [{ error: 0.001, start: 0, count: 300 }, { error: 0.005, start: 300, count: 60 }];
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  camera.updateMatrixWorld();
  const at = (z, s = 1) => new THREE.Matrix4().makeScale(s, s, s).setPosition(0, 0, -z);
  const pick = () => versionOfInstances(mesh, { lots: [versions] }, grainOf(camera, 1080));
  [at(60), at(50), at(1, 0)].forEach((m, i) => mesh.setMatrixAt(i, m));
  assert.equal(pick(), versions[1]);
  mesh.setMatrixAt(2, at(6));
  assert.equal(pick(), versions[0]);
  mesh.setMatrixAt(2, at(1));
  assert.equal(pick(), null);
});
