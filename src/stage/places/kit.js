// Outils communs aux lieux (un par monde, voir core/theme.js). Un lieu se dessine dans une bande
// qui entoure la scène : x le long du fond (m), y la hauteur, z la profondeur (0 au bord de la scène,
// négatif en s'éloignant). `bend` pose cette bande derrière la machine unique (un fond droit qui
// revient sur les côtés) ou autour de l'orchestre (un arc) : chaque décor n'est écrit qu'une fois.
//
// Rien n'entre dans l'espace de jeu ni dans celui de la caméra. Ce qui bouge (algues, feuilles,
// poissons, pluie) bouge dans le shader : une horloge, et un appel de rendu par espèce.

import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { mergeGeometries } from '../../views/merge.js';
import { attribute, cameraPosition, cos, cross, exp, float, fract, instancedBufferAttribute, length, mix, mod, normalLocal, normalize, positionGeometry, positionLocal, positionWorld, renderGroup, sin, smoothstep, step, texture, transformNormalToView, uniform, varying, vec2, vec3, vec4 } from 'three/tsl';
import { GUST } from '../../core/gust.js';
import { flocksOf, worthFlocks } from '../../render/herds.js';
import { nodes } from '../../render/gpu.js';
import { grained } from '../../views/grain.js';

const uSeat = uniform(new THREE.Vector2()); // demi-longueur de l'assise (voir Place.seat)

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

export const time = uniform(0).setGroup(renderGroup); // (commune à toute la scène : voir nodes.everywhere)
const past = uniform(0).setGroup(renderGroup); // l'heure à l'image précédente : les vitesses en viennent (nodes.movedFrom)

// Ce que le lieu entend (core/stir.js), à cette image et à la précédente : dispersion, élan, houle près et loin de la scène.
const uStir = uniform(new THREE.Vector4()).setGroup(renderGroup);
const uStirred = uniform(new THREE.Vector4()).setGroup(renderGroup);
const _stir = new THREE.Vector4();
// Le coup de vent (core/gust.js), à cette image et à la précédente : où en est son front, son sens, sa force.
const uGust = uniform(new THREE.Vector3(0, 1, 0)).setGroup(renderGroup);
const uGusted = uniform(new THREE.Vector3(0, 1, 0)).setGroup(renderGroup);
/** Ce qu'il fait en `x` (m), signé. `z` : le front n'est pas droit. */
const wind = (g, x, z) => {
  const s = g.x.sub(x.add(sin(z.mul(0.45)).mul(1.6))).mul(g.y).div(GUST.speed);
  return smoothstep(0, GUST.rise, s).mul(exp(s.sub(GUST.rise).max(0).mul(-GUST.fade))).mul(g.y).mul(g.z);
};
const _tint = new THREE.Color();
const _blow = new THREE.Vector3();

/** Balancement (courant, vent) : le pied tient, le bout suit. `limp` par sommet, ou la hauteur `tall` de la pièce instanciée ; `stir` (m) : ce que la musique le repousse, loin de la scène. */
export function sway(material, { reach = 0.4, speed = 0.8, tall = 0, wave = 0.35, stir = 0 } = {}) {
  const w = tall ? positionGeometry.y.div(tall).clamp(0, 1) : attribute('limp', 'float');
  const p = positionLocal;
  const phase = p.x.mul(wave).add(p.z.mul(wave * 1.3)).sub(p.y.mul(tall ? 0.35 : 0.25));
  const bent = reach * 2.2; // (m) sous un coup de vent
  const push = (clock, heard, gust) => {
    const a = clock.mul(speed).add(phase);
    const blown = wind(gust, p.x, p.z);
    let by = vec3(sin(a).add(sin(a.mul(2.3).add(1)).mul(0.3)), 0, cos(a.mul(0.83)).mul(0.6)).mul(reach);
    // (Il couche, et il fait trembler : les feuilles battent tant qu'il passe.)
    by = by.add(vec3(blown, blown.abs().mul(-0.18), sin(clock.mul(7).add(phase.mul(9))).mul(blown).mul(0.16)).mul(bent));
    if (stir) {
      const far = length(p.xz);
      by = by.add(vec3(p.x, 0, p.z).div(far.max(1)).mul(mix(heard.z, heard.w, smoothstep(6, 28, far))).mul(stir));
    }
    return by.mul(w.mul(w));
  };
  material.positionNode = p.add(push(time, uStir, uGust));
  material.userData.swing = reach * 1.5 + stir + bent; // (m) au plus : le tri hors champ en tient compte
  // (Ici `p` est déjà la position poussée : on lui retire ce qu'elle a bougé.)
  return nodes.movedFrom(material, p.sub(push(time, uStir, uGust).sub(push(past, uStirred, uGusted))));
}

