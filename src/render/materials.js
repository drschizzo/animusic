// Bibliothèque de matériaux physiques et de textures procédurales (aucun fichier
// image : tout est dessiné une fois dans des canvas, puis partagé). Les matières ont un
// grain (voir `detail`) : relief fin et poli inégal, projetés dans le repère des pièces.

import * as THREE from 'three';
import { nodes, shared } from './gpu.js';
import { tone, metal, woodTone, onRetheme, theme } from '../core/theme.js';

/**
 * Taille apparente des lampes. Les lumières de three.js sont des points : sur une matière
 * polie (chrome, acier usiné), le reflet d'un projecteur devient une tête d'épingle
 * d'une intensité démesurée, que le halo transforme en éclat grossier. Un vrai projecteur
 * a une lentille de vingt centimètres : son reflet a une taille. On l'approche comme les
 * moteurs de jeu, en donnant au reflet des lampes (et à lui seul) une rugosité minimale ;
 * les reflets du décor (sonde, sol) gardent tout leur poli.
 */
export const LAMP_MIN_ROUGHNESS = 0.3;
/**
 * Part du reflet des lampes (l'éclairage diffus n'en dépend pas). Comme l'échelle
 * spéculaire des éclairagistes de jeu vidéo : un projecteur braqué sur une machine
 * l'éclaire franchement, sans allumer chaque tube d'acier comme un néon.
 */
export const LAMP_SPECULAR = 0.55;
/**
 * Rugosité minimale du reflet des lampes sur un vernis (couche transparente) : plus faible.
 * Le vernis tendu d'une laque renvoie un reflet net et petit, celui d'un jouet verni ; à 0,3,
 * les fûts laqués et les dessus d'estrade n'avaient qu'une tache molle, comme une peinture mate.
 */
export const LAMP_MIN_COAT_ROUGHNESS = 0.12;
nodes.installLampModel(LAMP_MIN_ROUGHNESS, LAMP_SPECULAR, LAMP_MIN_COAT_ROUGHNESS);

const textures = new Map();

/**
 * Bruit de valeur lissé, périodique : n(x, y, px, py) se répète tous les px en x et py
 * en y (entiers ≤ 64), donc sans raccord visible si la texture couvre un nombre entier
 * de périodes.
 */
function makeNoise(seed) {
  const N = 64;
  const grid = new Float32Array(N * N);
  let s = seed >>> 0 || 1;
  for (let i = 0; i < grid.length; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    grid[i] = (s >>> 0) / 4294967296;
  }
  const wrap = (i, p) => ((i % p) + p) % p;
  return (x, y, px = N, py = N) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    const x0 = wrap(xi, px);
    const x1 = wrap(xi + 1, px);
    const y0 = wrap(yi, py) * N;
    const y1 = wrap(yi + 1, py) * N;
    const a = grid[y0 + x0] + (grid[y0 + x1] - grid[y0 + x0]) * u;
    const b = grid[y1 + x0] + (grid[y1 + x1] - grid[y1 + x0]) * u;
    return a + (b - a) * v;
  };
}

/** Texture dessinée pixel par pixel : fn(u, v) → [r, v, b] (0..255). Mise en cache par nom. */
function pixelTexture(name, size, fn, { srgb = false, repeat = [1, 1] } = {}) {
  if (textures.has(name)) return textures.get(name);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = fn(x / size, y / size);
      const i = (y * size + x) * 4;
      img.data[i] = c[0];
      img.data[i + 1] = c[1];
      img.data[i + 2] = c[2];
      img.data[i + 3] = c[3] ?? 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(...repeat);
  tex.anisotropy = 8;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  textures.set(name, tex);
  return tex;
}

const gray = (v) => {
  const g = Math.max(0, Math.min(255, Math.round(v * 255)));
  return [g, g, g];
};

/**
 * Bois débité sur dosse (le fil suit l'axe u), en niveaux de brun à teinter : cernes
 * irréguliers très étirés dans le sens du fil, fibres fines, pores sombres en tirets.
 */
function woodTexture() {
  const n = makeNoise(11);
  return pixelTexture(
    'wood',
    512,
    (u, v) => {
      // Les cernes ondulent lentement le long de la planche.
      const drift = (n(u * 2, v * 3, 2, 3) - 0.5) * 1.1 + (n(u * 5, v * 9, 5, 9) - 0.5) * 0.3;
      const ring = v * 14 + drift;
      // Bois d'été sombre et étroit, bois de printemps clair : dent de scie adoucie.
      const f = ring - Math.floor(ring);
      const late = Math.pow(f, 3) * (1 - Math.pow(f, 24));
      const band = n(u * 3, Math.floor(ring) * 7.3, 3, 64);
      const fibre = n(u * 6, v * 240, 6, 60) * 0.6 + n(u * 24, v * 480, 24, 60) * 0.4;
      const pore = n(u * 40, v * 320, 40, 64) > 0.78 ? 0.1 : 0;
      const k = 0.82 + 0.1 * band - 0.2 * late - 0.1 * (fibre - 0.5) - pore;
      return [255 * Math.min(1, k), 255 * Math.min(1, k * 0.8), 255 * Math.min(1, k * 0.64)];
    },
    { srgb: true },
  );
}

/** Peau de fût sablée : grain fin, zone de frappe polie et grisée au centre, traces de baguettes. */
function drumheadTexture() {
  const n = makeNoise(53);
  return pixelTexture(
    'drumhead',
    256,
    (u, v) => {
      const x = u - 0.5;
      const y = v - 0.5;
      const r = Math.hypot(x, y) * 2;
      const grain = n(u * 64, v * 64) - 0.5;
      // Usure : tache irrégulière au centre, là où tombent les baguettes.
      const worn = Math.max(0, 1 - r / (0.42 + 0.18 * n(u * 5 + 9, v * 5))) ** 1.5;
      const dents = n(u * 28 + 3, v * 28) > 0.72 ? worn * 0.5 : 0;
      const k = 0.93 + 0.05 * grain - 0.2 * worn - 0.1 * dents;
      return [255 * k, 255 * k * 0.985, 255 * k * 0.95];
    },
    { srgb: true },
  );
}

/**
 * Texture de détail partagée par toutes les matières : relief fin isotrope (pente en
 * rouge et vert, 0,5 = plat) et marbrures larges (bleu : traces de doigts, usure du
 * poli). Projetée par axes sur les pièces (voir `detail`), jamais par leurs UV.
 */
function detailTexture() {
  const n = makeNoise(71);
  // Trois couches de fréquences sans rapport simple, dont une tournée de 45° : un bruit
  // de valeur seul laisse voir sa grille (une trame de points), leur mélange non.
  const height = (u, v) =>
    0.12 * n(u * 23, v * 23, 23, 23) + 0.4 * n((u + v) * 29 + 7.3, (u - v) * 29 + 2.1, 29, 29) + 0.48 * n(u * 53 + 11.7, v * 53 + 5.9, 53, 53);
  // Appelée à chaque matériau : le champ de marbrures (0,15 s de calcul) ne se fait qu'une fois.
  if (textures.has('detail')) return textures.get('detail');
  const e = 1 / 256;
  const smudge = smudgeField(256, 71);
  return pixelTexture('detail', 256, (u, v) => {
    const dx = (height(u + e, v) - height(u - e, v)) * 1.6;
    const dy = (height(u, v + e) - height(u, v - e)) * 1.6;
    return [255 * Math.min(1, Math.max(0, 0.5 + dx)), 255 * Math.min(1, Math.max(0, 0.5 + dy)), 255 * smudge(u, v)];
  });
}

