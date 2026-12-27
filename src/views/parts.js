// Pièces de construction partagées par les vues des instruments.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mat, fx } from '../render/materials.js';
import { cylinder, hewn, Kit, softCylinder, toX, toZ, turn, ROUND, CHUNK } from './machineKit.js';
import { nodes } from '../render/gpu.js';
import { tone } from '../core/theme.js';

const UP = new THREE.Vector3(0, 1, 0);
export const V = (x, y, z = 0) => new THREE.Vector3(x, y, z);

/**
 * Tige cylindrique entre deux points, épaissie de CHUNK. `exact` : rayon tenu tel quel
 * (tuyau où passent des billes, pièce ajustée à une autre).
 */
export function rod(a, b, thin, material, segments = 14, { exact = false } = {}) {
  const radius = exact ? thin : thin * CHUNK;
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(softCylinder(radius, radius, len, segments, 1, false, 0, Math.PI * 2, { round: radius * 0.5 }), material);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize());
  m.castShadow = m.receiveShadow = true;
  return m;
}

/** Boîte aux arêtes adoucies (les arêtes vives ne prennent pas la lumière). */
export function roundedBox(w, h, d, radius = 0.02, material) {
  const half = Math.min(w, h, d) / 2;
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(Math.max(radius, ROUND * half), 0.95 * half)), material);
  m.castShadow = m.receiveShadow = true;
  return m;
}

const KICK = 0.07; // hauteur de la plinthe en retrait au pied des socles et des estrades
const screwGeo = softCylinder(0.012, 0.012, 0.004, 8);

/**
 * Corps d'un meuble de scène posé au sol : au-dessus de 30 cm, il repose sur une plinthe
 * en retrait (ombre portée au pied, comme un vrai meuble) ; plus bas, c'est un bloc.
 * Occupe y ∈ [bottom, bottom + height], sans dépasser width × depth.
 */
function cabinet(width, depth, height, bottom, radius) {
  const parts = [];
  const kick = height >= 0.3 ? KICK : 0;
  if (kick) {
    const base = roundedBox(width - 0.06, kick, depth - 0.06, 0.008, mat.rubber());
    base.position.y = bottom + kick / 2;
    parts.push(base);
  }
  const body = roundedBox(width, height - kick, depth, radius, mat.gunmetal());
  body.position.y = bottom + kick + (height - kick) / 2;
  parts.push(body);
  return parts;
}

// Machine unique, trois plans de valeur : le mécanisme, sombre et mat, au fond ; le châssis, chêne fumé ; devant, les
// instruments, seuls bois clairs ou vifs, chacun le sien.
export const MACHINE_WOOD = 0x564638;
export const LUTHIER_WOODS = { honey: 0x9a7349, maple: 0x86664a, mahogany: 0x6e2c17, walnut: 0x9c6a42 };

/**
 * Dessus d'estrade ou de socle : parquet verni, et un filet de laiton incrusté à `inset` du bord,
 * qui en dessine le contour. Le dessus est à y ; le filet dépasse d'un demi-millimètre.
 */
export function deckTop(width, depth, y, inset, color) {
  const group = new THREE.Group();
  const top = roundedBox(width, 0.03, depth, 0.012, mat.deck(color));
  top.position.y = y - 0.015;
  group.add(top);
  const brass = mat.brass();
  const w = 0.014;
  const [x, z] = [width / 2 - inset, depth / 2 - inset];
  if (x > 0.1 && z > 0.1)
    for (const s of [-1, 1]) {
      for (const [lx, lz, px, pz] of [[2 * x + w, w, 0, s * z], [w, 2 * z - w, s * x, 0]]) {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(lx, 0.006, lz), brass);
        strip.position.set(px, y - 0.0025, pz);
        strip.receiveShadow = true;
        group.add(strip);
      }
    }
  return group;
}

/**
 * Socle : bloc laqué ceinturé d'un filet lumineux, plaque de facteur en laiton sur la
 * face avant (+z) quand il est assez haut. Occupe y ∈ [bottom, bottom + height].
 * @returns { group, led } led = matériau du filet, à faire pulser depuis la vue
 */
