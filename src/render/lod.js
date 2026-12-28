// Pièces lointaines en version simplifiée.
//
// Après le montage d'une scène, ses maillages fixes et ses objets répétés passent dans des fils de calcul, qui en rendent des
// versions de plus en plus légères (lodCore.js). La scène n'attend pas : chaque maillage s'en sert dès qu'elles arrivent.
// À chaque dessin, chaque passe prend pour chaque lot la version la plus légère dont l'écart à l'original reste sous une
// fraction de ses propres pixels (threeInternals.js) : l'image, les ombres et la sonde de reflets choisissent chacune la leur.

import * as THREE from 'three';
import { clusters, VisibleRanges, TOLERANCE } from './visibleRanges.js';
import { ERRORS, SHARES } from './lodCore.js';

const WORTH = 1500; // triangles dessinés en dessous desquels un maillage n'y gagnerait rien
const SKIP = new Set(['poseSlot', 'glowSlot']); // (cases : les mêmes pour toute une pièce)
const THREADS = typeof Worker === 'undefined' ? 0 : Math.max(1, Math.min(4, (navigator.hardwareConcurrency ?? 4) - 4));
let workers = null;

/** Matière qui pose ses sommets elle-même : la distance du maillage ne dit rien de la leur. */
const bends = (m) => Boolean(m.positionNode) || m.setupPosition !== Object.getPrototypeOf(m).setupPosition;

function eligible(o) {
  const g = o.geometry;
  const { position, normal } = g.attributes;
  if (!o.isMesh || Array.isArray(o.material) || o.isSkinnedMesh || !normal || o.morphTargetInfluences || Object.hasOwn(o, 'onBeforeRender')) return false;
  if (Object.values(g.attributes).some((a) => a.isInterleavedBufferAttribute || (!a.isInstancedBufferAttribute && a.usage !== THREE.StaticDrawUsage))) return false;
  if (g.drawRange.start !== 0 || g.drawRange.count !== Infinity || g.groups.length) return false;
  if (((g.index?.count ?? position.count) / 3) * (o.isInstancedMesh ? o.instanceMatrix.count : 1) < WORTH) return false;
  if (o.userData.ranges || o.userData.spread) return true;
  return !bends(o.material) && (o.isInstancedMesh || Boolean(g.userData.still));
}

/**
 * Demande les versions simplifiées d'une scène montée et soudée, avant son premier rendu.
 * @param drawn(o) faux pour un maillage que rien ne dessine
 * @returns promesse tenue quand toutes sont arrivées
 */
export function simplifyFar(root, drawn = () => true) {
  const jobs = new Map(); // géométrie → demande
  root.traverse((o) => {
    if (!o.isMesh || !drawn(o) || !eligible(o)) return;
    const g = o.geometry;
    if (!o.isInstancedMesh && !o.userData.ranges) {
      // Pièce d'un seul tenant : rangée par lots, elle aussi (transparente, elle garde l'ordre de ses triangles).
      if (!g.index) return;
      const shared = jobs.get(g);
      const lots = shared ? shared.lots : o.material.transparent ? whole(g) : clusters(g);
      o.userData.ranges = new VisibleRanges([{ lots, offset: 0 }]);
      o.userData.ranges.alone = true;
    }
    if (jobs.has(g) || g.userData.lean) return;
    if (!g.boundingSphere) g.computeBoundingSphere();
    const lots = o.userData.ranges?.lots ?? whole(g);
    jobs.set(g, { g, lots, errors: o.isInstancedMesh ? SHARES.map((s) => s * g.boundingSphere.radius) : ERRORS, size: g.attributes.position.count });
  });
  if (!THREADS) return Promise.resolve();
  workers ??= Array.from({ length: THREADS }, () => ({ worker: new Worker(new URL('./lodWorker.js', import.meta.url), { type: 'module' }), last: Promise.resolve() }));
  const queue = [...jobs.values()].sort((a, b) => b.size - a.size);
  const serve = async (worker) => {
    for (let q; (q = queue.shift()); ) {
      const { g } = q;
      const attributes = Object.entries(g.attributes)
        .filter(([name, a]) => !SKIP.has(name) && !a.isInstancedBufferAttribute)
        .map(([name, a]) => ({ name, size: a.itemSize, array: a.array }));
      const made = await new Promise((resolve) => {
        worker.onmessage = ({ data }) => resolve(data);
        worker.onerror = () => resolve(null);
        worker.postMessage({ attributes, index: g.index?.array ?? null, count: q.size, lots: q.lots.map(({ start, count }) => ({ start, count })), errors: q.errors });
      });
      if (made?.array.length) g.userData.lean = made;
    }
  };
  // Un fil sert une scène après l'autre (l'éditeur en prépare une pendant que la précédente finit).
  return Promise.all(workers.map((w) => (w.last = w.last.then(() => serve(w.worker)))));
}

const whole = (g) => {
  if (!g.boundingSphere) g.computeBoundingSphere();
  return [{ start: 0, count: g.index?.count ?? g.attributes.position.count, center: g.boundingSphere.center.clone(), radius: g.boundingSphere.radius }];
};

/**
 * Version d'un maillage répété pour cette passe : la même pour tous ses exemplaires, au plus près de l'œil.
 * @param lean { lots } versions de sa géométrie
 * @returns { start, count } ou null (la pièce entière)
 */
export function versionOfInstances(mesh, lean, grain) {
  const versions = lean.lots[0];
  if (!versions.length) return null;
  const world = mesh.matrixWorld.elements;
  const { radius } = mesh.geometry.boundingSphere;
  const outer = mesh.matrixWorld.getMaxScaleOnAxis();
  let fine = Infinity; // plus petit pixel, dans le repère de la pièce
  const { spread } = mesh.userData;
  if (spread) {
    const near = grain.perspective ? Math.max(0, Math.hypot(world[12] - grain.x, world[13] - grain.y, world[14] - grain.z) - spread.radius * outer) : 1;
    fine = (grain.size * near) / (spread.scale * outer);
  } else {
    const m = mesh.instanceMatrix.array;
    for (let i = 0, end = mesh.count * 16; i < end; i += 16) {
      const scale = Math.sqrt(Math.max(m[i] * m[i] + m[i + 1] * m[i + 1] + m[i + 2] * m[i + 2], m[i + 4] * m[i + 4] + m[i + 5] * m[i + 5] + m[i + 6] * m[i + 6], m[i + 8] * m[i + 8] + m[i + 9] * m[i + 9] + m[i + 10] * m[i + 10])) * outer;
      if (scale < 1e-5) continue;
      let near = 1;
      if (grain.perspective) {
        const [a, b, c] = [m[i + 12], m[i + 13], m[i + 14]];
        const x = world[0] * a + world[4] * b + world[8] * c + world[12] - grain.x;
        const y = world[1] * a + world[5] * b + world[9] * c + world[13] - grain.y;
        const z = world[2] * a + world[6] * b + world[10] * c + world[14] - grain.z;
        near = Math.max(0, Math.sqrt(x * x + y * y + z * z) - radius * scale);
      }
      const f = near / scale;
      if (f < fine) fine = f;
    }
    fine *= grain.size;
  }
  return coarsest(versions, fine);
}


/** Version la plus légère dont l'écart tient sous `TOLERANCE` pixel de côté `fine` (null : la pièce entière). */
export function coarsest(versions, fine) {
  let best = null;
  for (const v of versions) if (v.error <= fine * TOLERANCE) best = v;
  return best;
}
