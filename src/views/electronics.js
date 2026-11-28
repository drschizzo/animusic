// Matériel de sonorisation sur le plateau : console de mixage et son rack de périphériques,
// pieds de micro tournés vers les instruments, retours de scène, ampli, boîtier de scène et
// touret de multipaire, et les câbles qui vont avec. Comme les autres coulisses (backstage.js),
// rien n'y joue : ces objets disent qu'on enregistre et qu'on sonorise l'orchestre.
//
// Chaque fonction construit dans le repère local d'un objet, face avant vers +z, avec
// `add(mesh, x, y, z)` et `add.frame(matrice, construire)` (voir buildProps). Toutes les pièces
// sont fusionnées par matériau.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mat, CONSOLE } from '../render/materials.js';
import { rod as fullRod, V } from './parts.js';

const UP = new THREE.Vector3(0, 1, 0);
// Les pièces de moins d'un centimètre (diodes, repères, touches) n'ont pas besoin d'arêtes
// arrondies : une boîte simple a 36 sommets, une boîte arrondie dix fois plus.
const box = (w, h, d, radius, material, segments = 1) =>
  new THREE.Mesh(Math.min(w, h, d) < 0.01 && Math.max(w, h, d) < 0.03 ? new THREE.BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, segments, Math.min(radius, w / 2, h / 2, d / 2)), material);
const rod = (a, b, radius, material, segments = 8) => fullRod(a, b, radius, material, segments);
const cyl = (r0, r1, h, material, segments = 16, open = false) => new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, h, segments, 1, open), material);
const hash = (k, salt) => {
  const x = Math.sin(k * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
};
/** Oriente une pièce construite le long de +y vers `dir`, centrée en `at`. */
const aim = (mesh, at, dir) => {
  mesh.quaternion.setFromUnitVectors(UP, dir.clone().normalize());
  mesh.position.copy(at);
  return mesh;
};
/** Repère tourné autour de x (pente d'une console, face d'un retour) et posé en (x, y, z). */
const tilted = (angle, x, y, z) => new THREE.Matrix4().makeRotationX(angle).setPosition(x, y, z);
const scaleUV = (geometry, su, sv) => {
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  return geometry;
};

/**
 * Prisme : profil [[z, y], …] (vue de côté) extrudé sur la largeur, arêtes chanfreinées vers
 * l'intérieur (le profil reste l'encombrement exact).
 */
function prism(profile, width, material, bevel = 0.006) {
  const shape = new THREE.Shape(profile.map(([z, y]) => new THREE.Vector2(-z, y)));
  const depth = width - 2 * bevel;
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 1 });
  g.rotateY(Math.PI / 2);
  g.translate(-depth / 2, 0, 0);
  return new THREE.Mesh(g, material);
}

/** Câble : tube souple le long des points (courbe centripète, sans boucle parasite). */
function cable(add, m, points, radius = 0.004, material = m.rubber) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  const segments = Math.max(8, Math.ceil(curve.getLength() / 0.025));
  add(new THREE.Mesh(new THREE.TubeGeometry(curve, segments, radius, 6, false), material), 0, 0, 0);
}

/**
 * Longueur de câble lovée au sol : quelques spires inégales posées les unes sur les autres.
 * Rend les points du lovage, du dessus (où arrive le câble) au dessous (le bout s'y cache).
 */
function coilPoints(cx, cz, r, turns, radius, seed, from = 0) {
  const pts = [];
  const steps = Math.ceil(turns * 18);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = from + t * turns * Math.PI * 2;
    const rr = r * (1 + 0.12 * Math.sin(a * 1.7 + seed) + 0.06 * Math.sin(a * 3.1 + seed * 2));
    const y = radius + 0.0005 + (1 - t) * (turns - 1) * radius * 1.7;
    pts.push(V(cx + Math.cos(a) * rr, y, cz + Math.sin(a) * rr));
  }
  return pts;
}

/** Matériaux du matériel de sonorisation (s'ajoutent à ceux des coulisses). */
export function electronicMaterials() {
  const tolex = mat.rubber();
  tolex.color.set(0x16171a);
  tolex.roughness = 0.74; // vinyle grainé des amplis, peinture polyurée des retours
  const pad = mat.rubber();
  pad.color.set(0x121214);
  pad.roughness = 0.5; // simili-cuir de l'accoudoir
  const cheek = mat.wood(0x4a2a18);
  cheek.clearcoat = 0.35;
  cheek.roughness = 0.5;
  return {
    console: mat.gunmetal(), // caisson de la console, faces des périphériques
    cheek, // joues de bois de la console
    panel: mat.consolePanel(), // pente sérigraphiée
    screen: mat.screen(), // écrans rétroéclairés
    knob: mat.plastic(0x131417, 0.42),
    caps: {
      red: mat.plastic(0xb5332b, 0.38),
      blue: mat.plastic(0x2c5aa0, 0.38),
      green: mat.plastic(0x3a8448, 0.38),
      yellow: mat.plastic(0xd7a326, 0.38),
      white: mat.plastic(0xdcd9cf, 0.4),
      grey: mat.plastic(0x7e8288, 0.4),
    },
    ledG: mat.glow(0x3dff72, 2.6),
    ledY: mat.glow(0xffbf3a, 2.6),
    ledR: mat.glow(0xff3424, 2.6),
    ledOff: mat.plastic(0x0d0e10, 0.25),
    grille: mat.grille(), // tôle perforée noire des retours
    micGrille: mat.grille(0xc2c6cc, 1), // tête de micro, acier argenté
    cloth: mat.cloth(), // toile de l'ampli
    tolex,
    pad,
    chrome: mat.chrome(),
    machined: mat.machined(),
    gold: Object.assign(mat.brass(), { roughness: 0.34 }), // façade brossée de l'ampli
    box: mat.enamel(0x2c333d), // tôle peinte du boîtier de scène
  };
}

// ---------------------------------------------------------------------------------------
// Console de mixage
// ---------------------------------------------------------------------------------------

/** Bouton rotatif posé en (x, 0, z) du repère courant, axe +y ; t ∈ [0, 1] : sa position. */
function knob(add, m, x, z, t, cap, { size = 1 } = {}) {
  const s = size;
  // Jupe et corps sans faces cachées (dessous, haut du corps sous le capuchon).
  add(cyl(0.0105 * s, 0.011 * s, 0.003 * s, m.knob, 12), x, 0.0015 * s, z); // jupe
  add(cyl(0.0074 * s, 0.0086 * s, 0.015 * s, m.knob, 12, true), x, 0.003 * s + 0.0075 * s, z);
  add(cyl(0.0068 * s, 0.0068 * s, 0.0016 * s, m.caps[cap], 12), x, 0.0188 * s, z);
  // Repère blanc (noir sur un capuchon blanc), du centre vers le bord, à l'angle du bouton.
  const phi = (t - 0.5) * ((Math.PI * 5) / 3);
  const p = box(0.0013 * s, 0.0008 * s, 0.0055 * s, 0.0003, cap === 'white' ? m.knob : m.caps.white);
  p.rotation.y = -phi;
  add(p, x + Math.sin(phi) * 0.0034 * s, 0.0198 * s, z - Math.cos(phi) * 0.0034 * s);
}

/** Bouton-poussoir rectangulaire, allumé ou non. */
function key(add, material, x, z, w = 0.012, d = 0.009) {
  add(box(w, 0.006, d, 0.0016, material), x, 0.003, z);
}

