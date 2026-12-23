// Apparence des billotes (voir models/creature.js) : corps, coiffures, bras et pieds dans un seul
// maillage instancié, visage dessiné dans la matière. Aucun appel de rendu de plus qu'une bille.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { creatureMaterial } from '../render/materials.js';
import { lean, mood } from '../models/creature.js';

/** Billotes ou billes de chrome : réglage lu à la construction des vues. */
export const creatures = { on: true };

const STRIDE = 24;
/** Marque les sommets d'une pièce : sa nature, et pour une coiffure le personnage qui la porte. */
const part = (g, k, who = 0) => {
  // Rangé dans uv, qui ne sert pas ici : WebGPU n'accepte que huit tampons de sommets.
  for (let i = 0; i < g.attributes.uv.count; i++) g.attributes.uv.setXY(i, k, who);
  return g;
};
const HAIR = 1;
const PALE = 1.3; // pièce claire d'une coiffure (pompon, nœud, hélice)

/** Coiffures, dans l'ordre de TROUPE (models/creature.js), rayon 1 ; toutes tiennent à moins de 1,5 du centre. */
function hairdos(add) {
  const blob = (rx, ry, rz, x, y, z, tilt = 0) => new THREE.SphereGeometry(1, 7, 5).scale(rx, ry, rz).rotateZ(tilt).translate(x, y, z);
  // Trois cheveux en bataille.
  for (const [x, h, tilt] of [[-0.13, 0.26, 0.5], [0.01, 0.36, 0.06], [0.14, 0.24, -0.55]]) add(blob(0.05, h, 0.05, x - Math.sin(tilt) * 0.15, 1.12, 0, tilt), HAIR, 0);
  // Cheveux dressés de peur.
  for (const a of [-0.84, -0.42, 0, 0.42, 0.84]) add(blob(0.045, 0.27, 0.045, 0, 1.15, 0).rotateZ(a), HAIR, 1);
  // Crête.
  for (const [a, h] of [[-0.75, 0.2], [-0.4, 0.27], [0, 0.31], [0.4, 0.28], [0.75, 0.2]]) add(blob(0.065, h, 0.17, 0, 1.02, 0).rotateX(a), HAIR, 2);
  // Bonnet de nuit qui retombe, et son pompon.
  const cap = new THREE.CylinderGeometry(0.05, 0.62, 0.62, 14, 5).translate(0, 1.1, 0);
  const q = cap.attributes.position;
  for (let i = 0; i < q.count; i++) {
    const u = (q.getY(i) - 0.79) / 0.62;
    q.setXY(i, q.getX(i) + 0.62 * u * u, q.getY(i) - 0.2 * u * u);
  }
  cap.computeVertexNormals();
  add(cap, HAIR, 3);
  add(new THREE.TorusGeometry(0.6, 0.075, 6, 18).rotateX(Math.PI / 2).translate(0, 0.8, 0), PALE, 3);
  add(blob(0.14, 0.14, 0.14, 0.68, 1.12, 0), PALE, 3);
  // Banane.
  for (const [r, x, y, z] of [[0.27, -0.3, 0.93, 0.2], [0.36, -0.04, 1.03, 0.24], [0.32, 0.24, 1.1, 0.24], [0.19, 0.47, 1.19, 0.2]]) add(blob(r, r * 0.72, r * 1.1, x, y, z, 0.25), HAIR, 4);
  // Couettes et leurs nœuds.
  for (const s of [-1, 1]) {
    add(blob(0.16, 0.27, 0.16, s * 0.82, 0.86, -0.05, s * -0.75), HAIR, 5);
    add(blob(0.12, 0.1, 0.12, s * 0.66, 0.74, -0.02), PALE, 5);
  }
  // Antenne.
  add(blob(0.028, 0.24, 0.028, 0, 1.14, 0), HAIR, 6);
  add(blob(0.1, 0.1, 0.1, 0, 1.36, 0), PALE, 6);
  // Calotte à hélice ; les pales (7,25) tournent avec le chemin parcouru.
  add(blob(0.56, 0.24, 0.56, 0, 0.84, 0), HAIR, 7);
  add(blob(0.03, 0.14, 0.03, 0, 1.17, 0), HAIR, 7);
  for (const s of [-1, 1]) add(blob(0.24, 0.03, 0.085, s * 0.24, 1.3, 0), PALE, 7.25);
}

