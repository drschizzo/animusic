// Bibliothèque de matériaux physiques et de textures procédurales (aucun fichier
// image : tout est dessiné une fois dans des canvas, puis partagé). Les matières ont un
// grain (voir `detail`) : relief fin et poli inégal, projetés dans le repère des pièces.

import * as THREE from 'three';
import { nodes, shared } from './gpu.js';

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
{
  const chunk = THREE.ShaderChunk.lights_physical_pars_fragment;
  const direct = 'void RE_Direct_Physical( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {';
  if (chunk.includes(direct) && !chunk.includes('lampMaterial')) {
    const min = LAMP_MIN_ROUGHNESS.toFixed(3);
    let patched = chunk.replace(
      direct,
      `${direct}\n\tPhysicalMaterial lampMaterial = material;\n\tlampMaterial.roughness = max( material.roughness, ${min} );\n\t#ifdef USE_CLEARCOAT\n\tlampMaterial.clearcoatRoughness = max( material.clearcoatRoughness, ${min} );\n\t#endif`,
    );
    const head = patched.indexOf(direct);
    const end = patched.indexOf('#define RE_Direct\t', head);
    const body = patched.slice(head, end).replace('reflectedLight.directSpecular += irradiance *', `reflectedLight.directSpecular += ${LAMP_SPECULAR.toFixed(3)} * irradiance *`).replace('clearcoatSpecularDirect += ccIrradiance *', `clearcoatSpecularDirect += ${LAMP_SPECULAR.toFixed(3)} * ccIrradiance *`).replace('BRDF_GGX_Clearcoat( directLight.direction, geometryViewDir, geometryClearcoatNormal, material )', 'BRDF_GGX_Clearcoat( directLight.direction, geometryViewDir, geometryClearcoatNormal, lampMaterial )').replace('BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material )', 'BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, lampMaterial )');
    patched = patched.slice(0, head) + body + patched.slice(end);
    THREE.ShaderChunk.lights_physical_pars_fragment = patched;
  }
}
nodes?.installLampModel(LAMP_MIN_ROUGHNESS, LAMP_SPECULAR);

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
  const e = 1 / 256;
  return pixelTexture('detail', 256, (u, v) => {
    const dx = (height(u + e, v) - height(u - e, v)) * 1.6;
    const dy = (height(u, v + e) - height(u, v - e)) * 1.6;
    const smudge = 0.55 * n(u * 4, v * 4, 4, 4) + 0.3 * n(u * 9, v * 9, 9, 9) + 0.15 * n(u * 20, v * 20, 20, 20);
    return [255 * Math.min(1, Math.max(0, 0.5 + dx)), 255 * Math.min(1, Math.max(0, 0.5 + dy)), 255 * smudge];
  });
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

export const tex = { console: consoleTexture, screen: screenTexture, grille: grilleTexture, cloth: clothTexture, stencil: stencilTexture, barrel: barrelTexture, wood: woodTexture, brushed: brushedTexture, blotch: blotchTexture, drumhead: drumheadTexture, detail: detailTexture };

// Sous WebGPURenderer (gpu.js), les matériaux retouchés sont des matériaux à nœuds.
const P = (o) => (nodes ? nodes.physical(o) : new THREE.MeshPhysicalMaterial(o));
const S = (o) => (nodes ? nodes.standard(o) : new THREE.MeshStandardMaterial(o));
/** Matériaux de base à retoucher hors de ce fichier (billes, sol, rayons…). */
export const base = { standard: S, physical: P, basic: (o) => (nodes ? nodes.basic(o) : new THREE.MeshBasicMaterial(o)) };

