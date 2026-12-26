// Outils communs aux lieux (un par monde, voir core/theme.js). Un lieu se dessine dans une bande
// qui entoure la scène : x le long du fond (m), y la hauteur, z la profondeur (0 au bord de la scène,
// négatif en s'éloignant). `bend` pose cette bande derrière la machine unique (un fond droit qui
// revient sur les côtés) ou autour de l'orchestre (un arc) : chaque décor n'est écrit qu'une fois.
//
// Rien n'entre dans l'espace de jeu ni dans celui de la caméra. Ce qui bouge (algues, feuilles,
// poissons, pluie) bouge dans le shader : une horloge, et un appel de rendu par espèce.

import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { attribute, cos, cross, float, instancedBufferAttribute, mod, normalLocal, normalize, positionGeometry, positionLocal, positionWorld, sin, smoothstep, transformNormalToView, uniform, varying, vec3 } from 'three/tsl';
import { nodes } from '../../render/gpu.js';
import { grained } from '../../views/grain.js';

/** Tirage reproductible : même décor à chaque fois. */
export function dice(seed) {
  // (mulberry32 : deux tirages de suite n'y sont pas liés, un semis ne s'aligne pas.)
  let s = seed * 7919 + 13;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, range: (a, b) => a + (b - a) * next(), pick: (list) => list[Math.floor(next() * list.length)], sign: () => (next() < 0.5 ? -1 : 1) };
}

const lattice = (x, y, z) => {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
};
/** Bruit de valeur, 0..1. */
export function noise(x, y = 0, z = 0) {
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const f = [x - i, y - j, z - k].map((v) => v * v * (3 - 2 * v));
  let out = 0;
  for (let c = 0; c < 8; c++) {
    const [a, b, d] = [c & 1, (c >> 1) & 1, c >> 2];
    out += lattice(i + a, j + b, k + d) * (a ? f[0] : 1 - f[0]) * (b ? f[1] : 1 - f[1]) * (d ? f[2] : 1 - f[2]);
  }
  return out;
}
export const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ---- Géométries ------------------------------------------------------------------------------

/** Peint une géométrie (couleur de sommet) ; `hex` ou (x, y, z) → hex. */
export function paint(g, hex) {
  const p = g.attributes.position;
  const out = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) c.set(typeof hex === 'function' ? hex(p.getX(i), p.getY(i), p.getZ(i)) : hex).toArray(out, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(out, 3));
  return g;
}

/** Souplesse d'une pièce : 0 au pied, 1 au bout (lue par `sway`). */
export function limp(g, weight) {
  const p = g.attributes.position;
  const out = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) out[i] = weight(p.getX(i), p.getY(i), p.getZ(i));
  g.setAttribute('limp', new THREE.BufferAttribute(out, 1));
  return g;
}

/** Fusionne des géométries de provenances diverses ; les attributs manquants sont complétés. */
export function fuse(list, timber = false) {
  const flat = list.map((g) => {
    const out = g.index ? g.toNonIndexed() : g;
    if (!out.attributes.normal) out.computeVertexNormals();
    return timber ? grained(out) : out;
  });
  const names = ['position', 'normal', ...(timber ? ['uv'] : []), ...['color', 'limp'].filter((k) => flat.some((g) => g.attributes[k]))];
  for (const g of flat) {
    const n = g.attributes.position.count;
    if (names.includes('color') && !g.attributes.color) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    if (names.includes('limp') && !g.attributes.limp) g.setAttribute('limp', new THREE.BufferAttribute(new Float32Array(n), 1));
    for (const k of Object.keys(g.attributes)) if (!names.includes(k)) g.deleteAttribute(k);
    g.morphAttributes = {};
  }
  const out = mergeGeometries(flat);
  out.userData.grained = timber;
  return out;
}

