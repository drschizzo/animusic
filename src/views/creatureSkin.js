// Apparence des billotes (voir models/creature.js) : corps, houppe, bras et pieds dans un seul
// maillage instancié, visage dessiné dans la matière. Aucun appel de rendu de plus qu'une bille.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { creatureMaterial } from '../render/materials.js';
import { lean, mood } from '../models/creature.js';

/** Billotes ou billes de chrome : réglage lu à la construction des vues. */
export const creatures = { on: true };

const STRIDE = 20;
const part = (g, k) => {
  // Rangé dans uv.x, qui ne sert pas ici : WebGPU n'accepte que huit tampons de sommets.
  for (let i = 0; i < g.attributes.uv.count; i++) g.attributes.uv.setXY(i, k, 0);
  return g;
};

/** Corps (0), houppe (1), pieds (2), bras (3), tournés vers +z ; le shader les oriente. Sans `limbs` : le corps seul, plus léger (tapis). */
function creatureGeometry(r, limbs) {
  if (!limbs) return part(new THREE.SphereGeometry(r, 16, 10), 0);
  const at = (rx, ry, rz, x, y, z, tilt = 0) => new THREE.SphereGeometry(1, 8, 6).scale(rx * r, ry * r, rz * r).rotateZ(tilt).translate(x * r, y * r, z * r);
  const parts = [part(new THREE.SphereGeometry(r, 24, 16), 0)];
  for (const s of [-1, 1]) {
    parts.push(part(at(0.36, 0.1, 0.1, s * 1.18, 0, 0.05), 3));
    parts.push(part(at(0.14, 0.14, 0.12, s * 1.52, 0, 0.05), 3)); // main
    parts.push(part(at(0.24, 0.17, 0.34, s * 0.36, -0.95, 0.24), 2));
  }
  // Trois cheveux en bataille.
  for (const [x, h, tilt] of [[-0.13, 0.26, 0.5], [0.01, 0.36, 0.06], [0.14, 0.24, -0.55]]) parts.push(part(at(0.05, h, 0.05, x - Math.sin(tilt) * 0.15, 1.12, 0, tilt), 1));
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
    ['creatureLean', 'creatureCenter', 'creatureMood', 'creatureQuirk', 'creatureEyes'].forEach((name, i) => g.setAttribute(name, new THREE.InterleavedBufferAttribute(this.data, 4, i * 4)));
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
    a[i + 11] = o.roll ?? 0;
    a[i + 12] = m.odd;
    a[i + 13] = m.dizzyX;
    a[i + 14] = m.dizzyY;
    a[i + 15] = m.flail;
    a[i + 16] = m.lidR;
    a[i + 17] = m.squint;
    a[i + 18] = m.sleep;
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
