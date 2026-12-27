// Pièces mécaniques des machines du réseau : pièces tournées chanfreinées, boîtes aux
// arêtes adoucies, profilés extrudés le long d'un tracé, boulonnerie, paliers et
// poulies. Tout est rendu en géométries (sans matière) ; un `Kit` les range par matière
// et les fusionne en un maillage par matière.
//
// Règle de construction : aucune arête vive (tout est chanfreiné ou arrondi, sinon une
// arête ne prend pas la lumière), et toute pièce qui tourne est portée par un palier.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { grained } from './grain.js';
import { facets, weathered } from './style.js';
import { still } from './weld.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const UP = new THREE.Vector3(0, 1, 0);

/** Géométrie réduite à position et normale, non indexée : fusionnable avec n'importe quelle autre. */
function plain(g) {
  const out = g.index ? g.toNonIndexed() : g;
  out.userData.carved = g.userData.carved;
  for (const k of Object.keys(out.attributes)) if (k !== 'position' && k !== 'normal') out.deleteAttribute(k);
  return out;
}

/** Pièces d'un ensemble, rangées par matière, fusionnées en un maillage par matière. */
export class Kit {
  constructor() {
    this.lists = new Map();
  }

  /** Ajoute une géométrie (posée par `matrix` si donnée) dans la matière `material`. */
  add(material, geometry, matrix) {
    if (matrix) geometry.applyMatrix4(matrix);
    if (!this.lists.has(material)) this.lists.set(material, []);
    const g = plain(geometry);
    // Planche d'un plancher : son numéro et son milieu en travers (nodes.js, plankOf).
    const { board } = geometry.userData;
    if (board) g.setAttribute('board', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2).map((_, i) => board[i % 2]), 2));
    this.lists.get(material).push(material.userData?.timber ? grained(g) : g);
    return geometry;
  }

  /** Fusionne et accroche les maillages à `parent`. */
  build(parent, name) {
    const meshes = [];
    for (const [material, list] of this.lists) {
      if (!list.length) continue;
      const mesh = new THREE.Mesh(still(mergeGeometries(list)), material);
      mesh.geometry.userData.grained = true;
      mesh.name = `${name} (${material.name || material.type})`;
      mesh.castShadow = mesh.receiveShadow = !material.transparent;
      parent.add(mesh);
      meshes.push(mesh);
    }
    this.lists.clear();
    return meshes;
  }
}

/**
 * Pièce tournée : profil [[rayon, hauteur], …] autour de l'axe y. Chaque segment du
 * profil a sa propre normale (arêtes franches, chanfreins nets) ; deux segments presque
 * alignés (moins de `smooth` degrés) sont lissés ensemble (congés, calottes).
 */
