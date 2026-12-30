// Écarter d'une passe, avant toute préparation, ce qui n'y montre rien.
//
// Une série répétée n'a pas d'emprise à elle : ses exemplaires vont où sa vue les pose. three la dessinait donc toujours, et
// un plan serré demandait à chaque image une centaine de dessins entièrement hors champ. On regarde ici chaque exemplaire.

import { frameNow } from './worldPoses.js';

const SLACK = 0.1; // marge (m) : arrondis, et ce qu'une matière ajoute à sa forme

/** Un exemplaire au moins touche-t-il le champ ? */
export function anyInView(mesh, frustum) {
  const { geometry, instanceMatrix, matrixWorld, count } = mesh;
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  const { center, radius } = geometry.boundingSphere;
  const reach = center.length() + radius;
  const m = instanceMatrix.array;
  const e = matrixWorld.elements;
  const outer = matrixWorld.getMaxScaleOnAxis();
  const { planes } = frustum;
  next: for (let i = 0; i < count * 16; i += 16) {
    const size = Math.max(m[i] * m[i] + m[i + 1] * m[i + 1] + m[i + 2] * m[i + 2], m[i + 4] * m[i + 4] + m[i + 5] * m[i + 5] + m[i + 6] * m[i + 6], m[i + 8] * m[i + 8] + m[i + 9] * m[i + 9] + m[i + 10] * m[i + 10]);
    if (size < 1e-12) continue; // (escamoté)
    const [a, b, c] = [m[i + 12], m[i + 13], m[i + 14]];
    const x = e[0] * a + e[4] * b + e[8] * c + e[12];
    const y = e[1] * a + e[5] * b + e[9] * c + e[13];
    const z = e[2] * a + e[6] * b + e[10] * c + e[14];
    const r = reach * Math.sqrt(size) * outer + SLACK;
    for (const { normal: q, constant } of planes) if (q.x * x + q.y * y + q.z * z + constant < -r) continue next;
    return true;
  }
  return false;
}

/** Sommets posés par ses seules matrices : une matière qui les déplace elle-même peut les mener n'importe où. */
const plain = (m) => !m.positionNode && !m.vertexNode && !m.mvPositionNode && !m.isShaderMaterial && m.setupPosition === Object.getPrototypeOf(m).setupPosition;

/** Les séries de `root` que three dessinait toujours, faute de connaître leur emprise. */
export function cullSeries(root) {
  root.traverse((mesh) => {
    if (!mesh.isInstancedMesh || mesh.frustumCulled || mesh.morphTargetInfluences || ![].concat(mesh.material).every(plain)) return;
    mesh.frustumCulled = true;
    mesh.intersectsFrustum = (frustum) => {
      if (!anyInView(mesh, frustum)) return false;
      // Pas dessinée à l'image d'avant : sa place d'avant date de sa dernière sortie du champ, et donnerait un long flou d'un coup.
      const { previous } = mesh.instanceMatrix;
      if (previous && previous.drawnAt < frameNow() - 1) {
        previous.array.set(mesh.instanceMatrix.array);
        previous.version = mesh.instanceMatrix.version; // (sans quoi la copie ne partirait pas vers la carte graphique)
      }
      return true;
    };
  });
}
