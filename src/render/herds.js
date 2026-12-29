// Séries immobiles (feuillages, pierres, galets d'un lieu) : ne dessiner que les bouquets que la caméra peut voir.
//
// Une série part d'un seul ordre de dessin, donc tout entière, y compris derrière la caméra : le feuillage d'un temple faisait ainsi
// un million et demi de triangles par image. Ses exemplaires sont rangés par bouquets voisins ; chaque passe (image,
// ombres, sonde) ne demande que les bouquets de son champ.

import { Sphere, Vector3 } from 'three';

const FLOCK = 12; // exemplaires par bouquet, au plus
const WORTH = 24; // en dessous, la série part d'un bloc

/**
 * Range des exemplaires par bouquets.
 * @param matrices poses, dans le repère de la série
 * @param sphere emprise du modèle ; `slack` (m) ce que le vent peut y ajouter
 * @returns { order, flocks } : l'ordre des exemplaires, et [{ first, count, center, radius }]
 */
export function flocksOf(matrices, sphere, slack = 0) {
  const at = matrices.map((m) => ({ center: sphere.center.clone().applyMatrix4(m), radius: sphere.radius * m.getMaxScaleOnAxis() + slack }));
  const order = [];
  const flocks = [];
  const low = new Vector3();
  const high = new Vector3();
  const part = (list) => {
    low.setScalar(Infinity);
    high.setScalar(-Infinity);
    for (const i of list) low.min(at[i].center), high.max(at[i].center);
    if (list.length > FLOCK) {
      const [x, y, z] = [high.x - low.x, high.y - low.y, high.z - low.z];
      const axis = x >= y && x >= z ? 'x' : z >= y ? 'z' : 'y';
      list.sort((a, b) => at[a].center[axis] - at[b].center[axis]);
      const half = list.length >> 1;
      part(list.slice(0, half));
      part(list.slice(half));
      return;
    }
    const center = low.clone().add(high).multiplyScalar(0.5);
    const radius = list.reduce((r, i) => Math.max(r, at[i].center.distanceTo(center) + at[i].radius), 0);
    flocks.push({ first: order.length, count: list.length, center, radius });
    order.push(...list);
  };
  if (matrices.length) part(matrices.map((_, i) => i));
  return { order, flocks };
}

export const worthFlocks = (n) => n >= WORTH;

const _sphere = new Sphere();
const runs = [];

/** Suites d'exemplaires à dessiner pour ce champ : [{ first, count }] (la liste resservira au dessin suivant). */
export function visibleFlocks(mesh, frustum) {
  let n = 0;
  for (const { first, count, center, radius } of mesh.userData.flocks) {
    _sphere.center.copy(center);
    _sphere.radius = radius;
    if (!frustum.intersectsSphere(_sphere.applyMatrix4(mesh.matrixWorld))) continue;
    if (n && runs[n - 1].first + runs[n - 1].count === first) runs[n - 1].count += count;
    else {
      const run = (runs[n++] ??= { first: 0, count: 0 });
      run.first = first;
      run.count = count;
    }
  }
  runs.length = n;
  return runs;
}