export function turn(profile, { segments = 32, smooth = 32, start = 0, length = Math.PI * 2 } = {}) {
  const segN = [];
  let faces = 0;
  for (let j = 0; j < profile.length - 1; j++) {
    const [ra, ya] = profile[j];
    const [rb, yb] = profile[j + 1];
    const l = Math.hypot(rb - ra, yb - ya);
    segN.push(l > 1e-9 ? [(yb - ya) / l, -(rb - ra) / l] : null);
    if (l > 1e-9) faces++;
  }
  const cosLimit = Math.cos((smooth * Math.PI) / 180);
  // Normale commune à deux segments voisins (unitaire), si leur angle est faible.
  const blend = (n, m) => {
    if (!m || n[0] * m[0] + n[1] * m[1] <= cosLimit) return n;
    const l = Math.hypot(n[0] + m[0], n[1] + m[1]) || 1;
    return [(n[0] + m[0]) / l, (n[1] + m[1]) / l];
  };
  const pos = new Float32Array(faces * segments * 18);
  const nor = new Float32Array(faces * segments * 18);
  const cos = Array.from({ length: segments + 1 }, (_, k) => Math.cos(start + (length * k) / segments));
  const sin = Array.from({ length: segments + 1 }, (_, k) => Math.sin(start + (length * k) / segments));
  let at = 0;
  const vertex = (r, y, n, k) => {
    pos[at] = r * cos[k];
    pos[at + 1] = y;
    pos[at + 2] = r * sin[k];
    nor[at] = n[0] * cos[k];
    nor[at + 1] = n[1];
    nor[at + 2] = n[0] * sin[k];
    at += 3;
  };
  for (let j = 0; j < profile.length - 1; j++) {
    const n = segN[j];
    if (!n) continue;
    const na = blend(n, segN[j - 1]);
    const nb = blend(n, segN[j + 1]);
    const [ra, ya] = profile[j];
    const [rb, yb] = profile[j + 1];
    for (let k = 0; k < segments; k++) {
      vertex(ra, ya, na, k);
      vertex(rb, yb, nb, k);
      vertex(ra, ya, na, k + 1);
      vertex(ra, ya, na, k + 1);
      vertex(rb, yb, nb, k);
      vertex(rb, yb, nb, k + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return g;
}

/**
 * Part des arêtes arrondies : le congé d'une pièce mesure au moins ROUND fois sa plus petite
 * demi-dimension. Un congé large attrape un filet de lumière sur toute l'arête, ce qui
 * donne aux pièces leur aspect moulé, « jouet de luxe », au lieu d'une arête de CAO.
 */
export const ROUND = 0.35;
/**
 * Embonpoint des pièces fines (tiges, pieds, entretoises) : un trait de CAO, juste au
 * millimètre, paraît grêle à l'écran. Les objets de film d'animation sont un peu plus
 * charnus que nature ; les fabriques de tiges multiplient leur rayon par CHUNK.
 */
export const CHUNK = 1.3;
const ARC = 4; // segments par quart de congé

/** Quart de cercle de centre (cx, cy), de l'angle a0 à a1 (radians), extrémités comprises. */
function arc(cx, cy, R, a0, a1, n = ARC) {
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return [cx + R * Math.cos(a), cy + R * Math.sin(a)];
  });
}

const H = Math.PI / 2;
/** Congé effectif : au moins ROUND × la plus petite demi-dimension, jamais plus qu'elle. */
const fillet = (c, ...half) => {
  const m = Math.min(...half.filter((x) => x > 0));
  return Math.min(Math.max(c ?? 0, ROUND * m), 0.95 * m);
};

/** Cylindre plein aux arêtes arrondies, d'axe y, centré (`c` : congé minimal). */
export const cylinder = (r, h, c, segments = 32) => {
  const f = fillet(c, r, h / 2);
  return turn([[0, -h / 2], ...arc(r - f, -h / 2 + f, f, -H, 0), ...arc(r - f, h / 2 - f, f, 0, H), [0, h / 2]], { segments: facets(segments, r) });
};

/** Bague (rondelle, collier, bride) d'axe y, centrée, percée de rIn, arêtes arrondies. */
export const ring = (rOut, rIn, h, c, segments = 32) => {
  const f = fillet(c, (rOut - rIn) / 2, h / 2);
  return turn(
    [
      ...arc(rOut - f, -h / 2 + f, f, -H, 0),
      ...arc(rOut - f, h / 2 - f, f, 0, H),
      ...arc(rIn + f, h / 2 - f, f, H, 2 * H),
      ...arc(rIn + f, -h / 2 + f, f, 2 * H, 3 * H),
      [rOut - f, -h / 2],
    ],
    { segments },
  );
};

/** Boîte aux arêtes arrondies (congé d'au moins ROUND × la plus petite demi-dimension). */
// (Un arrondi de moins de 3 mm n'est qu'un éclat de lumière : un seul pan suffit, 5 fois moins de triangles.)
// Les mêmes boîtes reviennent par dizaines (un caisson par coude, un chevalet par mètre) : chaque
// taille n'est construite qu'une fois, puis copiée.
const boxes = new Map();
export function rbox(w, h, d, r = 0.006) {
  const key = `${w} ${h} ${d} ${r}`;
  let box = boxes.get(key);
  if (!box) {
    if (boxes.size > 500) boxes.clear();
    boxes.set(key, (box = new RoundedBoxGeometry(w, h, d, r <= 0.003 ? 1 : 3, fillet(r, w / 2, h / 2, d / 2))));
  }
  return new THREE.BufferGeometry().copy(box);
}

const roll = (k) => {
  const x = Math.sin(k * 91.7 + 17.3) * 43758.5453;
  return x - Math.floor(x);
};
let sawn = 0;
/**
 * Pièce de charpente w × h × d, centrée : équarrie et usée. Chacune de ses quatre arêtes s'arrondit plus ou moins d'un
 * bout à l'autre et porte quelques épaufrures ; aucune n'est droite. Tout est pris dans la masse : la pièce ne dépasse
 * jamais la boîte demandée. `groove` : { y, half, lip, deep } creuse une rainure le long de la face avant (+z) d'une
 * pièce couchée selon x (hauteur de son axe, demi-hauteur du fond, évasement, profondeur).
 */
export function hewn(w, h, d, r = 0.008, { groove = null } = {}) {
  const size = [w, h, d];
  const along = groove ? 0 : size.indexOf(Math.max(...size));
  const [L, A, B] = [size[along], size[(along + 1) % 3] / 2, size[(along + 2) % 3] / 2];
  const worn = weathered();
  const thin = Math.min(A, B);
  const id = ++sawn;
  // (Une arête ne mord jamais sur la rainure.)
  const most = groove ? Math.min(0.6 * thin, A - Math.abs(groove.y) - groove.half - groove.lip - (groove.trim ?? 0) - 0.002) : 0.6 * thin;
  const base = Math.min(Math.max(r, 0.16 * thin), most);
  const rings = Math.max(4, Math.min(110, Math.ceil(L / 0.045)));
  const step = L / rings;
  const nicks = [0, 1, 2, 3].map((c) => Array.from({ length: Math.ceil(L / 0.7) }, (_, k) => ({ s: roll(id * 13.7 + c * 5.1 + k) * L, wide: Math.max(step * 0.9, 0.012 + 0.03 * roll(id * 3.3 + c + k * 7.7)), deep: 0.55 * thin * roll(id + c * 9.1 + k * 2.3) ** 3 })));
  const radius = (c, s) => {
    const q = id * 7.13 + c * 31.7;
    const wave = 0.5 + 0.25 * Math.sin(s * 2.3 + q) + 0.25 * Math.sin(s * 7.9 + 2.1 * q);
    let v = base * (1 + worn * 1.5 * wave * wave);
    for (const n of nicks[c]) v += worn * n.deep * Math.exp(-(((s - n.s) / n.wide) ** 2));
    return Math.min(v, most);
  };
  const N = 3;
  // Un anneau de la pièce : sommets [a, b, normale a, normale b, pente], deux à deux (chaque pan a ses normales).
  const outline = (s, inset) => {
    const out = [];
    [[1, 1], [-1, 1], [-1, -1], [1, -1]].forEach(([sa, sb], c) => {
      const v = Math.max(radius(c, s), inset);
      const slope = (radius(c, s + 0.004) - radius(c, s - 0.004)) / 0.008;
      for (let i = 0; i <= N; i++) {
        const t = ((c + i / N) * Math.PI) / 2;
        const [x, y] = [Math.cos(t), Math.sin(t)];
        out.push([sa * (A - inset - v) + v * x, sb * (B - inset - v) + v * y, x, y, slope * (Math.abs(x) + Math.abs(y) - 1)]);
      }
    });
    if (groove) {
      // (Face +b, entre le coin 0 et le coin 1 : a y décroît.)
      const { y, half, lip, deep } = groove;
      const pts = [[y + half + lip, B], [y + half, B - lip * 0.7], [y + half, B - deep], [y - half, B - deep], [y - half, B - lip * 0.7], [y - half - lip, B]];
      out.splice(N + 1, 0, ...pts.map(([a, b]) => [a, b - inset, 0, 1, 0]));
    }
    return out;
  };
  const cut = Math.min(0.004, L * 0.1);
  const at = [[0, cut], [cut, 0], ...Array.from({ length: rings - 1 }, (_, k) => [(k + 1) * step, 0]), [L - cut, 0], [L, cut]];
  const loops = at.map(([s, inset]) => outline(s, inset));
  const n = loops[0].length;
  const [pos, nor] = [[], []];
  const axes = [along, (along + 1) % 3, (along + 2) % 3];
  const put = (p, m) => {
    const [v, q] = [[0, 0, 0], [0, 0, 0]];
    axes.forEach((k, i) => ((v[k] = p[i]), (q[k] = m[i])));
    const l = Math.hypot(...q) || 1;
    pos.push(...v);
    nor.push(q[0] / l, q[1] / l, q[2] / l);
  };
  const flat = (i) => groove && i >= N && i < N + 7; // pans de la rainure : une normale par pan
  for (let k = 0; k < loops.length - 1; k++) {
    const [s0, s1] = [at[k][0] - L / 2, at[k + 1][0] - L / 2];
    const lean = k === 0 ? -1 : k === loops.length - 2 ? 1 : 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const [p, q, u, v] = [loops[k][i], loops[k][j], loops[k + 1][j], loops[k + 1][i]];
      const m = flat(i) ? [q[1] - p[1], p[0] - q[0]] : null;
      const l = m ? Math.hypot(...m) || 1 : 1;
      const normal = (o) => [lean || o[4], m ? m[0] / l : o[2], m ? m[1] / l : o[3]];
      const [P, Q, U, V] = [[s0, p[0], p[1]], [s0, q[0], q[1]], [s1, u[0], u[1]], [s1, v[0], v[1]]];
      put(P, normal(p)), put(Q, normal(q)), put(U, normal(u));
      put(P, normal(p)), put(U, normal(u)), put(V, normal(v));
    }
  }
  for (const [loop, s, way] of [[loops[0], -L / 2, -1], [loops[loops.length - 1], L / 2, 1]]) {
    const flatLoop = loop.map((p) => new THREE.Vector2(p[0], p[1]));
    for (const f of THREE.ShapeUtils.triangulateShape(flatLoop, [])) for (const i of way > 0 ? f : [...f].reverse()) put([s, loop[i][0], loop[i][1]], [way, 0, 0]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  return g;
}

/**
 * Remplaçant de THREE.CylinderGeometry, mêmes paramètres, arêtes arrondies : pièce tournée
 * (LatheGeometry : normales lissées, coordonnées de texture) dont chaque fond rejoint le
 * flanc par un congé. Un cylindre ouvert ou une portion d'angle reste un cylindre de three.js.
 */
export function softCylinder(rTop = 1, rBottom = 1, height = 1, radial = 32, heightSegments = 1, open = false, thetaStart = 0, thetaLength = Math.PI * 2, { round } = {}) {
  if (open || thetaLength < Math.PI * 2 - 1e-6) return new THREE.CylinderGeometry(rTop, rBottom, height, radial, heightSegments, open, thetaStart, thetaLength);
  const h = height / 2;
  const f = fillet(round, ...[rTop, rBottom].filter((r) => r > 0), h);
  const points = [[0, -h]];
  if (rBottom > 0) points.push(...arc(rBottom - f, -h + f, f, -H, 0));
  const side = [rBottom > 0 ? -h + f : -h, rTop > 0 ? h - f : h];
  for (let i = 1; i < heightSegments; i++) {
    const t = i / heightSegments;
    points.push([rBottom + (rTop - rBottom) * t, side[0] + (side[1] - side[0]) * t]);
  }
  if (rTop > 0) points.push(...arc(rTop - f, h - f, f, 0, H));
  points.push([0, h]);
  const unique = points.filter((p, i) => i === 0 || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 1e-9);
  return new THREE.LatheGeometry(unique.map(([x, y]) => new THREE.Vector2(Math.max(0, x), y)), facets(radial, Math.max(rTop, rBottom)), thetaStart, thetaLength);
}

/**
 * Remplaçant de THREE.TorusGeometry : jonc épaissi de CHUNK (bagues, liserés, jantes), vers
 * l'extérieur seulement. Le bord intérieur ne bouge pas : une bague serrée sur un tuyau
 * n'empiète pas sur le passage des billes.
 */
export const softTorus = (radius = 1, tube = 0.4, radial = 12, tubular = 48, arc = Math.PI * 2) => {
  const thick = Math.min(tube * CHUNK, radius * 0.9);
  return new THREE.TorusGeometry(radius + thick - tube, thick, radial, tubular, arc);
};

/** Remplaçant de THREE.BoxGeometry, arêtes arrondies. */
export const softBox = (w = 1, h = 1, d = 1, round) => new RoundedBoxGeometry(w, h, d, 3, fillet(round, w / 2, h / 2, d / 2));

/** Écrou hexagonal d'axe y, posé sur y = 0 (pans plats). */
export function nut(s = 0.006, h = s * 0.8) {
  const g = new THREE.CylinderGeometry(s, s, h, 6).translate(0, h / 2, 0).toNonIndexed();
  g.computeVertexNormals();
  if (s < 0.0055) return plain(g); // (le bout du filetage ne se voit pas à cette taille)
  const cap = turn([[s * 0.5, h], [s * 0.35, h + s * 0.3], [0, h + s * 0.35]], { segments: 8 });
  return mergeGeometries([plain(g), cap]);
}

/** Couronne de n écrous sur un cercle de rayon R (plan xz, têtes vers +y), à la hauteur y. */
export function boltCircle(n, R, y = 0, s = 0.006, phase = 0) {
  const list = [];
  for (let i = 0; i < n; i++) {
    const a = phase + (i / n) * Math.PI * 2;
    list.push(nut(s).rotateY(-a).translate(Math.cos(a) * R, y, Math.sin(a) * R));
  }
  return mergeGeometries(list);
}

/** Axe y → axe x (pour les pièces tournées couchées le long de x). */
export const toX = (g) => g.rotateZ(-Math.PI / 2);
/** Axe y → axe z. */
export const toZ = (g) => g.rotateX(Math.PI / 2);

/** Pièce d'axe y (centrée, de longueur 1 le long de y si `unit`) posée entre deux points. */
export function between(g, a, b, { unit = false } = {}) {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  if (unit) g.scale(1, A.distanceTo(B), 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, B.clone().sub(A).normalize()));
  return g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
}

/** Tige ronde chanfreinée entre deux points. */
export const rod = (a, b, r, segments = 14) => between(cylinder(r * CHUNK, Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), r * CHUNK * 0.5, segments), a, b);