/**
 * Vol ou banc : chaque individu tourne autour d'un centre (ellipse, houle verticale), la tête en avant.
 * items : [{ center: [x, y, z], radius: [rx, ry, rz], speed (rad/s), phase, scale }] ; le modèle regarde vers +z.
 * `flap` : battement d'ailes (rad, autour de l'axe du corps) ; `wriggle` : nage (m, au bout de la queue).
 * `flee` (m) : au sursaut de la musique, chacun file de son côté (plutôt vers le haut), puis revient ;
 * `deep` : part de cette fuite vers le fond (négative : vers l'objectif, pour qui nage devant la scène).
 */
export function flock(geometry, material, items, { flap = 0, beat = 9, wriggle = 0, glide = 0, flee = 0, deep = 1 } = {}) {
  const data = (n, f) => instancedBufferAttribute(new THREE.InstancedBufferAttribute(new Float32Array(items.flatMap(f)), n));
  const c = data(3, (o) => o.center);
  const r = data(3, (o) => o.radius);
  const k = data(3, (o) => [o.speed, o.phase, o.scale]);
  // Chacun son côté et son audace : le banc éclate en étoile au lieu de se déplacer d'un bloc. (Tirés de sa phase et de sa
  // taille : une donnée de plus par poisson dépasserait les huit tampons permis, et rien ne serait dessiné.)
  const lot = (n) => fract(sin(k.y.mul(127.1).add(k.z.mul(311.7)).add(n)).mul(4375.85));
  const away = flee && vec3(lot(1).mul(2).sub(1), lot(2).mul(1.25).sub(0.35), lot(3).mul(-0.8).sub(0.1)).normalize().mul(lot(4).mul(0.65).add(0.35)).mul(vec3(1, 1, deep)).mul(flee).toVar();
  const pose = (clock, heard, gust) => {
    const a = k.y.add(clock.mul(k.x));
    let at_ = vec3(cos(a).mul(r.x), sin(a.mul(2).add(k.y.mul(3))).mul(r.y), sin(a).mul(r.z)).add(c);
    if (flee) at_ = at_.add(away.mul(heard.x));
    // Le vent les déporte, l'un après l'autre.
    const blown = wind(gust, at_.x, at_.z);
    at_ = at_.add(vec3(blown.mul(1.5), blown.abs().mul(0.4), 0));
    let way = normalize(vec3(sin(a).mul(r.x).negate(), cos(a.mul(2).add(k.y.mul(3))).mul(r.y).mul(1.2), cos(a).mul(r.z)).mul(k.x.sign()));
    if (flee) way = normalize(way.add(normalize(away).mul(heard.y.mul(2.5))));
    const side = normalize(cross(vec3(0, 1, 0), way));
    const up = cross(way, side);
    let p = positionGeometry;
    let n = normalLocal;
    if (wriggle) {
      const tail = smoothstep(0.3, -1, p.z);
      p = p.add(vec3(sin(clock.mul(beat).add(k.y.mul(40)).add(p.z.mul(3))).mul(tail).mul(flee ? heard.y.mul(1.2).add(1).mul(wriggle) : wriggle), 0, 0));
    }
    if (flap) {
      // Ailes : chaque sommet tourne autour de l'axe du corps, d'autant qu'il en est loin ; des battements, puis un vol plané.
      const rest = glide ? smoothstep(-0.2, 0.5, sin(clock.mul(0.7).add(k.y.mul(9)))) : float(1);
      const w = sin(clock.mul(beat).add(k.y.mul(40))).mul(flap).mul(rest).add(glide);
      const s = p.x.sign();
      const u = p.x.abs();
      p = vec3(s.mul(u.mul(cos(w))), p.y.add(u.mul(sin(w))), p.z);
      n = vec3(n.x.mul(cos(w)).sub(n.y.mul(sin(w)).mul(s)), n.y.mul(cos(w)).add(n.x.mul(sin(w)).mul(s)), n.z);
    }
    const turn = (v) => side.mul(v.x).add(up.mul(v.y)).add(way.mul(v.z));
    return { position: turn(p.mul(k.z)).add(at_), normal: turn(n) };
  };
  const now = pose(time, uStir, uGust);
  material.positionNode = now.position;
  if (material.isMeshStandardMaterial) material.normalNode = transformNormalToView(varying(now.normal));
  nodes.movedFrom(material, pose(past, uStirred, uGusted).position);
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
export function shower(geometry, material, items, { low = 0, high = 20, speed = 1, spin = 0, drift = 0, vary = 0.5, blown = 1.6 } = {}) {
  const data = (f) => instancedBufferAttribute(new THREE.InstancedBufferAttribute(new Float32Array(items.flatMap(f)), 4));
  const d = dice(items.length + 5);
  const s = data((o) => [o.x, o.z, o.size, d.next()]);
  const h = s.w;
  const v = float(speed).mul(h.mul(vary * 2).add(1 - vary));
  const y0 = mod(h.mul(977).add(time.mul(v)), high - low).add(low);
  const place = (clock, gust) => {
    const y = y0.add(clock.sub(time).mul(v));
    const t = clock.mul(h.add(0.5)).add(h.mul(60));
    let p = positionGeometry.mul(s.z);
    if (spin) {
      const [a, b] = [t.mul(spin), t.mul(spin * 0.37).add(h.mul(20))];
      p = vec3(p.x.mul(cos(b)).sub(p.z.mul(sin(b))), p.y, p.x.mul(sin(b)).add(p.z.mul(cos(b))));
      p = vec3(p.x, p.y.mul(cos(a)).sub(p.z.mul(sin(a))), p.y.mul(sin(a)).add(p.z.mul(cos(a))));
    }
    // Ni apparition ni disparition brusque : il grandit en entrant, rapetisse en sortant.
    p = p.mul(smoothstep(low, low + 0.8, y).mul(smoothstep(high, high - 1.5, y)));
    const by = wind(gust, s.x, s.y).mul(blown).mul(h.add(0.5));
    return p.add(vec3(s.x.add(sin(t).mul(drift)).add(by), y, s.y.add(cos(t.mul(0.7)).mul(drift))));
  };
  material.positionNode = place(time, uGust);
  material.userData.lot = varying(h); // (0..1, propre à chacun)
  nodes.movedFrom(material, place(past, uGusted));
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const one = new THREE.Matrix4();
  for (let i = 0; i < items.length; i++) mesh.setMatrixAt(i, one);
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Ce qui flotte dans l'air ou dans l'eau, autour de l'objectif : `n` grains dans une boîte de côté `box` (m) qui suit la caméra ;
 * chacun garde sa place dans le monde et, sorti d'un côté, revient de l'autre, où il est trop petit pour qu'on le voie.
 * `stir` (m) : ce que la musique le repousse, loin de la scène.
 */
export function suspended(geometry, material, n, { box = 7, size = [0.003, 0.01], fall = 0.03, drift = 0.1, stir = 0 } = {}) {
  const d = dice(n + 17);
  const s = instancedBufferAttribute(new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: n }, () => [d.next(), d.next(), d.next(), size[0] + (size[1] - size[0]) * d.next() ** 2.5]).flat()), 4));
  const wander = (clock, gust) => {
    const t = clock.mul(s.x.mul(0.6).add(0.4)).add(s.y.mul(50));
    const by = wind(gust, cameraPosition.x, s.z.mul(9)).mul(s.y.add(0.5)).mul(0.7);
    return vec3(sin(t.mul(0.5)).mul(drift).add(by), clock.mul(-fall).mul(s.z.add(0.5)), cos(t.mul(0.37)).mul(drift));
  };
  const home = s.xyz.mul(box).add(wander(time, uGust));
  const off = mod(home.sub(cameraPosition).add(box / 2), box).sub(box / 2);
  const edge = smoothstep(box / 2, box * 0.36, length(off)).mul(smoothstep(1.6, 3.2, length(off)));
  const p = positionGeometry.mul(s.w.mul(edge)).add(off).add(cameraPosition);
  // (Chacun s'écarte un peu à sa façon : la nappe ne glisse pas d'un bloc.)
  const swept = stir ? normalize(vec3(p.x, 4, p.z)).mul(s.x.add(0.5)).mul(stir) : null;
  material.userData.lot = varying(s.x); // (0..1, propre à chacun)
  material.positionNode = swept ? p.add(swept.mul(uStir.z)) : p;
  const before = p.sub(wander(time, uGust).sub(wander(past, uGusted)));
  nodes.movedFrom(material, swept ? before.add(swept.mul(uStirred.z)) : before);
  const mesh = new THREE.InstancedMesh(geometry, material, n);
  const one = new THREE.Matrix4();
  for (let i = 0; i < n; i++) mesh.setMatrixAt(i, one);
  mesh.frustumCulled = false;
  return mesh;
}