/**
 * Marbrures sans trame (canal bleu de la texture de détail) : somme d'ondes de directions et de
 * phases tirées au hasard, de vecteurs d'onde entiers (la texture se raccorde à elle-même).
 * Un bruit de valeur dessine sa grille : ses taches s'alignent sur un réseau, qui reparaissait en
 * losanges réguliers sur les grandes faces. Ici, aucune direction ni aucun pas privilégiés.
 * Taches de 1/26 à 1/5 de la texture ; moyenne 0,5, écart type 0,125 (ceux de l'ancien bruit).
 */
function smudgeField(size, seed) {
  let s = seed >>> 0;
  const random = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  const waves = [];
  for (const [k, weight, count] of [[5, 0.5, 12], [9, 0.3, 16], [15, 0.17, 22], [26, 0.09, 28]]) {
    for (let j = 0; j < count; j++) {
      const a = random() * 2 * Math.PI;
      const r = k * (0.75 + 0.5 * random());
      const kx = Math.round(r * Math.cos(a));
      const ky = Math.round(r * Math.sin(a));
      const phase = random() * 2 * Math.PI;
      if (kx || ky) waves.push([kx, ky, Math.cos(phase), Math.sin(phase), weight / Math.sqrt(count)]);
    }
  }
  // Angles entiers modulo la taille : une table de cosinus et de sinus suffit.
  const cos = Float32Array.from({ length: size }, (_, i) => Math.cos((2 * Math.PI * i) / size));
  const sin = Float32Array.from({ length: size }, (_, i) => Math.sin((2 * Math.PI * i) / size));
  const field = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (const [kx, ky, cp, sp, w] of waves) {
        const i = (((kx * x + ky * y) % size) + size) % size;
        sum += w * (cos[i] * cp - sin[i] * sp);
      }
      field[y * size + x] = sum;
    }
  let mean = 0;
  let square = 0;
  for (const f of field) (mean += f), (square += f * f);
  mean /= field.length;
  const spread = Math.sqrt(square / field.length - mean * mean) || 1;
  return (u, v) => {
    const f = field[Math.round(v * size) % size * size + (Math.round(u * size) % size)];
    return Math.min(1, Math.max(0, 0.5 + ((f - mean) / spread) * 0.125));
  };
}

/** Stries de métal brossé (le long de u) : sert de carte de rugosité. */
function brushedTexture() {
  const n = makeNoise(23);
  return pixelTexture('brushed', 256, (u, v) => gray(0.6 + 0.16 * (n(u * 3, v * 64, 3, 64) - 0.5) + 0.12 * (n(u * 9, v * 64 + 17, 9, 64) - 0.5)));
}

/** Marbrures larges : rugosité irrégulière d'un sol poli. */
function blotchTexture() {
  const n = makeNoise(37);
  return pixelTexture('blotch', 256, (u, v) => {
    const a = n(u * 8, v * 8, 8, 8) * 0.55 + n(u * 16, v * 16, 16, 16) * 0.3 + n(u * 32, v * 32, 32, 32) * 0.15;
    return gray(0.25 + 0.75 * a);
  });
}

/**
 * Gobo de poursuite (« breakup ») : plaque ajourée de taches irrégulières et floues, comme
 * le feuillage d'un gobo de théâtre. La flaque au sol et le faisceau dans la brume prennent
 * de la matière au lieu d'un disque uniforme. Ouvert aux deux tiers : la lumière reste là.
 */
