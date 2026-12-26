// Dessin des pièces selon le monde (core/theme.js, `form`) : les mêmes instruments, tournés, pliés
// ou sculptés autrement. Toutes ces variantes creusent la pièce d'origine, aucune n'en sort : ce
// qui la touche, la traverse ou la frôle ne change pas (tools/collide.mjs le vérifie).

import * as THREE from 'three';
import { theme } from '../core/theme.js';

export const form = () => theme().form ?? {};

/** Pans d'une petite pièce pleine tournée : dans un monde de papier, on en compte les plis. */
export const facets = (segments, r) => (form().facets && r < 0.14 ? Math.min(segments, r < 0.05 ? 6 : form().facets) : segments);

/** Coude d'un cornet : [points le long, pans autour]. En papier, un accordéon de quelques plis, collés bord à bord. */
export const elbow = (points, sides) => (form().facets ? [9, form().facets] : [points, sides]);
/** Pans d'une cuve ou d'un fût : des panneaux de carton assemblés. */
export const panels = (segments) => (form().facets ? 16 : segments);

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
  // (Un pavillon étroit laisse juste passer la bille : ses côtes s'y creusent moins.)
  const flare = Math.min(1, Math.max(0, (lip / neck - 1.08) / 0.4));
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [x, z] = [p.getX(i), p.getZ(i)];
    const r = Math.hypot(x, z);
    const u = Math.min(1, Math.max(0, (r - neck) / (lip - neck)));
    // (Nul au col et au bord, au plus fort aux deux tiers.)
    const w = Math.min(1, 6 * u) * Math.min(1, 5 * (1 - u));
    if (w <= 0) continue;
    const k = 1 - ribs.depth * flare * w * ribs.at(Math.atan2(x, z) * ribs.n);
    p.setX(i, x * k);
    p.setZ(i, z * k);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Ce que l'âge a fait à chaque pavillon : bruni, rougi, verdi, ou resté clair. */