// ---- Lieu ------------------------------------------------------------------------------------

const BACK = 6.6; // fond de la machine unique (m) ; ses côtés, l'arrondi des coins
const SIDE = 32;
const CORNER = 10;
const ARC = (CORNER * Math.PI) / 2;

/** Ce que le lieu lit à chaque image. Un seul pour tous : les matières partagées (nodes.recipe) gardent celui de leur première visite. */
const NOW = { day: uniform(new THREE.Color(1, 1, 1)), night: uniform(0), lit: uniform(1), rain: uniform(1), accent: uniform(new THREE.Color(1, 1, 1)), pulse: uniform(0), beat: uniform(0), sun: uniform(new THREE.Vector3(0, 1, 0)) };

export class Place {
  constructor(name) {
    this.group = new THREE.Group();
    this.group.name = name;
    this.u = NOW;
    this.movers = [];
  }

  /**
   * @param o { feet : emprises [x0, x1, z0, z1] de ce qui touche le sol (machine unique) ; film, half, crest, ceiling, wallR, stageR, sun } : présentation, demi-largeur et sommet de ce
   *   qui joue, plafond de la caméra, rayon du fond (orchestre), direction de la lumière principale
   */
  layout(o) {
    this.u.sun.value.copy(o.sun);
    const key = [o.film, o.half, o.crest, o.ceiling, o.wallR, o.stageR, o.rose, ...(o.feet ?? []).flat().map((v) => v.toFixed(2))].join();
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
    if (o.film) this.seat(o.half);
  }