/**
 * Palier à semelle (axe x, centré sur l'axe de l'arbre) : semelle boulonnée, corps,
 * chapeau, graisseur. `drop` : distance de l'axe au-dessous de la semelle.
 * @returns { iron, brass, steel } géométries par matière
 */
export function pillowBlock(shaftR, drop = shaftR * 3) {
  const R = shaftR * 2.1;
  const L = shaftR * 2.4;
  // La semelle et ses boulons s'étendent en travers de l'arbre (le long de z).
  const iron = [
    rbox(L * 1.25, shaftR * 0.9, R * 4.2, shaftR * 0.25).translate(0, -drop + shaftR * 0.45, 0), // semelle
    rbox(L, drop - shaftR * 0.9, R * 2.2, shaftR * 0.3).translate(0, -(drop + shaftR * 0.9) / 2 + shaftR * 0.45, 0), // pied
    toX(ring(R, shaftR * 1.02, L)), // corps
    rbox(L * 0.9, shaftR * 0.7, R * 2.6, shaftR * 0.25).translate(0, R * 0.95, 0), // chapeau
  ];
  const capTop = R * 0.95 + shaftR * 0.35;
  const steel = [boltCircle(2, R * 1.6, -drop + shaftR * 0.9, shaftR * 0.35, Math.PI / 2), nut(shaftR * 0.32).translate(0, capTop, R * 1.05), nut(shaftR * 0.32).translate(0, capTop, -R * 1.05)];
  // Graisseur de laiton sur le chapeau.
  const brass = [cylinder(shaftR * 0.3, shaftR * 0.7).translate(0, capTop + shaftR * 0.35, 0), cylinder(shaftR * 0.45, shaftR * 0.3).translate(0, capTop + shaftR * 0.8, 0)];
  return { iron: mergeGeometries(iron.map(plain)), steel: mergeGeometries(steel.map(plain)), brass: mergeGeometries(brass.map(plain)) };
}