/** Fader : tirette sur sa coulisse ; t : position (0 en bas, 1 en haut de la course). */
function fader(add, m, x, t, cap) {
  const L = CONSOLE.length;
  const [a, b] = CONSOLE.fader;
  const s = b - 0.008 - (b - a - 0.016) * t;
  const z = -L / 2 + s * L;
  add(box(0.003, 0.008, 0.006, 0.0008, m.knob), x, 0.002, z); // tige
  add(box(0.017, 0.011, 0.024, 0.0035, m.caps[cap], 2), x, 0.0105, z);
  add(box(0.0155, 0.0008, 0.0016, 0.0003, cap === 'white' ? m.knob : m.caps.white), x, 0.0164, z);
}

/**
 * Console de mixage numérique sur son piétement : caisson, joues de bois, pente sérigraphiée à
 * 16 tranches (boutons et faders posés sur leurs graduations), section maître avec écran, pont
 * de vumètres à diodes, accoudoir, lampe à col de cygne et faisceau de câbles qui part derrière.
 * Le pupitre fait face à +z (l'ingénieur du son est côté public).
 */
export function mixingConsole(add, m, seed, plug = (i) => ({ at: V(-0.95 + i * 0.04, 0.215 + (i % 2) * 0.045, -0.234), dir: V(0, 0, -1) })) {
  const C = CONSOLE;
  const span = C.strips * C.pitch + C.masterW; // largeur sérigraphiée
  const W = span + 0.024; // caisson
  const y0 = 0.74; // dessous du caisson
  // Piétement : deux cadres de tube carré noir, entretoise arrière, patins de caoutchouc.
  for (const sx of [-1, 1]) {
    const x = sx * (W / 2 - 0.1);
    for (const z of [-0.27, 0.25]) add(box(0.035, y0 - 0.02, 0.035, 0.004, m.iron), x, (y0 - 0.02) / 2 + 0.01, z);
    add(box(0.035, 0.03, 0.6, 0.004, m.iron), x, y0 - 0.015, -0.01);
    add(box(0.04, 0.03, 0.66, 0.004, m.iron), x, 0.025, -0.01);
    for (const z of [-0.31, 0.29]) add(box(0.05, 0.012, 0.05, 0.004, m.rubber), x, 0.006, z);
  }
  add(box(W - 0.2, 0.035, 0.035, 0.004, m.iron), 0, 0.32, -0.27);
  add(box(W - 0.2, 0.03, 0.03, 0.004, m.iron), 0, y0 - 0.015, -0.27);
  // Caisson : profil de côté (avant, pente, pont des vumètres), et ses deux joues de bois.
  const profile = [[0.36, 0], [0.36, 0.058], [0.27, 0.06], [-0.21, 0.155], [-0.26, 0.3], [-0.36, 0.3], [-0.36, 0]];
  add.frame(new THREE.Matrix4().makeTranslation(0, y0, 0), () => {
    add(prism(profile, W, m.console, 0.006), 0, 0, 0);
    const cheekProfile = [[0.372, -0.012], [0.372, 0.075], [0.28, 0.078], [-0.2, 0.175], [-0.25, 0.315], [-0.372, 0.315], [-0.372, -0.012]];
    for (const sx of [-1, 1]) add(prism(cheekProfile, 0.032, m.cheek, 0.005), sx * (W / 2 + 0.016), 0, 0);
    // Accoudoir rembourré sur le bord avant.
    add(new THREE.Mesh(new RoundedBoxGeometry(W - 0.004, 0.034, 0.095, 3, 0.014), m.pad), 0, 0.058 + 0.017, 0.315);
  });
  // Pente : repère x en travers, z le long de la pente (vers l'avant), y normal au panneau.
  const dz = 0.27 + 0.21;
  const dy = 0.155 - 0.06;
  const alpha = Math.atan2(dy, dz);
  const L = C.length;
  add.frame(tilted(alpha, 0, y0 + (0.06 + 0.155) / 2 + 0.0006, (0.27 - 0.21) / 2), () => {
    const plane = new THREE.PlaneGeometry(span, L);
    plane.rotateX(-Math.PI / 2);
    add(new THREE.Mesh(plane, m.panel), 0, 0, 0);
    const Z = (s) => -L / 2 + s * L;
    const x0 = -span / 2;
    for (let c = 0; c < C.strips; c++) {
      const x = x0 + (c + 0.5) * C.pitch;
      const h = (q) => hash(seed * 100 + c, q);
      const live = c < 14; // deux tranches de réserve, faders en bas, sourdines allumées
      knob(add, m, x, Z(C.gain), 0.35 + 0.4 * h(1), 'red');
      key(add, h(2) < 0.6 ? m.caps.grey : m.ledY, x - 0.02, Z(C.hpf), 0.011, 0.008);
      add(box(0.003, 0.002, 0.003, 0.0006, live && h(9) < 0.8 ? m.ledG : m.ledOff), x + 0.02, 0.001, Z(C.hpf)); // signal
      ['blue', 'green', 'green', 'yellow'].forEach((cap, i) => knob(add, m, x, Z(C.eq[i]), 0.5 + (h(3 + i) - 0.5) * 0.5, cap));
      C.aux.forEach((s, i) => knob(add, m, x, Z(s), 0.15 + 0.6 * h(7 + i), 'white'));
      knob(add, m, x, Z(C.pan), 0.5 + (h(10) - 0.5) * 0.7, 'grey');
      key(add, !live || h(11) < 0.15 ? m.ledR : m.caps.grey, x - 0.015, Z(C.buttons));
      key(add, h(12) < 0.08 ? m.ledY : m.caps.grey, x + 0.015, Z(C.buttons));
      fader(add, m, x, live ? 0.62 + 0.2 * h(13) : 0.02, 'grey');
    }
    // Section maître : écran sous sa vitre, deux boutons, six touches, faders rouges.
    const mx = x0 + C.strips * C.pitch;
    const mw = C.masterW;
    const screen = new THREE.PlaneGeometry(mw - 0.034, (C.screen[1] - C.screen[0]) * L);
    screen.rotateX(-Math.PI / 2);
    add(new THREE.Mesh(screen, m.screen), mx + mw / 2, 0.0012, Z((C.screen[0] + C.screen[1]) / 2));
    knob(add, m, mx + mw * 0.28, Z(C.masterKnobs), 0.4, 'white', { size: 1.1 });
    knob(add, m, mx + mw * 0.72, Z(C.masterKnobs), 0.7, 'grey', { size: 1.1 });
    for (let i = 0; i < 6; i++) key(add, i === 0 || i === 4 ? m.ledG : m.caps.grey, mx + mw * (0.2 + 0.3 * (i % 3)), Z(C.masterKeys[Math.floor(i / 3)]), 0.022, 0.011);
    for (const f of [0.3, 0.7]) fader(add, m, mx + mw * f, 0.8, 'red');
  });
  // Pont des vumètres : une échelle de 12 diodes par tranche, et deux pour la sortie générale.
  const beta = -Math.atan2(0.26 - 0.21, 0.3 - 0.155);
  add.frame(tilted(beta, 0, y0 + (0.155 + 0.3) / 2, -(0.21 + 0.26) / 2 + 0.0025), () => {
    const faceH = Math.hypot(0.05, 0.145);
    add(box(span, faceH - 0.03, 0.004, 0.001, m.ledOff), 0, 0, 0.001); // fenêtre noire
    const ladder = (x, level, w = 0.009) => {
      for (let i = 0; i < 12; i++) {
        const lit = i < level;
        const material = !lit ? m.ledOff : i >= 10 ? m.ledR : i >= 7 ? m.ledY : m.ledG;
        add(box(w, 0.0055, 0.003, 0.0006, material), x, -0.052 + i * 0.0095, 0.004);
      }
    };
    for (let c = 0; c < C.strips; c++) ladder(-span / 2 + (c + 0.5) * C.pitch, c < 14 ? 3 + Math.floor(hash(seed * 50 + c, 20) * 6) : 0);
    const mx = -span / 2 + C.strips * C.pitch;
    ladder(mx + C.masterW * 0.38, 8, 0.012);
    ladder(mx + C.masterW * 0.62, 7, 0.012);
  });
  // Lampe à col de cygne, branchée sur le pont, penchée sur les faders.
  const lx = span / 2 - 0.06;
  const neck = [V(lx, y0 + 0.3, -0.31), V(lx, y0 + 0.38, -0.305), V(lx - 0.02, y0 + 0.44, -0.25), V(lx - 0.045, y0 + 0.455, -0.15), V(lx - 0.06, y0 + 0.43, -0.085)];
  add(cyl(0.012, 0.012, 0.018, m.steel, 16), lx, y0 + 0.309, -0.31);
  cable(add, m, neck, 0.0035, m.iron);
  const tip = neck[neck.length - 1];
  const dir = tip.clone().sub(neck[neck.length - 2]).normalize();
  add(aim(cyl(0.011, 0.013, 0.04, m.iron, 16), tip.clone().addScaledVector(dir, 0.02), dir), 0, 0, 0);
  add(aim(cyl(0.0105, 0.0105, 0.002, m.glow, 16), tip.clone().addScaledVector(dir, 0.0405), dir), 0, 0, 0);
  // Faisceau : cinq câbles sortent du panneau arrière, tombent, filent au sol derrière le rack
  // et remontent se brancher sur sa plaque arrière (en `plug`, dans le repère de la console).
  for (let i = 0; i < 5; i++) {
    const x = -W / 2 + 0.25 + i * 0.05;
    const r = i === 2 ? 0.007 : 0.0045;
    const y = y0 + 0.06 + 0.035 * (i % 3);
    const { at, dir } = plug(i); // prise du rack et sa normale, dans le repère de la console
    const out = (d, dy = 0) => at.clone().addScaledVector(dir, d).add(V(0, dy, 0));
    add(cyl(0.009, 0.009, 0.02, m.steel, 12), x, y, -0.37, Math.PI / 2); // fiches
    add(aim(cyl(0.009, 0.009, 0.03, m.steel, 12), out(0.015), dir), 0, 0, 0);
    const fz = -0.47 - i * 0.012;
    const px = at.x;
    cable(add, m, [V(x, y, -0.38), V(x, y - 0.03, -0.42), V(x - 0.01, y0 * 0.45, fz + 0.01), V(x - 0.04, r + 0.0005, fz), V((x + px) / 2, r + 0.0005, Math.min(fz + 0.01, out(0.2).z)), out(0.13).setY(r + 0.0005), out(0.1, -at.y + r + 0.05), out(0.06, -0.02), out(0.03)], r);
  }
}

