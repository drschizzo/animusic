// Matrices du monde : ne refaire que celles de ce qui a bougé.
//
// three recompose et multiplie celle de chaque objet à chaque image, qu'il ait bougé ou non : près de cinq mille ici, dont
// quelques centaines seulement en mouvement. On compare d'abord la pose à celle de l'image d'avant.

import { Object3D } from 'three';

const inherited = Object3D.prototype.updateMatrixWorld;

/** Compte les images : `object.movedAt` vaut celui de la dernière image où sa matrice du monde a changé. */
let now = 0;
let every = true; // cette image regarde tout, même ce qui dort

/** Une pièce sans enfant, immobile depuis ce nombre d'images, n'est plus regardée qu'une fois sur deux : elle repart au pire 1/60 s plus tard. */
const ASLEEP = 240;

/** Pose d'avant : place, orientation, taille, d'un seul tenant (dix champs d'objet se lisaient deux fois plus lentement). */
function changed(o) {
  const was = o.lastPose;
  const { position: p, quaternion: q, scale: s } = o;
  if (was === undefined) o.lastPose = new Float64Array(10);
  else if (
    was[0] === p.x && was[1] === p.y && was[2] === p.z &&
    was[3] === q._x && was[4] === q._y && was[5] === q._z && was[6] === q._w &&
    was[7] === s.x && was[8] === s.y && was[9] === s.z
  ) return false;
  const pose = o.lastPose;
  pose[0] = p.x; pose[1] = p.y; pose[2] = p.z;
  pose[3] = q._x; pose[4] = q._y; pose[5] = q._z; pose[6] = q._w;
  pose[7] = s.x; pose[8] = s.y; pose[9] = s.z;
  return true;
}

function walk(o, force) {
  const { children } = o;
  if (!force && !every && children.length === 0 && now - o.movedAt > ASLEEP && ((now ^ o.id) & 1) === 0) return;
  // (Lumières, caméras, peaux : leur propre calcul, inchangé.)
  if (o.updateMatrixWorld !== inherited) {
    o.updateMatrixWorld(force);
    o.movedAt = now;
    return;
  }
  if (o.matrixAutoUpdate && (changed(o) || force)) o.updateMatrix();
  if (o.matrixWorldNeedsUpdate || force) {
    if (o.matrixWorldAutoUpdate) {
      if (o.parent === null) o.matrixWorld.copy(o.matrix);
      else o.matrixWorld.multiplyMatrices(o.parent.matrixWorld, o.matrix);
    }
    o.matrixWorldNeedsUpdate = false;
    o.movedAt = now;
    force = true;
  }
  for (let i = 0; i < children.length; i++) walk(children[i], force);
}

/** À la place de `scene.updateMatrixWorld()`, une fois par image. @param jump l'image ne suit pas la précédente : tout est regardé */
export function updateWorld(scene, jump = true) {
  now++;
  every = jump;
  walk(scene, false);
}

/** Rang de l'image en cours. */
export const frameNow = () => now;

/** La matrice du monde de l'objet a-t-elle changé à cette image ? */
export const movedNow = (o) => o.movedAt === now;