/**
 * Grain de surface : ajoute à une matière le relief fin et les marbrures de la texture
 * de détail. Aucune surface réelle n'est parfaitement lisse ni uniformément polie ; c'est
 * ce qui manque à une image de synthèse « propre ».
 *
 * La texture est projetée selon l'axe dominant de la normale, dans le repère de la pièce
 * et en mètres : même densité sur une tige et sur un socle, quels que soient leurs UV,
 * et le grain reste collé aux pièces qui bougent. Deux lectures de texture par pixel.
 *
 * @param scale répétitions par mètre (peu : un motif serré se voit dès qu'il est petit à
 *   l'écran, sa répétition dessine une trame) ; bump : force du relief ; rough :
 *   amplitude des variations de rugosité (marbrures)
 */
function detail(material, { scale = 8, bump = 0.2, rough = 0.1, tarnish = 0, tint = [1, 1, 1] } = {}) {
  // Le grain est exprimé dans le repère de la pièce : la fusion des pièces fixes le conserve.
  material.userData.freezable = true;
  if (nodes) return nodes.detail(material, detailTexture(), { scale, bump, rough, tarnish, tint });
  const uniforms = {
    tDetail: { value: detailTexture() },
    uDetail: { value: new THREE.Vector3(scale, bump, rough) },
    uTarnish: { value: new THREE.Vector4(...tint, tarnish) },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDetailP; varying vec3 vDetailN; varying mat3 vDetailBasis;')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvDetailN = objectNormal;\nvDetailBasis = normalMatrix;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvDetailP = position * vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform sampler2D tDetail; uniform vec3 uDetail; uniform vec4 uTarnish;\nvarying vec3 vDetailP; varying vec3 vDetailN; varying mat3 vDetailBasis;',
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        vec3 detailAxis = abs(vDetailN);
        vec3 detailDx = dFdx(vDetailP) * uDetail.x;
        vec3 detailDy = dFdy(vDetailP) * uDetail.x;
        vec3 detailQ = vDetailP * uDetail.x;
        vec2 detailUv;
        vec2 detailGx;
        vec2 detailGy;
        vec3 detailU;
        vec3 detailV;
        if (detailAxis.x > detailAxis.y && detailAxis.x > detailAxis.z) {
          detailUv = detailQ.yz; detailGx = detailDx.yz; detailGy = detailDy.yz; detailU = vDetailBasis[1]; detailV = vDetailBasis[2];
        } else if (detailAxis.y > detailAxis.z) {
          detailUv = detailQ.xz; detailGx = detailDx.xz; detailGy = detailDy.xz; detailU = vDetailBasis[0]; detailV = vDetailBasis[2];
        } else {
          detailUv = detailQ.xy; detailGx = detailDx.xy; detailGy = detailDy.xy; detailU = vDetailBasis[0]; detailV = vDetailBasis[1];
        }
        // Deux lectures : le grain fin, et la même texture tournée de 37° et trois fois
        // plus large pour les grandes variations. Leurs périodes n'ont aucun rapport, le
        // carreau de la texture ne se retrouve donc nulle part (une seule lecture répétée
        // dessine un quadrillage sur les grandes faces). Dérivées explicites : le choix de
        // l'axe ne crée pas de couture de filtrage.
        const mat2 detailTurn = mat2(0.2954, 0.2225, -0.2225, 0.2954);
        vec4 detailFine = textureGrad(tDetail, detailUv, detailGx, detailGy);
        vec4 detailBroad = textureGrad(tDetail, detailTurn * detailUv + vec2(0.37, 0.61), detailTurn * detailGx, detailTurn * detailGy);
        vec2 detailBroadSlope = (detailBroad.rg - 0.5) * mat2(0.7986, 0.6018, -0.6018, 0.7986);
        vec2 detailSlopeSum = (detailFine.rg - 0.5) + 0.7 * detailBroadSlope;
        roughnessFactor = clamp(roughnessFactor + (detailBroad.b - 0.5) * 2.0 * uDetail.z, 0.04, 1.0);
        // Usure de la teinte, par plaques (les mêmes marbrures).
        diffuseColor.rgb *= mix(vec3(1.0), uTarnish.rgb, smoothstep(0.42, 0.78, detailBroad.b) * uTarnish.w);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        vec2 detailSlope = detailSlopeSum * 2.0 * uDetail.y;
        vec3 detailBent = normal - (normalize(detailU) * detailSlope.x + normalize(detailV) * detailSlope.y);
        normal = detailBent / max(length(detailBent), 1e-4);`,
      );
  };
  return material;
}

/**
 * Verre : presque invisible de face, de plus en plus présent vers les bords, où le regard
 * le traverse en biais. C'est ce contour qui fait lire un tube comme un tube de verre et
 * non comme un voile uniforme.
 */
function rimmed(material, edge = 0.7) {
  material.userData.freezable = true;
  if (nodes) return nodes.rimmed(material, edge);
  const uniforms = { uRim: { value: edge } };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uRim;')
      .replace(
        '#include <opaque_fragment>',
        `float rimGlance = 1.0 - saturate(abs(dot(normalize(vViewPosition), normal)));
        diffuseColor.a = mix(diffuseColor.a, uRim, rimGlance * rimGlance * rimGlance);
        #include <opaque_fragment>`,
      );
  };
  return material;
}