// ---------------------------------------------------------------------------------------
// Rack de périphériques
// ---------------------------------------------------------------------------------------

const U = 0.0445; // une unité de rack

/** Façade d'appareil 19" de `n` unités, posée en (0, y) du repère du rack, face avant en z. */
function rackUnit(add, m, y, n, z, kind, seed) {
  const W = 0.482;
  const h = n * U - 0.002;
  const cy = y + (n * U) / 2;
  const face = kind === 'amp' ? m.steel : m.console;
  add(box(W, h, 0.006, 0.0015, face, 2), 0, cy, z);
  for (const sx of [-1, 1]) for (const sy of n > 1 ? [-1, 1] : [0]) add(cyl(0.0035, 0.0035, 0.003, m.chrome, 8), sx * (W / 2 - 0.009), cy + sy * (h / 2 - 0.012), z + 0.004, Math.PI / 2);
  // Repère local de la façade, y vers le haut, +z vers l'avant.
  add.frame(new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, cy, z + 0.003), () => {
    // Dans ce repère tourné, la façade est le plan y = 0 et « le haut » est -z.
    if (kind === 'amp') {
      // Ampli de puissance : poignées, deux potentiomètres, diodes, ouïes de ventilation.
      for (const sx of [-1, 1]) {
        add(rod(V(sx * 0.215, 0.02, -0.03), V(sx * 0.215, 0.02, 0.03), 0.005, m.chrome, 10), 0, 0, 0);
        for (const sz of [-1, 1]) add(rod(V(sx * 0.215, 0, sz * 0.03), V(sx * 0.215, 0.02, sz * 0.03), 0.005, m.chrome, 10), 0, 0, 0);
      }
      knob(add, m, -0.08, 0.005, 0.75, 'grey', { size: 1.4 });
      knob(add, m, 0.0, 0.005, 0.7, 'grey', { size: 1.4 });
      for (let i = 0; i < 4; i++) add(box(0.004, 0.003, 0.004, 0.0008, i < 3 ? m.ledG : m.ledOff), 0.07, 0.0012, -0.018 + i * 0.011);
      for (let i = 0; i < 4; i++) add(box(0.004, 0.003, 0.004, 0.0008, i < 2 ? m.ledG : m.ledOff), 0.085, 0.0012, -0.018 + i * 0.011);
      for (let i = 0; i < 5; i++) add(box(0.06, 0.002, 0.006, 0.001, m.iron), 0.15, 0.0006, -0.028 + i * 0.014);
    } else if (kind === 'fx') {
      // Multi-effet : petit écran, rangée de touches, molette.
      const screen = new THREE.PlaneGeometry(0.075, 0.022);
      screen.rotateX(-Math.PI / 2);
      add(new THREE.Mesh(screen, m.screen), -0.12, 0.0008, 0);
      for (let i = 0; i < 6; i++) key(add, i === 1 ? m.ledY : m.caps.grey, -0.04 + i * 0.022, 0, 0.014, 0.008);
      knob(add, m, 0.16, 0, 0.3, 'grey', { size: 1.3 });
      add(box(0.003, 0.002, 0.003, 0.0006, m.ledG), 0.2, 0.0008, -0.012);
    } else if (kind === 'patch') {
      // Baie de brassage : deux rangées de 24 jacks, quelques cordons en boucle.
      for (const row of [-0.009, 0.009])
        for (let i = 0; i < 24; i++) add(cyl(0.0042, 0.0042, 0.004, m.steel, 8), -0.207 + i * 0.018, 0.002, row);
      for (let k = 0; k < 4; k++) {
        const a = Math.floor(hash(seed + k, 30) * 22);
        const b = Math.min(23, a + 2 + Math.floor(hash(seed + k, 31) * 6));
        const xa = -0.207 + a * 0.018;
        const xb = -0.207 + b * 0.018;
        const cap = ['red', 'blue', 'yellow', 'green'][k];
        add(cyl(0.0045, 0.0045, 0.022, m.caps[cap], 10), xa, 0.013, -0.009);
        add(cyl(0.0045, 0.0045, 0.022, m.caps[cap], 10), xb, 0.013, 0.009);
        const sag = 0.05 + 0.03 * hash(seed + k, 32);
        cable(add, m, [V(xa, 0.024, -0.009), V(xa, 0.04, -0.01), V((xa + xb) / 2, 0.05, sag), V(xb, 0.04, 0.02), V(xb, 0.024, 0.009)], 0.0022, m.caps[cap]);
      }
    } else if (kind === 'wireless') {
      // Deux récepteurs de micros sans fil, demi-largeur : écran, diode, antennes en V.
      for (const sx of [-1, 1]) {
        const x = sx * 0.12;
        const screen = new THREE.PlaneGeometry(0.06, 0.024);
        screen.rotateX(-Math.PI / 2);
        add(new THREE.Mesh(screen, m.screen), x - 0.02, 0.0008, -0.004);
        add(box(0.004, 0.002, 0.004, 0.0008, m.ledG), x + 0.035, 0.0008, -0.012);
        knob(add, m, x + 0.06, -0.002, 0.5, 'grey');
        // Antennes : embase et fouet, penchés vers l'extérieur et vers le haut (-z ici).
        const base = V(x + sx * 0.085, 0.006, 0);
        add(cyl(0.006, 0.006, 0.012, m.chrome, 10), base.x, base.y, base.z);
        cable(add, m, [base.clone().add(V(0, 0.01, 0)), base.clone().add(V(sx * 0.02, 0.03, -0.06)), base.clone().add(V(sx * 0.04, 0.05, -0.16))], 0.0025, m.knob);
      }
    } else if (kind === 'power') {
      // Distributeur électrique : interrupteur rouge allumé, afficheur ambre.
      add(box(0.03, 0.006, 0.02, 0.002, m.ledR), -0.17, 0.003, 0);
      const screen = new THREE.PlaneGeometry(0.05, 0.014);
      screen.rotateX(-Math.PI / 2);
      add(new THREE.Mesh(screen, m.ledY), 0.0, 0.0008, 0);
      for (let i = 0; i < 3; i++) add(box(0.04, 0.002, 0.004, 0.001, m.iron), 0.13, 0.0006, -0.008 + i * 0.008);
    } else {
      // Panneau plein, ou ouïes.
      for (let i = 0; i < n * 3; i++) add(box(0.3, 0.002, 0.004, 0.001, m.iron), 0, 0.0006, -h / 2 + 0.008 + i * ((h - 0.016) / Math.max(1, n * 3 - 1)));
    }
  });
}