export function plinth(width, depth, height, { bottom = 0, color = 0x49d8ff, mounted = false, seats = [] } = {}) {
  const group = new THREE.Group();
  if (mounted) return sommier(group, width, depth, height, bottom, color, seats);
  group.add(...cabinet(width, depth, height, bottom, 0.03));
  if (height >= 0.3 && width >= 0.8) {
    // Plaque posée contre la face (3 mm d'épaisseur), sous le filet lumineux.
    const plate = roundedBox(0.18, 0.055, 0.003, 0.001, mat.brass());
    plate.position.set(width / 2 - 0.22, bottom + KICK + (height - KICK) * 0.42, depth / 2 + 0.0015);
    plate.castShadow = false;
    group.add(plate);
  }
  // Filet : une fente de 7 mm dans une moulure de laiton ; elle rougeoie quand l'instrument joue.
  const led = mat.glow(color, 0.3);
  const strip = new THREE.Mesh(new THREE.BoxGeometry(width + 0.013, 0.007, depth + 0.013), led);
  const y = bottom + height - Math.min(0.08, height * 0.3);
  for (const s of [-1, 1]) {
    const bead = new THREE.Mesh(new THREE.BoxGeometry(width + 0.02, 0.008, depth + 0.02), mat.brass());
    bead.position.y = y + s * 0.0075;
    bead.castShadow = true;
    group.add(bead);
  }
  strip.position.y = y;
  // Socle : bois plus sombre que l'estrade, l'instrument s'y détache.
  group.add(strip, deckTop(width - 0.06, depth - 0.06, bottom + height + 0.027, 0.035, 0x3c2519));
  return { group, led };
}

/**
 * Tubes lumineux logés dans une gorge de laiton, d'axe x, centrés : des tronçons d'un mètre environ entre leurs douilles.
 * `spill` : part de la lueur que rend chaque sommet (voir nodes.tubeLight). La gorge : { half, lip, deep }, face avant en z = 0.
 */
