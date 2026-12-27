// Soudure des sommets des grandes fusions. Une pièce tournée ou chanfreinée est bâtie en triangles
// séparés (machineKit.js) : chaque sommet y est écrit une fois par triangle qui le touche, quatre
// fois en moyenne. Le processeur graphique les transforme tous, à l'image et dans chaque carte
// d'ombres. On ne garde qu'un exemplaire de ceux dont tous les attributs sont identiques au bit
// près, et un index les relie : mêmes triangles, même ordre, même image.

import * as THREE from 'three';

/** Sommets comparés entre eux : des voisins, assez peu nombreux pour que leur table tienne en mémoire cache. */
const WINDOW = 1 << 15;
const SLOTS = WINDOW * 2;

/**
 * Soude une géométrie sur place. Sans effet sur ce qui n'est pas un simple tableau de nombres
 * par sommet (attributs entrelacés ou d'instance, formes cibles), ni si le gain est maigre.
 * @returns nombre de sommets retirés
 */
export function weld(geometry) {
  const attributes = Object.entries(geometry.attributes);
  const { position } = geometry.attributes;
  if (position?.itemSize !== 3 || geometry.isInstancedBufferGeometry || Object.keys(geometry.morphAttributes).length) return 0;
  if (attributes.some(([, a]) => a.isInterleavedBufferAttribute || a.isInstancedBufferAttribute || a.usage !== THREE.StaticDrawUsage || a.count !== position.count)) return 0;
  const n = position.count;
  // Comparaison des bits, pas des nombres : rien n'est arrondi.
  const words = attributes.map(([, a]) => ({ size: a.itemSize, w: a.array instanceof Float32Array ? new Uint32Array(a.array.buffer, a.array.byteOffset, a.array.length) : a.array }));
  const p = words[attributes.findIndex(([name]) => name === 'position')].w;
  const others = words.filter(({ w }) => w !== p);
  const same = (i, j) => {
    for (let o = 0; o < others.length; o++) {
      const { size, w } = others[o];
      for (let a = i * size, b = j * size, end = a + size; a < end; a++, b++) if (w[a] !== w[b]) return false;
    }
    return true;
  };
  const q = others.find(({ size }) => size === 3)?.w ?? p; // la normale, le plus souvent
  const table = new Int32Array(SLOTS);
  const to = new Uint32Array(n); // sommet d'origine → sommet gardé
  const kept = new Uint32Array(n); // l'inverse
  let count = 0;
  for (let i = 0; i < n; i++) {
    if (i % WINDOW === 0) table.fill(-1);
    const k = i * 3;
    let h = Math.imul(p[k] ^ Math.imul(q[k], 0x9e3779b1), 0x85ebca6b);
    h = Math.imul((h ^ (h >>> 15)) + (p[k + 1] ^ Math.imul(q[k + 1], 0x9e3779b1)), 0xc2b2ae35);
    h = Math.imul((h ^ (h >>> 13)) + (p[k + 2] ^ Math.imul(q[k + 2], 0x9e3779b1)), 0x27d4eb2f);
    let at = (h ^ (h >>> 15)) & (SLOTS - 1);
    for (; table[at] >= 0; at = (at + 1) & (SLOTS - 1)) {
      const j = kept[table[at]];
      if (p[k] === p[j * 3] && p[k + 1] === p[j * 3 + 1] && p[k + 2] === p[j * 3 + 2] && same(i, j)) break;
    }
    if (table[at] < 0) {
      table[at] = count;
      kept[count++] = i;
    }
    to[i] = table[at];
  }
  if (count > n * 0.9) return 0;
  for (const [name, a] of attributes) {
    const size = a.itemSize;
    const array = new a.array.constructor(count * size);
    const from = a.array;
    for (let i = 0, at = 0; i < count; i++) for (let k = kept[i] * size, end = k + size; k < end; k++) array[at++] = from[k];
    geometry.setAttribute(name, new THREE.BufferAttribute(array, size, a.normalized));
  }
  const index = geometry.index ? Uint32Array.from(geometry.index.array, (i) => to[i]) : to;
  geometry.setIndex(new THREE.BufferAttribute(count <= 0xffff ? Uint16Array.from(index) : index, 1));
  return n - count;
}

/** Marque une géométrie que plus personne ne modifie : elle peut être soudée. */
export function still(geometry) {
  geometry.userData.still = true;
  return geometry;
}

/**
 * Soude les géométries fixes (voir still) d'une scène montée, avant son premier rendu.
 * Par étapes : une pause après chaque million de sommets.
 * @param drawn(o) faux pour un maillage que rien ne dessine
 * @returns nombre de sommets retirés
 */
export function* weldSteps(root, drawn = () => true) {
  const found = new Set();
  root.traverse((o) => {
    if (o.isMesh && o.geometry.userData.still && drawn(o)) found.add(o.geometry);
  });
  let removed = 0;
  let work = 0;
  for (const g of found) {
    work += g.attributes.position.count;
    removed += weld(g);
    if (work < 1e6) continue;
    work = 0;
    yield;
  }
  return removed;
}