/**
 * Rack de tournée sur roulettes, couvercle avant retiré : caisse noire à cornières d'alu, rails
 * percés, sept appareils (ampli, effets, baie de brassage, récepteurs HF, alimentation). Un
 * ordinateur portable ouvert sur le dessus.
 */
export function rackCase(add, m, seed) {
  const W = 0.58;
  const D = 0.5;
  const H = 0.56;
  const lift = 0.1;
  const t = 0.012;
  const y = (v) => lift + v;
  // Caisse : flancs, dessus, dessous et dos ; l'avant est ouvert.
  for (const sx of [-1, 1]) add(box(t, H, D, 0.003, m.shell), sx * (W / 2 - t / 2), y(H / 2), 0);
  for (const sy of [0, 1]) add(box(W, t, D, 0.003, m.shell), 0, y(sy ? H - t / 2 : t / 2), 0);
  add(box(W - 2 * t, H - 2 * t, t, 0.003, m.shell), 0, y(H / 2), -D / 2 + t / 2);
  const e = 0.012;
  for (const sx of [-1, 1]) for (const sy of [0, 1]) add(rod(V(sx * (W / 2 - e), y(sy * H), -D / 2), V(sx * (W / 2 - e), y(sy * H), D / 2), e * 1.1, m.alu, 6), 0, 0, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(rod(V(sx * (W / 2 - e), y(0), sz * (D / 2 - e)), V(sx * (W / 2 - e), y(H), sz * (D / 2 - e)), e * 1.1, m.alu, 6), 0, 0, 0);
  for (const sx of [-1, 1]) add(rod(V(sx * (W / 2 - e), y(0), -D / 2 + e), V(sx * (W / 2 - e), y(H), -D / 2 + e), e * 1.1, m.alu, 6), 0, 0, 0);
  for (const sx of [-1, 1]) for (const sy of [0, 1]) for (const sz of [-1, 1]) add(new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 5), m.corner), sx * (W / 2 - 0.012), y(sy * H) + (sy ? -0.012 : 0.012), sz * (D / 2 - 0.012));
  // Rails percés de part et d'autre, juste en retrait de l'ouverture.
  const z = D / 2 - 0.035;
  for (const sx of [-1, 1]) add(box(0.016, H - 2 * t, 0.004, 0.001, m.steel), sx * 0.2495, y(H / 2), z - 0.004);
  // Plaque arrière : les prises où arrive le faisceau de la console.
  add(box(0.22, 0.1, 0.004, 0.002, m.steel), 0.16, 0.24, -D / 2 - 0.002);
  // Appareils, de bas en haut ; les unités vides montrent les rails.
  let v = y(t + 0.004);
  for (const [kind, n] of [['amp', 2], ['blank', 1], ['patch', 1], ['fx', 1], ['wireless', 1], ['vent', 2], ['power', 1]]) {
    if (kind !== 'blank') rackUnit(add, m, v, n, z, kind, seed);
    v += n * U;
  }
  // Roulettes.
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const wheel = cyl(0.045, 0.045, 0.035, m.rubber, 16);
      wheel.rotation.z = Math.PI / 2;
      add(wheel, sx * (W / 2 - 0.08), 0.045, sz * (D / 2 - 0.08));
      add(box(0.06, 0.04, 0.06, 0.006, m.steel), sx * (W / 2 - 0.08), 0.085, sz * (D / 2 - 0.08));
    }
  // Portable ouvert sur le dessus, l'écran tourné vers la console.
  const top = y(H);
  add.at(0.02, top, 0.02, 0.35 + (hash(seed, 40) - 0.5) * 0.3, () => {
    add(box(0.33, 0.016, 0.23, 0.006, m.alu, 2), 0, 0.008, 0);
    add(box(0.29, 0.001, 0.1, 0.0005, m.knob), 0, 0.0165, -0.03); // clavier
    add(box(0.09, 0.001, 0.06, 0.0005, m.ledOff), 0, 0.0165, 0.07); // pavé tactile
    add.frame(tilted(-1.85, 0, 0.016, -0.112), () => {
      add(box(0.33, 0.008, 0.22, 0.005, m.alu, 2), 0, 0.004, 0.11);
      const screen = new THREE.PlaneGeometry(0.3, 0.19);
      screen.rotateX(Math.PI / 2);
      add(new THREE.Mesh(screen, m.screen), 0, -0.0006, 0.11);
    });
  });
}

// ---------------------------------------------------------------------------------------
// Micros
// ---------------------------------------------------------------------------------------

/** Micro dynamique de chant, construit le long de +y depuis la fiche (y = 0) jusqu'à la tête. */
function dynamicMic(add, m, at, dir) {
  const lathe = (profile, material, segments, su = 1, sv = 1) => {
    const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments);
    if (su !== 1 || sv !== 1) scaleUV(g, su, sv);
    add(aim(new THREE.Mesh(g, material), at, dir), 0, 0, 0);
  };
  lathe([[0.001, 0], [0.0092, 0], [0.0097, 0.003], [0.0097, 0.02]], m.steel, 18);
  lathe([[0.0097, 0.02], [0.0108, 0.05], [0.0128, 0.09], [0.0142, 0.115], [0.0146, 0.118]], m.console, 20);
  lathe([[0.0146, 0.118], [0.0158, 0.119], [0.0158, 0.126], [0.0148, 0.127]], m.steel, 20);
  // Boule de grille : un peu plus de la moitié d'une sphère posée sur un col.
  const head = [];
  for (let i = 0; i <= 10; i++) {
    const a = -0.95 + (i / 10) * (Math.PI / 2 + 0.95);
    head.push([Math.max(0.0005, Math.cos(a) * 0.026), 0.149 + Math.sin(a) * 0.026]);
  }
  head.unshift([0.0148, 0.127]);
  lathe(head, m.micGrille, 24, 6, 2.6);
}

/**
 * Micro statique à large membrane dans sa suspension : corps argenté, tête grillagée, deux
 * anneaux tenus par des élastiques croisés, étrier fixé à la pince. Axe le long de `dir`.
 */
