// Matrices du monde : ne refaire que celles de ce qui a bougé.
//
// three recompose et multiplie celle de chaque objet à chaque image, qu'il ait bougé ou non : près de cinq mille ici, dont
// quelques centaines seulement en mouvement. On compare d'abord la pose à celle de l'image d'avant.

import { Object3D } from 'three';

const inherited = Object3D.prototype.updateMatrixWorld;

/** Compte les images : `object.movedAt` vaut celui de la dernière image où sa matrice du monde a changé. */
let now = 0;

class Pose {
  parent = null;
  x = NaN; y = 0; z = 0;
  a = 0; b = 0; c = 0; d = 0;
  u = 0; v = 0; w = 0;
}

function changed(o) {
  const was = (o.lastPose ??= new Pose());
  const { position: p, quaternion: q, scale: s } = o;
  if (
    was.x === p.x && was.y === p.y && was.z === p.z &&
    was.a === q._x && was.b === q._y && was.c === q._z && was.d === q._w &&
    was.u === s.x && was.v === s.y && was.w === s.z && was.parent === o.parent
  ) return false;
  was.x = p.x; was.y = p.y; was.z = p.z;
  was.a = q._x; was.b = q._y; was.c = q._z; was.d = q._w;
  was.u = s.x; was.v = s.y; was.w = s.z;
  was.parent = o.parent;
  return true;
}

function walk(o, force) {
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
  const { children } = o;
  for (let i = 0; i < children.length; i++) walk(children[i], force);
}

/** À la place de `scene.updateMatrixWorld()`, une fois par image. */
export function updateWorld(scene) {
  now++;
  walk(scene, false);
}

/** La matrice du monde de l'objet a-t-elle changé à cette image ? */
export const movedNow = (o) => o.movedAt === now;
