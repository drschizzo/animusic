// Lutherie : pièces des cadres d'instruments à cordes (harpes, lyres, éventails).
//
// Une console de harpe n'est pas un tube : c'est une lame haute et mince, moulurée, qui finit en
// volute. Tout se fait ici d'un tracé plan (x, y) que l'on habille d'une section : la lame, ses
// filets dorés et ses volutes suivent le même tracé.

import { shaft as styledShaft } from './style.js';
import * as THREE from 'three';
import { lathe, roundedBox } from './parts.js';
import { softTorus } from './machineKit.js';

/** Section de lame [z, v] (demi-dimensions 1) : chant du bas, panneau en creux, corniche. */
const HALF = [[0.5, -1], [0.78, -0.88], [0.78, -0.62], [0.6, -0.5], [0.6, 0.38], [0.84, 0.5], [1, 0.72], [1, 0.92], [0.9, 1]];
const BLADE = [...HALF, ...HALF.map(([z, v]) => [-z, v]).reverse()];
/** Demi-épaisseur (z) et demi-hauteur (dans le plan) d'une lame, en mètres. */
export const BLADE_Z = 0.03;
export const BLADE_V = 0.056;

const cut = (points) => points.filter((p, i) => !i || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 1e-4);

/** Tangentes et normales (à gauche de la marche) d'un tracé plan. */
function frames(path) {
  return path.map((p, i) => {
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(path.length - 1, i + 1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { p, n: [-(b[1] - a[1]) / l, (b[0] - a[0]) / l], k: p[2] ?? 1 };
  });
}

/**
 * Lame le long d'un tracé [x, y, k] (k : grosseur locale, 1 par défaut). Arêtes franches d'une
 * moulure à l'autre, lisses le long du tracé ; les deux bouts sont fermés.
 */
export function bladeGeometry(path, { z = BLADE_Z, v = BLADE_V } = {}) {
  const F = frames(cut(path));
  const pos = [];
  const nor = [];
  const at = (f, [sz, sv]) => [f.p[0] + f.n[0] * sv * v * f.k, f.p[1] + f.n[1] * sv * v * f.k, sz * z * Math.sqrt(f.k)];
  const N = (f, [nz, nv]) => [f.n[0] * nv, f.n[1] * nv, nz];
  for (let j = 0; j < BLADE.length; j++) {
    const a = BLADE[j];
    const b = BLADE[(j + 1) % BLADE.length];
    const dz = (b[0] - a[0]) * z;
    const dv = (b[1] - a[1]) * v;
    const l = Math.hypot(dz, dv);
    const n = [dv / l, -dz / l];
    for (let i = 0; i < F.length - 1; i++) {
      const [f, g] = [F[i], F[i + 1]];
      const [A, B, C, D] = [at(f, a), at(f, b), at(g, a), at(g, b)];
      // Marche vers +x, section parcourue de bas en haut côté +z : A, C, B tourne vers l'extérieur.
      pos.push(...A, ...C, ...B, ...B, ...C, ...D);
      const [nf, ng] = [N(f, n), N(g, n)];
      nor.push(...nf, ...ng, ...nf, ...nf, ...ng, ...ng);
    }
  }
  for (const [f, s] of [[F[0], -1], [F[F.length - 1], 1]]) {
    const t = [f.n[1] * s, -f.n[0] * s, 0];
    const c = at(f, [0, 0]);
    for (let j = 0; j < BLADE.length; j++) {
      const A = at(f, BLADE[j]);
      const B = at(f, BLADE[(j + 1) % BLADE.length]);
      pos.push(...c, ...(s > 0 ? A : B), ...(s > 0 ? B : A));
      nor.push(...t, ...t, ...t);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(pos.flatMap((_, i) => (i % 3 ? [] : [pos[i] + pos[i + 2], pos[i + 1]])), 2));
  return g;
}

/** Tracé [x, y] décalé de `sv` demi-hauteurs, à la profondeur `sz` demi-épaisseurs. */
const offset = (path, sz, sv) => frames(cut(path)).map((f) => new THREE.Vector3(f.p[0] + f.n[0] * sv * BLADE_V * f.k, f.p[1] + f.n[1] * sv * BLADE_V * f.k, sz * BLADE_Z * Math.sqrt(f.k)));

/**
 * Volute au bout d'un tracé : la lame arrive en `p` dans la direction `d` (unitaire) et
 * s'enroule du côté `turn` (+1 : à gauche de la marche), de `R` jusqu'à l'œil.
 */
export function volute(p, d, turn, R = 0.075, { turns = 1.55, thin = 0.42 } = {}) {
  const a0 = turn > 0 ? Math.atan2(-d[0], d[1]) : Math.atan2(d[0], -d[1]);
  const eye = [p[0] - R * Math.cos(a0), p[1] - R * Math.sin(a0)];
  const n = 44;
  const points = [];
  for (let i = 1; i <= n; i++) {
    const s = i / n;
    const r = R * (1 - 0.74 * s ** 0.85);
    const a = a0 + turn * 2 * Math.PI * turns * s;
    const k = 1 + (thin - 1) * Math.min(1, s * 3.2);
    points.push([eye[0] + r * Math.cos(a), eye[1] + r * Math.sin(a), k * (1 - 0.35 * s)]);
  }
  return { points, eye };
}

const mesh = (geo, material) => {
  const m = new THREE.Mesh(geo, material);
  m.castShadow = m.receiveShadow = true;
  return m;
};

/** Œil de volute : un bouton doré, bombé, qui traverse la lame. */
function eyeBoss([x, y], gold, r = 0.021) {
  const boss = lathe([[0.001, -0.036], [r * 0.7, -0.033], [r, -0.024], [r, 0.024], [r * 0.7, 0.033], [0.001, 0.036]], 20, gold);
  boss.rotation.x = Math.PI / 2;
  boss.position.set(x, y, 0);
  return boss;
}

/**
 * Lame finie : bois, filet doré à la naissance du panneau (devant) et baguette dorée sur le chant.
 * `path` [x, y, k] ; `from`, `to` : volutes aux bouts (rayon, côté), ou rien.
 */
export function blade(path, { wood, gold, from, to, bead = true }) {
  const dirAt = (a, b) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  const main = cut(path);
  const parts = [];
  let full = main;
  if (to) {
    const v = volute(main.at(-1), dirAt(main.at(-2), main.at(-1)), to.turn, to.R);
    full = [...full, ...v.points];
    parts.push(eyeBoss(v.eye, gold));
  }
  if (from) {
    const v = volute(main[0], dirAt(main[1], main[0]), from.turn, from.R);
    full = [...v.points.reverse(), ...full];
    parts.push(eyeBoss(v.eye, gold));
  }
  parts.push(mesh(bladeGeometry(full), wood));
  const line = (sz, sv, r) => {
    const pts = offset(main, sz, sv);
    return mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(8, Math.min(160, pts.length * 2)), r, 8), gold);
  };
  if (bead) parts.push(line(0.72, -0.56, 0.0055), line(0.76, 0.44, 0.0055), line(0, 1.02, 0.009));
  return parts;
}