function condenserMic(add, m, at, dir, side) {
  const q = new THREE.Quaternion().setFromUnitVectors(UP, dir.clone().normalize());
  const frame = new THREE.Matrix4().compose(at, q, new THREE.Vector3(1, 1, 1));
  add.frame(frame, () => {
    add(cyl(0.0095, 0.0095, 0.02, m.steel, 16), 0, 0.01, 0); // fiche
    add(cyl(0.024, 0.021, 0.11, m.machined, 24), 0, 0.075, 0);
    add(cyl(0.0245, 0.0245, 0.006, m.chrome, 24), 0, 0.13, 0);
    const g = scaleUV(new THREE.CylinderGeometry(0.0245, 0.0245, 0.045, 24, 1, true), 6, 1.4);
    add(new THREE.Mesh(g, m.micGrille), 0, 0.155, 0);
    const dome = scaleUV(new THREE.SphereGeometry(0.0245, 24, 6, 0, Math.PI * 2, 0, Math.PI / 2), 6, 0.8);
    add(new THREE.Mesh(dome, m.micGrille), 0, 0.1775, 0);
    // Pastille de la face de prise de son, côté instrument.
    add(cyl(0.004, 0.004, 0.002, m.gold, 12), 0, 0.105, side * 0.0235, Math.PI / 2);
    // Suspension : deux anneaux, élastiques en croix vers le corps, étrier vers la pince.
    for (const y of [0.04, 0.12]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.004, 8, 32), m.knob);
      ring.rotation.x = Math.PI / 2;
      add(ring, 0, y, 0);
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
        const out = V(Math.cos(a) * 0.043, y, Math.sin(a) * 0.043);
        const b = a + Math.PI / 4;
        add(rod(out, V(Math.cos(b) * 0.023, y + (y < 0.1 ? 0.014 : -0.014), Math.sin(b) * 0.022), 0.0014, m.caps.red, 5), 0, 0, 0);
      }
    }
    for (const sx of [-1, 1]) add(rod(V(sx * 0.047, 0.04, 0), V(sx * 0.047, 0.12, 0), 0.004, m.knob, 8), 0, 0, 0);
    // Étrier : il rejoint la pince en arrière du micro, le dessous reste libre pour la fiche.
    add(rod(V(-0.047, 0.04, 0), V(0, -0.005, -0.035), 0.004, m.knob, 8), 0, 0, 0);
    add(rod(V(0.047, 0.04, 0), V(0, -0.005, -0.035), 0.004, m.knob, 8), 0, 0, 0);
  });
}

/**
 * Pied de micro à perche, tourné vers l'instrument (+z) : trépied et ses jambes de force,
 * mât à serrage, rotule, perche inclinée et contrepoids, micro dans sa pince, câble XLR qui
 * descend le long du mât et finit lové au sol.
 */
export function micStand(add, m, seed, kind = 'dynamic') {
  const h = (q) => hash(seed, q);
  const base = V(0, 0, -0.06);
  const turn = (h(3) - 0.5) * 0.7; // le trépied n'est jamais posé pile dans l'axe
  // Trépied : une jambe vers l'arrière (contre la perche), deux vers l'avant.
  const hub = 0.13;
  const collar = 0.29;
  for (const phi of [Math.PI + turn, Math.PI / 3 + turn, -Math.PI / 3 + turn]) {
    const d = V(Math.sin(phi), 0, Math.cos(phi));
    const foot = base.clone().addScaledVector(d, 0.22).setY(0.012);
    const top = base.clone().addScaledVector(d, 0.014).setY(hub);
    add(rod(top, foot, 0.0075, m.console, 8), 0, 0, 0);
    add(rod(foot.clone().setY(0.012), foot.clone().addScaledVector(d, 0.012).setY(0.012), 0.012, m.rubber, 10), 0, 0, 0);
    const mid = top.clone().lerp(foot, 0.5);
    add(rod(base.clone().addScaledVector(d, 0.016).setY(collar), mid, 0.0045, m.console, 6), 0, 0, 0);
  }
  add(cyl(0.02, 0.02, 0.04, m.knob, 16), base.x, hub, base.z);
  add(cyl(0.019, 0.019, 0.03, m.knob, 16), base.x, collar, base.z);
  // Mât : tube bas, serrage moleté, tube haut, rotule de la perche.
  const pivotY = 0.98 + h(1) * 0.12;
  add(cyl(0.0115, 0.0115, 0.7, m.console, 14), base.x, 0.1 + 0.35, base.z);
  add(cyl(0.017, 0.017, 0.045, m.knob, 16), base.x, 0.8, base.z);
  add(cyl(0.0175, 0.0175, 0.006, m.chrome, 16), base.x, 0.8 + 0.024, base.z);
  add(cyl(0.0085, 0.0085, pivotY - 0.8, m.chrome, 12), base.x, 0.8 + (pivotY - 0.8) / 2, base.z);
  const pivot = V(base.x, pivotY + 0.018, base.z);
  const disc = cyl(0.023, 0.023, 0.028, m.knob, 18);
  disc.rotation.z = Math.PI / 2;
  add(disc, pivot.x, pivot.y, pivot.z);
  add(rod(V(pivot.x + 0.014, pivot.y, pivot.z), V(pivot.x + 0.05, pivot.y, pivot.z), 0.005, m.chrome, 8), 0, 0, 0);
  add(box(0.012, 0.03, 0.012, 0.003, m.knob), pivot.x + 0.056, pivot.y, pivot.z);
  add(cyl(0.012, 0.012, 0.03, m.knob, 12), pivot.x, pivot.y - 0.025, pivot.z);
  // Perche inclinée vers l'instrument, contrepoids à l'arrière.
  const tilt = 0.12 + h(2) * 0.25;
  const d = V(0, -Math.sin(tilt), Math.cos(tilt));
  const front = pivot.clone().addScaledVector(d, 0.25);
  const back = pivot.clone().addScaledVector(d, -0.13);
  add(rod(back, front, 0.0062, m.console, 10), 0, 0, 0);
  add(aim(cyl(0.017, 0.017, 0.05, m.steel, 16), back.clone().addScaledVector(d, 0.02), d), 0, 0, 0);
  add(aim(cyl(0.0065, 0.0065, 0.012, m.knob, 10), front.clone().addScaledVector(d, 0.006), d), 0, 0, 0);
  // Pince et micro, un peu plus plongeant que la perche.
  const md = V(0, -Math.sin(tilt + 0.4), Math.cos(tilt + 0.4));
  const clip = front.clone().addScaledVector(d, 0.022);
  add(aim(cyl(0.007, 0.007, 0.012, m.gold, 10), clip, d), 0, 0, 0);
  let tail;
  if (kind === 'condenser') {
    // Le grand micro se tient debout sous la perche, membrane tournée vers l'instrument.
    add(box(0.02, 0.026, 0.024, 0.004, m.knob), clip.x, clip.y + 0.004, clip.z);
    const at = clip.clone().add(V(0, 0.009, 0.035));
    condenserMic(add, m, at, V(0, 1, 0), 1);
    tail = at;
  } else {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0145, 0.004, 6, 18, Math.PI * 1.4), m.knob);
    ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), md);
    ring.position.copy(clip).addScaledVector(md, 0.012);
    add(ring, 0, 0, 0);
    add(aim(box(0.018, 0.024, 0.026, 0.004, m.knob), clip.clone().addScaledVector(md, 0.006).add(V(0, -0.006, 0)), md), 0, 0, 0);
    const micAt = clip.clone().addScaledVector(md, -0.035);
    dynamicMic(add, m, micAt, md);
    tail = micAt;
  }
  // Câble : de la fiche du micro, il pend, rejoint le mât (côté libre, entre deux jambes),
  // descend et se love au sol à côté du pied.
  const side = V(Math.sin((2 * Math.PI) / 3 + turn), 0, Math.cos((2 * Math.PI) / 3 + turn)); // entre la jambe arrière et l'avant droite
  const alongMast = (y, off = 0.03) => base.clone().addScaledVector(side, off).setY(y);
  const r = 0.0038;
  const c0 = tail.clone().addScaledVector(kind === 'condenser' ? UP : md, -0.012);
  const coil = coilPoints(base.x + side.x * 0.16, base.z + side.z * 0.16, 0.07, 2.4, r, seed, Math.atan2(side.z, side.x) + Math.PI);
  cable(add, m, [c0, c0.clone().add(V(0.01, -0.12, -0.04)), alongMast(pivotY - 0.25, 0.035), alongMast(0.6), alongMast(0.36, 0.045), alongMast(0.12, 0.09), base.clone().addScaledVector(side, 0.13).setY(r + 0.01), ...coil], r);
}

