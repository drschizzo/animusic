// Dessin des pièces selon le monde (core/theme.js, `form`) : les mêmes instruments, tournés, pliés
// ou sculptés autrement. Toutes ces variantes creusent la pièce d'origine, aucune n'en sort : ce
// qui la touche, la traverse ou la frôle ne change pas (tools/collide.mjs le vérifie).

import * as THREE from 'three';
import { theme } from '../core/theme.js';

export const form = () => theme().form ?? {};

/** Pans d'une petite pièce pleine tournée : dans un monde de papier, on en compte les plis. */
export const facets = (segments, r) => (form().facets && r < 0.14 ? Math.min(segments, r < 0.05 ? 6 : form().facets) : segments);

/** Pavillons : côtes de coquille, plis, pétales. Creux entre les côtes, 0..1 à l'angle a. */
const RIBS = {
  shell: { n: 14, depth: 0.15, at: (s) => 1 - Math.abs(Math.sin(s / 2)) },
  pleated: { n: 14, depth: 0.13, at: (s) => Math.abs(((s / Math.PI) % 2) - 1) },
  petals: { n: 7, depth: 0.2, at: (s) => Math.abs(Math.cos(s / 2)) ** 5 },
};
/** Nombre de pans d'un pavillon (assez pour ses côtes). */
export const hornSegments = (n) => (RIBS[form().horn] ? RIBS[form().horn].n * (form().horn === 'pleated' ? 2 : 6) : n);

/** Creuse les côtes d'un pavillon tourné autour de y ; le col et le bord gardent leur cercle. */
export function ribbed(geometry, neck, lip) {
  const ribs = RIBS[form().horn];
  if (!ribs) return geometry;
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [x, z] = [p.getX(i), p.getZ(i)];
    const r = Math.hypot(x, z);
    const u = Math.min(1, Math.max(0, (r - neck) / (lip - neck)));
    // (Nul au col et au bord, au plus fort aux deux tiers.)
    const w = Math.min(1, 6 * u) * Math.min(1, 5 * (1 - u));
    if (w <= 0) continue;
    const k = 1 - ribs.depth * w * ribs.at(Math.atan2(x, z) * ribs.n);
    p.setX(i, x * k);
    p.setZ(i, z * k);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Fût d'une colonne : rayon rapporté à celui du fût d'origine, à la hauteur t (0..1) et à l'angle a ; `tall` : hauteur / rayon. */
const SHAFTS = {
  // Colonne torse, comme un cordage.
  twisted: (t, a, tall) => 0.84 + 0.16 * Math.cos(3 * a + t * tall * 0.55),
  // Accordéon de papier.
  folded: (t, a, tall) => 1 - 0.3 * Math.abs(((t * tall * 0.55) % 2) - 1),
  // Une tige, et des bagues qui s'allument.
  rings: (t, a, tall) => (Math.abs((((t * tall) / 3.2) % 1) - 0.5) < 0.09 ? 1 : 0.5),
  // Blocs empilés, presque carrés, une gorge entre deux.
  totem: (t, a, tall) => {
    const f = Math.abs((((t * tall) / 2.6) % 1) - 0.5) * 2;
    const square = Math.min(1, 0.82 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))));
    return f > 0.86 ? 0.66 : square;
  },
};
/** Fût de colonne du monde actif, de y0 à y1 ; null : celui de l'atelier. */
export function shaft(r, y0, y1) {
  const carve = SHAFTS[form().column];
  if (!carve) return null;
  const tall = (y1 - y0) / r;
  const seg = 32;
  const rows = Math.min(260, Math.max(24, Math.round(tall * (form().column === 'twisted' ? 2 : 5))));
  const pos = [];
  const uv = [];
  const idx = [];
  for (let j = 0; j <= rows; j++)
    for (let k = 0; k <= seg; k++) {
      const a = (2 * Math.PI * k) / seg;
      const R = r * (1 - 0.16 * (j / rows)) * carve(j / rows, a, tall);
      pos.push(R * Math.sin(a), y0 + ((y1 - y0) * j) / rows, R * Math.cos(a));
      uv.push(r * a * 1.2, y0 + ((y1 - y0) * j) / rows);
      if (j === rows || k === seg) continue;
      const q = j * (seg + 1) + k;
      idx.push(q, q + 1, q + seg + 1, q + 1, q + seg + 2, q + seg + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g.toNonIndexed();
}

/**
 * Jours d'une roue entre le moyeu et la jante, propres au monde ; null : ceux de l'atelier.
 * `i` : rang du dessin (deux roues voisines n'ont pas le même).
 */
export function wheelHoles(hub, rim, i) {
  const kind = form().wheel;
  if (!kind || rim - hub < 0.08) return null;
  const at = (a, q) => new THREE.Vector2(q * Math.cos(a), q * Math.sin(a));
  const span = rim - hub;
  const path = (points) => new THREE.Path(points.reverse());
  const TAU = 2 * Math.PI;
  if (kind === 'helm' || kind === 'hoop') {
    // Barre à roue : huit rayons tournés, renflés au milieu ; cerceau : trois fils tendus.
    const n = kind === 'hoop' ? 3 + (i % 3) : 8;
    const bar = (t) => (kind === 'hoop' ? 0.028 : 0.022 + 0.035 * Math.sin(Math.PI * t) ** 2 + (Math.abs(t - 0.72) < 0.06 ? 0.02 : 0)) * Math.max(0.7, rim);
    return Array.from({ length: n }, (_, k) => {
      const [a0, a1] = [(k / n) * TAU, ((k + 1) / n) * TAU];
      const side = (s, a) => Array.from({ length: 14 }, (_, j) => ((q) => at(a + (s * bar(j / 13)) / q, q))(hub + (span * j) / 13));
      const [up, down] = [side(1, a0), side(-1, a1).reverse()];
      const over = Array.from({ length: 11 }, (_, j) => at(a0 + ((a1 - a0) * (j + 1)) / 12, rim));
      return path([...up, ...over, ...down]);
    });
  }
  if (kind === 'cutout') {
    // Emporte-pièces : étoiles, ronds, gouttes.
    const n = rim > 0.75 ? 7 : 5;
    const mid = hub + span * 0.52;
    const R = Math.min(span * 0.42, mid * Math.sin(Math.PI / n) * 0.84);
    return Array.from({ length: n }, (_, k) => {
      const a = ((k + 0.5) / n) * TAU;
      const c = at(a, mid);
      const m = i % 3 === 0 ? 10 : 24;
      return path(Array.from({ length: m }, (_, j) => {
        const b = a + (j / m) * TAU;
        const q = R * (i % 3 === 0 ? (j % 2 ? 0.45 : 1) : i % 3 === 1 ? 0.86 : 0.62 + 0.36 * Math.cos((j / m) * TAU));
        return new THREE.Vector2(c.x + q * Math.cos(b), c.y + q * Math.sin(b));
      }));
    });
  }
  // Soleil : des rayons pointus, larges à la jante ou au moyeu.
  const n = rim > 0.75 ? 12 : 8;
  return Array.from({ length: n }, (_, k) => {
    const a = (k / n) * TAU;
    const w = (TAU / n) * 0.36;
    return i % 2 ? path([at(a - w, rim), at(a, rim), at(a + w, rim), at(a, hub + span * 0.12)]) : path([at(a - w, hub + span * 0.05), at(a, hub), at(a + w, hub + span * 0.05), at(a, rim - span * 0.06)]);
  });
}