function tubeRun(length, { half, lip, deep, trim }) {
  const [pos, nor, spill] = [[], [], []];
  const quad = (pts, n, s) => {
    for (const k of [0, 1, 2, 0, 2, 3]) pos.push(...pts[k]), nor.push(...n), spill.push(s[k]);
  };
  const count = Math.max(1, Math.round(length / 1.1));
  const span = length / count;
  const e = 0.0012; // la tôle de laiton, posée sur le bois de la rainure
  const [h, z1, z2] = [half - e, -lip * 0.7 + e, -deep + e];
  for (let i = 0; i < count; i++) {
    const [a, b] = [-length / 2 + i * span, -length / 2 + (i + 1) * span];
    const cuts = [a, a + 0.05, (a + b) / 2, b - 0.05, b];
    const dim = [0.25, 0.85, 1, 0.85, 0.25];
    for (let k = 0; k < 4; k++) {
      const [x0, x1, d0, d1] = [cuts[k], cuts[k + 1], dim[k], dim[k + 1]];
      quad([[x0, -h, z2], [x1, -h, z2], [x1, h, z2], [x0, h, z2]], [0, 0, 1], [0.3 * d0, 0.3 * d1, 0.3 * d1, 0.3 * d0]);
      for (const s of [-1, 1]) {
        const wall = [[x0, s * h, z2], [x1, s * h, z2], [x1, s * h, z1], [x0, s * h, z1]];
        const flare = [[x0, s * h, z1], [x1, s * h, z1], [x1, s * (half + lip - e), e * 0.5], [x0, s * (half + lip - e), e * 0.5]];
        const way = (p) => (s < 0 ? [...p].reverse() : p);
        const lit = (u, v) => way([u * d0, u * d1, v * d1, v * d0]);
        quad(way(wall), [0, -s, 0], lit(0.34, 0.3));
        quad(way(flare), [0, -s * 0.573, 0.819], lit(0.36, 0.2));
        // Le couvre-joint, à plat sur le bois : la lueur s'y étale et s'y éteint.
        const plate = [[x0, s * (half + lip - e), e * 0.5], [x1, s * (half + lip - e), e * 0.5], [x1, s * (half + lip + trim), e * 0.5], [x0, s * (half + lip + trim), e * 0.5]];
        quad(way(plate), [0, 0, 1], lit(0.2, 0.02));
      }
    }
    const [r, zc, sides] = [half * 0.52, z2 + half * 0.62, 10];
    const tubeEnds = [a + 0.022, a + 0.05, b - 0.05, b - 0.022];
    const bright = [0.55, 1, 1, 0.55];
    for (let k = 0; k < 3; k++)
      for (let q = 0; q < sides; q++) {
        const p = (x, t) => [x, r * Math.sin(t), zc + r * Math.cos(t)];
        const [t0, t1] = [(q / sides) * 2 * Math.PI, ((q + 1) / sides) * 2 * Math.PI];
        const m = (t0 + t1) / 2;
        quad([p(tubeEnds[k], t0), p(tubeEnds[k + 1], t0), p(tubeEnds[k + 1], t1), p(tubeEnds[k], t1)], [0, Math.sin(m), Math.cos(m)], [bright[k], bright[k + 1], bright[k + 1], bright[k]]);
      }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('spill', new THREE.Float32BufferAttribute(spill, 1));
  const sockets = [];
  for (let i = 0; i <= count; i++) {
    const x = -length / 2 + i * span;
    sockets.push(i === 0 ? x + 0.013 : i === count ? x - 0.013 : x);
  }
  return { tubes: g, sockets, at: z2 + half * 0.62, r: half * 0.8 };
}

/** Socle d'un instrument porté par la machine unique : un cadre ajouré du même bois, deux longerons et leurs traverses. */
function sommier(group, width, depth, height, bottom, color, seats) {
  const h = Math.max(0.07, height + 0.027);
  const top = bottom + height + 0.027;
  const wood = mat.wood(MACHINE_WOOD);
  const beam = (w, d, x, z, o) => {
    const m = new THREE.Mesh(hewn(w, h, d, 0.006, o), wood);
    m.castShadow = m.receiveShadow = true;
    m.position.set(x, top - h / 2, z);
    group.add(m);
  };
  const side = Math.min(0.1, depth / 4);
  // Rainure du longeron de devant : la lumière y est logée, elle ne court plus sur le bois comme un trait.
  const slot = { half: 0.0085, lip: 0.008, deep: 0.02, trim: 0.007 };
  const y = h * 0.05;
  beam(width, side, 0, (depth - side) / 2, { groove: { y, ...slot } });
  beam(width, side, 0, (side - depth) / 2);
  const n = Math.max(2, Math.round(width / 0.55) + 1);
  const bolts = new Kit();
  const brass = mat.brass();
  for (let i = 0; i < n; i++) {
    const x = -width / 2 + 0.035 + ((width - 0.07) * i) / (n - 1);
    beam(0.07, depth - 2 * side, x, 0);
    // Chaque traverse est tenue par un boulon et sa rondelle, à travers le longeron.
    bolts.add(brass, toZ(turn([[0, -0.003], [0.0095, -0.003], [0.0095, 0.0005], [0.0062, 0.0008], [0.0062, 0.004], [0, 0.0046]], { segments: 14 })).translate(x, top - h * 0.84, depth / 2 + 0.0025));
  }
  // Entretoises : un pied de colonne { x, z, y, half } qui tombe entre deux traverses serait dans le vide.
  const step = (width - 0.07) / (n - 1);
  const bays = new Set();
  for (const s of seats) for (let i = 0; i < n - 1; i++) {
    const from = -width / 2 + 0.07 + step * i;
    const to = from + step - 0.07;
    if (s.x + s.half < from || s.x - s.half > to || bays.has(`${i}|${s.z}`)) continue;
    bays.add(`${i}|${s.z}`);
    const tall = s.y - (top - h);
    const m = new THREE.Mesh(hewn(to - from, tall, 0.2, 0.006), wood);
    m.castShadow = m.receiveShadow = true;
    m.position.set((from + to) / 2, top - h + tall / 2, s.z);
    group.add(m);
  }
  const led = mat.tubeLight(color, 0.3);
  const run = tubeRun(width - 0.012, slot);
  const strip = new THREE.Mesh(run.tubes, led);
  strip.position.set(0, top - h / 2 + y, depth / 2);
  strip.receiveShadow = true;
  group.add(strip);
  for (const x of run.sockets) bolts.add(brass, toX(cylinder(run.r, 0.024, 0.0015, 12)).translate(x, top - h / 2 + y, depth / 2 + run.at));
  for (const mesh of bolts.build(group, 'socle')) mesh.userData.mergeable = true;
  return { group, led };
}

/**
 * Lampe virtuelle : une lumière ponctuelle (couleur, intensité, portée) que la vue pose
 * comme une vraie, mais que la scène confie à l'une des quelques lumières réelles
 * réservées aux instruments (les plus vives à l'image). Le nombre de lumières reste
 * constant : pas de recompilation de tous les shaders quand un instrument entre, et un
 * coût par pixel borné quel que soit le nombre d'instruments.
 */
export function lamp(color = 0xffffff, intensity = 0, distance = 8, decay = 1.6) {
  const o = new THREE.Object3D();
  o.color = new THREE.Color(color);
  o.intensity = intensity;
  o.distance = distance;
  o.decay = decay;
  o.userData.lamp = true;
  o.userData.fx = true;
  return o;
}

/**
 * Estrade d'un gradin (demi-côtés halfX, halfZ, hauteur h, du sol à h). Trois factures, pour
 * que les gradins ne soient pas tous le même bloc :
 *   0 caisson de tournée : corps sombre, cornières et coins d'aluminium ;
 *   1 praticable sur pieds : plateau épais porté par des pieds d'acier contreventés ;
 *   2 estrade de bois : joues en planches, plinthe en retrait.
 * Le plateau est vissé aux quatre coins, hors de l'emprise de l'instrument.
 */
/**
 * @param options (style 1) avoid : points [x, z] (repère de l'estrade) où ne poser ni pied ni
 *   croix (passage d'un tube) ; openFront : pas de croix sur la face avant (+z) ;
 *   bare : sans parquet (l'appelant en pose un seul, d'un tenant, sur le massif et sa console)
 */
export function riserBlock(halfX, halfZ, h, style = 0, { avoid = [], openFront = false, bare = false } = {}) {
  const group = new THREE.Group();
  const W = 2 * halfX;
  const D = 2 * halfZ;
  if (style === 1 && h >= 0.3) {
    // Plateau (16 cm) sur pieds : un pied tous les 1,2 m environ le long des bords, croix de Saint-André sur les faces.
    const deck = roundedBox(W, 0.16, D, 0.02, mat.gunmetal());
    deck.position.y = h - 0.08;
    group.add(deck);
    const steel = mat.steel();
    const nx = Math.max(1, Math.round(W / 1.2));
    const nz = Math.max(1, Math.round(D / 1.2));
    const legR = Math.max(0.028, 0.011 * h); // pieds plus forts sous une estrade haute
    // Retrait des pieds : un pied épais (estrade haute) reste sous le plateau, sans en dépasser.
    const e = Math.max(0.06, legR * CHUNK + 0.01);
    const legs = [];
    for (let i = 0; i <= nx; i++) for (const z of [-halfZ + e, halfZ - e]) legs.push([-halfX + e + ((W - 2 * e) * i) / nx, z]);
    for (let j = 1; j < nz; j++) for (const x of [-halfX + e, halfX - e]) legs.push([x, -halfZ + e + ((D - 2 * e) * j) / nz]);
    const top = h - 0.16;
    const clear = ([x, z]) => avoid.every(([ax, az]) => Math.hypot(ax - x, az - z) > 0.35);
    for (const [x, z] of legs.filter(clear)) {
      group.add(rod(V(x, 0, z), V(x, top, z), legR, steel, 10));
      const foot = new THREE.Mesh(softCylinder(0.05, 0.06, 0.02, 14), mat.rubber());
      foot.position.set(x, 0.01, z);
      group.add(foot);
    }
    // Contreventement : une croix dans chaque travée des grandes faces, une lisse basse sur les petites.
    for (const z of openFront ? [-halfZ + e] : [-halfZ + e, halfZ - e])
      for (let i = 0; i < nx; i++) {
        const x0 = -halfX + e + ((W - 2 * e) * i) / nx;
        const x1 = -halfX + e + ((W - 2 * e) * (i + 1)) / nx;
        group.add(rod(V(x0, 0.12, z), V(x1, top - 0.04, z), 0.012, steel, 6));
        group.add(rod(V(x0, top - 0.04, z), V(x1, 0.12, z), 0.012, steel, 6));
      }
    for (const x of [-halfX + e, halfX - e]) group.add(rod(V(x, 0.15, -halfZ + e), V(x, 0.15, halfZ - e), 0.014, steel, 6));
  } else if (style === 2) {
    // Bois : plinthe noire en retrait, joues en planches, champ du plateau en bois.
    const kick = h >= 0.3 ? KICK : 0;
    if (kick) {
      const base = roundedBox(W - 0.06, kick, D - 0.06, 0.008, mat.rubber());
      base.position.y = kick / 2;
      group.add(base);
    }
    const wood = mat.wood(0x4a2c1a);
    wood.clearcoat = 0.15;
    wood.roughness = 0.6;
    const body = roundedBox(W, h - kick, D, 0.015, wood);
    body.position.y = kick + (h - kick) / 2;
    group.add(body);
  } else {
    group.add(...cabinet(W, D, h, 0, 0.04));
    // Caisson : cornières d'aluminium aux arêtes verticales, coins rapportés en haut et en bas.
    const alu = mat.machined();
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const x = sx * (halfX - 0.012);
        const z = sz * (halfZ - 0.012);
        const kick = h >= 0.3 ? KICK : 0;
        group.add(rod(V(x, kick, z), V(x, h - 0.02, z), 0.016, alu, 6));
        for (const y of [kick + 0.03, h - 0.04]) {
          const corner = roundedBox(0.07, 0.06, 0.07, 0.012, alu);
          corner.position.set(sx * (halfX - 0.03), y, sz * (halfZ - 0.03));
          group.add(corner);
        }
      }
    // Profilé d'aluminium le long du bord haut.
    for (const sz of [-1, 1]) group.add(rod(V(-halfX + 0.04, h - 0.035, sz * (halfZ - 0.006)), V(halfX - 0.04, h - 0.035, sz * (halfZ - 0.006)), 0.012, alu, 6));
    for (const sx of [-1, 1]) group.add(rod(V(sx * (halfX - 0.006), h - 0.035, -halfZ + 0.04), V(sx * (halfX - 0.006), h - 0.035, halfZ - 0.04), 0.012, alu, 6));
  }
  const screws = new THREE.InstancedMesh(screwGeo, mat.chrome(), 4);
  const m = new THREE.Matrix4();
  [-1, 1].forEach((sx, i) => [-1, 1].forEach((sz, j) => screws.setMatrixAt(i * 2 + j, m.makeTranslation(sx * (halfX - 0.1), h + 0.004, sz * (halfZ - 0.1)))));
  group.add(screws);
  if (!bare) group.add(deckTop(W - 0.08, D - 0.08, h + 0.002, 0.05)); // affleure (2 mm) : l'instrument se pose juste dessus
  return group;
}