// ---------------------------------------------------------------------------------------
// Retour de scène, ampli, boîtier de scène
// ---------------------------------------------------------------------------------------

/**
 * Retour de scène (wedge) tourné vers l'instrument (+z) : caisse en coin à peinture polyurée,
 * grille de tôle perforée cerclée, poignées encastrées, patins, plaque de connexion à l'arrière
 * et câble d'enceinte lové à côté.
 */
export function wedge(add, m, seed) {
  const W = 0.6;
  const lift = 0.01;
  const profile = [[-0.22, 0], [0.22, 0], [0.22, 0.07], [-0.06, 0.39], [-0.22, 0.39]];
  add(prism(profile, W, m.tolex, 0.012), 0, lift, 0);
  for (const sx of [-1, 1]) add(box(0.04, lift, 0.4, 0.003, m.rubber), sx * (W / 2 - 0.06), lift / 2, 0);
  // Face inclinée : grille dans son cadre, plaque de marque.
  const a = Math.atan2(0.39 - 0.07, 0.22 + 0.06);
  const len = Math.hypot(0.28, 0.32);
  add.frame(tilted(-(Math.PI / 2 - a), 0, lift + (0.07 + 0.39) / 2, (0.22 - 0.06) / 2), () => {
    // Repère de la face : x en travers, y le long de la face, +z sa normale.
    const g = scaleUV(new THREE.PlaneGeometry(W - 0.07, len - 0.07), 12, 9);
    add(new THREE.Mesh(g, m.grille), 0, 0, 0.004);
    const fw = 0.014;
    for (const sy of [-1, 1]) add(box(W - 0.04, fw, 0.008, 0.003, m.console), 0, sy * (len / 2 - 0.028), 0.003);
    for (const sx of [-1, 1]) add(box(fw, len - 0.04, 0.008, 0.003, m.console), sx * (W / 2 - 0.028), 0, 0.003);
    add(box(0.07, 0.018, 0.003, 0.002, m.steel), W / 2 - 0.1, -len / 2 + 0.06, 0.0075);
  });
  // Poignées encastrées dans les flancs.
  for (const sx of [-1, 1]) {
    add(box(0.004, 0.045, 0.12, 0.002, m.knob), sx * (W / 2 + 0.0005), lift + 0.26, -0.12);
    add(rod(V(sx * (W / 2 + 0.001), lift + 0.265, -0.17), V(sx * (W / 2 + 0.001), lift + 0.265, -0.07), 0.006, m.knob, 8), 0, 0, 0);
  }
  // Plaque de connexion à l'arrière, deux embases, une fiche branchée et son câble.
  const zb = -0.22;
  add(box(0.12, 0.12, 0.004, 0.003, m.steel), 0.12, lift + 0.2, zb - 0.001);
  for (const x of [0.09, 0.15]) {
    add(cyl(0.016, 0.016, 0.006, m.knob, 16), x, lift + 0.2, zb - 0.004, Math.PI / 2);
    add(cyl(0.011, 0.011, 0.008, m.steel, 16), x, lift + 0.2, zb - 0.008, Math.PI / 2);
  }
  add(cyl(0.013, 0.011, 0.05, m.knob, 14), 0.09, lift + 0.2, zb - 0.035, Math.PI / 2);
  const r = 0.0045;
  const coil = coilPoints(0.38, -0.12, 0.09, 2.2, r, seed, Math.PI * 1.3);
  cable(add, m, [V(0.09, lift + 0.2, zb - 0.062), V(0.1, lift + 0.16, zb - 0.09), V(0.14, r + 0.03, zb - 0.1), V(0.22, r + 0.0005, -0.27), V(0.32, r + 0.0005, -0.24), ...coil], r);
}

/**
 * Ampli de guitare : tête à lampes sur un baffle 2×12. Vinyle noir grainé, toile « sel et
 * poivre » ceinte d'un passepoil, coins chromés, façade dorée brossée et ses boutons, voyant
 * rouge allumé, cordon jack branché qui descend se lover devant. Face au public (+z).
 */
