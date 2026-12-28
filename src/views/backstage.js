// Coulisses sur le plateau : ce qui traîne entre les estrades — flight cases de tournée,
// caisses de billes de rechange, matériel de sonorisation (electronics.js), étagère de
// pièces détachées (cornets, tubes de verre), établi d'entretien. Rien n'y joue : ces objets disent que la machine est
// transportée, réglée et réparée par des gens. L'arrangeur leur trouve une place libre
// (voir placeProps dans arranger.js) ; le réseau de tapis et la caméra les contournent.
//
// Toutes les pièces sont fusionnées par matériau : quelques appels de rendu pour tout.

import * as THREE from 'three';
import { mergeGeometries } from './merge.js';
import { mat } from '../render/materials.js';
import { tone } from '../core/theme.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { rod as fullRod, V } from './parts.js';
import { electronicMaterials, mixingConsole, rackCase, micStand, wedge, guitarAmp, stageBox } from './electronics.js';
import { softCylinder, softTorus } from './machineKit.js';

// Pièces allégées : une seule subdivision d'arrondi, des tiges à 6 pans au plus. Ces objets se
// voient à quelques mètres, au milieu de centaines d'autres : leur poids en sommets compte.
const roundedBox = (w, h, d, radius, material) => new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 1, Math.min(radius, w / 2, h / 2, d / 2)), material);
const rod = (a, b, radius, material, segments = 6) => fullRod(a, b, radius, material, Math.min(segments, 6));

/** Pseudo-aléatoire déterministe (0..1) : les mêmes coulisses à chaque fois. */
const hash = (k, salt) => {
  const x = Math.sin(k * 91.17 + salt * 47.3) * 24634.6345;
  return x - Math.floor(x);
};

/** Matériaux partagés par toutes les pièces (une fusion par matériau). */
function materials() {
  const shell = mat.rubber();
  shell.color.set(0x141417);
  shell.roughness = 0.68;
  const pine = mat.paleWood();
  pine.color.set(0xa88d6e); // pin grisé par l'usage, pas neuf
  pine.roughness = 0.8;
  const top = mat.wood(0x6e4426);
  top.clearcoat = 0.1;
  top.roughness = 0.62;
  return {
    shell, // panneaux des flight cases (stratifié noir grainé)
    alu: Object.assign(mat.steel(), { roughness: 0.55 }), // cornières d'alu, ternies
    corner: mat.steel(), // coins boules
    steel: mat.steel(),
    pine, // caisses
    top, // plateau de l'établi
    green: mat.enamel(0x24453a), // bâti de l'établi : le vert de la salle des machines
    red: mat.enamel(0x8a1d16), // caisse à outils
    iron: mat.castIron(),
    rubber: mat.rubber(),
    ball: mat.machined(), // billes brutes, avant la cabine de peinture
    glow: mat.glow(0xffc98a, 2.2), // ampoule de la lampe d'établi
    brass: Object.assign(mat.brass(), { side: THREE.DoubleSide }), // cornets de rechange
    glass: mat.glass(), // tubes de rechange
    drum: mat.paintedDrum(), // fûts bleus : émail écaillé, coulures, étiquette (texture peinte)
    // Cercles de roulement et couvercle : le bleu frotté, poussiéreux (bords roulés et bondes : m.steel, intérieur : m.iron).
    hoop: Object.assign(mat.enamel(0x3d5873), { roughness: 0.62, clearcoat: 0.2 }),
    rag: Object.assign(mat.rubber(), { roughness: 1 }), // chiffon
    paint: mat.decal(), // marquages au pochoir, blancs (flight cases)
    ink: mat.decal(0x1d1b19), // et noirs (caisses de bois)
    ...electronicMaterials(), // sonorisation (electronics.js)
  };
}

