// Une troupe d'êtres animés, posés un à un par le processeur et déformés dans le shader : un appel de rendu par matière,
// quel que soit leur nombre. Chacun a une place, une orientation et huit réglages de geste (courbure, battement, repli…).
//
// Ces données passent par un tableau d'uniformes, avec celles de l'image d'avant : pas de tampon de sommets en plus (WebGPU en
// permet huit par objet), et des vecteurs vitesse exacts, y compris pour une aile qui bat.

import * as THREE from 'three';
import { Fn, cross, instanceIndex, normalGeometry, normalLocal, positionGeometry, uniformArray } from 'three/tsl';
import { nodes } from '../../render/gpu.js';

const STRIDE = 4; // vec4 par individu : place + taille, orientation, gestes a, gestes b

const turned = (v, q) => {
  const t = cross(q.xyz, v).mul(2);
  return v.add(t.mul(q.w)).add(cross(q.xyz, t));
};

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const [_x, _y, _z] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

let born = 0;

export class Herd {
  /**
   * @param count individus au plus ; @param bend (p, n, a, b, v) → { p, n } : le geste, dans le repère du modèle
   *   (la tête vers +z, y en haut) ; v : place du sommet au repos
   */
  constructor(count, bend) {
    const blank = () => Array.from({ length: count * STRIDE }, (_, i) => (i % STRIDE === 1 ? new THREE.Vector4(0, 0, 0, 1) : new THREE.Vector4()));
    this.id = ++born; // (les graphes partagés lisent ses tableaux : un par troupe)
    Object.assign(this, { count, bend, now: blank(), was: blank(), meshes: [], group: new THREE.Group() });
    this.uNow = uniformArray(this.now, 'vec4');
    this.uWas = uniformArray(this.was, 'vec4');
    this.fresh = true;
  }

  /** Réglages d'un individu, à lire dans un graphe : k = 2 (a) ou 3 (b). */
  trait(k) {
    return this.uNow.element(instanceIndex.mul(STRIDE).add(k)).toVarying();
  }

  /** Une matière de l'espèce ; toutes suivent la même pose. */
  part(geometry, material, { cast = true, name = '' } = {}) {
    const pose = (list, normals) => {
      const at = (k) => list.element(instanceIndex.mul(STRIDE).add(k)).toVar();
      const [spot, q] = [at(0), at(1)];
      const { p, n } = this.bend(positionGeometry, normalGeometry, at(2), at(3));
      if (normals) normalLocal.assign(turned(n, q).normalize());
      return turned(p.mul(spot.w), q).add(spot.xyz);
    };
    material.positionNode = Fn(() => pose(this.uNow, true))();
    nodes.movedFrom(material, Fn(() => pose(this.uWas, false))().toVarying());
    material.noRim = true;
    const mesh = new THREE.InstancedMesh(geometry, material, this.count);
    const one = new THREE.Matrix4();
    for (let i = 0; i < this.count; i++) mesh.setMatrixAt(i, one);
    mesh.frustumCulled = false;
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    mesh.name = name;
    this.meshes.push(mesh);
    this.group.add(mesh);
    return mesh;
  }

  /** À appeler avant de poser l'image : ce qui était devient l'image d'avant. */
  begin() {
    for (let i = 0; i < this.now.length; i++) this.was[i].copy(this.now[i]);
  }

  /** `way` : direction de la tête ; `lean` (rad) : roulis ; `up` : dessus, vertical sinon. */
  place(i, x, y, z, scale, way, lean = 0, up = null) {
    const k = i * STRIDE;
    this.now[k].set(x, y, z, scale);
    _z.copy(way).normalize();
    _y.copy(up ?? THREE.Object3D.DEFAULT_UP);
    _x.crossVectors(_y, _z);
    if (_x.lengthSq() < 1e-6) _x.set(1, 0, 0);
    _x.normalize();
    _y.crossVectors(_z, _x);
    _q.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
    if (lean) _q.multiply(_roll.setFromAxisAngle(_axis, lean));
    this.now[k + 1].set(_q.x, _q.y, _q.z, _q.w);
  }

  a(i) {
    return this.now[i * STRIDE + 2];
  }
  b(i) {
    return this.now[i * STRIDE + 3];
  }

  /** `jump` : l'image ne suit pas la précédente, rien n'a de vitesse. */
  end(jump) {
    if (jump || this.fresh) for (let i = 0; i < this.now.length; i++) this.was[i].copy(this.now[i]);
    this.fresh = false;
  }

  dispose() {
    this.group.removeFromParent();
    for (const m of this.meshes) m.geometry.dispose(), m.material.dispose();
  }
}
const _roll = new THREE.Quaternion();
const _axis = new THREE.Vector3(0, 0, 1);