export function guitarAmp(add, m, seed) {
  const W = 0.72;
  const cab = { h: 0.54, d: 0.3, y: 0.02 };
  const head = { w: 0.7, h: 0.25, d: 0.25 };
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(cyl(0.022, 0.026, 0.02, m.rubber, 14), sx * (W / 2 - 0.06), 0.01, sz * (cab.d / 2 - 0.05));
  // Baffle.
  add(box(W, cab.h, cab.d, 0.016, m.tolex, 2), 0, cab.y + cab.h / 2, 0);
  const cw = W - 0.08;
  const ch = cab.h - 0.08;
  add(new THREE.Mesh(scaleUV(new THREE.PlaneGeometry(cw, ch), 6, 4.4), m.cloth), 0, cab.y + cab.h / 2, cab.d / 2 + 0.0015);
  const piping = (cx, cy, w, h2, z) => {
    for (const sy of [-1, 1]) add(rod(V(cx - w / 2, cy + (sy * h2) / 2, z), V(cx + w / 2, cy + (sy * h2) / 2, z), 0.003, m.caps.white, 6), 0, 0, 0);
    for (const sx of [-1, 1]) add(rod(V(cx + (sx * w) / 2, cy - h2 / 2, z), V(cx + (sx * w) / 2, cy + h2 / 2, z), 0.003, m.caps.white, 6), 0, 0, 0);
  };
  piping(0, cab.y + cab.h / 2, cw, ch, cab.d / 2 + 0.002);
  add(box(0.11, 0.026, 0.004, 0.003, m.chrome, 2), W / 2 - 0.13, cab.y + 0.1, cab.d / 2 + 0.004); // plaque de marque
  // Coins chromés du baffle (les quatre du devant, les quatre du dos).
  for (const sx of [-1, 1]) for (const sy of [0, 1]) for (const sz of [-1, 1]) add(box(0.045, 0.045, 0.045, 0.01, m.chrome, 2), sx * (W / 2 - 0.018), cab.y + (sy ? cab.h - 0.018 : 0.018), sz * (cab.d / 2 - 0.018));
  // Tête, posée sur le baffle, en retrait.
  const hy = cab.y + cab.h;
  const hz = -0.02 + (hash(seed, 51) - 0.5) * 0.03;
  const hx = (hash(seed, 52) - 0.5) * 0.04; // la tête n'est jamais posée pile au milieu
  const hyaw = (hash(seed, 53) - 0.5) * 0.07;
  const headM = new THREE.Matrix4().makeRotationY(hyaw).setPosition(hx, 0, 0);
  const inHead = (v) => v.clone().applyMatrix4(headM);
  const fz = hz + head.d / 2;
  add.frame(headM, () => {
    add(box(head.w, head.h, head.d, 0.014, m.tolex, 2), 0, hy + head.h / 2, hz);
    add(new THREE.Mesh(scaleUV(new THREE.PlaneGeometry(head.w - 0.06, 0.1), 6, 0.9), m.cloth), 0, hy + head.h - 0.07, fz + 0.0015);
    piping(0, hy + head.h - 0.07, head.w - 0.06, 0.1, fz + 0.002);
    // Façade dorée : dans un repère tourné, la façade est le plan y = 0, « le haut » vers -z.
    add(box(head.w - 0.06, 0.085, 0.004, 0.002, m.gold, 2), 0, hy + 0.065, fz + 0.002);
    add.frame(new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, hy + 0.065, fz + 0.004), () => {
      for (let i = 0; i < 8; i++) knob(add, m, -0.22 + i * 0.055, 0.0, 0.3 + 0.5 * hash(seed + i, 50), 'yellow', { size: 1.35 });
      add(cyl(0.008, 0.008, 0.004, m.chrome, 14), 0.235, 0.002, -0.012);
      add(new THREE.Mesh(new THREE.SphereGeometry(0.0085, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), m.ledR), 0.235, 0.004, -0.012); // voyant
      for (const x of [0.265, 0.3]) {
        add(cyl(0.006, 0.006, 0.006, m.chrome, 12), x, 0.003, 0.012);
        add(rod(V(x, 0.004, 0.012), V(x, 0.024, 0.006), 0.0018, m.chrome, 6), 0, 0, 0); // inverseurs
      }
      for (const x of [-0.3, -0.27]) {
        add(cyl(0.0065, 0.0065, 0.004, m.chrome, 14), x, 0.002, 0);
        add(cyl(0.0035, 0.0035, 0.0045, m.knob, 10), x, 0.0025, 0);
      }
  });
  // Poignées de cuir sur la tête et sur le baffle (sur le dessus, devant la tête).
  const strap = (y, z) => {
    add(box(0.2, 0.012, 0.035, 0.005, m.pad), 0, y + 0.012, z);
    for (const sx of [-1, 1]) add(box(0.025, 0.014, 0.04, 0.004, m.chrome), sx * 0.11, y + 0.007, z);
  };
  strap(hy + head.h, hz);
  });
  // Cordon jack : fiche dans l'entrée, il tombe devant la toile et se love au sol devant l'ampli.
  const jack = V(-0.3, hy + 0.065, fz + 0.006);
  add.frame(headM, () => {
    add(cyl(0.0065, 0.0065, 0.045, m.chrome, 12), jack.x, jack.y, jack.z + 0.0225, Math.PI / 2);
    add(cyl(0.005, 0.004, 0.02, m.knob, 10), jack.x, jack.y, jack.z + 0.055, Math.PI / 2);
    add(cyl(0.007, 0.007, 0.02, m.chrome, 10), 0.2, hy + 0.08, hz - head.d / 2 - 0.01, Math.PI / 2);
  });
  const r = 0.0035;
  const coil = coilPoints(-0.06 + (hash(seed, 54) - 0.5) * 0.1, 0.215, 0.06, 2.6, r, seed, Math.PI * 1.2);
  cable(add, m, [inHead(jack.clone().add(V(0, 0, 0.065))), inHead(jack.clone().add(V(0.0, -0.05, 0.1))), V(-0.31, cab.y + cab.h * 0.5, cab.d / 2 + 0.05), V(-0.27, r + 0.04, cab.d / 2 + 0.06), V(-0.2, r + 0.0005, 0.2), ...coil], r);
  // Câble d'enceinte au dos, de la tête au baffle.
  const bz = -cab.d / 2;
  add(cyl(0.007, 0.007, 0.02, m.chrome, 10), 0.2, cab.y + 0.36, bz - 0.01, Math.PI / 2);
  cable(add, m, [inHead(V(0.2, hy + 0.08, hz - head.d / 2 - 0.02)), V(0.22, hy + 0.02, bz - 0.06), V(0.23, cab.y + 0.4, bz - 0.06), V(0.2, cab.y + 0.36, bz - 0.02)], 0.004);
}

/**
 * Boîtier de scène à 16 entrées XLR et touret de multipaire : boîte de tôle peinte, façade
 * d'acier, quatre fiches branchées dont les câbles partent se lover au sol ; le multipaire sort
 * du dos et s'enroule sur le touret rouge (joues, moyeu, manivelle, chevalet).
 */
export function stageBox(add, m, seed) {
  const bx = -0.17 + (hash(seed, 61) - 0.5) * 0.04;
  const bz = 0.02 + (hash(seed, 62) - 0.5) * 0.06;
  const byaw = (hash(seed, 63) - 0.5) * 0.5; // le boîtier est posé de biais, pas au cordeau
  const boxM = new THREE.Matrix4().makeRotationY(byaw).setPosition(bx, 0, bz);
  const W = 0.36;
  const H = 0.15;
  const D = 0.2;
  add.frame(boxM, () => {
    add(box(W, H, D, 0.008, m.box, 2), 0, H / 2 + 0.012, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(box(0.04, 0.012, 0.04, 0.004, m.rubber), sx * (W / 2 - 0.03), 0.006, sz * (D / 2 - 0.03));
    for (const sx of [-1, 1]) add(rod(V(sx * (W / 2 + 0.018), 0.05, -0.05), V(sx * (W / 2 + 0.018), 0.05, 0.05), 0.006, m.steel, 8), 0, 0, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(rod(V(sx * (W / 2), 0.05, sz * 0.05), V(sx * (W / 2 + 0.018), 0.05, sz * 0.05), 0.006, m.steel, 8), 0, 0, 0);
    add(box(W - 0.02, H - 0.02, 0.004, 0.002, m.steel), 0, H / 2 + 0.012, D / 2 + 0.001);
    const plugged = new Set([0, 1, 4, 9].map((i) => (i + Math.floor(hash(seed, 60) * 3)) % 16));
    const r = 0.0038;
    let n = 0;
    for (let i = 0; i < 16; i++) {
      const x = -W / 2 + 0.03 + (i % 8) * ((W - 0.06) / 7);
      const y = i < 8 ? 0.12 : 0.06;
      const z = D / 2 + 0.003;
      add(cyl(0.0115, 0.0115, 0.006, m.steel, 16), x, y, z + 0.002, Math.PI / 2);
      add(cyl(0.0085, 0.0085, 0.0065, m.knob, 14), x, y, z + 0.0025, Math.PI / 2);
      add(box(0.006, 0.004, 0.003, 0.001, m.steel), x, y + 0.0145, z + 0.003); // loquet
      if (!plugged.has(i)) continue;
      // Fiche mâle et son manchon, câble qui plonge et file au sol devant le boîtier.
      add(cyl(0.0098, 0.0098, 0.03, m.knob, 14), x, y, z + 0.02, Math.PI / 2);
      add(cyl(0.008, 0.005, 0.025, m.knob, 12), x, y, z + 0.047, Math.PI / 2);
      const floorZ = D / 2 + 0.055 + n * 0.014;
      // Au bout, la fiche femelle posée au sol, prête à recevoir un micro.
      const end = V(W / 2 + 0.02 - n * 0.05, 0.0105, floorZ + 0.03 + n * 0.008);
      const along = V(0.8, 0, 0.6).normalize();
      cable(add, m, [V(x, y, z + 0.058), V(x, y - 0.02, z + 0.08), V(x + 0.01, r + 0.02, floorZ - 0.015), V(x + 0.03, r + 0.0005, floorZ), end.clone().addScaledVector(along, -0.12).setY(r + 0.0005), end.clone().addScaledVector(along, -0.035).setY(r + 0.0015)], r);
      add(aim(cyl(0.0055, 0.0085, 0.022, m.knob, 12), end.clone().addScaledVector(along, -0.024), along), 0, 0, 0);
      add(aim(cyl(0.0105, 0.0105, 0.034, m.knob, 14), end.clone().addScaledVector(along, 0.004), along), 0, 0, 0);
      add(aim(cyl(0.0108, 0.0108, 0.008, m.steel, 14), end.clone().addScaledVector(along, 0.024), along), 0, 0, 0);
      n++;
    }
    // Multipaire au dos.
    add(cyl(0.018, 0.014, 0.05, m.knob, 14), 0.08, 0.07, -D / 2 - 0.025, Math.PI / 2);
  });
  // Le multipaire file au touret et entre dans les spires par-dessous, tangent à la dernière couche.
  const inBox = (x, y, z) => V(x, y, z).applyMatrix4(boxM);
  const under = 0.23 - 0.14;
  cable(add, m, [inBox(0.08, 0.07, -D / 2 - 0.05), inBox(0.1, 0.04, -D / 2 - 0.09), inBox(0.2, 0.012, -D / 2 - 0.1), V(0.2, 0.012, -0.12), V(0.25, under - 0.02, -0.06), V(0.25, under, -0.025)], 0.011);
  // Touret : axe en x, deux joues rouges, moyeu, spires de multipaire, manivelle, chevalet.
  const tx = 0.27;
  const ty = 0.23;
  const R = 0.2;
  const gap = 0.16;
  for (const sx of [-1, 1]) {
    const cheek = cyl(R, R, 0.012, m.red, 40);
    cheek.rotation.z = Math.PI / 2;
    add(cheek, tx + (sx * gap) / 2, ty, 0);
    const hubCap = cyl(0.03, 0.03, 0.02, m.steel, 18);
    hubCap.rotation.z = Math.PI / 2;
    add(hubCap, tx + sx * (gap / 2 + 0.014), ty, 0);
  }
  const core = cyl(0.075, 0.075, gap - 0.006, m.red, 28);
  core.rotation.z = Math.PI / 2;
  add(core, tx, ty, 0);
  for (let layer = 0; layer < 3; layer++)
    for (let k = 0; k < 6; k++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.085 + layer * 0.022 + (k % 2) * 0.003, 0.011, 6, 30), m.rubber);
      ring.rotation.y = Math.PI / 2;
      add(ring, tx - gap / 2 + 0.018 + k * 0.025, ty, 0);
    }
  // Manivelle sur la joue droite.
  const cx = tx + gap / 2 + 0.06;
  add(rod(V(tx + gap / 2, ty, 0), V(cx + 0.006, ty, 0), 0.008, m.steel, 10), 0, 0, 0); // bout d'axe
  add(rod(V(cx, ty, 0), V(cx, ty + 0.12, 0.04), 0.006, m.steel, 8), 0, 0, 0);
  add(rod(V(cx, ty + 0.12, 0.04), V(cx + 0.05, ty + 0.12, 0.04), 0.009, m.knob, 10), 0, 0, 0);
  // Chevalet : deux A de tube de part et d'autre, patins au sol.
  for (const sx of [-1, 1]) {
    const x = tx + sx * (gap / 2 + 0.035);
    for (const sz of [-1, 1]) add(rod(V(x, ty, 0), V(x, 0.01, sz * 0.17), 0.009, m.steel, 8), 0, 0, 0);
    add(rod(V(x, 0.01, -0.18), V(x, 0.01, 0.18), 0.01, m.rubber, 8), 0, 0, 0);
  }
}