/** Flight case : panneaux noirs, cornières d'alu sur les douze arêtes, coins boules, fermetures et poignées. */
function flightCase(add, m, w, h, d, { wheels = false } = {}) {
  const lift = wheels ? 0.1 : 0;
  add(roundedBox(w - 0.01, h - 0.01, d - 0.01, 0.006, m.shell), 0, lift + h / 2, 0);
  const e = 0.012; // demi-largeur des cornières
  const edges = [];
  for (const sy of [-1, 1]) for (const sz of [-1, 1]) edges.push([V(-w / 2, sy * (h / 2 - e), sz * (d / 2 - e)), V(w / 2, sy * (h / 2 - e), sz * (d / 2 - e))]);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) edges.push([V(sx * (w / 2 - e), -h / 2, sz * (d / 2 - e)), V(sx * (w / 2 - e), h / 2, sz * (d / 2 - e))]);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) edges.push([V(sx * (w / 2 - e), sy * (h / 2 - e), -d / 2), V(sx * (w / 2 - e), sy * (h / 2 - e), d / 2)]);
  for (const [a, b] of edges) add(rod(a, b, e * 1.15, m.alu, 6), 0, lift + h / 2, 0);
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1]) {
        const c = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 5), m.corner);
        add(c, sx * (w / 2 - 0.012), lift + h / 2 + sy * (h / 2 - 0.012), sz * (d / 2 - 0.012));
      }
  // Ligne de couvercle (profilé), deux fermetures papillon et une poignée encastrée sur la face avant.
  const lidY = lift + h * 0.78;
  add(rod(V(-w / 2, 0, d / 2 + 0.004), V(w / 2, 0, d / 2 + 0.004), 0.008, m.alu, 6), 0, lidY, 0);
  for (const fx of [-0.3, 0.3]) add(roundedBox(0.07, 0.05, 0.012, 0.004, m.steel), fx * w, lidY, d / 2 + 0.01);
  add(roundedBox(0.16, 0.05, 0.014, 0.008, m.steel), 0, lift + h * 0.45, d / 2 + 0.006);
  // Marquage au pochoir sur la face avant, sous le couvercle, et sur un flanc.
  // Entre la poignée et la ligne du couvercle, sans toucher ni l'une ni l'autre.
  const lo = h * 0.45 + 0.04;
  const hi = h * 0.78 - 0.02;
  const sh = Math.min(w * 0.27, hi - lo, 0.25);
  add(new THREE.Mesh(new THREE.PlaneGeometry(sh * 2, sh), m.paint), -w * 0.1, lift + (lo + hi) / 2, d / 2 + 0.002);
  const side = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(d * 0.6, 0.4), Math.min(d * 0.3, 0.2)), m.paint);
  side.rotation.y = Math.PI / 2;
  add(side, w / 2 + 0.002, lift + h * 0.55, 0);
  if (wheels)
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const wheel = new THREE.Mesh(softCylinder(0.045, 0.045, 0.035, 16), m.rubber);
        wheel.rotation.z = Math.PI / 2;
        add(wheel, sx * (w / 2 - 0.08), 0.045, sz * (d / 2 - 0.08));
        add(roundedBox(0.06, 0.04, 0.06, 0.006, m.steel), sx * (w / 2 - 0.08), 0.085, sz * (d / 2 - 0.08));
      }
}

/** Caisse de bois à claire-voie, pleine de billes brutes (acier, pas encore peintes). */
function ballCrate(add, balls, m, w, h, d, seed) {
  const t = 0.018;
  add(roundedBox(w, t, d, 0.004, m.pine), 0, t / 2 + 0.02, 0);
  // Planches des quatre côtés, avec des jours entre elles.
  const boards = 3;
  for (let b = 0; b < boards; b++) {
    const y = 0.04 + ((h - 0.06) * (b + 0.5)) / boards;
    const bh = ((h - 0.06) / boards) * 0.78;
    for (const sz of [-1, 1]) add(roundedBox(w, bh, t, 0.003, m.pine), 0, y, sz * (d / 2 - t / 2));
    for (const sx of [-1, 1]) add(roundedBox(t, bh, d - 2 * t, 0.003, m.pine), sx * (w / 2 - t / 2), y, 0);
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(roundedBox(0.035, h, 0.035, 0.004, m.pine), sx * (w / 2 - 0.02), h / 2, sz * (d / 2 - 0.02));
  // Marquage noir au pochoir sur la planche du milieu, devant.
  const bh = ((h - 0.06) / boards) * 0.78;
  add(new THREE.Mesh(new THREE.PlaneGeometry(bh * 1.6, bh * 0.8), m.ink), (hash(seed, 13) - 0.5) * (w - 0.1 - bh * 1.6), 0.04 + (h - 0.06) * 0.5, d / 2 + 0.002);
  // Billes : une couche tassée sous le bord, un peu en désordre.
  const r = 0.04;
  const nx = Math.floor((w - 0.08) / (2 * r));
  const nz = Math.floor((d - 0.08) / (2 * r));
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < nz; j++) {
      const k = seed * 1000 + i * 37 + j;
      const x = -((nx - 1) * r) + i * 2 * r + (hash(k, 1) - 0.5) * 0.01;
      const z = -((nz - 1) * r) + j * 2 * r + (hash(k, 2) - 0.5) * 0.01;
      balls.push([x, h - 0.06 - r + (hash(k, 3) - 0.5) * 0.012, z, r]);
    }
}