/**
 * Poulie à bras (axe x, centrée) : jante bombée, moyeu, bras de section ovale.
 * @returns { rim, hub } géométries (jante et bras ; moyeu)
 */
export function spokedPulley(R, width, { spokes = 4, hubR = R * 0.28, rimT = Math.max(0.006, R * 0.12) } = {}) {
  const w = width / 2;
  const c = Math.min(rimT, w) * 0.3;
  // Jante bombée (la courroie reste au milieu), face intérieure, chanfreins.
  const rim = turn(
    [[R - rimT, -w], [R - c, -w], [R, -w + c], [R + rimT * 0.15, 0], [R, w - c], [R - c, w], [R - rimT, w], [R - rimT, -w]],
    { segments: 40, smooth: 25 },
  );
  const parts = [toX(rim)];
  for (let k = 0; k < spokes; k++) {
    const a = (k / spokes) * Math.PI * 2;
    const len = R - rimT - hubR * 0.8;
    const spoke = new THREE.CylinderGeometry(rimT * 0.32, rimT * 0.5, len, 10).toNonIndexed();
    spoke.scale(1, 1, 0.6).translate(0, hubR * 0.8 + len / 2, 0).rotateX(a);
    spoke.computeVertexNormals();
    parts.push(spoke);
  }
  const hub = toX(turn([[0, -w * 1.1], [hubR - c, -w * 1.1], [hubR, -w * 1.1 + c], [hubR, w * 1.1 - c], [hubR - c, w * 1.1], [0, w * 1.1]], { segments: 24 }));
  return { rim: mergeGeometries(parts.map(plain)), hub };
}