// ---------------------------------------------------------------------------------------
// Micros de batterie
// ---------------------------------------------------------------------------------------

/** Matériaux des micros pincés sur la batterie (un jeu pour tout le kit). */
export function clipMicMaterials() {
  return { body: mat.gunmetal(), grille: mat.grille(0xc2c6cc, 1), plastic: mat.plastic(0x131417, 0.42), steel: mat.steel(), rubber: mat.rubber() };
}

/**
 * Micro pincé sur le cercle d'un fût (caisse claire, tom), dans le repère du fût (origine
 * au centre de la peau, +y vers le haut) : pince sur le cercle, col court, micro penché vers
 * la peau, câble qui passe le cercle, descend le long du fût et du pied, puis file au sol.
 * @param angle direction de la pince (rad, dans le plan xz) : à 90° du plan où volent les
 *   billes (ou du bras), elle ne croise jamais leur trajet
 * @param floorAngle direction du câble au pied et au sol, entre deux jambes du trépied
 * @param kettle tom en cuve (fond arrondi) plutôt que fût droit
 */
export function drumClipMic(m, { radius: R, depth: d, height: y, angle: th, floorAngle: ph, kettle = false }) {
  const group = new THREE.Group();
  const put = (mesh) => {
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  };
  const at = (r, h, a = th) => V(Math.cos(a) * r, h, Math.sin(a) * r);
  const out = at(1, 0).setY(0);
  // Pince à cheval sur le cercle, vis de serrage à l'extérieur.
  const clamp = box(0.03, 0.04, 0.022, 0.004, m.plastic);
  clamp.rotation.y = -th;
  clamp.position.copy(at(R + 0.012, 0.004));
  put(clamp);
  put(aim(cyl(0.005, 0.005, 0.018, m.steel, 10), at(R + 0.034, -0.006), out));
  // Col : de la pince vers l'intérieur, au-dessus de la peau.
  const tip = at(R - 0.035, 0.085);
  const tube = (points, radius, material) => {
    const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
    put(new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(8, Math.ceil(curve.getLength() / 0.02)), radius, 6, false), material));
  };
  tube([at(R + 0.012, 0.022), at(R + 0.012, 0.055), at(R - 0.012, 0.08), tip], 0.0045, m.plastic);
  // Micro : penché vers la peau, entre le cercle et le centre.
  const dir = at(R * 0.4, 0).sub(tip).normalize();
  const along = (s) => tip.clone().addScaledVector(dir, s);
  put(aim(cyl(0.0105, 0.0105, 0.014, m.steel, 14), along(-0.007), dir));
  put(aim(cyl(0.0112, 0.0118, 0.05, m.body, 16), along(0.025), dir));
  put(aim(cyl(0.012, 0.012, 0.022, m.grille, 16), along(0.061), dir));
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.012, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2), m.grille);
  put(aim(dome, along(0.072), dir));
  // Câble : par-dessus le cercle, le long du fût, sous lui jusqu'au pied, puis au sol.
  const r = 0.0035;
  const mid = th + Math.atan2(Math.sin(ph - th), Math.cos(ph - th)) / 2;
  const down = kettle
    ? [at(R + 0.036, -0.06), at(R * 0.96 + 0.034, -d * 0.45), at(R * 0.74 + 0.034, -d * 0.86), at(R * 0.42, -d - 0.035, mid)]
    : [at(R + 0.036, -0.06), at(R + 0.036, -d * 0.7), at(R + 0.03, -d - 0.03), at(R * 0.55, -d - 0.05, mid)];
  tube([along(-0.016), at(R + 0.01, 0.075), at(R + 0.034, 0.025), ...down, at(0.1, -d - 0.09, ph), at(0.036, -d - 0.2, ph), at(0.036, -y * 0.55, ph), at(0.05, -y + 0.07, ph), at(0.16, -y + r + 0.004, ph), at(0.32, -y + r, ph + 0.12), at(0.44, -y + r, ph + 0.28)], r, m.rubber);
  // Bout du câble : fiche femelle posée au sol.
  const end = at(0.44, -y + 0.0105, ph + 0.28);
  const tangent = end.clone().sub(at(0.32, -y + 0.0105, ph + 0.12)).normalize();
  put(aim(cyl(0.0105, 0.0105, 0.034, m.plastic, 14), end.clone().addScaledVector(tangent, 0.018), tangent));
  put(aim(cyl(0.0108, 0.0108, 0.008, m.steel, 14), end.clone().addScaledVector(tangent, 0.038), tangent));
  return group;
}