/** Bobine de câble posée à plat, et le câble qui file le long de la paroi. */
function cableCoil(add, m, trailing = true) {
  for (let k = 0; k < 7; k++) {
    const ring = new THREE.Mesh(softTorus(0.2 + 0.012 * (k % 3), 0.011, 6, 40), m.rubber);
    ring.rotation.x = Math.PI / 2;
    add(ring, (hash(k, 5) - 0.5) * 0.02, 0.011 + k * 0.02, (hash(k, 6) - 0.5) * 0.02);
  }
  if (trailing) add(rod(V(0.2, 0.011, 0), V(0.9, 0.011, -0.25), 0.011, m.rubber, 6), 0, 0, 0);
}

/**
 * Établi d'entretien : bâti vert, plateau de bois, panneau à outils, étau, caisse à outils,
 * une rangée de billes en attente de contrôle et une lampe à bras. Face avant vers +z.
 */
function workbench(add, balls, m) {
  const W = 1.6;
  const D = 0.7;
  const H = 0.9;
  add(roundedBox(W, 0.05, D, 0.01, m.top), 0, H - 0.025, 0);
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) add(roundedBox(0.05, H - 0.05, 0.05, 0.006, m.green), sx * (W / 2 - 0.05), (H - 0.05) / 2, sz * (D / 2 - 0.05));
  add(roundedBox(W - 0.1, 0.03, D - 0.1, 0.006, m.green), 0, 0.18, 0); // étagère basse
  // Râtelier à outils, ajouré : un panneau plein n'était, vu de dos, qu'un grand carré noir devant l'orchestre.
  for (const y of [0.3, 0.44, 0.58]) add(roundedBox(W, 0.035, 0.02, 0.005, m.green), 0, H + y, -D / 2 + 0.01);
  for (const x of [-W / 2 + 0.03, W / 2 - 0.03]) add(roundedBox(0.04, 0.62, 0.024, 0.005, m.green), x, H + 0.3, -D / 2 + 0.01);
  // Outils accrochés : clés, marteau, tournevis (barres et têtes simples).
  for (let k = 0; k < 6; k++) {
    const x = -0.6 + k * 0.17;
    const len = 0.16 + 0.08 * hash(k, 7);
    add(roundedBox(0.022, len, 0.012, 0.004, m.steel), x, H + 0.4, -D / 2 + 0.03);
    add(roundedBox(0.05, 0.03, 0.014, 0.006, m.steel), x, H + 0.4 + len / 2, -D / 2 + 0.03);
  }
  // Étau au coin avant gauche.
  add(roundedBox(0.16, 0.08, 0.14, 0.01, m.iron), -W / 2 + 0.16, H + 0.04, D / 2 - 0.12);
  add(roundedBox(0.03, 0.1, 0.12, 0.006, m.iron), -W / 2 + 0.1, H + 0.12, D / 2 - 0.12);
  add(roundedBox(0.03, 0.1, 0.12, 0.006, m.iron), -W / 2 + 0.2, H + 0.12, D / 2 - 0.12);
  add(rod(V(-W / 2 + 0.08, H + 0.1, D / 2 - 0.02), V(-W / 2 + 0.08, H + 0.1, D / 2 + 0.12), 0.008, m.steel, 8), 0, 0, 0);
  // Caisse à outils rouge, posée sur l'étagère basse, et une autre sur le plateau.
  for (const [x, y] of [[0.35, 0.195], [0.45, H]]) {
    add(roundedBox(0.42, 0.18, 0.2, 0.012, m.red), x, y + 0.09, 0.05);
    add(rod(V(x - 0.12, y + 0.22, 0.05), V(x + 0.12, y + 0.22, 0.05), 0.01, m.steel, 8), 0, 0, 0);
  }
  // Billes en attente de contrôle, alignées dans une réglette.
  add(roundedBox(0.5, 0.02, 0.06, 0.004, m.top), -0.2, H + 0.01, 0.15);
  for (let k = 0; k < 6; k++) balls.push([-0.4 + k * 0.08, H + 0.02 + 0.035, 0.15, 0.035]);
  // Lampe à bras articulé, abat-jour au-dessus des billes, ampoule allumée.
  const base = V(0.1, H, -0.2);
  const elbow = V(-0.05, H + 0.45, -0.05);
  const head = V(-0.2, H + 0.38, 0.12);
  add(new THREE.Mesh(softCylinder(0.06, 0.07, 0.025, 18), m.iron), base.x, base.y + 0.012, base.z);
  add(rod(base, elbow, 0.01, m.steel, 8), 0, 0, 0);
  add(rod(elbow, head, 0.01, m.steel, 8), 0, 0, 0);
  const shade = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.1, 20, 1, true), m.iron);
  shade.material = Object.assign(m.iron.clone(), { side: THREE.DoubleSide });
  add(shade, head.x, head.y - 0.02, head.z);
  add(new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 8), m.glow), head.x, head.y - 0.06, head.z);
}