/** Tuyau de rayon variable le long d'une courbe (tronc, liane, corail) ; `radius(t)`, t de 0 à 1. */
export function tube(points, radius, { segments = 24, sides = 8, wobble = 0 } = {}) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => (p.isVector3 ? p : new THREE.Vector3(...p))));
  const pos = [];
  const index = [];
  const t = new THREE.Vector3();
  const n = new THREE.Vector3();
  const b = new THREE.Vector3();
  curve.getTangent(0, t);
  n.crossVectors(t, Math.abs(t.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize();
  const c = new THREE.Vector3();
  for (let i = 0; i <= segments; i++) {
    const s = i / segments;
    curve.getPoint(s, c);
    curve.getTangent(s, t);
    n.addScaledVector(t, -n.dot(t)).normalize();
    b.crossVectors(t, n);
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const r = radius(s, a) * (1 + wobble * (noise(k * 1.7, s * segments * 0.5, points.length) - 0.5));
      pos.push(c.x + (n.x * Math.cos(a) + b.x * Math.sin(a)) * r, c.y + (n.y * Math.cos(a) + b.y * Math.sin(a)) * r, c.z + (n.z * Math.cos(a) + b.z * Math.sin(a)) * r);
      if (i === segments) continue;
      const [p, q] = [i * sides + k, i * sides + ((k + 1) % sides)];
      index.push(p, q, p + sides, q, q + sides, p + sides);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Rocher : une boule cabossée. */
export function boulder(seed, detail = 3, rough = 0.5) {
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g = mergeVertices(g, 1e-4);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const k = 1 + rough * (noise(x * 1.3 + seed, y * 1.3, z * 1.3 + seed) - 0.5) + rough * 0.5 * (noise(x * 3.1, y * 3.1 + seed, z * 3.1) - 0.5) + rough * 0.2 * (noise(x * 7, y * 7 + seed, z * 7) - 0.5);
    p.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
}

/** Nappe (x le long de la bande, profondeur) → hauteur : le relief du terrain au-delà de la scène. */
export function terrain(span, depth, height, { nx = 220, nz = 30 } = {}) {
  const pos = [];
  const index = [];
  for (let j = 0; j <= nz; j++) {
    const z = depth * (j / nz) ** 1.8;
    for (let i = 0; i <= nx; i++) {
      const x = -span + (2 * span * i) / nx;
      pos.push(x, height(x, z), -z);
      if (i === nx || j === nz) continue;
      const a = j * (nx + 1) + i;
      index.push(a, a + 1, a + nx + 1, a + 1, a + nx + 2, a + nx + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Pose rapide : translation, rotation (y, puis x, z) et échelle. */
export const at = (x, y, z, { yaw = 0, pitch = 0, roll = 0, scale = 1 } = {}) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ')), Array.isArray(scale) ? new THREE.Vector3(...scale) : new THREE.Vector3(scale, scale, scale));

// ---- Mouvements, dans le shader --------------------------------------------------------------

export const time = uniform(0);

/** Balancement (courant, vent) : le pied tient, le bout suit. `limp` par sommet, ou la hauteur `tall` de la pièce instanciée. */
export function sway(material, { reach = 0.4, speed = 0.8, tall = 0, wave = 0.35 } = {}) {
  const w = tall ? positionGeometry.y.div(tall).clamp(0, 1) : attribute('limp', 'float');
  const p = positionLocal;
  const phase = p.x.mul(wave).add(p.z.mul(wave * 1.3)).sub(p.y.mul(tall ? 0.35 : 0.25));
  const a = time.mul(speed).add(phase);
  const push = vec3(sin(a).add(sin(a.mul(2.3).add(1)).mul(0.3)), 0, cos(a.mul(0.83)).mul(0.6)).mul(reach).mul(w.mul(w));
  material.positionNode = p.add(push);
  return material;
}

/**
 * Vol ou banc : chaque individu tourne autour d'un centre (ellipse, houle verticale), la tête en avant.
 * items : [{ center: [x, y, z], radius: [rx, ry, rz], speed (rad/s), phase, scale }] ; le modèle regarde vers +z.
 * `flap` : battement d'ailes (rad, autour de l'axe du corps) ; `wriggle` : nage (m, au bout de la queue).
 */
export function flock(geometry, material, items, { flap = 0, beat = 9, wriggle = 0, glide = 0 } = {}) {
  const data = (n, f) => instancedBufferAttribute(new THREE.InstancedBufferAttribute(new Float32Array(items.flatMap(f)), n));
  const c = data(3, (o) => o.center);
  const r = data(3, (o) => o.radius);
  const k = data(3, (o) => [o.speed, o.phase, o.scale]);
  const a = k.y.add(time.mul(k.x));
  const at_ = vec3(cos(a).mul(r.x), sin(a.mul(2).add(k.y.mul(3))).mul(r.y), sin(a).mul(r.z)).add(c);
  const way = normalize(vec3(sin(a).mul(r.x).negate(), cos(a.mul(2).add(k.y.mul(3))).mul(r.y).mul(1.2), cos(a).mul(r.z)).mul(k.x.sign()));
  const side = normalize(cross(vec3(0, 1, 0), way));
  const up = cross(way, side);
  let p = positionGeometry;
  let n = normalLocal;
  if (wriggle) {
    const tail = smoothstep(0.3, -1, p.z);
    p = p.add(vec3(sin(time.mul(beat).add(k.y.mul(40)).add(p.z.mul(3))).mul(tail).mul(wriggle), 0, 0));
  }
  if (flap) {
    // Ailes : chaque sommet tourne autour de l'axe du corps, d'autant qu'il en est loin ; des battements, puis un vol plané.
    const rest = glide ? smoothstep(-0.2, 0.5, sin(time.mul(0.7).add(k.y.mul(9)))) : float(1);
    const w = sin(time.mul(beat).add(k.y.mul(40))).mul(flap).mul(rest).add(glide);
    const s = p.x.sign();
    const u = p.x.abs();
    p = vec3(s.mul(u.mul(cos(w))), p.y.add(u.mul(sin(w))), p.z);
    n = vec3(n.x.mul(cos(w)).sub(n.y.mul(sin(w)).mul(s)), n.y.mul(cos(w)).add(n.x.mul(sin(w)).mul(s)), n.z);
  }
  const turn = (v) => side.mul(v.x).add(up.mul(v.y)).add(way.mul(v.z));
  material.positionNode = turn(p.mul(k.z)).add(at_);
  if (material.isMeshStandardMaterial) material.normalNode = transformNormalToView(varying(turn(n)));
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const one = new THREE.Matrix4();
  for (let i = 0; i < items.length; i++) mesh.setMatrixAt(i, one);
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Ce qui tombe ou monte sans fin (pluie, bulles, feuilles, confettis) : chacun garde sa place au sol,
 * seule sa hauteur défile. items : [{ x, z, size }] ; `spin` : il tournoie ; `drift` : il dérive.
 */
export function shower(geometry, material, items, { low = 0, high = 20, speed = 1, spin = 0, drift = 0, vary = 0.5 } = {}) {
  const data = (f) => instancedBufferAttribute(new THREE.InstancedBufferAttribute(new Float32Array(items.flatMap(f)), 4));
  const d = dice(items.length + 5);
  const s = data((o) => [o.x, o.z, o.size, d.next()]);
  const h = s.w;
  const v = float(speed).mul(h.mul(vary * 2).add(1 - vary));
  const y = mod(h.mul(977).add(time.mul(v)), high - low).add(low);
  const t = time.mul(h.add(0.5)).add(h.mul(60));
  let p = positionGeometry.mul(s.z);
  if (spin) {
    const [a, b] = [t.mul(spin), t.mul(spin * 0.37).add(h.mul(20))];
    p = vec3(p.x.mul(cos(b)).sub(p.z.mul(sin(b))), p.y, p.x.mul(sin(b)).add(p.z.mul(cos(b))));
    p = vec3(p.x, p.y.mul(cos(a)).sub(p.z.mul(sin(a))), p.y.mul(sin(a)).add(p.z.mul(cos(a))));
  }
  // Ni apparition ni disparition brusque : il grandit en entrant, rapetisse en sortant.
  p = p.mul(smoothstep(low, low + 0.8, y).mul(smoothstep(high, high - 1.5, y)));
  material.positionNode = p.add(vec3(s.x.add(sin(t).mul(drift)), y, s.y.add(cos(t.mul(0.7)).mul(drift))));
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const one = new THREE.Matrix4();
  for (let i = 0; i < items.length; i++) mesh.setMatrixAt(i, one);
  mesh.frustumCulled = false;
  return mesh;
}

// ---- Lieu ------------------------------------------------------------------------------------

const BACK = 6.6; // fond de la machine unique (m) ; ses côtés, l'arrondi des coins
const SIDE = 32;
const CORNER = 10;
const ARC = (CORNER * Math.PI) / 2;

export class Place {
  constructor(name) {
    this.group = new THREE.Group();
    this.group.name = name;
    this.u = { day: uniform(1), accent: uniform(new THREE.Color(1, 1, 1)), pulse: uniform(0), sun: uniform(new THREE.Vector3(0, 1, 0)) };
    this.movers = [];
  }

  /**
   * @param o { film, half, crest, ceiling, wallR, stageR, sun } : présentation, demi-largeur et sommet de ce
   *   qui joue, plafond de la caméra, rayon du fond (orchestre), direction de la lumière principale
   */
  layout(o) {
    this.u.sun.value.copy(o.sun);
    const key = [o.film, o.half, o.crest, o.ceiling, o.wallR, o.stageR].join();
    if (this.key === key) return;
    this.key = key;
    this.movers.length = 0;
    this.group.traverse((m) => m.geometry?.dispose());
    this.group.clear();
    this.o = o;
    /** Moitié de la longueur de la bande, et partie droite (ou frontale) toujours vue derrière la scène. */
    this.span = o.film ? SIDE - CORNER + ARC + 50 : o.wallR * 2.5;
    this.front = o.film ? 22 : o.wallR * 1.05;
    /** Hauteur que le décor doit dépasser pour se voir au-dessus de ce qui joue. */
    this.tall = Math.max(o.crest, 8);
    this.build(o);
  }

  /** Point de la bande au bord de la scène, et normale vers l'extérieur. */
  edge(u) {
    const s = Math.sign(u) || 1;
    const a = Math.abs(u);
    if (!this.o.film) {
      const R = this.o.wallR;
      const t = a / R;
      const r = R * (1 + 1.3 * smooth(1.7, 2.6, t));
      return [s * Math.sin(t) * r, -Math.cos(t) * r, s * Math.sin(t), -Math.cos(t)];
    }
    const flat = SIDE - CORNER;
    if (a <= flat) return [u, -BACK, 0, -1];
    if (a <= flat + ARC) {
      const t = (a - flat) / CORNER;
      return [s * (flat + CORNER * Math.sin(t)), -BACK + CORNER * (1 - Math.cos(t)), s * Math.sin(t), -Math.cos(t)];
    }
    return [s * SIDE, -BACK + CORNER + a - flat - ARC, s, 0];
  }

  /** Du repère de la bande à celui de la scène, sommet par sommet (longs décors). */
  bend(g) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      const [x, z, nx, nz] = this.edge(p.getX(i));
      const d = -p.getZ(i);
      p.setXYZ(i, x + nx * d, p.getY(i), z + nz * d);
      if (n) n.setXYZ(i, -nz * n.getX(i) - nx * n.getZ(i), n.getY(i), nx * n.getX(i) - nz * n.getZ(i));
    }
    return g;
  }

  /** Repère d'un objet rigide posé en (u, y, profondeur), face à la scène. */
  spot(u, y, depth, turn = {}) {
    const [x, z, nx, nz] = this.edge(u);
    return at(x + nx * depth, y, z + nz * depth, { ...turn, yaw: Math.atan2(-nx, -nz) + (turn.yaw ?? 0) });
  }

  add(geometry, material, { cast = false, receive = true, name = '' } = {}) {
    const mesh = geometry.isObject3D ? geometry : new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    mesh.traverse((m) => m.material && (m.material.noRim = true));
    this.group.add(mesh);
    return mesh;
  }

  /** Exemplaires d'un modèle : matrices, et teinte facultative de chacun. */
  many(geometry, material, matrices, { tints = null, cast = false } = {}) {
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    if (tints) matrices.forEach((_, i) => mesh.setColorAt(i, new THREE.Color(tints(i))));
    mesh.frustumCulled = false;
    return this.add(mesh, material, { cast });
  }

  /** Pièce qui bouge d'un bloc : `move(objet, t)` à chaque image. */
  move(object, move) {
    this.movers.push([object, move]);
    return object;
  }

  /** Voûte du ciel : `color(d)`, d la direction (repère du monde). Jamais embrumée. */
  sky(color) {
    const m = nodes.basic({ side: THREE.BackSide, depthWrite: false, fog: false });
    const d = normalize(positionWorld.sub(vec3(0, 2, 0)));
    m.colorNode = color(d);
    const dome = this.add(new THREE.SphereGeometry(150, 64, 40), m, { receive: false, name: 'ciel' });
    dome.renderOrder = -10;
    dome.frustumCulled = false;
    return dome;
  }

  update({ wall, day, accent, pulse, energy }) {
    time.value = wall % 7200;
    this.u.day.value = day;
    this.u.accent.value.copy(accent);
    this.u.pulse.value = pulse;
    for (const [object, move] of this.movers) move(object, wall, energy);
  }

  dispose() {
    this.group.removeFromParent();
    const seen = new Set();
    this.group.traverse((m) => {
      m.geometry?.dispose();
      if (m.material) seen.add(m.material);
    });
    for (const m of [...seen, this.floor]) m?.dispose();
  }
}

/** Rayon de lumière dans l'air ou dans l'eau : une lame verticale, vive en haut, fondue partout. */
export function shafts(place, items, color, { speed = 0.2, gain = 0.2 } = {}) {
  const list = items.map(({ from, to, wide, phase }) => {
    const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
    const across = new THREE.Vector3().crossVectors(b.clone().sub(a), new THREE.Vector3(0, 0, 1)).normalize();
    const g = new THREE.BufferGeometry();
    const at_ = [a.clone().addScaledVector(across, -wide * 0.35), a.clone().addScaledVector(across, wide * 0.35), b.clone().addScaledVector(across, wide), b.clone().addScaledVector(across, -wide)];
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3].flatMap((i) => at_[i].toArray()), 3));
    // uv : en travers (−1..1), le long (0..1) ; phase dans la normale (les lames ne sont pas éclairées).
    const uvs = [[-1, 0], [1, 0], [1, 1], [-1, 1]];
    g.setAttribute('ray', new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3].flatMap((i) => [...uvs[i], phase]), 3));
    return g;
  });
  const g = mergeGeometries(list);
  const m = nodes.effect({}, () => {
    const r = attribute('ray', 'vec3');
    const breath = sin(time.mul(speed).add(r.z.mul(17))).mul(0.5).add(0.5).mul(sin(time.mul(speed * 0.61).add(r.z.mul(31))).mul(0.5).add(0.5));
    const soft = smoothstep(1, 0, r.x.abs()).mul(smoothstep(0, 0.08, r.y)).mul(smoothstep(1, 0.35, r.y));
    return vec3(...new THREE.Color(color).toArray()).mul(soft.mul(breath.mul(0.8).add(0.2)).mul(gain).mul(place.u.day)).toVec4(1);
  }, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const mesh = place.add(g, m, { receive: false, name: 'rayons' });
  mesh.renderOrder = 3;
  return mesh;
}

