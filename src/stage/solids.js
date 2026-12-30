// Les pièces solides d'une scène montée, à plat : neuf nombres par triangle, dans le repère du monde. (La chute des billes
// de la rosace s'y cogne : voir models/cascade.js.)

import * as THREE from 'three';

/** Pièces solides sous `root` : ni effets, ni verre dessiné au pixel, ni doublures des fusions. */
export function solidMeshes(root) {
  const out = [];
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes.position || o.userData.fx || o.userData.batched || o.userData.pool || o.name === 'alvéoles') return;
    if (o.isInstancedMesh && !o.userData.unfold) return;
    if (!o.isInstancedMesh && !o.matrixWorld.elements.every(Number.isFinite)) return; // (pièce sans place : rien à toucher)
    for (let p = o; p; p = p.parent) if (!p.visible) return;
    out.push(o);
  });
  return out;
}

const m = new THREE.Matrix4();

/** @returns Float32Array, 9 nombres par triangle ; `loose` : [début, fin] des pièces qui peuvent bouger (celles que freeze.js n'a pas réunies et qui n'ont pas de nom) */
export function solidTriangles(root) {
  root.updateMatrixWorld(true);
  const meshes = solidMeshes(root);
  const sizeOf = (o) => ((o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3) * (o.isInstancedMesh ? o.count : 1);
  const out = new Float32Array(meshes.reduce((n, o) => n + Math.floor(sizeOf(o)), 0) * 9);
  let at = 0;
  const loose = [];
  for (const o of meshes) {
    const { position } = o.geometry.attributes;
    const from = at;
    const index = o.geometry.index?.array;
    const count = index?.length ?? position.count;
    const flat = position.isInterleavedBufferAttribute ? null : position.array;
    for (let k = 0; k < (o.isInstancedMesh ? o.count : 1); k++) {
      const e = (o.isInstancedMesh ? (o.getMatrixAt(k, m), m.premultiply(o.matrixWorld)) : o.matrixWorld).elements;
      for (let i = 0; i < count; i++) {
        const v = index ? index[i] : i;
        const [x, y, z] = flat ? [flat[v * 3], flat[v * 3 + 1], flat[v * 3 + 2]] : [position.getX(v), position.getY(v), position.getZ(v)];
        out[at++] = e[0] * x + e[4] * y + e[8] * z + e[12];
        out[at++] = e[1] * x + e[5] * y + e[9] * z + e[13];
        out[at++] = e[2] * x + e[6] * y + e[10] * z + e[14];
      }
    }
    if (o.name) continue;
    if (loose.length && loose[loose.length - 1][1] === from) loose[loose.length - 1][1] = at;
    else loose.push([from, at]);
  }
  return Object.assign(at === out.length ? out : out.slice(0, at), { loose });
}