/** Étagère de pièces détachées : montants d'acier, quatre tablettes, et ce qu'on y range. */
function rack(add, balls, m, k) {
  const W = 1.9;
  const D = 0.55;
  const H = 2.05;
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) add(roundedBox(0.04, H, 0.04, 0.004, m.green), sx * (W / 2 - 0.02), H / 2, sz * (D / 2 - 0.02));
  const shelves = [0.12, 0.66, 1.2, 1.74];
  for (const y of shelves) add(roundedBox(W, 0.025, D, 0.004, m.steel), 0, y, 0);
  // Écharpes dans le dos : l'étagère ne se couche pas.
  add(rod(V(-W / 2 + 0.03, 0.15, -D / 2 + 0.02), V(W / 2 - 0.03, H - 0.1, -D / 2 + 0.02), 0.008, m.steel, 6), 0, 0, 0);
  add(rod(V(W / 2 - 0.03, 0.15, -D / 2 + 0.02), V(-W / 2 + 0.03, H - 0.1, -D / 2 + 0.02), 0.008, m.steel, 6), 0, 0, 0);
  // Bas : deux caisses de billes.
  for (const [x, seed] of [[-0.45, 1], [0.45, 2]]) add.at(x, 0.135, 0, 0, () => ballCrate(add, balls, m, 0.8, 0.36, 0.48, k * 10 + seed));
  // Deuxième tablette : cornets de laiton de rechange, couchés en rang.
  const horn = new THREE.LatheGeometry(
    [[0.012, 0], [0.012, 0.16], [0.025, 0.21], [0.05, 0.25], [0.056, 0.255], [0.05, 0.255]].map(([r, y]) => new THREE.Vector2(r, y)),
    24,
  );
  for (let i = 0; i < 9; i++) {
    const cornet = new THREE.Mesh(horn, m.brass);
    cornet.rotation.set(Math.PI / 2, 0, (hash(k * 20 + i, 8) - 0.5) * 0.5);
    add(cornet, -0.8 + i * 0.2, 0.66 + 0.07, -0.02 + (i % 2) * 0.05);
  }
  // Troisième tablette : fagot de tubes de verre, et une bobine de câble.
  for (let i = 0; i < 7; i++) {
    const tube = new THREE.Mesh(softCylinder(0.03, 0.03, 1.1, 14, 1, true), m.glass);
    tube.rotation.z = Math.PI / 2;
    add(tube, -0.25 + (hash(i, 9) - 0.5) * 0.04, 1.2 + 0.045 + (i % 3) * 0.055, -0.12 + Math.floor(i / 3) * 0.065);
  }
  add.at(0.62, 1.215, 0, 0, () => cableCoil(add, m, false));
  // Haut : un petit flight case et une caisse à outils.
  add.at(-0.45, 1.755, 0, 0, () => flightCase(add, m, 0.7, 0.32, 0.45));
  add(roundedBox(0.45, 0.2, 0.22, 0.012, m.red), 0.5, 1.755 + 0.1, 0.05);
  add(rod(V(0.38, 1.98, 0.05), V(0.62, 1.98, 0.05), 0.01, m.steel, 8), 0, 0, 0);
}