/**
 * Métal tourné (cymbales) : sillons concentriques autour de l'axe y de la pièce. Ils
 * étirent les reflets en éventail, comme sur une vraie cymbale, et se fondent en un
 * simple satiné quand ils deviennent plus fins que le pixel.
 * @param pitch écart entre deux sillons (m)
 */
function lathed(material, pitch = 0.006) {
  // uShimmer (force, phase) : vibration après une frappe, pilotée par la vue.
  const uniforms = (material.userData.lathe = shared({ uLathe: { value: new THREE.Vector2((2 * Math.PI) / pitch, 0.3) }, uShimmer: { value: new THREE.Vector2(0, 0) } }));
  material.userData.freezable = true;
  if (nodes) return nodes.lathed(material, uniforms);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLatheP; varying mat3 vLatheBasis;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLatheP = position;\nvLatheBasis = normalMatrix;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec2 uLathe; uniform vec2 uShimmer;\nvarying vec3 vLatheP; varying mat3 vLatheBasis;')
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float latheR = length(vLatheP.xz);
        float lathePhase = latheR * uLathe.x;
        float latheSharp = 1.0 - smoothstep(0.8, 2.4, fwidth(lathePhase));
        // Bandes larges : le tour laisse des zones plus ou moins polies.
        roughnessFactor = clamp(roughnessFactor + 0.07 * sin(latheR * 71.0) * sin(latheR * 23.0 + 1.3), 0.04, 1.0);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        vec3 latheOut = vLatheBasis * vec3(vLatheP.x, 0.0, vLatheP.z);
        latheOut /= max(length(latheOut), 1e-5);
        // Chaque sillon renvoie la lumière un peu plus vers le centre ou vers le bord : le
        // reflet d'un projecteur s'étire en éventail le long du rayon. Quand les sillons
        // passent sous le pixel, on tire leur pente au hasard par pixel : l'éventail
        // reste, en grain fin, au lieu de se moirer ou de s'éteindre.
        float latheDither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 2.0 - 1.0;
        vec3 latheBent = normal - latheOut * mix(latheDither, cos(lathePhase), latheSharp) * uLathe.y;
        // Vibration : des ondes tournent autour de la cymbale et font courir les reflets,
        // surtout vers le bord (le centre est tenu par le pied).
        vec3 latheAround = vLatheBasis * vec3(-vLatheP.z, 0.0, vLatheP.x);
        latheAround /= max(length(latheAround), 1e-5);
        float latheAngle = atan(vLatheP.z, vLatheP.x);
        float latheWave = sin(latheAngle * 5.0 + uShimmer.y) * sin(latheR * 38.0 - uShimmer.y * 0.6) + 0.6 * sin(latheAngle * 3.0 - uShimmer.y * 1.7);
        latheBent += (latheOut * 0.5 + latheAround) * latheWave * uShimmer.x * 0.22 * smoothstep(0.03, 0.3, latheR);
        normal = latheBent / max(length(latheBent), 1e-4);`,
      );
  };
  return material;
}

const lightMaterial = (o) => (nodes ? nodes.seeThrough(nodes.basic(o)) : new THREE.MeshBasicMaterial(o));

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

/** Fabriques de matériaux : chaque appel rend un matériau neuf (textures partagées). */
export const mat = {
  chrome: () => detail(S({ color: 0xdfe3ec, roughness: 0.12, metalness: 1 }), { scale: 3, bump: 0, rough: 0.07, tarnish: 0.3, tint: [0.78, 0.77, 0.76] }),
  /** Métaux brossés : stries (carte de rugosité), traces de doigts et micro-relief par-dessus. */
  steel: () => detail(S({ color: 0x9aa1b2, roughness: 0.5, metalness: 1, roughnessMap: brushedTexture() }), { scale: 6, bump: 0.035, rough: 0.1, tarnish: 0.35, tint: [0.72, 0.69, 0.66] }),
  /** Fonte peinte au four : grain de poudre, poli inégal. */
  gunmetal: () => detail(S({ color: 0x23262f, roughness: 0.55, metalness: 0.9, roughnessMap: brushedTexture() }), { scale: 4.5, bump: 0.14, rough: 0.14, tarnish: 0.35, tint: [1.35, 1.3, 1.22] }),
  brass: () => detail(S({ color: 0xe0ac4a, roughness: 0.42, metalness: 1, roughnessMap: brushedTexture() }), { scale: 6, bump: 0.035, rough: 0.12, tarnish: 0.6, tint: [0.62, 0.55, 0.4] }),
  /** Bronze de cymbale, tourné : sillons concentriques autour de l'axe de la pièce. */
  cymbal: () => lathed(S({ color: 0xc8a258, roughness: 0.24, metalness: 1, emissive: 0x000000, side: THREE.DoubleSide })),
  /** Cuivre martelé : mille petits coups de marteau, relief large et marqué. */
  hammered: (color = 0xc9764e) => detail(S({ color, roughness: 0.34, metalness: 1 }), { scale: 2.2, bump: 0.55, rough: 0.1 }),
  copper: () => detail(S({ color: 0xd9825a, roughness: 0.3, metalness: 1, roughnessMap: brushedTexture() }), { scale: 6, bump: 0.035, rough: 0.12, tarnish: 0.55, tint: [0.55, 0.44, 0.4] }),
  gold: () => detail(S({ color: 0xffcf6a, roughness: 0.16, metalness: 1 }), { scale: 3, bump: 0, rough: 0.07, tarnish: 0.3, tint: [0.78, 0.7, 0.55] }),
  /** Laque sous vernis (fûts de batterie, carrosserie) : vernis tendu, poli marbré dessous. */
  lacquer: (color, metalness = 0.55) =>
    detail(P({ color, roughness: 0.42, metalness, clearcoat: 1, clearcoatRoughness: 0.06 }), { scale: 2.5, bump: 0.03, rough: 0.12 }),
  /** Carter d'aluminium moulé, peint gris chaud (bras des robots). */
  shell: () => detail(P({ color: 0xb4b0a6, roughness: 0.5, metalness: 0, clearcoat: 0.3, clearcoatRoughness: 0.35 }), { scale: 5, bump: 0.14, rough: 0.12 }),
  /** Émail de machine sur fonte : peinture épaisse et tendue, vernis satiné, grain à peine sensible. */
  enamel: (color = 0x24453a) =>
    detail(twoSided(P({ color, roughness: 0.4, metalness: 0.05, clearcoat: 0.7, clearcoatRoughness: 0.22 })), { scale: 2.2, bump: 0.012, rough: 0.05 }),
  /** Fonte noircie (bâtis, socles) : mate, à peine métallique, grain de fonderie discret. */
  castIron: () => detail(twoSided(S({ color: 0x1b1c1f, roughness: 0.58, metalness: 0.6 })), { scale: 3, bump: 0.035, rough: 0.08, tarnish: 0.4, tint: [1.45, 1.38, 1.28] }),
  /** Acier usiné (arbres, axes, pièces tournées) : poli de tour, reflets nets. */
  machined: () => detail(S({ color: 0xb9bec8, roughness: 0.24, metalness: 1, roughnessMap: brushedTexture() }), { scale: 5, bump: 0.01, rough: 0.05, tarnish: 0.25, tint: [0.8, 0.78, 0.75] }),
  /** Fût de stockage en acier peint, usé (texture complète : éclats, rouille, étiquette ; voir barrelTexture). */
  paintedDrum: () => {
    const surface = barrelSurfaceTexture();
    return detail(twoSided(P({ color: 0xffffff, map: barrelTexture(), roughnessMap: surface, metalnessMap: surface, roughness: 1, metalness: 1, clearcoat: 0.15, clearcoatRoughness: 0.45 })), { scale: 3, bump: 0.06, rough: 0.05 });
  },
  /** Peinture au pochoir posée sur une pièce (plan découpé par l'alpha de stencilTexture). */
  decal: (color = 0xe8e4d8) => S({ color, map: stencilTexture(), alphaTest: 0.5, roughness: 0.7, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2 }),
  /** Plastique moulé (boutons, capuchons, coques) : satiné, grain à peine sensible. */
  plastic: (color = 0x141518, roughness = 0.42) => detail(S({ color, roughness, metalness: 0 }), { scale: 7, bump: 0.015, rough: 0.08 }),
  /** Tôle perforée peinte (grilles d'enceintes, têtes de micro) : un carreau d'UV = 8 trous de large. */
  grille: (color = 0x4b4f56, metalness = 0.55) => detail(S({ color, map: grilleTexture(), roughness: 0.48, metalness }), { scale: 4, bump: 0.02, rough: 0.1, tarnish: 0.2, tint: [0.9, 0.88, 0.86] }),
  /** Toile de baffle d'ampli (tissée) : un carreau d'UV = 64 fils. */
  cloth: () => S({ color: 0xffffff, map: clothTexture(), roughness: 0.95, metalness: 0 }),
  /** Panneau sérigraphié de la console (voir CONSOLE) : aluminium anodisé, à peine verni. */
  consolePanel: () => detail(P({ color: 0xffffff, map: consoleTexture(), roughness: 0.5, metalness: 0.25, clearcoat: 0.15, clearcoatRoughness: 0.5 }), { scale: 5, bump: 0.008, rough: 0.08 }),
  /** Écran rétroéclairé de la console, sous sa vitre. */
  screen: (intensity = 1.4) => P({ color: 0x020203, roughness: 0.15, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, emissive: 0xffffff, emissiveMap: screenTexture(), emissiveIntensity: intensity }),
  rubber: () => detail(S({ color: 0x0b0c10, roughness: 0.85, metalness: 0 }), { scale: 5, bump: 0.3, rough: 0.1, tarnish: 0.4, tint: [1.7, 1.65, 1.55] }),
  wood: (color = 0xb5562a) => P({ color, map: woodTexture(), roughness: 0.42, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.25 }),
  paleWood: () => S({ color: 0xf0d6a4, map: woodTexture(), roughness: 0.55 }),
  /** Peau de fût : la vue y greffe sa vibration (voir drumsView.js), donc pas de grain ici. */
  skin: () => S({ color: 0xdcd8cc, map: drumheadTexture(), roughness: 0.66, metalness: 0, emissive: 0x000000 }),
  ivory: () => detail(P({ color: 0xc9c5b8, roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.2, emissive: 0x000000 }), { scale: 6, bump: 0, rough: 0.12 }),
  ebony: () => detail(P({ color: 0x0c0c0f, roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.12, emissive: 0x000000 }), { scale: 6, bump: 0, rough: 0.12 }),
  glass: () =>
    rimmed(P({
      color: 0xbfd0ff,
      roughness: 0.04,
      metalness: 0,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      side: THREE.DoubleSide,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      envMapIntensity: 2.2,
    })),
  /** Surface lumineuse (éteinte par défaut) : l'intensité est pilotée par la vue. */
  glow: (color = 0xffffff, intensity = 0) => S({ color: 0x050506, roughness: 0.4, emissive: color, emissiveIntensity: intensity }),
  /** Lumière pure additive (rayons, halos), ignorée par les ombres et l'occlusion. */
  light: (color = 0xffffff) =>
    lightMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
};

// Recette de chaque matériau (fabrique et arguments) : deux matériaux de même recette et
// de mêmes réglages s'affichent à l'identique, la fusion des pièces fixes (freeze.js) les
// confond. Sans cela, chaque pièce ayant son propre matériau, presque rien ne fusionnait.
// Les cymbales n'en ont pas : leurs sillons tournent autour de l'axe de chaque pièce.
for (const [name, make] of Object.entries(mat)) {
  if (name === 'cymbal') continue;
  mat[name] = (...args) => {
    const material = make(...args);
    material.userData.recipe = `${name}(${args.join(',')})`;
    return material;
  };
}

/**
 * Lueur par instance : chaque instance d'un InstancedMesh s'allume dans sa propre couleur
 * (attribut `instanceGlow`, couleur × intensité, à poser sur la géométrie), en plus de
 * l'émissif du matériau. Une touche ou une lame qui s'éclaire n'a donc plus besoin de son
 * propre matériau, ni de son propre appel de rendu.
 */
export function instanceGlow(material) {
  if (nodes) return nodes.instanceGlow(material);
  const previous = material.onBeforeCompile;
  const previousKey = previous.toString();
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 instanceGlow;\nvarying vec3 vInstanceGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvInstanceGlow = instanceGlow;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vInstanceGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vInstanceGlow;');
  };
  material.customProgramCacheKey = () => `instance-glow|${previousKey}`;
  return material;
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
  if (Object.hasOwn(source, 'onBeforeCompile')) material.onBeforeCompile = source.onBeforeCompile;
  if (Object.hasOwn(source, 'customProgramCacheKey')) material.customProgramCacheKey = source.customProgramCacheKey;
  material.emissive.setRGB(0, 0, 0);
  material.emissiveIntensity = 1;
  // WebGPU : une plage de la texture commune (un seul shader pour tous les fusionnés).
  const slots = nodes?.glowSlots(sources.length);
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
  if (nodes) return nodes.slotGlow(material, glow);
  const previous = material.onBeforeCompile;
  const previousKey = previous.toString();
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    shader.uniforms.tSlotGlow = { value: glow };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float glowSlot;\nuniform sampler2D tSlotGlow;\nvarying vec3 vSlotGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSlotGlow = texelFetch(tSlotGlow, ivec2(int(glowSlot + 0.5), 0), 0).rgb;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSlotGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vSlotGlow;');
  };
  material.customProgramCacheKey = () => `slot-glow|${previousKey}`;
  return material;
}

/** Chrome des billes, teinté par la couleur de l'instance et légèrement lumineux dans cette couleur. */
export function ballMaterial() {
  const material = S({ color: 0xffffff, metalness: 1, roughness: 0.14, envMapIntensity: 1.6 });
  if (nodes) return nodes.ballGlow(material);
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n#ifdef USE_COLOR\ntotalEmissiveRadiance += vColor.rgb * 0.4;\n#endif',
    );
  };
  return material;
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