function goboTexture() {
  const n = makeNoise(53);
  const tex = pixelTexture('gobo', 256, (u, v) => {
    const a = n(u * 5, v * 5, 5, 5) * 0.55 + n(u * 11 + 3, v * 11, 11, 11) * 0.3 + n(u * 23, v * 23 + 7, 23, 23) * 0.15;
    const t = Math.max(0, Math.min(1, (a - 0.36) / 0.24));
    return gray(0.28 + 0.72 * t * t * (3 - 2 * t));
  });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Fût d'acier peint (u : tour du fût, v : hauteur, 0 en haut) : émail bleu passé par le
 * soleil en haut, crasseux en bas ; éclats de peinture jusqu'à l'acier, bordés de rouille ;
 * coulures de rouille sous les cercles de roulement ; étiquette de papier déchirée et
 * matricule peint au pochoir. Couleur (sRGB) et, à part, rugosité (vert) et métal (bleu).
 */
const BARREL_HOOPS = [0.02, 1 / 3, 2 / 3, 0.98]; // hauteurs relatives des cercles (backstage.js)
function barrelLayers(u, v) {
  const n = barrelLayers.noise ?? (barrelLayers.noise = makeNoise(97));
  const h = 1 - v;
  // Éclats : bruit fin seuillé, plus nombreux près des cercles et du pied (chocs, roulage).
  const nearHoop = Math.max(...BARREL_HOOPS.map((y) => Math.exp(-Math.abs(h - y) / 0.05)));
  const chipField = 0.6 * n(u * 40, v * 14, 40, 14) + 0.4 * n(u * 96 + 5, v * 34, 64, 34);
  const chip = chipField - (0.77 - 0.12 * nearHoop - 0.1 * Math.exp(-h / 0.08));
  // Coulures : sous chaque cercle, des filets verticaux qui s'effacent en descendant.
  let streak = 0;
  for (const y of BARREL_HOOPS.slice(1)) {
    const d = y - h;
    if (d > 0 && d < 0.3) streak = Math.max(streak, Math.exp(-d / 0.09) * Math.max(0, n(u * 64 + y * 13, 3, 64, 64) * 1.6 - 0.75));
  }
  const grime = Math.max(0, 1 - h / 0.16) ** 1.5 * (0.7 + 0.3 * n(u * 20, v * 8 + 4, 20, 8));
  const fade = Math.max(0, h - 0.6) / 0.4; // soleil sur le haut
  const broad = n(u * 6, v * 3, 6, 3) - 0.5;
  // Étiquette arrachée par endroits, et lignes de texte imprimé.
  const lu = (u - 0.07) / 0.2;
  const lv = (h - 0.4) / 0.2;
  let label = 0;
  let ink = 0;
  if (lu > 0 && lu < 1 && lv > 0 && lv < 1 && n(u * 70 + 9, v * 40 + 2, 64, 40) + 0.25 * lv > 0.42) {
    label = 1;
    const border = lu < 0.025 || lu > 0.975 || lv < 0.035 || lv > 0.965;
    // Un titre gras en haut, puis des lignes fines de petit texte.
    const row = Math.floor(lv * 11);
    const f = lv * 11 - row;
    const title = row === 8 || row === 9;
    const inRow = title ? lv > 0.76 && lv < 0.86 : f > 0.55 && row >= 1 && row <= 6;
    const word = Math.floor(lu * (title ? 9 : 34));
    const glyph = inRow && (word * 7 + row * 3) % (title ? 4 : 5) !== 0 && lu > 0.08 && lu < (title ? 0.7 : 0.92 - 0.15 * (row % 3));
    ink = border || glyph ? 1 : 0;
  }
  // Matricule au pochoir, blanc sur le bleu : chiffres en barres, ponts de pochoir.
  let stencil = 0;
  const su = (u - 0.55) / 0.22;
  const sv = (h - 0.74) / 0.07;
  if (su > 0 && su < 1 && sv > 0 && sv < 1) {
    const c = Math.floor(su * 8);
    const f = su * 8 - c;
    const seg = ((c * 37) % 7) / 7;
    const bar = f > 0.15 && f < 0.75 && (f < 0.3 || f > 0.6 || sv < 0.15 || sv > 0.85 || Math.abs(sv - 0.5 - seg * 0.2) < 0.08);
    const bridge = Math.abs(sv - 0.5) < 0.05 && f > 0.3 && f < 0.6;
    stencil = bar && !bridge && c !== 3 ? 0.8 * (0.6 + 0.4 * n(u * 80, v * 60, 64, 60)) : 0;
  }
  return { chip, streak, grime, fade, broad, label, ink, stencil };
}
function barrelTexture() {
  return pixelTexture(
    'barrel',
    512,
    (u, v) => {
      const L = barrelLayers(u, v);
      let c = [42, 79, 122].map((x) => x * (1 + 0.12 * L.broad + 0.28 * L.fade));
      const mix = (to, k) => (c = c.map((x, i) => x + (to[i] - x) * k));
      if (L.stencil) mix([214, 214, 204], L.stencil);
      if (L.label) mix(L.ink ? [64, 60, 56] : [196, 188, 166], 0.92);
      if (L.chip > 0) mix(L.chip > 0.014 ? [140, 140, 142] : [110, 62, 36], 1);
      else if (L.chip > -0.008) mix([24, 40, 58], 0.35); // liseré sombre autour de l'éclat
      mix([112, 62, 34], Math.min(0.7, L.streak));
      mix([46, 38, 30], 0.75 * L.grime);
      return c;
    },
    { srgb: true },
  );
}
function barrelSurfaceTexture() {
  return pixelTexture('barrelSurface', 512, (u, v) => {
    const L = barrelLayers(u, v);
    let rough = 0.42 + 0.08 * L.broad + 0.25 * L.fade;
    let metal = 0;
    if (L.label) rough = 0.75;
    if (L.chip > 0.014) [rough, metal] = [0.38, 0.9];
    else if (L.chip > 0) rough = 0.9;
    rough += (0.9 - rough) * Math.min(1, L.streak * 0.8 + L.grime * 0.7);
    return [0, 255 * Math.min(1, rough), 255 * metal];
  });
}

/**
 * Marquage au pochoir (alpha) : deux lignes de caractères à segments (chiffres et
 * quelques lettres), la première plus grande, avec les ponts du pochoir entre les traits
 * et la peinture usée par endroits. Lu de loin comme du texte peint, sans police (le
 * détecteur de collisions dessine ses textures sans canvas réel).
 */
const STENCIL_GLYPHS = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcefg', 'adef', 'adefg', 'aefg', 'bcefg', 'def', 'abefg', 'bcdef'];
const STENCIL_LINES = [
  { y0: 0.1, h: 0.42, text: [9, 13, 1, 2, 0, -1, 4, 7] },
  { y0: 0.64, h: 0.24, text: [14, 16, 12, 6, -1, 3, 8, 5, -1, 10, 11, 15] },
];
function stencilSegment(seg, x, y) {
  const t = 0.26; // épaisseur du trait (fraction de la largeur)
  const g = 0.06; // pont de pochoir aux jonctions
  const th = t * 0.6; // les traits horizontaux, rapportés à la hauteur
  const vert = (left, top) => (left ? x < t : x > 1 - t) && (top ? y > g && y < 0.5 - g / 2 : y > 0.5 + g / 2 && y < 1 - g);
  const hor = (y0) => x > t + g && x < 1 - t - g && Math.abs(y - y0) < th / 2;
  switch (seg) {
    case 'a': return hor(th / 2);
    case 'g': return hor(0.5);
    case 'd': return hor(1 - th / 2);
    case 'b': return vert(false, true);
    case 'c': return vert(false, false);
    case 'e': return vert(true, false);
    case 'f': return vert(true, true);
  }
  return false;
}
function stencilTexture() {
  const n = makeNoise(131);
  return pixelTexture('stencil', 256, (u, v) => {
    let on = false;
    for (const l of STENCIL_LINES) {
      if (v < l.y0 || v > l.y0 + l.h) continue;
      const w = 0.92 / l.text.length; // pas d'un caractère
      const c = Math.floor((u - 0.04) / w);
      const glyph = STENCIL_GLYPHS[l.text[c]];
      if (!glyph) continue;
      const x = ((u - 0.04) / w - c) / 0.72; // 28 % d'espace entre deux caractères
      const y = (v - l.y0) / l.h;
      if (x < 1) for (const seg of glyph) on ||= stencilSegment(seg, x, y);
    }
    const worn = n(u * 24, v * 24, 24, 24) > 0.7;
    return [255, 255, 255, on && !worn ? 255 : 0];
  });
}

/**
 * Tôle perforée (grilles d'enceintes, têtes de micro) : trous ronds en quinconce, 8 de large
 * et 10 rangées par carreau. Gris (multiplie la couleur du matériau), trous presque noirs.
 */
function grilleTexture() {
  const n = makeNoise(151);
  return pixelTexture('grille', 256, (u, v) => {
    const cols = 8;
    const rows = 10;
    const ry = v * rows;
    let d = Infinity;
    for (const r of [Math.floor(ry) - 1, Math.floor(ry), Math.floor(ry) + 1]) {
      const off = ((r % 2) + 2) % 2 ? 0.5 : 0;
      const cx = (Math.round(u * cols - off) + off) / cols;
      d = Math.min(d, Math.hypot((u - cx) * cols, ((ry - r - 0.5) * cols) / rows / 0.8));
    }
    // Bord du trou adouci sur un pixel ; tôle à peine marbrée.
    const hole = Math.min(1, Math.max(0, (0.36 - d) * 18 + 0.5));
    return gray((0.78 + 0.08 * (n(u * 16, v * 16, 16, 16) - 0.5)) * (1 - hole) + 0.03 * hole);
  });
}

/**
 * Toile d'ampli, tissage en natté : fils noirs et, un sur trois, fils argentés (le « sel et
 * poivre » des baffles de guitare). 64 fils par carreau. Couleur sRGB.
 */
function clothTexture() {
  const n = makeNoise(163);
  return pixelTexture(
    'cloth',
    256,
    (u, v) => {
      const T = 64;
      const i = Math.floor(u * T);
      const j = Math.floor(v * T);
      const fu = u * T - i;
      const fv = v * T - j;
      // Natté 2/2 : par paires de fils, chaîne dessus puis trame dessus.
      const warpOver = (Math.floor(i / 2) + Math.floor(j / 2)) % 2 === 0;
      const thread = warpOver ? i : j + 7;
      const across = warpOver ? fu : fv;
      // Un fil sur quatre environ, tiré au hasard fil par fil (une règle fixe, ou un bruit
      // lissé, groupe les fils clairs en bandes : un écossais).
      const r = Math.sin(thread * 78.233 + (warpOver ? 0 : 311.7)) * 43758.5453;
      const silver = r - Math.floor(r) > 0.74;
      const shade = 0.55 + 0.45 * Math.sin(Math.PI * across) ** 0.6;
      const fuzz = 0.85 + 0.3 * (n(u * 128, v * 128, 64, 64) - 0.5);
      const base = silver ? [112, 109, 103] : [28, 26, 25];
      return base.map((c) => c * shade * fuzz);
    },
    { srgb: true },
  );
}

/**
 * Console de mixage : la sérigraphie de 16 tranches et de la section maître, à poser sur la
 * pente de la console (backstage). Les boutons sont des pièces en relief posées pile sur les
 * graduations : leurs places sont dans CONSOLE, partagé avec electronics.js. Couleur sRGB.
 * u : de la tranche 1 à la section maître ; v : de l'arrière (pont des vumètres) à l'accoudoir.
 */
export const CONSOLE = {
  strips: 16,
  pitch: 0.068, // largeur d'une tranche (m)
  masterW: 0.155, // largeur de la section maître (m)
  length: 0.49, // longueur de la pente (m), de l'arrière à l'accoudoir
  // Positions le long de la pente (0 : arrière, 1 : avant), au centre de la tranche.
  gain: 0.065,
  hpf: 0.13,
  eq: [0.2, 0.27, 0.34, 0.41],
  aux: [0.49, 0.56],
  pan: 0.635,
  buttons: 0.695, // sourdine (à gauche) et écoute (à droite)
  fader: [0.75, 0.945],
  scribble: [0.958, 0.99],
  // Section maître : écran, deux boutons, six touches, deux faders.
  screen: [0.06, 0.29],
  masterKnobs: 0.38,
  masterKeys: [0.48, 0.55],
  names: ['KICK', 'CAISSE', 'CHARLEST.', 'TOM 1', 'TOM 2', 'OVER L', 'OVER R', 'BASSE', 'BILLES', 'MARIMBA', 'ORGUE', 'CARILLON', 'HARPE', 'CORDES', 'CLAVIER', 'AMB.'],
};
function consoleTexture() {
  if (textures.has('console')) return textures.get('console');
  const C = CONSOLE;
  const W = 2048;
  const H = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const total = C.strips * C.pitch + C.masterW;
  const sx = W / total; // pixels par mètre, en largeur
  const sy = H / C.length; // et le long de la pente
  const k = sy / sx; // un cercle sur la console est une ellipse dans la texture
  const X = (m) => m * sx;
  const Y = (s) => s * H;
  const text = (str, x, y, size, { align = 'center', color = '#d9d6cc', font = 'bold', family = 'Helvetica, Arial, sans-serif', rot = 0 } = {}) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(1, k);
    ctx.fillStyle = color;
    ctx.font = `${font} ${size}px ${family}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(str, 0, 0);
    ctx.restore();
  };
  // Graduations d'un bouton rotatif : 11 traits sur 300°, le premier et le dernier plus longs.
  const scale = (cx, s, r = 0.0135, { center = false } = {}) => {
    ctx.strokeStyle = '#d9d6cc';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI / 2 + Math.PI / 6 + (i / 10) * (Math.PI * 5) / 3;
      const r0 = r * sx;
      const r1 = (r + (i === 0 || i === 10 || (center && i === 5) ? 0.0045 : 0.0028)) * sx;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, Y(s) + Math.sin(a) * r0 * k);
      ctx.lineTo(cx + Math.cos(a) * r1, Y(s) + Math.sin(a) * r1 * k);
      ctx.stroke();
    }
  };
  const fader = (cx) => {
    const [a, b] = C.fader;
    ctx.fillStyle = '#060607';
    ctx.fillRect(cx - 3, Y(a), 6, Y(b) - Y(a));
    // Échelle en dB : traits des deux côtés, celui du 0 plus long.
    for (let i = 0; i <= 10; i++) {
      const y = Y(a + 0.008 + ((b - a - 0.016) * i) / 10);
      const long = i === 2;
      ctx.fillStyle = '#d9d6cc';
      ctx.fillRect(cx - (long ? 20 : 14), y - 1, long ? 12 : 7, 2);
      ctx.fillRect(cx + (long ? 8 : 7), y - 1, long ? 12 : 7, 2);
    }
    text('0', cx - 27, Y(a + 0.008 + (b - a - 0.016) * 0.2), 11, { align: 'right' });
    text('∞', cx - 24, Y(b - 0.012), 12, { align: 'right' });
  };
  // Fond : aluminium anodisé gris-bleu, tranches séparées par un joint sombre.
  ctx.fillStyle = '#3b3e44';
  ctx.fillRect(0, 0, W, H);
  for (let c = 0; c < C.strips; c++) {
    const x0 = X(c * C.pitch);
    const cx = X((c + 0.5) * C.pitch);
    ctx.fillStyle = '#26282c';
    ctx.fillRect(x0, 0, 2, H);
    // Section d'égalisation sur fond plus clair, bandes de couleur sous chaque bouton.
    ctx.fillStyle = '#4b4f57';
    ctx.fillRect(x0 + 6, Y(C.eq[0] - 0.04), X(C.pitch) - 12, Y(C.eq[3] - C.eq[0] + 0.08));
    text(String(c + 1), cx, Y(0.012), 15);
    scale(cx, C.gain);
    text('GAIN', cx, Y(C.gain + 0.034), 10);
    text('HPF', cx - 22, Y(C.hpf), 10, { align: 'right' });
    ['HF', 'HM', 'LM', 'LF'].forEach((lab, i) => {
      scale(cx, C.eq[i], 0.0125, { center: true });
      text(lab, cx - 30, Y(C.eq[i] - 0.02), 9, { align: 'left' });
    });
    C.aux.forEach((s, i) => {
      scale(cx, s, 0.0125);
      text(`AUX ${i + 1}`, cx - 30, Y(s - 0.022), 9, { align: 'left' });
    });
    scale(cx, C.pan, 0.0125, { center: true });
    text('L', cx - 27, Y(C.pan + 0.02), 9);
    text('R', cx + 27, Y(C.pan + 0.02), 9);
    text('MUTE', cx - 15, Y(C.buttons + 0.022), 8);
    text('PFL', cx + 15, Y(C.buttons + 0.022), 8);
    fader(cx);
    // Ruban de scotch blanc, nom du canal au feutre, un peu de travers.
    const [t0, t1] = C.scribble;
    const tilt = ((c * 37) % 7) / 7 - 0.5;
    ctx.save();
    ctx.translate(cx, Y((t0 + t1) / 2));
    ctx.rotate(tilt * 0.012);
    ctx.fillStyle = '#e7e3d6';
    ctx.fillRect(-X(C.pitch) / 2 + 1, -Y(t1 - t0) / 2, X(C.pitch) - 2, Y(t1 - t0));
    ctx.restore();
    text(C.names[c], cx, Y((t0 + t1) / 2), C.names[c].length > 7 ? 14 : 17, { color: '#1d2440', font: '', family: '"Marker Felt", "Comic Sans MS", "Chalkboard", cursive', rot: tilt * 0.06 });
  }
  // Section maître : fond plus sombre, écran (dessiné à part), boutons, touches, deux faders.
  const m0 = X(C.strips * C.pitch);
  const mw = X(C.masterW);
  ctx.fillStyle = '#2f3237';
  ctx.fillRect(m0 + 2, 0, mw, H);
  ctx.fillStyle = '#121315';
  ctx.fillRect(m0 + 14, Y(C.screen[0]) - 6, mw - 28, Y(C.screen[1] - C.screen[0]) + 12);
  text('MAIN', m0 + mw / 2, Y(0.012), 15);
  ['PHONES', 'TALK'].forEach((lab, i) => {
    const cx = m0 + mw * (0.28 + 0.44 * i);
    scale(cx, C.masterKnobs, 0.0135);
    text(lab, cx, Y(C.masterKnobs + 0.034), 10);
  });
  ['MIX', 'GRP', 'SCN', 'FX', 'MTX', 'USR'].forEach((lab, i) => {
    const cx = m0 + mw * (0.2 + 0.3 * (i % 3));
    text(lab, cx, Y(C.masterKeys[Math.floor(i / 3)] + 0.021), 8);
  });
  for (const f of [0.3, 0.7]) fader(m0 + mw * f);
  text('L', m0 + mw * 0.3, Y(C.scribble[0] + 0.015), 14);
  text('R', m0 + mw * 0.7, Y(C.scribble[0] + 0.015), 14);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  textures.set('console', tex);
  return tex;
}

/** Écran de la console (émissif) : vumètres de groupes, courbe d'égaliseur, lignes de texte. */
function screenTexture() {
  if (textures.has('screen')) return textures.get('screen');
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#04070c';
  ctx.fillRect(0, 0, 256, 192);
  ctx.fillStyle = '#16314e';
  ctx.fillRect(0, 0, 256, 22);
  ctx.fillStyle = '#c8dcf0';
  ctx.font = 'bold 13px Helvetica, Arial, sans-serif';
  ctx.fillText('SCÈNE 07 · BILLES', 8, 16);
  // Courbe d'égaliseur sur grille.
  ctx.strokeStyle = '#1c2a38';
  ctx.lineWidth = 1;
  for (let x = 8; x < 250; x += 24) ctx.strokeRect(x, 32, 0, 70);
  for (let y = 32; y <= 102; y += 17) ctx.strokeRect(8, y, 240, 0);
  ctx.strokeStyle = '#5fd0ff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = 8; x <= 248; x += 2) {
    const t = (x - 8) / 240;
    const y = 67 - 18 * Math.exp(-(((t - 0.2) / 0.08) ** 2)) + 10 * Math.exp(-(((t - 0.62) / 0.12) ** 2)) - 6 * t;
    if (x === 8) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  // Vumètres de huit groupes.
  for (let i = 0; i < 8; i++) {
    const h = 30 + ((i * 53) % 37);
    const x = 10 + i * 30;
    ctx.fillStyle = '#123018';
    ctx.fillRect(x, 112, 20, 70);
    ctx.fillStyle = '#3ee26a';
    ctx.fillRect(x, 182 - h, 20, Math.min(h, 52));
    if (h > 52) {
      ctx.fillStyle = '#f2c230';
      ctx.fillRect(x, 182 - h, 20, h - 52);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  textures.set('screen', tex);
  return tex;
}

export const tex = { console: consoleTexture, screen: screenTexture, grille: grilleTexture, cloth: clothTexture, stencil: stencilTexture, barrel: barrelTexture, wood: woodTexture, brushed: brushedTexture, blotch: blotchTexture, gobo: goboTexture, drumhead: drumheadTexture, detail: detailTexture };

// Matériaux à nœuds (WebGPURenderer, voir gpu.js) : les retouches sont écrites en TSL (nodes.js).
const P = (o) => nodes.physical(o);
const S = (o) => nodes.standard(o);
/** Matériaux de base à retoucher hors de ce fichier (billes, sol, rayons…). */
export const base = { standard: S, physical: P, basic: (o) => nodes.basic(o) };

/**
 * Grain de surface : ajoute à une matière le relief fin et les marbrures de la texture
 * de détail. Aucune surface réelle n'est parfaitement lisse ni uniformément polie ; c'est
 * ce qui manque à une image de synthèse « propre ».
 *
 * La texture est projetée selon l'axe dominant de la normale, dans le repère de la pièce
 * et en mètres : même densité sur une tige et sur un socle, quels que soient leurs UV,
 * et le grain reste collé aux pièces qui bougent. Deux lectures de texture par pixel : le
 * grain fin, et la même texture tournée de 37° et trois fois plus large pour les grandes
 * variations. Leurs périodes n'ont aucun rapport, le carreau de la texture ne se retrouve
 * donc nulle part (une seule lecture répétée dessine un quadrillage sur les grandes faces).
 * Dérivées explicites : le choix de l'axe ne crée pas de couture de filtrage.
 *
 * @param scale répétitions par mètre (peu : un motif serré se voit dès qu'il est petit à
 *   l'écran, sa répétition dessine une trame) ; bump : force du relief ; rough :
 *   amplitude des variations de rugosité (marbrures)
 */
function detail(material, { scale = 8, bump = 0.2, rough = 0.1, tarnish = 0, tint = [1, 1, 1], wear = null } = {}) {
  // Le grain est exprimé dans le repère de la pièce : la fusion des pièces fixes le conserve.
  material.userData.freezable = true;
  return nodes.detail(material, detailTexture(), { scale, bump, rough, tarnish, tint, wear });
}

/**
 * Verre : presque invisible de face, de plus en plus présent vers les bords, où le regard
 * le traverse en biais. C'est ce contour qui fait lire un tube comme un tube de verre et
 * non comme un voile uniforme.
 */
function rimmed(material, edge = 0.7) {
  material.userData.freezable = true;
  return nodes.rimmed(material, edge);
}

/**
 * Métal tourné (cymbales) : sillons concentriques autour de l'axe y de la pièce. Ils
 * étirent les reflets en éventail, comme sur une vraie cymbale, et se fondent en un
 * simple satiné quand ils deviennent plus fins que le pixel : leur pente est alors tirée au
 * hasard par pixel, l'éventail reste en grain fin au lieu de se moirer. Une frappe fait
 * courir des ondes autour de la cymbale (surtout vers le bord, le centre est tenu par le pied).
 * @param pitch écart entre deux sillons (m)
 */
function lathed(material, pitch = 0.006) {
  // uShimmer (force, phase) : vibration après une frappe, pilotée par la vue.
  const uniforms = (material.userData.lathe = shared({ uLathe: { value: new THREE.Vector2((2 * Math.PI) / pitch, 0.3) }, uShimmer: { value: new THREE.Vector2(0, 0) } }));
  material.userData.freezable = true;
  return nodes.lathed(material, uniforms);
}

const lightMaterial = (o) => nodes.seeThrough(nodes.basic(o));

/**
 * Matière vue des deux faces (tubes et pavillons ouverts). Pour les ombres, seules les faces
 * arrière (vues de la lumière) sont dessinées dans les cartes : avec les deux, la face éclairée
 * d'un tube s'ombrait elle-même (acné), en traînées sombres qui sautaient au moindre mouvement
 * d'un projecteur. Ne convient pas à une feuille sans épaisseur (cymbale), qui ne porterait plus d'ombre.
 */
export function twoSided(material) {
  material.side = THREE.DoubleSide;
  material.shadowSide = THREE.BackSide;
  return material;
}

/**
 * Usure des arêtes (voir nodes.detail) : `color` est la teinte de l'arête frottée, `amount`
 * sa part, `polish` la rugosité perdue, `grime` la crasse des creux.
 */
const WEAR = {
  /** Peinture sombre sur fonte : arêtes usées jusqu'à l'acier nu. */
  paintedIron: { amount: 0.75, color: [0.42, 0.42, 0.44], polish: 0.25, grime: 0.45 },
  /** Acier brossé : arêtes plus claires, lustrées par les mains. */
  steel: { amount: 0.5, color: [0.86, 0.87, 0.9], polish: 0.3, grime: 0.4 },
  brass: { amount: 0.7, color: [1, 0.84, 0.5], polish: 0.3, grime: 0.6 },
  copper: { amount: 0.6, color: [1, 0.7, 0.52], polish: 0.25, grime: 0.55 },
  /** Vernis et laques : l'arête accroche un liseré plus clair, le creux s'encrasse. */
  lacquer: { amount: 0.18, color: [0.85, 0.83, 0.8], polish: 0, grime: 0.35 },
  /** Carter peint gris chaud : éraflures claires. */
  shell: { amount: 0.4, color: [0.88, 0.86, 0.8], polish: 0.1, grime: 0.4 },
  /** Plastique et caoutchouc : arêtes blanchies, poussière dans les creux. */
  plastic: { amount: 0.15, color: [0.32, 0.32, 0.33], polish: 0, grime: 0.3 },
  /** Bois verni : le vernis s'use sur les arêtes, qui blondissent ; les creux foncent. */
  wood: { amount: 0.35, color: [0.95, 0.72, 0.45], polish: 0, grime: 0.45 },
  rubber: { amount: 0.2, color: [0.2, 0.2, 0.2], polish: 0, grime: 0.3 },
};

/** Fabriques de matériaux : chaque appel rend un matériau neuf (textures partagées). */
export const mat = {
  chrome: () => detail(S({ color: metal('chrome', 0xdfe3ec), roughness: 0.12, metalness: 1 }), { scale: 3, bump: 0, rough: 0.07, tarnish: 0.3, tint: [0.78, 0.77, 0.76] }),
  /** Métaux brossés : stries (carte de rugosité), traces de doigts et micro-relief par-dessus. */
  steel: () => detail(S({ color: metal('steel', 0x9aa1b2), roughness: 0.5, metalness: 1, roughnessMap: brushedTexture() }), { scale: 6, bump: 0.035, rough: 0.1, tarnish: 0.35, tint: [0.72, 0.69, 0.66], wear: WEAR.steel }),
  /** Fonte peinte au four : grain de poudre, poli inégal. */
  gunmetal: () => detail(S({ color: 0x23262f, roughness: 0.55, metalness: 0.9, roughnessMap: brushedTexture() }), { scale: 4.5, bump: 0.04, rough: 0.14, tarnish: 0.35, tint: [1.35, 1.3, 1.22], wear: WEAR.paintedIron }),
  brass: () => detail(S({ color: metal('brass', 0xe0ac4a), roughness: 0.42, metalness: 1, roughnessMap: brushedTexture() }), { scale: 6, bump: 0.035, rough: 0.12, tarnish: 0.6, tint: [0.62, 0.55, 0.4], wear: WEAR.brass }),
  /** Bronze de cymbale, tourné : sillons concentriques autour de l'axe de la pièce. */
  cymbal: () => lathed(S({ color: metal('cymbal', 0xc8a258), roughness: 0.24, metalness: 1, emissive: 0x000000, side: THREE.DoubleSide })),
  /** Cuivre martelé : mille petits coups de marteau, relief large et marqué. */
  hammered: (color = 0xc9764e) => detail(S({ color: metal('copper', color), roughness: 0.34, metalness: 1 }), { scale: 2.2, bump: 0.55, rough: 0.1, wear: WEAR.copper }),
  copper: () => detail(S({ color: metal('copper', 0xd9825a), roughness: 0.3, metalness: 1, roughnessMap: brushedTexture() }), { scale: 6, bump: 0.035, rough: 0.12, tarnish: 0.55, tint: [0.55, 0.44, 0.4], wear: WEAR.copper }),
  gold: () => detail(S({ color: metal('gold', 0xffcf6a), roughness: 0.16, metalness: 1 }), { scale: 3, bump: 0, rough: 0.07, tarnish: 0.3, tint: [0.78, 0.7, 0.55] }),
  /** Laque sous vernis (fûts de batterie, carrosserie) : vernis tendu, poli marbré dessous. */
  lacquer: (color, metalness = 0.55) =>
    detail(P({ color: tone(color), roughness: 0.42, metalness, clearcoat: 1, clearcoatRoughness: 0.06 }), { scale: 2.5, bump: 0.03, rough: 0.12, wear: WEAR.lacquer }),
  /** Parquet verni des estrades et des socles (voir nodes.deckBoards). */
  deck: (color = 0x6a4630) => {
    const m = P({ color: new THREE.Color(woodTone(color)).multiplyScalar(theme().deck ?? 1), roughness: 0.4, metalness: 0, clearcoat: 0.75, clearcoatRoughness: 0.14 });
    m.userData.freezable = true;
    return nodes.deckBoards(m, woodTexture());
  },
  /** Carter d'aluminium moulé, peint gris chaud (bras des robots). */
  shell: () => detail(P({ color: 0xb4b0a6, roughness: 0.5, metalness: 0, clearcoat: 0.3, clearcoatRoughness: 0.35 }), { scale: 5, bump: 0.045, rough: 0.12, wear: WEAR.shell }),
  /** Émail de machine sur fonte : peinture épaisse et tendue, vernis satiné, grain à peine sensible. */
  enamel: (color = 0x24453a) =>
    detail(twoSided(P({ color: tone(color), roughness: 0.4, metalness: 0.05, clearcoat: 0.7, clearcoatRoughness: 0.22 })), { scale: 2.2, bump: 0.012, rough: 0.05, wear: WEAR.paintedIron }),
  /** Fonte noircie (bâtis, socles) : mate, à peine métallique, grain de fonderie discret. */
  castIron: () => detail(twoSided(S({ color: 0x1b1c1f, roughness: 0.58, metalness: 0.6 })), { scale: 3, bump: 0.035, rough: 0.08, tarnish: 0.4, tint: [1.45, 1.38, 1.28], wear: WEAR.paintedIron }),
  /** Acier usiné (arbres, axes, pièces tournées) : poli de tour, reflets nets. */
  machined: () => detail(S({ color: metal('machined', 0xb9bec8), roughness: 0.24, metalness: 1, roughnessMap: brushedTexture() }), { scale: 5, bump: 0.01, rough: 0.05, tarnish: 0.25, tint: [0.8, 0.78, 0.75], wear: { ...WEAR.steel, amount: 0.3 } }),
  /** Fût de stockage en acier peint, usé (texture complète : éclats, rouille, étiquette ; voir barrelTexture). */
  paintedDrum: () => {
    const surface = barrelSurfaceTexture();
    return detail(twoSided(P({ color: 0xffffff, map: barrelTexture(), roughnessMap: surface, metalnessMap: surface, roughness: 1, metalness: 1, clearcoat: 0.15, clearcoatRoughness: 0.45 })), { scale: 3, bump: 0.06, rough: 0.05 });
  },
  /** Peinture au pochoir posée sur une pièce (plan découpé par l'alpha de stencilTexture). */
  decal: (color = 0xe8e4d8) => S({ color, map: stencilTexture(), alphaTest: 0.5, roughness: 0.7, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2 }),
  /** Plastique moulé (boutons, capuchons, coques) : satiné, grain à peine sensible. */
  plastic: (color = 0x141518, roughness = 0.42) => detail(S({ color: tone(color), roughness, metalness: 0 }), { scale: 7, bump: 0.015, rough: 0.08, wear: WEAR.plastic }),
  /** Tôle perforée peinte (grilles d'enceintes, têtes de micro) : un carreau d'UV = 8 trous de large. */
  grille: (color = 0x4b4f56, metalness = 0.55) => detail(S({ color, map: grilleTexture(), roughness: 0.48, metalness }), { scale: 4, bump: 0.02, rough: 0.1, tarnish: 0.2, tint: [0.9, 0.88, 0.86] }),
  /** Toile de baffle d'ampli (tissée) : un carreau d'UV = 64 fils. */
  cloth: () => P({ color: 0xffffff, map: clothTexture(), roughness: 0.95, metalness: 0, sheen: 1, sheenRoughness: 0.5, sheenColor: 0x8a8a8a }),
  /** Feutre (têtes de mailloche, patins, étouffoirs) : duvet qui s'allume en lumière rasante. */
  felt: (color = 0xd9cfbd) => P({ color: tone(color), roughness: 1, metalness: 0, sheen: 1, sheenRoughness: 0.45, sheenColor: tone(color) }),
  /** Panneau sérigraphié de la console (voir CONSOLE) : aluminium anodisé, à peine verni. */
  consolePanel: () => detail(P({ color: 0xffffff, map: consoleTexture(), roughness: 0.5, metalness: 0.25, clearcoat: 0.15, clearcoatRoughness: 0.5 }), { scale: 5, bump: 0.008, rough: 0.08 }),
  /** Écran rétroéclairé de la console, sous sa vitre. */
  screen: (intensity = 1.4) => P({ color: 0x020203, roughness: 0.15, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, emissive: 0xffffff, emissiveMap: screenTexture(), emissiveIntensity: intensity }),
  rubber: () => detail(S({ color: 0x0b0c10, roughness: 0.85, metalness: 0 }), { scale: 5, bump: 0.1, rough: 0.1, tarnish: 0.4, tint: [1.7, 1.65, 1.55], wear: WEAR.rubber }),
  wood: (color = 0xb5562a) => detail(P({ color: woodTone(color), map: woodTexture(), roughness: 0.42, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.25 }), { scale: 3, bump: 0.01, rough: 0.08, wear: WEAR.wood }),
  paleWood: () => detail(S({ color: woodTone(0xf0d6a4), map: woodTexture(), roughness: 0.55 }), { scale: 3, bump: 0.01, rough: 0.08, wear: WEAR.wood }),
  /** Peau de fût : la vue y greffe sa vibration (voir drumsView.js), donc pas de grain ici. */
  skin: () => P({ color: 0xb8b1a2, map: drumheadTexture(), roughness: 0.66, metalness: 0, emissive: 0x000000, sheen: 0.6, sheenRoughness: 0.55, sheenColor: 0xfff4e0 }),
  ivory: () => detail(P({ color: 0xc9c5b8, roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.2, emissive: 0x000000 }), { scale: 6, bump: 0, rough: 0.12, wear: WEAR.lacquer }),
  ebony: () => detail(P({ color: 0x0c0c0f, roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.12, emissive: 0x000000 }), { scale: 6, bump: 0, rough: 0.12, wear: { ...WEAR.plastic, amount: 0.25 } }),
  glass: () =>
    rimmed(P({
      color: metal('glass', 0xbfd0ff),
      roughness: 0.04,
      metalness: 0,
      transparent: true,
      opacity: theme().glass?.opacity ?? 0.16,
      depthWrite: false,
      side: THREE.DoubleSide,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      envMapIntensity: theme().glass?.env ?? 2.2,
    })),
  /**
   * Verre de bols emboîtés (harmonica de verre) : vingt parois se superposent à l'image, presque
   * toujours vues en biais ; le verre ordinaire, opaque en biais, en ferait un bloc laiteux.
   * Une seule face, bien plus claire, bord à peine marqué.
   */
  bowlGlass: () =>
    rimmed(P({
      color: metal('glass', 0xbfd0ff),
      roughness: 0.04,
      metalness: 0,
      transparent: true,
      opacity: (theme().glass?.opacity ?? 0.16) / 4,
      depthWrite: false,
      side: THREE.FrontSide,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      envMapIntensity: theme().glass?.env ?? 2.2,
    }), 0.18),
  /** Surface lumineuse (éteinte par défaut) : l'intensité est pilotée par la vue. */
  /** Fond noir d'un alésage (bouche de tube) : matière à nœuds, donc fusionnable avec ses semblables. */
  bore: () => S({ color: 0x000000, roughness: 1, metalness: 0 }),
  glow: (color = 0xffffff, intensity = 0) => S({ color: 0x050506, roughness: 0.4, emissive: tone(color), emissiveIntensity: intensity }),
  /** Lumière pure additive (rayons, halos), ignorée par les ombres et l'occlusion. */
  light: (color = 0xffffff) =>
    lightMaterial({ color: tone(color), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
};

// Recette de chaque matériau (fabrique et arguments) : deux matériaux de même recette et
// de mêmes réglages s'affichent à l'identique, la fusion des pièces fixes (freeze.js) les
// confond. Sans cela, chaque pièce ayant son propre matériau, presque rien ne fusionnait.
// Les cymbales n'en ont pas : leurs sillons tournent autour de l'axe de chaque pièce.
//
// Changement de thème à chaud (voir onRetheme) : la fabrique est rejouée avec les mêmes
// arguments sous le nouveau thème, et le matériau en reprend la couleur et la lueur, si une vue
// ne les a pas changées entre-temps (une lueur animée, une teinte posée à la main gardent la leur).
// Les couleurs neuves sont mises en commun par recette le temps d'un changement de thème.
let fresh = new Map();
let freshTheme = null;
function freshLook(name, make, args) {
  if (freshTheme !== theme()) [fresh, freshTheme] = [new Map(), theme()];
  const key = args.every((a) => typeof a !== 'object') ? `${name}(${args.join(',')})` : null;
  if (key && fresh.has(key)) return fresh.get(key);
  const m = make(...args);
  const look = { color: m.color?.getHex(), emissive: m.emissive?.getHex(), opacity: m.opacity, env: m.envMapIntensity };
  m.dispose();
  if (key) fresh.set(key, look);
  return look;
}
for (const [name, make] of Object.entries(mat)) {
  mat[name] = (...args) => {
    const material = make(...args);
    // Les cymbales n'ont pas de recette : leurs sillons tournent autour de l'axe de chaque pièce.
    if (name !== 'cymbal') material.userData.recipe = `${name}(${args.join(',')})`;
    const made = { color: material.color?.getHex(), emissive: material.emissive?.getHex(), opacity: material.opacity, env: material.envMapIntensity };
    onRetheme(() => {
      const look = freshLook(name, make, args);
      if (material.opacity === made.opacity) material.opacity = made.opacity = look.opacity;
      if (material.envMapIntensity === made.env) material.envMapIntensity = made.env = look.env;
      if (material.color && material.color.getHex() === made.color) material.color.setHex((made.color = look.color));
      if (material.emissive && material.emissive.getHex() === made.emissive) material.emissive.setHex((made.emissive = look.emissive));
    });
    followedClones(material);
    return material;
  };
}

/**
 * Les copies d'un matériau de fabrique (pavillon cloné d'un tube, fusion des pièces fixes…)
 * suivent l'original au changement de thème, tant qu'une vue n'a pas changé leur couleur.
 */
function followedClones(material) {
  const clone = material.clone;
  material.clone = function () {
    const copy = clone.call(this);
    const made = { color: copy.color?.getHex() };
    onRetheme(() => {
      if (copy.color && copy.color.getHex() === made.color) copy.color.copy(material.color), (made.color = copy.color.getHex());
    });
    followedClones(copy);
    if (glassyKinds.has(material)) glassy(copy, glassyKinds.get(material));
    return copy;
  };
}

/**
 * Cristal : sous un thème qui le demande (`crystal[kind]`, voir theme.js), la pièce devient du
 * verre (transparente, plus opaque sur les bords qu'en face, polie, sans métal ni texture) ;
 * sous les autres, elle reste exactement le matériau d'origine. La couleur n'est pas touchée :
 * le verre prend la teinte que le thème donne à la matière (bois cérusé, or devenu platine…).
 * Le thème peut aussi teinter le verre (`tint` : verre fumé, par exemple) : la teinte passe
 * par un nœud de couleur, `color` reste celle de la matière (suivie par le changement de thème).
 * Le passage d'un état à l'autre recompile ce matériau (en arrière-plan) : seules ces pièces
 * l'attendent, un court instant, au changement de thème à chaud.
 * @param kind famille de pièces (`bars`, `bells`…), réglée par le thème
 */
const glassyKinds = new WeakMap();
const GLASS_KEYS = ['transparent', 'opacity', 'depthWrite', 'map', 'roughnessMap', 'metalnessMap', 'metalness', 'roughness', 'envMapIntensity', 'side'];
export function glassy(material, kind) {
  glassyKinds.set(material, kind);
  // Recette à part : la fusion des pièces fixes ne doit pas la confondre avec la matière d'origine.
  if (material.userData.recipe) material.userData.recipe += `|cristal:${kind}`;
  const solid = Object.fromEntries(GLASS_KEYS.map((k) => [k, material[k]]));
  let glass = false;
  const apply = () => {
    const look = theme().crystal?.[kind];
    if (Boolean(look) !== glass) {
      glass = Boolean(look);
      if (glass) {
        // Le rebord n'est lu que si le matériau est transparent : sans effet sur la version opaque.
        if (!material.opacityNode) rimmed(material, Math.max(0.75, look.opacity ?? 0.3)); // bords au moins aussi opaques que la face
        Object.assign(material, { transparent: true, depthWrite: false, map: null, roughnessMap: null, metalnessMap: null, metalness: 0, roughness: 0.04, side: THREE.DoubleSide });
        material.colorNode = look.tint === undefined ? null : nodes.tint(look.tint);
      } else {
        Object.assign(material, solid);
        material.colorNode = null;
      }
      material.needsUpdate = true;
    }
    if (glass) Object.assign(material, { opacity: look.opacity ?? 0.3, envMapIntensity: look.env ?? 2.5 });
  };
  apply();
  onRetheme(apply);
  return material;
}

/**
 * Lueur par instance : chaque instance d'un InstancedMesh s'allume dans sa propre couleur
 * (attribut `instanceGlow`, couleur × intensité, à poser sur la géométrie), en plus de
 * l'émissif du matériau. Une touche ou une lame qui s'éclaire n'a donc plus besoin de son
 * propre matériau, ni de son propre appel de rendu.
 */
export function instanceGlow(material) {
  return nodes.instanceGlow(material);
}

/**
 * Lueur par pièce d'un maillage fusionné (freeze.js) : chaque sommet porte le numéro de sa
 * pièce (attribut `glowSlot`), et une petite texture donne la lueur de chaque pièce,
 * recopiée de son matériau d'origine (que la vue continue d'animer) par `syncGlow()`.
 * @param source matériau dont le fusionné reprend l'apparence (sans sa lueur)
 * @param sources matériaux d'origine, dans l'ordre des numéros
 */
export function slotGlow(source, sources) {
  const material = source.clone();
  material.emissive.setRGB(0, 0, 0);
  material.emissiveIntensity = 1;
  // Une plage de la texture commune (un seul shader pour tous les fusionnés) ; si elle est
  // pleine, une texture propre.
  const slots = nodes.glowSlots(sources.length);
  const base = (material.glowBase = slots?.base ?? 0);
  const data = slots?.data ?? new Float32Array(sources.length * 4);
  const glow = slots?.texture ?? new THREE.DataTexture(data, sources.length, 1, THREE.RGBAFormat, THREE.FloatType);
  if (slots) material.addEventListener('dispose', slots.release);
  else glow.needsUpdate = true;
  material.syncGlow = () => {
    let changed = false;
    sources.forEach((m, i) => {
      const k = m.emissiveIntensity;
      const rgb = [m.emissive.r * k, m.emissive.g * k, m.emissive.b * k];
      for (let c = 0; c < 3; c++)
        if (data[(base + i) * 4 + c] !== rgb[c]) {
          data[(base + i) * 4 + c] = rgb[c];
          changed = true;
        }
    });
    if (changed) glow.needsUpdate = true;
  };
  return nodes.slotGlow(material, glow);
}

/** Chrome des billes, teinté par la couleur de l'instance et légèrement lumineux dans cette couleur. */
export function ballMaterial() {
  const material = S({ color: 0xffffff, metalness: 1, roughness: 0.14, envMapIntensity: 1.6 });
  return nodes.ballGlow(material);
}

/** Mécanisme de la machine unique : peintures et patines mates, une teinte par roue (instanceColor). */
export function mechanismMaterial(color = 0xffffff) {
  return detail(S({ color, roughness: 0.66, metalness: 0.3, envMapIntensity: 0.6 }), { scale: 3, bump: 0.035, rough: 0.12, tarnish: 0.35, tint: [0.7, 0.68, 0.66], wear: { ...WEAR.paintedIron, amount: 0.35 } });
}

/** Notes de la partition du cylindre (towerView.js) : émail teinté par l'instance, allumé par son attribut `instanceGlow`. */
export function scoreMaterial() {
  return nodes.scoreGlow(S({ color: 0xffffff, metalness: 0, roughness: 0.38 }));
}

/** Émail des billotes, avec leur visage (creatureSkin.js), pour un corps de rayon r. */
export function creatureMaterial(r) {
  const material = S({ color: 0xffffff, metalness: 0, roughness: 0.3, envMapIntensity: 0.9 });
  return nodes.creature(nodes.ballGlow(material), r);
}

/** Couleur vive poussée au-delà de 1 pour déclencher le halo (bloom). */
export const hdr = (color, gain) => color.clone().multiplyScalar(gain);

/** Active les ombres portées et reçues sur un objet et ses descendants opaques. */
export function shadowed(object) {
  object.traverse((o) => {
    if (o.isMesh && !o.material.transparent) o.castShadow = o.receiveShadow = true;
  });
  return object;
}

/** Marque un objet comme pur effet lumineux : hors export glTF et hors occlusion ambiante. */
export function fx(object) {
  object.userData.fx = true;
  return object;
}