  /** L'ombre d'assise de la machine : le ciel qu'elle cache au sol, sous elle et tout contre. */
  seat(half) {
    const [w, z0, z1, soft] = [half + 0.3, -2.6, 3.3, 1.7];
    const m = nodes.basic({ color: 0x000000, transparent: true, depthWrite: false });
    m.opacityNode = nodes.recipe('place:seat', () => {
      const p = positionWorld.xz;
      const out = vec2(p.x.abs().sub(uSeat.x), p.y.sub((z0 + z1) / 2).abs().sub((z1 - z0) / 2)).max(0);
      const q = float(1).sub(length(out).div(soft)).clamp(0, 1);
      return q.mul(q).mul(0.62);
    });
    uSeat.value.set(w, 0);
    const g = new THREE.PlaneGeometry(2 * (w + soft), z1 - z0 + 2 * soft).rotateX(-Math.PI / 2).translate(0, 0.008, (z0 + z1) / 2);
    this.add(g, m, { receive: false, name: 'assise' }).renderOrder = -1;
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

  /**
   * L'avant-plan de la machine unique : ce qui traîne sur le sol entre elle et la caméra. `low` : semis ras,
   * partout ; `mid` : petites choses au pied de la machine, de part et d'autre, dans le champ des plans larges ;
   * sinon, sur les côtés seulement, où ni un plan serré ni la bille suivie ne passent.
   */
  near(d, n, { low = false, mid = false, scale = [0.8, 1.2], y = 0, sink = 0 } = {}) {
    return Array.from({ length: n }, () => {
      const x = low ? d.range(-20, 20) : mid ? d.sign() * d.range(5, 12) : d.sign() * (14.5 + 7 * d.next() ** 0.8);
      const z = low ? 5.5 + 14 * d.next() ** 1.7 : mid ? d.range(5.8, 10) : d.range(9.5, 15);
      const s = d.range(...scale);
      return at(x, y - sink * s, z, { yaw: d.range(0, 6.28), scale: s });
    });
  }

  /**
   * Ce que le vent a poussé contre la machine : n poses au pied de ce qui touche le sol, serrées contre lui et de plus
   * en plus rares en s'éloignant. `reach` : rayon de l'objet à l'échelle 1 ; il ne touche jamais la charpente.
   */
  banked(d, n, { reach, far = 0.5, scale = [0.5, 1], y = 0, tilt = 0 }) {
    const feet = this.o.feet ?? [];
    const sides = feet.flatMap(([x0, x1, z0, z1]) => [[x0, z1, x1, z1, 0, 1], [x0, z0, x1, z0, 0, -1], [x0, z0, x0, z1, -1, 0], [x1, z0, x1, z1, 1, 0]]);
    if (!sides.length) return [];
    // (Un pied court retient aussi des feuilles : sa part ne descend pas sous celle de 40 cm. De face, on en voit plus.)
    const weight = sides.map(([ax, az, bx, bz, , nz]) => Math.max(0.4, Math.hypot(bx - ax, bz - az)) * (nz > 0 ? 2.4 : nz < 0 ? 0.5 : 1));
    const total = weight.reduce((a, b) => a + b, 0);
    const out = [];
    for (let tries = 0; out.length < n && tries < n * 8; tries++) {
      let w = d.next() * total;
      const [ax, az, bx, bz, nx, nz] = sides[Math.max(0, weight.findIndex((q) => (w -= q) <= 0))];
      const s = d.range(...scale);
      const r = reach * s;
      const t = d.range(-0.05, 1.05);
      const [x, z] = [ax + (bx - ax) * t, az + (bz - az) * t];
      // Des congères, pas un ourlet : le vent laisse des creux.
      if (noise(x * 0.9 + 7, 0, z * 0.9) < d.range(0.25, 0.65)) continue;
      const off = r + 0.012 + far * d.next() ** 3;
      const [px, pz] = [x + nx * off, z + nz * off];
      if (feet.some(([x0, x1, z0, z1]) => px > x0 - r && px < x1 + r && pz > z0 - r && pz < z1 + r)) continue;
      out.push(at(px, y, pz, { yaw: d.range(0, 6.28), pitch: d.range(-tilt, tilt), roll: d.range(-tilt, tilt), scale: s }));
    }
    return out;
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
  many(geometry, material, matrices, { tints = null, cast = false, name } = {}) {
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    const colors = tints && matrices.map((_, i) => new THREE.Color(tints(i)));
    // Rangés par bouquets : chaque caméra ne dessine que les siens (render/herds.js).
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const { order, flocks } = flocksOf(matrices, geometry.boundingSphere, material.userData.swing ?? 0.02);
    order.forEach((from, i) => {
      mesh.setMatrixAt(i, matrices[from]);
      if (colors) mesh.setColorAt(i, colors[from]);
    });
    if (worthFlocks(matrices.length)) mesh.userData.flocks = flocks;
    mesh.frustumCulled = false;
    return this.add(mesh, material, { cast, name });
  }

  /** Pièce qui bouge d'un bloc : `move(objet, t, intensité, écoute, heure)` à chaque image (core/stir.js, core/hours.js). */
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

  /** `day` : clarté du lieu ; `hours` : l'heure qu'il y est (core/hours.js), qui teinte le jour, allume et éteint. */
  update({ wall, day, accent, pulse, energy, stir, hours }) {
    const now = wall % 7200;
    // (Un saut d'horloge n'est pas un mouvement.)
    past.value = Math.abs(now - time.value) < 0.1 ? time.value : now;
    time.value = now;
    _stir.set(stir?.flee ?? 0, stir?.dash ?? 0, stir?.near ?? 0, stir?.far ?? 0);
    // (Un saut dans le morceau non plus.)
    uStirred.value.copy(Math.abs(_stir.x - uStir.value.x) + Math.abs(_stir.z - uStir.value.z) < 0.5 ? uStir.value : _stir);
    uStir.value.copy(_stir);
    const g = stir?.gust;
    _blow.set(g?.x ?? 0, g?.way ?? 1, g?.force ?? 0);
    uGusted.value.copy(Math.abs(_blow.x - uGust.value.x) < 1 && _blow.z === uGust.value.z ? uGust.value : _blow);
    uGust.value.copy(_blow);
    this.u.beat.value = stir?.beat ?? 0;
    this.u.day.value.setScalar(day);
    if (hours) this.u.day.value.multiply(_tint.setRGB(...hours.sky));
    this.u.night.value = hours?.night ?? 0;
    this.u.lit.value = hours?.lit ?? 1;
    this.u.rain.value = hours?.rain ?? 1;
    this.u.accent.value.copy(accent);
    this.u.pulse.value = pulse;
    for (const [object, move] of this.movers) move(object, wall, energy, stir, hours);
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
  // (En uniformes : écrites en dur, la couleur du premier monde visité restait au suivant, programme en cache.)
  const hue = uniform(new THREE.Color(color).multiplyScalar(gain));
  const pace = uniform(speed);
  const m = nodes.effect({}, () => {
    const r = attribute('ray', 'vec3');
    const breath = sin(time.mul(pace).add(r.z.mul(17))).mul(0.5).add(0.5).mul(sin(time.mul(pace.mul(0.61)).add(r.z.mul(31))).mul(0.5).add(0.5));
    const soft = smoothstep(1, 0, r.x.abs()).mul(smoothstep(0, 0.08, r.y)).mul(smoothstep(1, 0.35, r.y));
    return hue.mul(soft.mul(breath.mul(0.8).add(0.2)).mul(place.u.day)).toVec4(1);
  }, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const mesh = place.add(g, m, { receive: false, name: 'rayons' });
  mesh.renderOrder = 3;
  return mesh;
}


/**
 * Vapeur qui sort du sol, en colonnes : elle monte en s'ouvrant, s'effiloche, et se couche quand le vent passe.
 * items : [{ at: [x, y, z], high (m), hue }]. Chacune est une carte tournée vers la caméra autour de sa verticale.
 */
export function plumes(place, items, map) {
  const data = (n, f) => instancedBufferAttribute(new THREE.InstancedBufferAttribute(new Float32Array(items.flatMap(f)), n));
  const foot = data(4, (o) => [...o.at, o.high]);
  const hue = varying(data(3, (o) => new THREE.Color(o.hue).toArray()));
  const id = varying(foot.x.mul(0.37).add(foot.z.mul(0.11)));
  const q = varying(positionGeometry.xy); // en travers (−1..1), en hauteur (0..1)
  const t = time.add(id.mul(31));
  // Deux dessins qui montent, le plus fin plus vite ; le bord n'a pas de ligne.
  const broad = texture(map, vec2(q.x.mul(0.17).add(id), q.y.mul(0.34).sub(t.mul(0.052)))).a;
  const fine = texture(map, vec2(q.x.mul(0.41).sub(id), q.y.mul(0.8).sub(t.mul(0.115)))).a;
  const torn = broad.mul(0.62).add(fine.mul(0.38)).sub(0.5);
  const wide = q.y.pow(0.7).mul(0.66).add(0.16);
  const body = smoothstep(0, 1.1, float(1).sub(q.x.abs().div(wide)).mul(0.9).add(torn.mul(3.4)));
  const alpha = body.mul(smoothstep(0, 0.05, q.y)).mul(q.y.oneMinus().max(0).pow(1.25)).mul(smoothstep(1, 0.6, q.x.abs())).mul(0.34);
  const m = nodes.effect({}, () => vec4(0), { transparent: true, depthWrite: false, side: THREE.DoubleSide });
  m.outputNode = vec4(mix(vec3(0.55, 0.55, 0.62), hue, 0.6).mul(torn.mul(1.8).add(0.85)).mul(q.y.mul(-0.55).add(1)).mul(place.u.day), alpha);
  const stand = (gust) => {
    const to = cameraPosition.sub(foot.xyz);
    const right = normalize(vec3(to.z, 0, to.x.negate()));
    const y = positionGeometry.y;
    const lean = wind(gust, foot.x, foot.z).mul(1.7).add(sin(time.mul(0.31).add(foot.x)).mul(0.12)).mul(y.pow(1.6)).mul(foot.w.mul(0.4));
    return foot.xyz.add(right.mul(positionGeometry.x.mul(foot.w.mul(0.42)))).add(vec3(lean, y.mul(foot.w).sub(lean.abs().mul(0.3)), 0));
  };
  m.positionNode = stand(uGust);
  nodes.movedFrom(m, stand(uGusted));
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 1, 6, 12).translate(0, 0.5, 0), m, items.length);
  const one = new THREE.Matrix4();
  for (let i = 0; i < items.length; i++) mesh.setMatrixAt(i, one);
  mesh.frustumCulled = false;
  place.add(mesh, null, { receive: false, name: 'vapeur' });
  mesh.renderOrder = 4;
  return mesh;
}

/**
 * Ce que le vent emporte (feuilles, papiers) : `n` pièces qui passent avec lui, d'un bord à l'autre, en tournoyant. Entre deux
 * coups de vent, il n'y a rien. Les unes volent dans le couloir libre entre la scène et le décor, les autres filent au ras du sol, devant :
 * jamais rien devant ce qui joue.
 */
export function carried(place, geometry, material, n, { size = [0.1, 0.2], low = 0.4, high = 6, lag = 13, name = 'emportées', tints = null } = {}) {
  const { film, wallR, stageR } = place.o;
  const d = dice(n + 71);
  const s = instancedBufferAttribute(new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: n }, () => [d.next(), d.next(), d.next(), d.range(...size)]).flat()), 4));
  const ahead = film ? [(place.o.front ?? 3.3) + 1.6, (place.o.front ?? 3.3) + 6] : [stageR + 0.7, stageR + 4];
  const [near, far] = film ? [3.7, BACK - 0.5] : [stageR + 0.7, wallR - 0.5];
  const fly = (gust, clock) => {
    // Chacune a son retard, et le vent la lâche et la reprend.
    const x = gust.x.sub(gust.y.mul(s.x.mul(s.x).mul(lag).add(sin(clock.mul(1.7).add(s.y.mul(40))).mul(0.7))));
    const before = step(0.5, fract(s.y.mul(13.7))); // devant
    const lane = mix(mix(float(near), float(far), s.z), mix(float(ahead[0]), float(ahead[1]), s.z), before);
    const hop = sin(clock.mul(s.x.add(0.8)).mul(3.1).add(s.z.mul(30))).abs();
    const y = mix(mix(float(low), float(high), s.y.mul(s.y)).add(sin(clock.mul(s.x.add(1.1)).mul(2).add(s.z.mul(30))).mul(0.45)).max(low * 0.6), hop.mul(s.x.mul(0.5).add(0.12)).add(s.w.mul(0.45)), before);
    const a = clock.mul(s.y.add(0.6).mul(5)).add(s.x.mul(60));
    const b = clock.mul(s.z.add(0.4).mul(3.1)).add(s.y.mul(60));
    let p = positionGeometry.mul(s.w);
    p = vec3(p.x, p.y.mul(cos(a)).sub(p.z.mul(sin(a))), p.y.mul(sin(a)).add(p.z.mul(cos(a))));
    p = vec3(p.x.mul(cos(b)).add(p.z.mul(sin(b))), p.y, p.z.mul(cos(b)).sub(p.x.mul(sin(b))));
    const way = x.div(wallR || 1);
    const side = before.mul(2).sub(1);
    const home = film ? vec3(x, y, lane.mul(side)) : vec3(sin(way).mul(lane), y, cos(way).mul(lane).mul(side));
    // (Tout contre l'objectif, rien : une feuille y boucherait l'image.)
    return p.mul(smoothstep(0, 0.05, gust.z)).mul(smoothstep(1.4, 3, length(home.sub(cameraPosition)))).add(home);
  };
  material.positionNode = fly(uGust, time);
  nodes.movedFrom(material, fly(uGusted, past));
  const mesh = new THREE.InstancedMesh(geometry, material, n);
  const one = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    mesh.setMatrixAt(i, one);
    if (tints) mesh.setColorAt(i, new THREE.Color(tints(d)));
  }
  mesh.frustumCulled = false;
  place.move(mesh, (o, t, energy, stir) => (o.visible = (stir?.gust?.force ?? 0) > 0));
  return place.add(mesh, null, { cast: false, name });
}