const shadowGeo = new THREE.PlaneGeometry(1, 1);
shadowGeo.rotateX(-Math.PI / 2);

/**
 * Ombre de contact posée sur le sol : assombrit le sol (et son reflet) au pied d'un
 * objet, pour qu'il ne paraisse pas flotter. Forme : rectangle arrondi de demi-côtés
 * (halfX, halfZ) et de rayon `radius` (un disque si les demi-côtés sont nuls), qui
 * s'estompe sur la distance `spread`.
 */
export function contactShadow(halfX, halfZ, { radius = 0, spread = 0.35, strength = 0.75, y = 0.004 } = {}) {
  const sx = 2 * (halfX + radius + spread);
  const sz = 2 * (halfZ + radius + spread);
  const uniforms = {
    uSize: { value: new THREE.Vector2(sx, sz) },
    uHalf: { value: new THREE.Vector2(halfX, halfZ) },
    uShape: { value: new THREE.Vector3(radius, spread, strength) },
  };
  const options = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
  const mesh = new THREE.Mesh(
    shadowGeo,
    nodes.contactShadow(uniforms, options),
  );
  mesh.scale.set(sx, 1, sz);
  mesh.position.y = y;
  mesh.renderOrder = -1;
  return fx(mesh);
}

/** Ombre de contact en disque, centrée en (x, z). */
export function footShadow(x, z, radius, options) {
  const mesh = contactShadow(0, 0, { radius, ...options });
  mesh.position.x = x;
  mesh.position.z = z;
  return mesh;
}