/** Fût cannelé, légèrement galbé, de y0 à y1. */
function flutedShaft(r, y0, y1, flutes = 12) {
  const seg = flutes * 6;
  const rows = 10;
  const pos = [];
  const idx = [];
  const uv = [];
  for (let j = 0; j <= rows; j++) {
    const u = j / rows;
    const swell = 1 - 0.16 * u + 0.05 * Math.sin(Math.PI * u); // entasis
    for (let k = 0; k <= seg; k++) {
      const a = (2 * Math.PI * k) / seg;
      const R = r * swell * (1 - 0.15 * Math.abs(Math.sin((flutes * a) / 2)) ** 1.5);
      pos.push(R * Math.sin(a), y0 + (y1 - y0) * u, R * Math.cos(a));
      uv.push((r * a) * 1.2, y0 + (y1 - y0) * u);
    }
  }
  for (let j = 0; j < rows; j++)
    for (let k = 0; k < seg; k++) {
      const a = j * (seg + 1) + k;
      idx.push(a, a + 1, a + seg + 1, a + 1, a + seg + 2, a + seg + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g.toNonIndexed();
}

/**
 * Colonne de harpe posée sur le socle : dé de bois, base moulurée dorée, fût cannelé, bague à
 * `ringY` (où le chevalet la rejoint) et chapiteau doré sous la console, dont l'axe est à `top`.
 */
export function harpColumn(x, bottom, top, { wood, gold, r = 0.05, ringY }) {
  const g = [];
  const cap = top - BLADE_V; // dessous de la console
  const die = roundedBox(r * 4, 0.05, r * 4, 0.012, wood);
  die.position.set(x, bottom + 0.025, 0);
  const foot = lathe([[0.001, 0], [r * 1.85, 0], [r * 1.95, 0.014], [r * 1.85, 0.03], [r * 1.35, 0.042], [r * 1.3, 0.056], [r * 1.55, 0.07], [r * 1.5, 0.086], [r * 1.05, 0.1], [0.001, 0.1]], 32, gold);
  foot.position.set(x, bottom + 0.05, 0);
  const shaft = mesh(styledShaft(r, bottom + 0.14, cap - 0.11) ?? flutedShaft(r, bottom + 0.14, cap - 0.11), wood);
  shaft.position.x = x;
  const q = r * 0.84;
  const capital = lathe([[0.001, 0], [q * 1.12, 0], [q * 1.3, 0.012], [q * 1.12, 0.026], [q * 1.02, 0.036], [q * 1.12, 0.066], [q * 1.5, 0.096], [q * 1.72, 0.106], [q * 1.72, 0.12], [0.001, 0.12]], 32, gold);
  capital.position.set(x, cap - 0.12, 0);
  g.push(die, foot, shaft, capital);
  if (ringY !== undefined)
    for (const dy of [-0.06, 0.06]) {
      const ring = mesh(softTorus(r * 1.02, 0.009, 8, 28), gold);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(x, ringY + dy, 0);
      g.push(ring);
    }
  return g;
}

/** Tracé avec grosseur : plus fort vers les bouts `ends` (part ajoutée à gauche, à droite). */
export function swell(path, ends = [0.25, 0.1]) {
  const [a, b] = [path[0][0], path.at(-1)[0]];
  return path.map(([x, y]) => {
    const u = (x - a) / (b - a || 1);
    return [x, y, 1 + ends[0] * (1 - u) ** 3 + ends[1] * u ** 3];
  });
}

/** Échantillonne une courbe lisse par des points [x, y] (et, au plus, la grosseur k). */
export function curve(points, n = 40) {
  const c = new THREE.CatmullRomCurve3(points.map(([x, y, k = 1]) => new THREE.Vector3(x, y, k)), false, 'centripetal');
  return c.getSpacedPoints(n).map((p) => [p.x, p.y, p.z]);
}

/**
 * Enroule des pièces planes autour de l'axe y : x devient l'abscisse sur un cylindre de rayon R,
 * z l'écart au rayon. Une lame droite devient ainsi l'hélice qui tient les cordes d'une cage.
 */
export function wrap(parts, R) {
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (const m of parts) {
    m.updateMatrix();
    const geo = m.geometry.clone().applyMatrix4(m.matrix);
    const { position, normal } = geo.attributes;
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      const a = p.x / R;
      position.setXYZ(i, Math.sin(a) * (R + p.z), p.y, Math.cos(a) * (R + p.z));
      n.fromBufferAttribute(normal, i).applyAxisAngle(up, a);
      normal.setXYZ(i, n.x, n.y, n.z);
    }
    m.geometry = geo;
    m.position.set(0, 0, 0);
    m.rotation.set(0, 0, 0);
  }
  return parts;
}
