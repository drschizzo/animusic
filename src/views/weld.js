// Soudure des sommets des grandes fusions. Une pièce tournée ou chanfreinée est bâtie en triangles
// séparés (machineKit.js) : chaque sommet y est écrit une fois par triangle qui le touche, quatre
// fois en moyenne. Le processeur graphique les transforme tous, à l'image et dans chaque carte
// d'ombres. On ne garde qu'un exemplaire de ceux dont tous les attributs sont identiques au bit
// près, et un index les relie : mêmes triangles, même ordre, même image.

import * as THREE from 'three';
import { weldArrays } from './weldCore.js';

/** Attributs d'une géométrie qu'on sait souder, sinon null : de simples tableaux de nombres par sommet. */
function plainAttributes(geometry) {
  const attributes = Object.entries(geometry.attributes);
  const { position } = geometry.attributes;
  if (position?.itemSize !== 3 || geometry.isInstancedBufferGeometry || Object.keys(geometry.morphAttributes).length) return null;
  if (attributes.some(([, a]) => a.isInterleavedBufferAttribute || a.isInstancedBufferAttribute || a.usage !== THREE.StaticDrawUsage || a.count !== position.count)) return null;
  return attributes.map(([name, a]) => ({ name, size: a.itemSize, array: a.array }));
}

/** Pose le résultat de weldArrays ; renvoie le nombre de sommets retirés. */
function apply(geometry, welded) {
  if (!welded) return 0;
  const n = geometry.attributes.position.count;
  Object.entries(geometry.attributes).forEach(([name, a], k) => geometry.setAttribute(name, new THREE.BufferAttribute(welded.arrays[k], a.itemSize, a.normalized)));
  geometry.setIndex(new THREE.BufferAttribute(welded.index, 1));
  return n - welded.count;
}

/**
 * Soude une géométrie sur place. Sans effet sur ce qui n'est pas un simple tableau de nombres
 * par sommet (attributs entrelacés ou d'instance, formes cibles), ni si le gain est maigre.
 * @returns nombre de sommets retirés
 */
export function weld(geometry) {
  const attributes = plainAttributes(geometry);
  return attributes ? apply(geometry, weldArrays(attributes, geometry.index?.array ?? null, geometry.attributes.position.count)) : 0;
}

// Fils de calcul (navigateur seulement), créés à la première soudure et gardés.
const THREADS = typeof Worker === 'undefined' ? 0 : Math.max(2, Math.min(4, (navigator.hardwareConcurrency ?? 4) - 2));
let workers = null;

/** Soude les grosses géométries dans des fils de calcul ; celles qu'un fil n'a pas pu rendre le sont sur place. */
async function weldApart(list) {
  workers ??= Array.from({ length: THREADS }, () => new Worker(new URL('./weldWorker.js', import.meta.url), { type: 'module' }));
  // Les plus grosses d'abord : les fils finissent ensemble.
  const queue = list.map((g) => ({ g, attributes: plainAttributes(g) })).filter((q) => q.attributes);
  queue.sort((a, b) => b.g.attributes.position.count - a.g.attributes.position.count);
  let removed = 0;
  const serve = async (worker) => {
    for (let q; (q = queue.shift()); ) {
      const welded = await new Promise((resolve) => {
        worker.onmessage = ({ data }) => resolve(data);
        worker.onerror = () => resolve(undefined);
        worker.postMessage({ attributes: q.attributes, index: q.g.index?.array ?? null, count: q.g.attributes.position.count });
      });
      removed += welded === undefined ? weld(q.g) : apply(q.g, welded);
    }
  };
  await Promise.all(workers.map(serve));
  return removed;
}

/** Marque une géométrie que plus personne ne modifie : elle peut être soudée. */
export function still(geometry) {
  geometry.userData.still = true;
  return geometry;
}

/**
 * Soude les géométries fixes (voir still) d'une scène montée, avant son premier rendu.
 * Dans le navigateur, les grosses le sont par des fils de calcul, de front ; le reste sur place,
 * par étapes : une pause après chaque million de sommets.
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
  const big = THREADS ? [...found].filter((g) => g.attributes.position.count > 20000) : [];
  if (big.length) {
    removed += yield weldApart(big);
    for (const g of big) found.delete(g);
  }
  for (const g of found) {
    work += g.attributes.position.count;
    removed += weld(g);
    if (work < 1e6) continue;
    work = 0;
    yield;
  }
  return removed;
}