/** Profil de révolution : liste de [rayon, hauteur]. */
export function lathe(profile, segments = 40, material) {
  const m = new THREE.Mesh(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments), material);
  m.castShadow = m.receiveShadow = true;
  return m;
}

/**
 * Fleuron tourné, à la place d'une boule en tête de montant : collet, bulbe, gorge, bouton.
 * Même rayon `r` et même sommet qu'une sphère de ce centre (il monte de r au-dessus et
 * descend de 1,6 r au-dessous, dans le montant qui le porte) : on le substitue à une boule
 * sans rien déplacer ni dépasser l'encombrement.
 */
export function finial(r, material) {
  const profile = [[0.001, -1], [0.62, -1], [0.75, -0.85], [0.55, -0.68], [0.9, -0.35], [1, 0], [0.86, 0.38], [0.38, 0.72], [0.46, 0.9], [0.3, 1.25], [0.12, 1.5], [0.001, 1.6]];
  const m = new THREE.Mesh(new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x * r, (y - 0.6) * r)), 28), material);
  m.castShadow = m.receiveShadow = true;
  return m;
}

/** Couronne de petits éléments identiques (tirants, boulons) autour de l'axe y. */
export function ringOf(count, radius, geometry, material, y = 0) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3(1, 1, 1);
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    p.set(Math.cos(a) * radius, y, Math.sin(a) * radius);
    q.setFromAxisAngle(UP, -a);
    mesh.setMatrixAt(i, m.compose(p, q, s));
  }
  mesh.castShadow = true;
  return mesh;
}

