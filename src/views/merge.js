// Fusion de géométries. Celle de three recopie les index un par un dans un tableau ordinaire, puis dans
// un tableau typé : la moitié du temps de montage d'une grande scène. Même résultat, écrit d'un trait.

import * as THREE from 'three';
import { mergeGeometries as merge } from 'three/addons/utils/BufferGeometryUtils.js';

/** Comme mergeGeometries de three : une géométrie, ou null si celles de la liste ne vont pas ensemble. */
export function mergeGeometries(list, useGroups = false) {
  if (useGroups || !list.length || list.some((g) => !g.index || Object.keys(g.morphAttributes).length)) return merge(list, useGroups);
  const out = merge(list.map(({ attributes, morphAttributes, morphTargetsRelative }) => ({ index: null, attributes, morphAttributes, morphTargetsRelative })));
  if (!out) return null;
  const index = new Uint32Array(list.reduce((n, g) => n + g.index.count, 0));
  let at = 0;
  let base = 0;
  let top = 0;
  for (const g of list) {
    const from = g.index.array;
    for (let i = 0; i < g.index.count; i++) {
      const v = from[i] + base;
      if (v > top) top = v;
      index[at++] = v;
    }
    base += g.attributes.position.count;
  }
  out.setIndex(new THREE.BufferAttribute(top >= 65535 ? index : Uint16Array.from(index), 1));
  return out;
}

/** Index d'une géométrie qui n'en a pas : ses `n` sommets, dans l'ordre. */
export function inOrder(n) {
  const index = n > 65535 ? new Uint32Array(n) : new Uint16Array(n);
  for (let i = 0; i < n; i++) index[i] = i;
  return new THREE.BufferAttribute(index, 1);
}
