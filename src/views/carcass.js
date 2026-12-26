// Charpente forte (à l'essai) : un second bâti, massif, derrière les rouages. Il ne porte aucune voie et ne
// change rien au tracé des billes ; vu de loin, il donne à la machine la masse que ses montants fins n'ont pas.
// Chaque monde a la sienne : poutres ferrées, étraves, bristol ajouré, profilés d'acier, piliers appareillés.
//
// Éteinte par défaut. `?charpente=forte` dans l'adresse (CHARPENTE=forte pour tools/collide.mjs) l'allume.

import * as THREE from 'three';
import { theme } from '../core/theme.js';
import { rbox, cylinder, toZ } from './machineKit.js';

const asked = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('charpente') : globalThis.process?.env?.CHARPENTE;
export const STOUT = asked === 'forte';

const SPAN = 1.7; // écart minimal de deux poteaux
const [BACK, FRONT] = [-1.12, -0.74]; // du plan des montants : derrière la denture des roues

/** Hasard stable d'une pièce. */
const jitter = (x, k) => {
  const v = Math.sin(x * 127.1 + k * 311.7) * 43758.5453;
  return v - Math.floor(v) - 0.5;
};

/** Boîte dont le haut est réduit (`top`) et déporté (`lean`), pour les fûts et les étraves. */
function tapered(w, h, d, top, lean = 0, steps = 1) {
  const geo = new THREE.BoxGeometry(w, h, d, 1, steps, 1);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = p.getY(i) / h + 0.5;
    const k = 1 + (top - 1) * u;
    p.setXYZ(i, p.getX(i) * k + lean * u * u, p.getY(i), p.getZ(i) * k);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Plaque ajourée (contour et trous en [x, y]), épaisseur d, centrée en z. */
function pierced(w, h, d, holes) {
  const s = new THREE.Shape([[-w / 2, 0], [w / 2, 0], [w / 2, h], [-w / 2, h]].map(([x, y]) => new THREE.Vector2(x, y)));
  for (const hole of holes) s.holes.push(new THREE.Path(hole.map(([x, y]) => new THREE.Vector2(x, y))));
  return new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false }).translate(0, 0, -d / 2);
}

const POSTS = {
  /** Poutre équarrie, frettes de fer boulonnées, sabot de fonte. */
  atelier(kit, look, x, h, z) {
    kit.add(look.deep, rbox(0.4, h, 0.34, 0.025).translate(x, h / 2, z));
    kit.add(look.mast, rbox(0.54, 0.34, 0.37, 0.02).translate(x, 0.17, z));
    for (let y = 1.5; y < h - 0.5; y += 1.9) {
      kit.add(look.mast, rbox(0.43, 0.13, 0.37, 0.008).translate(x, y, z));
      for (const s of [-1, 1]) kit.add(look.steel, toZ(cylinder(0.024, 0.02, 0.005, 6)).translate(x + s * 0.14, y, z + 0.192));
    }
  },
  /** Membrure d'épave : plus lourde au pied, rognée et un peu penchée en tête. */
  abysses(kit, look, x, h, z) {
    kit.add(look.deep, tapered(0.5, h, 0.36, 0.72, jitter(x, 1) * 0.16, 14).translate(x, h / 2, z));
    kit.add(look.wood, tapered(0.24, h * 0.62, 0.08, 0.8, 0, 8).translate(x + 0.02, h * 0.31, z + 0.2));
  },
  /** Caisson de bristol ajouré, comme une poutrelle découpée au cutter. */
  papier(kit, look, x, h, z) {
    const holes = [];
    for (let y = 0.35; y < h - 0.75; y += 0.72) holes.push(...[[[-0.14, y], [0.14, y], [-0.14, y + 0.5]], [[0.14, y + 0.12], [0.14, y + 0.6], [-0.1, y + 0.6]]]);
    kit.add(look.trim, pierced(0.44, h, 0.03, holes).translate(x, 0, z + 0.14));
    for (const s of [-1, 1]) kit.add(look.trim, rbox(0.03, h, 0.3, 0.003).translate(x + s * 0.205, h / 2, z));
  },
  /** Profilé en H noir, semelles et âme. */
  neon(kit, look, x, h, z) {
    kit.add(look.mast, rbox(0.06, h, 0.3, 0.006).translate(x, h / 2, z));
    for (const s of [-1, 1]) kit.add(look.mast, rbox(0.42, h, 0.045, 0.006).translate(x, h / 2, z + s * 0.15));
    kit.add(look.steel, rbox(0.6, 0.05, 0.38, 0.01).translate(x, 0.025, z));
    for (let y = 1.2; y < h - 0.4; y += 2.2) kit.add(look.deep, rbox(0.4, 0.03, 0.26, 0.004).translate(x, y, z));
  },
  /** Pilier appareillé : des assises inégales, un socle et un chapiteau. */
  temple(kit, look, x, h, z) {
    let y = 0;
    for (let k = 0; y < h - 0.12; k++) {
      const tall = Math.min(h - y, 0.62 + 0.36 * jitter(x, k));
      const end = k === 0 || h - y - tall < 0.12;
      const w = (end ? 0.62 : 0.48) * (1 - 0.1 * (y / h)) + 0.03 * jitter(x, k + 50);
      kit.add(look.deep, rbox(w, tall - 0.012, end ? 0.38 : 0.34, 0.03).rotateY(0.05 * jitter(x, k + 90)).translate(x + 0.02 * jitter(x, k + 20), y + tall / 2, z));
      y += tall;
    }
  },
};
const ATELIER = POSTS.atelier;