const pistonBody = new THREE.CylinderGeometry(1, 1, 1, 16); // géométrie unité mise à l'échelle : un congé y serait déformé
pistonBody.translate(0, 0.5, 0); // de 0 à 1 le long de y

/**
 * Vérin hydraulique entre deux points mobiles : un corps fixé en `a`, une tige chromée
 * qui coulisse et rejoint `b`. update(a, b) en coordonnées du parent.
 */
export class Piston {
  constructor(parent, { radius = 0.035, body = 0.35, bodyMat = mat.gunmetal(), rodMat = mat.chrome(), capMat = null } = {}) {
    this.radius = radius;
    this.length = body;
    this.body = new THREE.Mesh(pistonBody, bodyMat);
    this.rod = new THREE.Mesh(pistonBody, rodMat);
    this.body.castShadow = this.rod.castShadow = true;
    const capGeo = new THREE.SphereGeometry(radius * 1.25, 12, 8);
    this.capA = new THREE.Mesh(capGeo, capMat ?? bodyMat);
    this.capB = new THREE.Mesh(capGeo, capMat ?? bodyMat);
    parent.add(this.body, this.rod, this.capA, this.capB);
    this._d = new THREE.Vector3();
  }

  update(a, b) {
    const d = this._d.copy(b).sub(a);
    const len = Math.max(1e-4, d.length());
    d.divideScalar(len);
    const body = Math.min(this.length, len * 0.92);
    this.body.position.copy(a);
    this.body.quaternion.setFromUnitVectors(UP, d);
    this.body.scale.set(this.radius, body, this.radius);
    this.rod.position.copy(b);
    this.rod.quaternion.setFromUnitVectors(UP, d.negate());
    this.rod.scale.set(this.radius * 0.45, Math.max(1e-3, len - body * 0.6), this.radius * 0.45);
    this.capA.position.copy(a);
    this.capB.position.copy(b);
  }
}

/**
 * Gouttière : demi-cylindre ouvert vers le haut, balayé le long d'une suite de points
 * (axe du demi-cylindre). Les deux faces sont visibles.
 */
export function channelGeometry(points, radius, sides = 14) {
  const pos = [];
  const idx = [];
  const T = new THREE.Vector3();
  const N = new THREE.Vector3();
  const B = new THREE.Vector3();
  points.forEach((p, i) => {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(points.length - 1, i + 1)];
    T.subVectors(b, a).normalize();
    B.crossVectors(T, UP).normalize();
    N.crossVectors(B, T).normalize();
    for (let k = 0; k <= sides; k++) {
      const th = Math.PI + (k / sides) * Math.PI;
      pos.push(
        p.x + (Math.cos(th) * B.x + Math.sin(th) * N.x) * radius,
        p.y + (Math.cos(th) * B.y + Math.sin(th) * N.y) * radius,
        p.z + (Math.cos(th) * B.z + Math.sin(th) * N.z) * radius,
      );
      if (i > 0 && k > 0) {
        const r0 = (i - 1) * (sides + 1);
        const r1 = i * (sides + 1);
        idx.push(r0 + k - 1, r1 + k - 1, r0 + k, r0 + k, r1 + k - 1, r1 + k);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Trappe lumineuse au sol : contour de rectangle arrondi (demi-côtés halfX, halfZ) qui
 * brille pendant qu'un instrument sort du sol. Intensité : uniforms.uIntensity.
 */
export function floorHalo(halfX, halfZ, color = 0x49d8ff) {
  const pad = 0.8;
  const sx = 2 * (halfX + pad);
  const sz = 2 * (halfZ + pad);
  const uniforms = {
    uSize: { value: new THREE.Vector2(sx, sz) },
    uHalf: { value: new THREE.Vector2(halfX, halfZ) },
    // Couleur de piste : la même instance (recolorée sur place quand le thème change).
    uColor: { value: color.isColor ? color : new THREE.Color(tone(color)) },
    uIntensity: { value: 0 },
  };
  const options = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false };
  const mesh = new THREE.Mesh(
    shadowGeo,
    nodes.floorHalo(uniforms, options),
  );
  mesh.scale.set(sx, 1, sz);
  mesh.renderOrder = -1;
  return fx(mesh);
}