/**
 * Profilé extrudé le long d'un tracé au sol : `profile` est une suite de points
 * [décalage latéral, hauteur] (décalage vers la gauche du sens de marche, hauteur
 * absolue), parcourue dans le sens qui laisse la matière à droite (normales vers
 * l'extérieur). Normales franches d'un segment du profil à l'autre, lisses le long du tracé.
 */
export function extrude(path, profile, { closed = false, follow } = {}) {
  const n = path.map((p, i) => {
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(path.length - 1, i + 1)];
    const dx = b[0] - a[0];
    const dz = b[2] - a[2];
    const l = Math.hypot(dx, dz) || 1;
    return [dz / l, -dx / l];
  });
  const prof = closed ? [...profile, profile[0]] : profile;
  const pos = [];
  const nor = [];
  for (let j = 0; j < prof.length - 1; j++) {
    const [la, ya] = prof[j];
    const [lb, yb] = prof[j + 1];
    const l = Math.hypot(lb - la, yb - ya);
    if (l < 1e-9) continue;
    const sn = [(yb - ya) / l, -(lb - la) / l]; // [latéral, vertical]
    for (let i = 0; i < path.length - 1; i++) {
      // `follow` : hauteur de référence du tracé ; le profil monte et descend avec lui.
      const V = (k, lat, y) => [path[k][0] + n[k][0] * lat, follow === undefined ? y : y + path[k][1] - follow, path[k][2] + n[k][1] * lat];
      const N = (k) => [n[k][0] * sn[0], sn[1], n[k][1] * sn[0]];
      const A0 = V(i, la, ya);
      const B0 = V(i, lb, yb);
      const A1 = V(i + 1, la, ya);
      const B1 = V(i + 1, lb, yb);
      pos.push(...A0, ...B0, ...A1, ...A1, ...B0, ...B1);
      nor.push(...N(i), ...N(i), ...N(i + 1), ...N(i + 1), ...N(i), ...N(i + 1));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}

/** Profil miroir (côté droit → côté gauche), parcouru dans le bon sens. */
export const mirror = (profile) => profile.map(([l, y]) => [-l, y]).reverse();

/**
 * Bande courbe (courroie enroulée sur une poulie) : arc de rayon R autour d'un axe
 * parallèle à x passant par (y, z), de l'angle a0 à a1 (angle a : point (y + R cos a,
 * z + R sin a)), de largeur w.
 */
export function arcBand(x, cy, cz, R, a0, a1, w, segments = arcSegments(R, a1 - a0)) {
  const pos = [];
  const nor = [];
  const uv = [];
  for (let k = 0; k < segments; k++) {
    const t0 = a0 + ((a1 - a0) * k) / segments;
    const t1 = a0 + ((a1 - a0) * (k + 1)) / segments;
    const P = (side, t) => [x + side * w, cy + R * Math.cos(t), cz + R * Math.sin(t)];
    const N = (t) => [0, Math.cos(t), Math.sin(t)];
    pos.push(...P(-1, t0), ...P(1, t0), ...P(-1, t1), ...P(-1, t1), ...P(1, t0), ...P(1, t1));
    nor.push(...N(t0), ...N(t0), ...N(t1), ...N(t1), ...N(t0), ...N(t1));
    const u0 = (R * (t0 - a0)) / 0.5;
    const u1 = (R * (t1 - a0)) / 0.5;
    uv.push(u0, 0, u0, 1, u1, 0, u1, 0, u0, 1, u1, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

/**
 * Facettes d'un arc de rayon R : la corde de chacune ne s'écarte pas de l'arc de plus de
 * 0,3 mm. Une courroie posée à quelques millimètres d'une jante la traversait sinon au milieu
 * de chaque facette (grand volant : 12 facettes, 4,6 mm de flèche pour 4 mm de jeu).
 */
function arcSegments(R, angle) {
  const step = 2 * Math.acos(Math.max(-1, 1 - 0.0003 / Math.max(R, 1e-6)));
  return Math.max(12, Math.ceil(Math.abs(angle) / step));
}

/**
 * Courroie ouverte entre deux poulies d'axes parallèles à x, dans le plan x : deux brins
 * tangents et les arcs d'enroulement. c1, c2 : centres [y, z].
 */
export function beltLoop(x, c1, r1, c2, r2, w) {
  const dy = c2[0] - c1[0];
  const dz = c2[1] - c1[1];
  const D = Math.hypot(dy, dz);
  const phi = Math.atan2(dz, dy);
  const alpha = Math.acos(Math.max(-1, Math.min(1, (r1 - r2) / D)));
  const parts = [arcBand(x, c1[0], c1[1], r1, phi + alpha, phi - alpha + Math.PI * 2, w), arcBand(x, c2[0], c2[1], r2, phi - alpha, phi + alpha, w)];
  for (const sgn of [1, -1]) {
    const a = phi + sgn * alpha;
    const P = [c1[0] + r1 * Math.cos(a), c1[1] + r1 * Math.sin(a)];
    const Q = [c2[0] + r2 * Math.cos(a), c2[1] + r2 * Math.sin(a)];
    const len = Math.hypot(Q[0] - P[0], Q[1] - P[1]);
    const nrm = [0, Math.cos(a), Math.sin(a)];
    const g = new THREE.BufferGeometry();
    const v = (side, p) => [x + side * w, p[0], p[1]];
    g.setAttribute('position', new THREE.Float32BufferAttribute([...v(-1, P), ...v(1, P), ...v(-1, Q), ...v(-1, Q), ...v(1, P), ...v(1, Q)], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([...nrm, ...nrm, ...nrm, ...nrm, ...nrm, ...nrm], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 1, len / 0.5, 0, len / 0.5, 0, 0, 1, len / 0.5, 1], 2));
    parts.push(g);
  }
  return mergeGeometries(parts);
}