/** Corps (0), coiffures (1), pieds (2), bras (3), tournés vers +z ; le shader les oriente. Sans `limbs` : le corps seul, plus léger (tapis). */
function creatureGeometry(r, limbs) {
  if (!limbs) return part(new THREE.SphereGeometry(r, 16, 10), 0);
  const at = (rx, ry, rz, x, y, z) => new THREE.SphereGeometry(1, 8, 6).scale(rx * r, ry * r, rz * r).translate(x * r, y * r, z * r);
  const parts = [part(new THREE.SphereGeometry(r, 24, 16), 0)];
  for (const s of [-1, 1]) {
    parts.push(part(at(0.36, 0.1, 0.1, s * 1.18, 0, 0.05), 3));
    parts.push(part(at(0.14, 0.14, 0.12, s * 1.52, 0, 0.05), 3)); // main
    parts.push(part(at(0.24, 0.17, 0.34, s * 0.36, -0.95, 0.24), 2));
  }
  hairdos((g, kind, who) => parts.push(part(g.scale(r, r, r), kind, who)));
  return mergeGeometries(parts);
}

/** Maillage instancié de `count` billotes de rayon r, et de quoi leur donner une mine. */
export class CreatureSkin {
  constructor(r, count, { limbs = true } = {}) {
    this.limbs = limbs;
    this.mesh = new THREE.InstancedMesh(creatureGeometry(r, limbs), creatureMaterial(r), count);
    const g = this.mesh.geometry;
    // Couleur à part : `instanceColor` teinterait aussi le blanc des yeux.
    this.colors = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    g.setAttribute('creatureColor', this.colors);
    this.data = new THREE.InstancedInterleavedBuffer(new Float32Array(count * STRIDE), STRIDE);
    this.data.setUsage(THREE.DynamicDrawUsage);
    ['creatureLean', 'creatureCenter', 'creatureMood', 'creatureQuirk', 'creatureEyes', 'creatureAct'].forEach((name, i) => g.setAttribute(name, new THREE.InterleavedBufferAttribute(this.data, 4, i * 4)));
    this.r = r;
    this._mood = {};
    this._lean = [0, 0, 0];
  }

  /** Billote n : centre p, vitesse v, couleur, situation `o` (voir mood ; id, steady et roll en plus). */
  set(n, p, v, color, t, o) {
    this.colors.setXYZ(n, color.r, color.g, color.b);
    const a = this.data.array;
    const i = n * STRIDE;
    // Endormie : la même mine pour toutes, sans rien calculer.
    if (o.asleep === 1) {
      a.fill(0, i, i + STRIDE);
      a[i + 4] = p[0];
      a[i + 5] = p[1];
      a[i + 6] = p[2];
      a[i + 8] = a[i + 16] = a[i + 18] = 1;
      a[i + 12] = 0.7;
      return;
    }
    const m = mood(this._mood, o.id, t, o);
    const l = lean(this._lean, v, o.steady ?? 1);
    a[i] = l[0];
    a[i + 1] = l[1];
    a[i + 2] = l[2];
    a[i + 3] = m.tuft;
    a[i + 4] = p[0];
    a[i + 5] = p[1];
    a[i + 6] = p[2];
    a[i + 7] = m.limbs;
    a[i + 8] = m.lidL;
    a[i + 9] = m.grin;
    a[i + 10] = m.wide;
    a[i + 11] = m.roll;
    a[i + 12] = m.odd;
    a[i + 13] = m.dizzyX;
    a[i + 14] = m.dizzyY;
    a[i + 15] = m.tongue;
    a[i + 16] = m.lidR;
    a[i + 17] = m.squint;
    a[i + 18] = m.sleep;
    a[i + 19] = m.who;
    a[i + 20] = m.armL;
    a[i + 21] = m.armR;
    a[i + 22] = m.yaw;
    a[i + 23] = m.flip;
  }

  /**
   * Fin de pose des `count` billotes. Près d'une voisine, chacune rentre ses membres : corps contre
   * corps à 2 r, bras et houppe entièrement sortis au-delà de deux portées (3,5 r).
   */
  flush(count) {
    const a = this.data.array;
    const near = 2.1 * this.r;
    const far = 3.6 * this.r;
    for (let i = 0; this.limbs && i < count * STRIDE; i += STRIDE) {
      if (a[i + 3] < 0.01 && a[i + 7] < 0.01) continue;
      let d2 = far * far;
      for (let j = 0; j < count * STRIDE; j += STRIDE) {
        if (j === i) continue;
        const x = a[i + 4] - a[j + 4];
        const y = a[i + 5] - a[j + 5];
        const z = a[i + 6] - a[j + 6];
        d2 = Math.min(d2, x * x + y * y + z * z);
      }
      const room = Math.max(0, (Math.sqrt(d2) - near) / (far - near));
      a[i + 3] *= room;
      a[i + 7] *= room;
    }
    this.colors.needsUpdate = true;
    this.data.needsUpdate = true;
  }
}