/** Tabouret d'atelier : assise ronde sur trois pieds. */
function stool(add, m) {
  add(new THREE.Mesh(softCylinder(0.17, 0.17, 0.04, 24), m.top), 0, 0.66, 0);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    add(rod(V(Math.cos(a) * 0.1, 0.64, Math.sin(a) * 0.1), V(Math.cos(a) * 0.22, 0, Math.sin(a) * 0.22), 0.012, m.green, 6), 0, 0, 0);
  }
  add(new THREE.Mesh(softTorus(0.16, 0.008, 6, 24), m.steel), 0, 0.25, 0, Math.PI / 2);
}

/**
 * Construction de chaque ensemble d'objets, en coordonnées locales (face avant vers +z),
 * dans l'encombrement donné par PROP_SIZES (props.js).
 */
const PROP_KINDS = {
  rack: { build: (add, balls, m, k) => rack(add, balls, m, k) },
  cases: {
    build: (add, balls, m) => {
      add.at(-0.5, 0, 0, 0, () => {
        flightCase(add, m, 1.2, 0.75, 0.8);
        add.at(0.08, 0.75, -0.02, 0.12, () => flightCase(add, m, 0.9, 0.5, 0.6));
      });
      add.at(0.75, 0, 0.05, -0.2, () => flightCase(add, m, 0.6, 1.1, 0.6, { wheels: true }));
    },
  },
  // Régie : console de mixage, rack de périphériques branché derrière, tabouret de l'ingénieur.
  desk: {
    build: (add, balls, m, k) => {
      // Le rack est roulé à côté de la console, jamais tout à fait d'équerre ; le faisceau de la
      // console se branche à sa plaque arrière, où qu'il soit.
      const q = (salt) => hash(k * 13 + 5, salt) - 0.5;
      const consoleM = new THREE.Matrix4().makeTranslation(0.25, 0, -0.12);
      const rackM = new THREE.Matrix4().makeRotationY(q(70) * 0.3).setPosition(-0.82 + q(71) * 0.05, 0, -0.1 + q(72) * 0.1);
      const toConsole = consoleM.clone().invert().multiply(rackM);
      const plug = (i) => ({ at: V(0.08 + i * 0.04, 0.215 + (i % 2) * 0.045, -0.254).applyMatrix4(toConsole), dir: V(0, 0, -1).transformDirection(toConsole) });
      add.frame(consoleM, () => mixingConsole(add, m, k, plug));
      add.frame(rackM, () => rackCase(add, m, k));
      add.at(0.3 + q(73) * 0.3, 0, 0.44 + q(74) * 0.08, q(75) * 3, () => stool(add, m));
    },
  },
  // Sonorisation sur les estrades. Les micros et les retours sont tournés vers l'instrument (+z).
  mic: { build: (add, balls, m, k) => micStand(add, m, k, k % 3 === 1 ? 'condenser' : 'dynamic') },
  wedge: { build: (add, balls, m, k) => wedge(add, m, k) },
  amp: { build: (add, balls, m, k) => guitarAmp(add, m, k) },
  stagebox: { build: (add, balls, m, k) => stageBox(add, m, k) },
  chest: { build: (add, balls, m) => toolChest(add, m) },
  drum: { build: (add, balls, m, k) => drum(add, balls, m, k % 3 !== 0, k) },
  crate: { build: (add, balls, m, k) => ballCrate(add, balls, m, 0.6, 0.32, 0.45, k * 10 + 7) },
  case: { build: (add, balls, m) => flightCase(add, m, 0.88, 0.55, 0.6) },
  coil: { build: (add, balls, m) => cableCoil(add, m, false) },
  stack: {
    build: (add, balls, m, k) => {
      add.at(-0.3, 0, 0, 0, () => {
        ballCrate(add, balls, m, 0.6, 0.32, 0.45, k * 10 + 1);
        add.at(0.02, 0.32, 0, 0.08, () => ballCrate(add, balls, m, 0.6, 0.32, 0.45, k * 10 + 2));
        add.at(-0.02, 0.64, 0, -0.1, () => ballCrate(add, balls, m, 0.6, 0.32, 0.45, k * 10 + 3));
      });
      add.at(0.45, 0, 0.02, 0.35, () => ballCrate(add, balls, m, 0.5, 0.3, 0.4, k * 10 + 4));
    },
  },
  bench: {
    build: (add, balls, m) => {
      add.at(-0.2, 0, 0, 0, () => workbench(add, balls, m));
      add.at(0.82, 0, 0.25, 0.4, () => stool(add, m));
    },
  },
};