const AGES = [[1, 1.05, 1.15], [0.36, 0.27, 0.2], [0.72, 0.72, 0.66], [0.7, 0.4, 0.32], [1.12, 1.2, 1.4], [0.42, 0.52, 0.5], [0.52, 0.42, 0.3]];
/** Ce que les arêtes de la charpente ont souffert, selon le monde. */
const BLUNT = { papier: 0.2, neon: 0.35, abysses: 1.5, temple: 1.7 };
export const weathered = () => BLUNT[theme().world] ?? 1;
/** Part de cette usure selon le monde : le papier ne ternit presque pas. */
const AGING = { papier: 0.3, neon: 0.8, temple: 1.15 };
const chance = (k) => {
  const x = Math.sin(k * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * Aucun pavillon ne ressemble à son voisin : l'un est bruni, l'autre a été frotté, un troisième a pris un coup. La teinte
 * passe par les sommets (attribut `color`), avec la crasse du col et des coulures ; les bosses restent sous quatre
 * millimètres et loin du bord, là où la bille passe. `seed` : un nombre par pavillon.
 */
export function aged(geometry, seed, neck, lip, weight = 1) {
  const p = geometry.attributes.position;
  const share = weight * (AGING[theme().world] ?? 1);
  const pick = (k) => chance(seed * 7.31 + k);
  // (Jamais deux fois de suite le même âge : le rang avance de trois, premier avec sept.)
  const at = Math.floor(seed * 3);
  const [one, two] = [AGES[at % AGES.length], AGES[(at + 1 + Math.floor(pick(2) * 5)) % AGES.length]];
  const dents = [0, 1, 2].filter((k) => pick(3 + k) < 0.6).map((k) => ({ a: pick(6 + k) * 6.283, y: -0.03 - pick(9 + k) * 0.07, size: 0.018 + pick(12 + k) * 0.016, deep: 0.002 + pick(15 + k) * 0.0016 }));
  const [turn, streak] = [pick(20) * 6.283, 3 + Math.floor(pick(21) * 3)];
  const color = new Float32Array(3 * p.count);
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const [r, a] = [Math.hypot(x, z), Math.atan2(x, z)];
    const open = Math.min(1, Math.max(0, (r - neck) / (lip - neck)));
    let push = 0;
    if (open < 0.95)
      for (const d of dents) {
        const da = Math.atan2(Math.sin(a - d.a), Math.cos(a - d.a)) * r;
        push += d.deep * Math.exp(-(da * da + (y - d.y) ** 2) / (d.size * d.size));
      }
    if (push) {
      p.setX(i, x * (1 + push / r)); // (vers le dehors : le passage de la bille ne se resserre jamais)
      p.setZ(i, z * (1 + push / r));
    }
    // Deux teintes en plaques, le col encrassé, le bord poli par les mains.
    const patch = 0.5 + 0.5 * Math.sin(a + turn + y * 34) * Math.sin(2 * a - turn + y * 71 + seed);
    const run = Math.max(0, Math.sin(streak * a + turn)) ** 6 * (1 - open);
    const dirt = 1 - share * (0.6 * (1 - open) ** 2.4 + 0.3 * run + 0.35 * push / 0.0036 * 0.3);
    const shine = 1 + share * 0.12 * open ** 6;
    for (let c = 0; c < 3; c++) color[3 * i + c] = (1 + share * (one[c] + (two[c] - one[c]) * patch ** 2 * 0.6 - 1)) * dirt * shine;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Un tube cintré à la main (trunksView.js, `sweepGeometry`, à `sides` pans) : rougi au feu là où on l'a chauffé pour le
 * souder et le plier, encrassé dessous, bruni par plaques ; la brasure court en long, plus pâle. Teintes par sommet.
 */
export function agedTube(geometry, sides, seed, weight = 1) {
  const p = geometry.attributes.position;
  const share = weight * (AGING[theme().world] ?? 1);
  const pick = (k) => chance(seed * 5.17 + k);
  const [one, two] = [AGES[Math.floor(pick(1) * AGES.length)], AGES[Math.floor(pick(2) * AGES.length)]];
  const rows = Math.max(1, p.count / (sides + 1) - 1);
  const seam = Math.floor(pick(3) * sides);
  const color = new Float32Array(3 * p.count);
  for (let i = 0; i < p.count; i++) {
    const [row, k] = [Math.floor(i / (sides + 1)) / rows, i % (sides + 1) % sides];
    const a = (k / sides) * 6.283;
    const fire = Math.exp(-row * 9) + Math.exp(-(1 - row) * 11) + 0.5 * Math.exp(-(((row - 0.45 - 0.2 * pick(4)) * 9) ** 2));
    const patch = 0.5 + 0.5 * Math.sin(a + row * 17 + seed) * Math.sin(2 * a - row * 29 + pick(5) * 6);
    const solder = k === seam ? 1 : 0;
    for (let c = 0; c < 3; c++) {
      const worn = 1 + share * 0.75 * (one[c] + (two[c] - one[c]) * patch * patch - 1);
      const burnt = worn * (1 - share * Math.min(1, fire) * [0.22, 0.44, 0.5][c]);
      color[3 * i + c] = burnt + (Math.max(burnt, 1) * [0.98, 1.02, 1.25][c] - burnt) * solder * 0.45 * share;
    }
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  return geometry;
}

/**
 * Cuve montée au marteau : `profile` ([r, y] de bas en haut) lissé, puis planée coup par coup, en couronnes décalées. Chaque
 * coup est une cuvette d'un millimètre à peine et les arêtes naissent entre deux coups. (Un relief de texture se lisait
 * comme du papier d'aluminium froissé.) Tout s'enfonce : rien ne dépasse du profil.
 */
export function hammeredBowl(profile, seed, { size = 0.027, deep = 0.0011, step = 0.0052 } = {}) {
  const curve = new THREE.CatmullRomCurve3(profile.map(([r, y]) => new THREE.Vector3(r, y, 0)), false, 'centripetal');
  const length = curve.getLength();
  const widest = Math.max(...profile.map(([r]) => r));
  const rows = Math.ceil(length / step);
  const line = curve.getSpacedPoints(rows).map((q) => new THREE.Vector2(Math.min(q.x, widest), q.y));
  const geometry = new THREE.LatheGeometry(line, Math.ceil((6.283 * widest) / step));
  const { position: p, normal: n } = geometry.attributes;
  const rings = Array.from({ length: Math.ceil(length / (size * 0.8)) + 1 }, (_, j) => {
    const s = j * size * 0.8;
    const count = Math.max(6, Math.round((6.283 * line[Math.min(rows, Math.round((s / length) * rows))].x) / size));
    return Array.from({ length: count }, (_, k) => ({ a: ((k + 0.5 * (j % 2) + 0.3 * (chance(seed + 31 * j + k) - 0.5)) / count) * 6.283, s: s + 0.25 * size * (chance(seed + 17 * j + 3 * k) - 0.5), force: 0.7 + 0.6 * chance(seed + 7 * j + 11 * k) }));
  });
  for (let i = 0; i < p.count; i++) {
    const s = ((i % (rows + 1)) / rows) * length;
    const r = Math.hypot(p.getX(i), p.getZ(i));
    const a = Math.atan2(p.getX(i), p.getZ(i));
    const at = Math.round(s / (size * 0.8));
    let best = Infinity;
    let force = 1;
    for (let j = Math.max(0, at - 1); j <= Math.min(rings.length - 1, at + 1); j++) {
      const ring = rings[j];
      const mid = Math.round((a / 6.283) * ring.length);
      for (let k = mid - 2; k <= mid + 1; k++) {
        const c = ring[((k % ring.length) + ring.length) % ring.length];
        const da = Math.atan2(Math.sin(a - c.a), Math.cos(a - c.a)) * r;
        const d = da * da + (s - c.s) ** 2;
        if (d < best) [best, force] = [d, c.force];
      }
    }
    const calm = Math.min(1, s / 0.02, (length - s) / 0.02); // (le col et le cercle restent ronds)
    const push = -deep * calm * force * (1 - Math.min(1, best / (0.36 * size * size)));
    p.setXYZ(i, p.getX(i) + n.getX(i) * push, p.getY(i) + n.getY(i) * push, p.getZ(i) + n.getZ(i) * push);
  }
  geometry.computeVertexNormals();
  // (La couture : mêmes normales aux deux bords.)
  const m = geometry.attributes.normal;
  for (let j = 0, last = p.count - rows - 1; j <= rows; j++) {
    const v = new THREE.Vector3(m.getX(j) + m.getX(last + j), m.getY(j) + m.getY(last + j), m.getZ(j) + m.getZ(last + j)).normalize();
    for (const i of [j, last + j]) m.setXYZ(i, v.x, v.y, v.z);
  }
  return geometry;
}

/**
 * Rail où des billes d'acier passent toute la journée : poli en long là où elles touchent, bruni sur les flancs et gras
 * dessous. `line` : le chemin du centre des billes ; `radius` : celui du rail. Teintes par sommet.
 */
export function railTread(geometry, line, radius) {
  const { position: p, normal: n } = geometry.attributes;
  const color = new Float32Array(3 * p.count);
  for (let i = 0; i < p.count; i++) {
    const [nx, ny, nz] = [n.getX(i), n.getY(i), n.getZ(i)];
    const [x, y, z] = [p.getX(i) - nx * radius, p.getY(i) - ny * radius, p.getZ(i) - nz * radius];
    let best = Infinity;
    let c = line[0];
    for (const q of line) {
      const d = (q[0] - x) ** 2 + (q[1] - y) ** 2 + (q[2] - z) ** 2;
      if (d < best) [best, c] = [d, q];
    }
    const l = Math.hypot(c[0] - x, c[1] - y, c[2] - z) || 1;
    const toward = (nx * (c[0] - x) + ny * (c[1] - y) + nz * (c[2] - z)) / l;
    const worn = Math.max(0, Math.min(1, (toward - 0.72) / 0.2));
    const patch = 0.5 + 0.5 * Math.sin(x * 23 + z * 17) * Math.sin(x * 7.1 - z * 11);
    const flank = 0.42 + 0.2 * patch + 0.12 * ny;
    for (let k = 0; k < 3; k++) color[3 * i + k] = flank * [1, 0.93, 0.84][k] * (1 - worn) + 1.45 * worn;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  return geometry;
}

/** Cordon de brasure autour d'un tube de rayon r (axe z) : posé à la main, jamais d'égale épaisseur. */
export function solderBead(r, seed, thick = 0.0022) {
  const g = new THREE.TorusGeometry(r, thick, 6, 48);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const a = Math.atan2(y, x);
    const l = Math.hypot(x, y);
    const k = 0.75 + 0.3 * Math.sin(5 * a + seed) * Math.sin(3 * a + 2.3 * seed) + 0.25 * Math.sin(13 * a + seed * 1.7);
    const f = (r + (l - r) * k) / l;
    p.setXYZ(i, x * f, y * f, z * (0.7 + 0.5 * k));
  }
  g.computeVertexNormals();
  return g;
}

/** Fût d'une colonne : rayon rapporté à celui du fût d'origine, à la hauteur t (0..1) et à l'angle a ; `tall` : hauteur / rayon. */
const SHAFTS = {
  // Colonne torse, comme un cordage.
  twisted: (t, a, tall) => 0.84 + 0.16 * Math.cos(3 * a + t * tall * 0.55),
  // Accordéon de papier.
  folded: (t, a, tall) => 1 - 0.3 * Math.abs(((t * tall * 0.55) % 2) - 1),
  // Une tige, et des bagues qui s'allument.
  rings: (t, a, tall) => (Math.abs((((t * tall) / 3.2) % 1) - 0.5) < 0.09 ? 1 : 0.5),
};
/**
 * Colonne du temple : des blocs taillés un par un et empilés. Aucun n'a la hauteur, la largeur ni l'aplomb de son voisin ;
 * les coins sont épaufrés, le joint est mince. Rayons rapportés au fût d'origine, jamais plus de 1.
 * Rend { rows : hauteurs 0..1, at(t, a) }.
 */
function stack(tall, seed) {
  const pick = (k) => chance(seed * 3.7 + k);
  const blocks = [];
  for (let y = 0, k = 0; y < tall - 0.01; k++) {
    let high = 1.6 + 1.9 * pick(k * 5) ** 1.3;
    if (tall - y - high < 1.3) high = tall - y;
    blocks.push({ y, high, turn: (pick(k * 5 + 1) - 0.5) * 0.7, wide: 0.78 + 0.22 * pick(k * 5 + 2), lean: (pick(k * 5 + 3) - 0.5) * 0.07, chips: [0, 1, 2].map((c) => ({ corner: Math.floor(pick(k * 11 + c + 40) * 4), top: pick(k * 11 + c + 60) < 0.5, deep: 0.3 * pick(k * 11 + c + 80) ** 2 })) });
    y += high;
  }
  const rows = blocks.flatMap((b) => {
    const n = Math.max(5, Math.round(b.high * 3));
    return [0.001, 0.05, 0.1, 0.2, ...Array.from({ length: n - 1 }, (_, q) => 0.2 + ((b.high - 0.4) * (q + 1)) / n), b.high - 0.2, b.high - 0.1, b.high - 0.05, b.high - 0.001].map((h) => (b.y + h) / tall);
  });
  const at = (t, a) => {
    const y = t * tall;
    const b = blocks.find((q) => y < q.y + q.high) ?? blocks[blocks.length - 1];
    const h = y - b.y;
    const edge = Math.min(h, b.high - h);
    const q = a + b.turn;
    const [cos, sin] = [Math.abs(Math.cos(q)), Math.abs(Math.sin(q))];
    // Carré aux angles rabattus, dont les faces ondulent un peu sous le ciseau.
    let R = Math.min(1, (0.8 * b.wide) / Math.max(cos, sin), (1.06 * b.wide) / (cos + sin));
    R *= 1 + b.lean * (h / b.high - 1) * Math.sign(b.lean || 1) - 0.018 * (1 + Math.sin(3 * a + h * 4.1 + b.y) * Math.sin(5 * a - h * 2.7));
    for (const c of b.chips) {
      const d = Math.atan2(Math.sin(q - (c.corner + 0.5) * (Math.PI / 2)), Math.cos(q - (c.corner + 0.5) * (Math.PI / 2)));
      const v = c.top ? b.high - h : h;
      R *= 1 - c.deep * Math.exp(-((d / 0.34) ** 2) - (v / 0.5) ** 2);
    }
    return Math.min(1, R) * (edge < 0.03 ? 0.62 : edge < 0.08 ? 0.86 : edge < 0.15 ? 0.95 : 1);
  };
  return { rows: [0, ...rows, 1], at };
}
let pillars = 0;
/** Fût de colonne du monde actif, de y0 à y1 ; null : celui de l'atelier. */
export function shaft(r, y0, y1) {
  const tall = (y1 - y0) / r;
  const blocks = form().column === 'totem' ? stack(tall, ++pillars) : null;
  const carve = blocks?.at ?? SHAFTS[form().column];
  if (!carve) return null;
  const seg = blocks ? 40 : 32;
  const rows = blocks ? blocks.rows.length - 1 : Math.min(260, Math.max(24, Math.round(tall * (form().column === 'twisted' ? 2 : 5))));
  const pos = [];
  const uv = [];
  const idx = [];
  for (let j = 0; j <= rows; j++)
    for (let k = 0; k <= seg; k++) {
      const a = (2 * Math.PI * k) / seg;
      const t = blocks ? blocks.rows[j] : j / rows;
      const R = r * (1 - 0.16 * t) * carve(t, a, tall);
      pos.push(R * Math.sin(a), y0 + (y1 - y0) * t, R * Math.cos(a));
      uv.push(r * a * 1.2, y0 + (y1 - y0) * t);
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
  // Soleil : des rayons pointus, larges à la jante, ou une corolle de jours en feuille entre des nervures.
  // (Fendue de triangles étroits, une grande roue à l'ombre ne se voyait pas : on ne voyait que des triangles.)
  const n = rim > 0.75 ? 12 : 8;
  const leaf = (a) => {
    const m = 9;
    const edge = (s) => Array.from({ length: m }, (_, j) => {
      const t = (j + 0.5) / m;
      return at(a + s * (TAU / n) * 0.41 * Math.sin(Math.PI * t ** 0.8) ** 0.62, hub + span * (0.04 + 0.93 * t));
    });
    return path([at(a, hub + span * 0.04), ...edge(-1), at(a, rim - span * 0.03), ...edge(1).reverse()].reverse());
  };
  return Array.from({ length: n }, (_, k) => {
    const a = (k / n) * TAU;
    const w = (TAU / n) * 0.36;
    return i % 2 ? path([at(a - w, rim), at(a, rim), at(a + w, rim), at(a, hub + span * 0.12)]) : leaf(a);
  });
}