// ---- Modelé ------------------------------------------------------------------------------------

/** Courbe lisse par des points [[x, y], …] (x croissant), sans dépassement (Fritsch–Carlson). */
export function profile(points) {
  const n = points.length;
  const d = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
  const m = points.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
  return (x) => {
    if (x <= points[0][0]) return points[0][1];
    if (x >= points[n - 1][0]) return points[n - 1][1];
    let i = 0;
    while (x > points[i + 1][0]) i++;
    const h = points[i + 1][0] - points[i][0];
    const t = (x - points[i][0]) / h;
    const [t2, t3] = [t * t, t * t * t];
    return (2 * t3 - 3 * t2 + 1) * points[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (3 * t2 - 2 * t3) * points[i + 1][1] + (t3 - t2) * h * m[i + 1];
  };
}

/**
 * Nappe n × m : `at(i / n, j / m)` → { p: [x, y, z], uv, rig: [4] }. Normales lissées, sutures comprises (`closed` : j boucle).
 * Toutes les pièces d'une espèce ont les mêmes attributs : position, normal, uv, rig.
 */
export function sheet(n, m, at, { closed = false } = {}) {
  const [pos, uv, rig, index] = [[], [], [], []];
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= m; j++) {
      const v = at(i / n, j / m);
      pos.push(...v.p), uv.push(...(v.uv ?? [i / n, j / m])), rig.push(...v.rig);
      if (i === n || j === m) continue;
      const a = i * (m + 1) + j;
      index.push(a, a + 1, a + m + 1, a + 1, a + m + 2, a + m + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('rig', new THREE.Float32BufferAttribute(rig, 4));
  g.setIndex(index);
  g.computeVertexNormals();
  if (closed) {
    const q = g.attributes.normal;
    const s = new THREE.Vector3();
    for (let i = 0; i <= n; i++) {
      const [a, b] = [i * (m + 1), i * (m + 1) + m];
      s.set(q.getX(a) + q.getX(b), q.getY(a) + q.getY(b), q.getZ(a) + q.getZ(b)).normalize();
      q.setXYZ(a, s.x, s.y, s.z);
      q.setXYZ(b, s.x, s.y, s.z);
    }
  }
  return g;
}

/** Donne à une géométrie quelconque les attributs de l'espèce : `rig(x, y, z, u, v)` → [4]. */
export function rigged(g, rig) {
  if (!g.attributes.normal) g.computeVertexNormals();
  const p = g.attributes.position;
  const uv = g.attributes.uv ?? new THREE.BufferAttribute(new Float32Array(p.count * 2), 2);
  const out = new Float32Array(p.count * 4);
  for (let i = 0; i < p.count; i++) out.set(typeof rig === 'function' ? rig(p.getX(i), p.getY(i), p.getZ(i), uv.getX(i), uv.getY(i)) : rig, i * 4);
  g.setAttribute('uv', uv);
  g.setAttribute('rig', new THREE.BufferAttribute(out, 4));
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'rig'].includes(k)) g.deleteAttribute(k);
  return g;
}

/** Assemble des pièces d'une même espèce. */
export function assemble(list) {
  const flat = list.map((g) => (g.index ? g : withIndex(g)));
  const total = flat.reduce((n, g) => n + g.attributes.position.count, 0);
  const out = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['rig', 4]]) {
    const array = new Float32Array(total * size);
    let at = 0;
    for (const g of flat) array.set(g.attributes[name].array, at), (at += g.attributes[name].array.length);
    out.setAttribute(name, new THREE.BufferAttribute(array, size));
  }
  const index = [];
  let base = 0;
  for (const g of flat) {
    for (const i of g.index.array) index.push(i + base);
    base += g.attributes.position.count;
  }
  out.setIndex(index);
  return out;
}
function withIndex(g) {
  g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
  return g;
}

/** Miroir gauche-droite d'une pièce ; `side` : signe à poser dans le canal `k` du gréement. */
export function mirrored(g, k = -1) {
  const m = g.clone();
  if (!m.index) withIndex(m);
  const [p, n] = [m.attributes.position, m.attributes.normal];
  for (let i = 0; i < p.count; i++) p.setX(i, -p.getX(i)), n.setX(i, -n.getX(i));
  if (k >= 0) for (let i = 0; i < p.count; i++) m.attributes.rig.array[i * 4 + k] *= -1;
  const ix = Array.from(m.index.array);
  for (let i = 0; i < ix.length; i += 3) [ix[i], ix[i + 1]] = [ix[i + 1], ix[i]];
  m.setIndex(ix);
  return m;
}