/** Servante d'atelier : caisson rouge à tiroirs sur roulettes, poignée de poussée, outils posés dessus. */
function toolChest(add, m) {
  const W = 0.8;
  const D = 0.55;
  const H = 0.9;
  const lift = 0.11;
  add(roundedBox(W, H, D, 0.02, m.red), 0, lift + H / 2, 0);
  // Tiroirs : façades en léger relief, poignée d'alu sur chacune.
  const rows = [0.12, 0.12, 0.16, 0.2, 0.24];
  let y = lift + H - 0.04;
  for (const h of rows) {
    y -= h;
    add(roundedBox(W - 0.06, h - 0.015, 0.012, 0.004, m.red), 0, y + h / 2, D / 2 + 0.004);
    add(rod(V(-W / 2 + 0.12, y + h - 0.035, D / 2 + 0.018), V(W / 2 - 0.12, y + h - 0.035, D / 2 + 0.018), 0.007, m.alu, 6), 0, 0, 0);
  }
  add(roundedBox(W + 0.02, 0.025, D + 0.02, 0.006, m.rubber), 0, lift + H + 0.012, 0); // tapis du dessus
  // Poignée de poussée sur le côté.
  add(rod(V(W / 2, lift + H - 0.1, -0.18), V(W / 2 + 0.07, lift + H - 0.1, -0.18), 0.012, m.steel, 8), 0, 0, 0);
  add(rod(V(W / 2, lift + H - 0.1, 0.18), V(W / 2 + 0.07, lift + H - 0.1, 0.18), 0.012, m.steel, 8), 0, 0, 0);
  add(rod(V(W / 2 + 0.07, lift + H - 0.1, -0.18), V(W / 2 + 0.07, lift + H - 0.1, 0.18), 0.014, m.steel, 8), 0, 0, 0);
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const wheel = new THREE.Mesh(softCylinder(0.045, 0.045, 0.035, 16), m.rubber);
      wheel.rotation.z = Math.PI / 2;
      add(wheel, sx * (W / 2 - 0.07), 0.045, sz * (D / 2 - 0.07));
      add(roundedBox(0.05, 0.04, 0.05, 0.006, m.steel), sx * (W / 2 - 0.07), 0.09, sz * (D / 2 - 0.07));
    }
  // Sur le dessus : une clé, une boîte de vis, un chiffon.
  add(roundedBox(0.26, 0.012, 0.035, 0.004, m.steel), -0.15, lift + H + 0.032, 0.08, 0);
  add(roundedBox(0.16, 0.07, 0.1, 0.008, m.steel), 0.2, lift + H + 0.06, -0.1);
  add(roundedBox(0.22, 0.02, 0.18, 0.01, m.rag), -0.12, lift + H + 0.035, -0.12);
}