/** Traverse de a à b (x), haute de `t`, dessus à `y`. */
function beam(kit, look, world, a, b, y, z, t = 0.34) {
  const [mid, w] = [(a + b) / 2, Math.abs(b - a)];
  if (world === 'papier') {
    const holes = [];
    for (let x = -w / 2 + 0.4; x < w / 2 - 0.62; x += 0.56) holes.push([[x, 0.07], [x + 0.4, 0.07], [x + 0.2, t - 0.07]]);
    kit.add(look.trim, pierced(w, t, 0.03, holes).translate(mid, y - t, z + 0.1));
    for (const at of [y - 0.015, y - t + 0.015]) kit.add(look.trim, rbox(w, 0.03, 0.24, 0.003).translate(mid, at, z));
  } else if (world === 'neon') {
    for (const s of [0, 1]) kit.add(look.mast, rbox(w, 0.045, 0.28, 0.006).translate(mid, y - 0.0225 - s * (t - 0.045), z));
    kit.add(look.mast, rbox(w, t - 0.06, 0.05, 0.004).translate(mid, y - t / 2, z));
  } else kit.add(look.deep, rbox(w, t, 0.28, world === 'temple' ? 0.035 : 0.02).translate(mid, y - t / 2, z));
}

/** Le bâti fort d'une machine : poteaux, traverses, écharpes, et leurs attaches aux montants. */
export function buildCarcass(kit, tower, look) {
  const world = theme().world ?? 'atelier';
  const post = POSTS[world] ?? ATELIER;
  const w = tower.options.wall;
  const z = w + (BACK + FRONT) / 2;
  const chosen = [];
  const ribs = tower.frame.boards.filter((b) => b.rib && b.size[1] > 2.4).sort((a, b) => b.size[1] - a.size[1]);
  for (const b of ribs) if (chosen.every((c) => Math.abs(c.x - b.c[0]) > SPAN)) chosen.push({ x: b.c[0], h: b.size[1] });
  chosen.sort((a, b) => a.x - b.x);
  for (const { x, h } of chosen) {
    post(kit, look, x, h, z);
    // Entretoise : au ras du sol, sous la première roue, elle tient les deux bâtis ensemble.
    kit.add(look.mast, rbox(0.07, 0.09, -0.17 - FRONT + 0.06, 0.006).translate(x, 0.12, w + (FRONT - 0.17) / 2));
  }
  chosen.slice(1).forEach((q, i) => {
    const p = chosen[i];
    const low = Math.min(p.h, q.h);
    const [a, b] = [p.x + 0.2, q.x - 0.2];
    for (const y of low > 7 ? [low - 0.12, low * 0.52] : [low - 0.12]) beam(kit, look, world, a, b, y, z);
    // Écharpes : l'une après l'autre, elles montent vers le cœur.
    if (world === 'atelier' || world === 'abysses') {
      const up = Math.min(low - 0.5, 1 + Math.abs(b - a) * 1.1);
      const [from, to] = p.h < q.h ? [a, b] : [b, a];
      const len = Math.hypot(to - from, up - 0.4);
      kit.add(look.deep, rbox(0.2, len, 0.16, 0.015).rotateZ(-Math.atan2(to - from, up - 0.4)).translate((from + to) / 2, (up + 0.4) / 2, z - 0.05));
    }
  });
}