/** Fût d'acier cerclé, ouvert ou fermé ; plein de billes s'il est ouvert. */
function drum(add, balls, m, open, seed) {
  const R = 0.29;
  const H = 0.88;
  // Chaque fût tourné au hasard : la texture (éclats, étiquette) ne se répète pas d'un fût à l'autre.
  add.at(0, 0, 0, hash(seed, 12) * Math.PI * 2, () => {
    add(new THREE.Mesh(softCylinder(R, R, H, 40, 1, true), m.drum), 0, H / 2, 0);
    add(new THREE.Mesh(softCylinder(R, R, 0.01, 32), m.iron), 0, 0.005, 0);
    // Bords roulés du haut et du bas, cercles de roulement au tiers et aux deux tiers.
    for (const y of [0.012, H - 0.012]) add(new THREE.Mesh(softTorus(R + 0.002, 0.012, 6, 40), m.steel), 0, y, 0, Math.PI / 2);
    for (const y of [H / 3, (2 * H) / 3]) add(new THREE.Mesh(softTorus(R + 0.004, 0.011, 6, 40), m.hoop), 0, y, 0, Math.PI / 2);
    if (!open) {
      add(new THREE.Mesh(softCylinder(R - 0.004, R - 0.004, 0.012, 32), m.hoop), 0, H - 0.018, 0);
      // Bondes : la grande et la petite, près du bord.
      for (const [x, z, br] of [[0.17, 0.05, 0.034], [-0.16, -0.08, 0.02]]) {
        add(new THREE.Mesh(softCylinder(br + 0.008, br + 0.008, 0.008, 16), m.steel), x, H - 0.008, z);
        add(new THREE.Mesh(softCylinder(br, br, 0.014, 6), m.steel), x, H - 0.001, z);
      }
      return;
    }
    add(new THREE.Mesh(softCylinder(R - 0.003, R - 0.003, H - 0.01, 32, 1, true), m.iron), 0, H / 2 + 0.005, 0);
  });
  if (!open) return;
  // Billes affleurant : une couche en quinconce sous le bord.
  const r = 0.04;
  for (let i = -3; i <= 3; i++)
    for (let j = -3; j <= 3; j++) {
      const x = i * 2 * r + (j % 2 ? r : 0);
      const z = j * 2 * r * 0.87;
      if (Math.hypot(x, z) > R - r - 0.01) continue;
      const k = seed * 100 + (i + 3) * 7 + j;
      balls.push([x, H - 0.05 + (hash(k, 4) - 0.5) * 0.02, z, r]);
    }
}

/**
 * Monte les objets du plateau : [{ kind, center: [x, z], yaw }]. Toutes les pièces sont
 * fusionnées par matériau ; les billes forment un seul maillage instancié.
 */
export function buildProps(props) {
  const group = new THREE.Group();
  group.name = 'coulisses';
  if (!props?.length) return group;
  const m = materials();
  const parts = new Map(); // matériau → géométries en coordonnées de la scène
  const balls = [];
  const ballsAt = [];
  const local = new THREE.Matrix4();
  // Pose une pièce (position locale x, y, z, rotation éventuelle autour de x) dans le repère courant `add.place`.
  const add = (mesh, x, y, z, rx = 0) => {
    if (rx) mesh.rotation.x = rx;
    mesh.updateMatrix();
    local.makeTranslation(x, y, z).multiply(mesh.matrix);
    const g = mesh.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(add.place, local));
    const list = parts.get(mesh.material) ?? [];
    list.push(g);
    parts.set(mesh.material, list);
  };
  add.place = new THREE.Matrix4();
  // Construit `build` dans le repère courant multiplié par `matrix`.
  add.frame = (matrix, build) => {
    const save = add.place.clone();
    add.place.multiply(matrix);
    const before = balls.length;
    build();
    for (let i = before; i < balls.length; i++) ballsAt.push([add.place.clone(), balls[i]]);
    balls.length = before;
    add.place.copy(save);
  };
  // Construit `build` décalé de (dx, dy, dz) et tourné de `yaw` dans le repère courant.
  add.at = (dx, dy, dz, yaw, build) => add.frame(new THREE.Matrix4().makeRotationY(yaw).setPosition(dx, dy, dz), build);
  props.forEach((p, k) => {
    add.place.makeRotationY(p.yaw).setPosition(p.center[0], p.y ?? 0, p.center[1]);
    add.at(0, 0, 0, 0, () => PROP_KINDS[p.kind].build(add, balls, m, k));
  });
  for (const [material, geos] of parts) {
    const mesh = new THREE.Mesh(mergeGeometries(geos.map((g) => (g.index ? g.toNonIndexed() : g))), material);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = 'coulisses';
    // Pièce fixe : la fusion de l'instrument qui la porte peut l'absorber (freeze.js).
    mesh.userData.mergeable = true;
    if (material === m.glass) mesh.renderOrder = 2;
    if (material.emissiveIntensity > 0 || material.emissiveMap) mesh.castShadow = false; // diodes, écrans
    group.add(mesh);
    for (const g of geos) g.dispose();
  }
  const inst = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 7), m.ball, Math.max(1, ballsAt.length));
  const q = new THREE.Quaternion();
  ballsAt.forEach(([M, [x, y, z, r]], i) => inst.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(x, y, z).applyMatrix4(M), q, new THREE.Vector3(r, r, r))));
  inst.count = ballsAt.length;
  inst.receiveShadow = true; // dans leurs caisses, sans ombre portée à elles

  inst.name = 'coulisses';
  group.add(inst);
  return group;
}

/**
 * Repères de scotch au sol, comme les pose un régisseur pour replacer le matériel : une
 * équerre à quelques coins de chaque estrade et de chaque grand objet, de couleurs variées
 * (blanc, jaune, fluo), et çà et là un bout de gaffer noir. Tirage fixe.
 * @param seats [{ center: [x, z], yaw, halfW, halfD }] estrades et objets au sol
 */
export function buildTape(seats) {
  const group = new THREE.Group();
  group.name = 'repères';
  const colors = [0xe9e7df, 0xe8c22a, 0x8be05e, 0xff5c9e, 0xe9e7df];
  const lists = colors.map(() => []);
  const gaffer = [];
  const w = 0.05; // largeur du ruban
  const strip = (list, x0, z0, x1, z1) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const g = new THREE.PlaneGeometry(len, w);
    g.rotateX(-Math.PI / 2);
    g.rotateY(-Math.atan2(z1 - z0, x1 - x0));
    g.translate((x0 + x1) / 2, 0.0025, (z0 + z1) / 2);
    list.push(g);
  };
  seats.forEach((f, k) => {
    const c = Math.cos(f.yaw);
    const s = Math.sin(f.yaw);
    const at = (lx, lz) => [f.center[0] + lx * c + lz * s, f.center[1] - lx * s + lz * c];
    const list = lists[Math.floor(hash(k, 30) * lists.length)];
    [[-1, 1], [1, 1], [-1, -1], [1, -1]].forEach(([sx, sz], j) => {
      if (hash(k * 4 + j, 31) < 0.2) return; // pas à tous les coins
      const gap = 0.06;
      const arm = 0.3 + 0.25 * hash(k * 4 + j, 32);
      const corner = at(sx * (f.halfW + gap), sz * (f.halfD + gap));
      const alongX = at(sx * (f.halfW + gap - arm), sz * (f.halfD + gap));
      const alongZ = at(sx * (f.halfW + gap), sz * (f.halfD + gap - arm));
      strip(list, ...alongX, ...corner);
      strip(list, ...corner, ...alongZ);
    });
    // Un bout de gaffer de travers le long d'un bord, une fois sur deux.
    if (hash(k, 33) < 0.5) {
      const lx = (hash(k, 34) - 0.5) * f.halfW * 1.4;
      const a = at(lx, f.halfD + 0.12);
      const t = hash(k, 35) * Math.PI;
      strip(gaffer, a[0] - Math.cos(t) * 0.14, a[1] - Math.sin(t) * 0.14, a[0] + Math.cos(t) * 0.14, a[1] + Math.sin(t) * 0.14);
    }
  });
  const make = (geos, color, roughness) => {
    if (!geos.length) return;
    const material = new THREE.MeshStandardMaterial({ color: tone(color), roughness, metalness: 0 });
    const mesh = new THREE.Mesh(mergeGeometries(geos), material);
    mesh.receiveShadow = true;
    mesh.name = 'repères';
    group.add(mesh);
    for (const g of geos) g.dispose();
  };
  lists.forEach((geos, i) => make(geos, colors[i], 0.55));
  make(gaffer, 0x121214, 0.8);
  return group;
}
