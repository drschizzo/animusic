// Rendu des machines d'alimentation et de retour d'une rangée (voir circuits.js) : tubes de
// verre, paires de rails, vis d'Archimède et roues qui tournent, mâts, panneaux, chevalets.

import * as THREE from 'three';
import { mergeGeometries } from './merge.js';
import { mat, twoSided } from '../render/materials.js';
import { lathe, rod, roundedBox, V } from './parts.js';
import { sweepGeometry } from './trunksView.js';
import { fillet } from '../models/ballistics.js';
import { RIDE } from '../models/ride.js';
import { RESERVOIR_TOP, reservoirInlet } from '../models/circuits.js';
import { TRUNK_DEFAULTS, dutyAt } from '../models/trunks.js';
import { softCylinder, softTorus } from './machineKit.js';

const SCREW_PITCH = 0.1; // pas de la vis d'Archimède des colonnes
const RAIL_SPACE = Math.SQRT1_2;
const gearCache = new Map();

/** Roue dentée plate (axe y), `teeth` dents, moyeu percé de rayon `hole`. */
function gearGeometry(R, teeth, hole, depth = 0.02) {
  const key = `${R}|${teeth}|${hole}|${depth}`;
  if (gearCache.has(key)) return gearCache.get(key);
  const shape = new THREE.Shape();
  const root = R * 0.84;
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    const w = (Math.PI * 2) / teeth;
    [[root, a], [R, a + w * 0.2], [R, a + w * 0.48], [root, a + w * 0.68]].forEach(([r, b], k) => (i === 0 && k === 0 ? shape.moveTo(r * Math.cos(b), r * Math.sin(b)) : shape.lineTo(r * Math.cos(b), r * Math.sin(b))));
  }
  shape.closePath();
  const h = new THREE.Path();
  h.absarc(0, 0, hole, 0, Math.PI * 2, true);
  shape.holes.push(h);
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 4 });
  g.rotateX(-Math.PI / 2);
  gearCache.set(key, g);
  return g;
} // les deux rails tiennent la bille à 45° de part et d'autre du dessous

/**
 * Les deux rails sous un tracé : décalés vers le bas et de part et d'autre du cap. `ups` : le
 * « haut » de la voie à chaque point, quand elle se retourne (looping).
 */
export function railPair(points, ball, rail, ups = null) {
  const off = (ball + rail + 0.002) * RAIL_SPACE; // 2 mm de jeu : dans un looping, la corde des rails rogne la courbe
  const A = [];
  const B = [];
  const T = new THREE.Vector3();
  const U = new THREE.Vector3();
  const S = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const lastU = new THREE.Vector3(0, 1, 0);
  points.forEach((p, i) => {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(points.length - 1, i + 1)];
    T.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    if (ups) U.set(...ups[i]).addScaledVector(T, -(ups[i][0] * T.x + ups[i][1] * T.y + ups[i][2] * T.z));
    else U.copy(up).addScaledVector(T, -T.y);
    if (U.lengthSq() < 0.04) U.copy(lastU);
    U.normalize();
    lastU.copy(U);
    S.crossVectors(T, U).normalize();
    A.push([p[0] - U.x * off + S.x * off, p[1] - U.y * off + S.y * off, p[2] - U.z * off + S.z * off]);
    B.push([p[0] - U.x * off - S.x * off, p[1] - U.y * off - S.y * off, p[2] - U.z * off - S.z * off]);
  });
  return [A, B];
}

/**
 * Étriers : au-dessus de chaque pied planté sous une paire de rails, une traverse et deux
 * plots qui montent jusqu'aux rails (la bille passe entre eux sans les toucher).
 */
function railSaddles(bay, b, railR, group, material) {
  const off = (b + railR) * RAIL_SPACE;
  for (const post of bay.parts) {
    if (post.type !== 'rod' || post.a[0] !== post.b[0] || post.a[2] !== post.b[2]) continue;
    const [x, top, z] = post.b;
    for (const { look, points } of bay.pieces) {
      if (look !== 'rails') continue;
      for (let i = 1; i < points.length; i++) {
        const [p, q] = [points[i - 1], points[i]];
        const d = [q[0] - p[0], q[2] - p[2]];
        const l2 = d[0] ** 2 + d[1] ** 2;
        const f = l2 > 0 ? ((x - p[0]) * d[0] + (z - p[2]) * d[1]) / l2 : -1;
        if (f < 0 || f > 1 || Math.hypot(p[0] + d[0] * f - x, p[2] + d[1] * f - z) > 0.004) continue;
        const y = p[1] + (q[1] - p[1]) * f;
        if (y - top < b || y - top > b + 0.05) continue;
        const l = Math.sqrt(l2);
        const [sx, sz] = [-d[1] / l, d[0] / l]; // en travers de la voie
        const bar = y - b - 0.013;
        const at = (s, h) => V(x + sx * s, h, z + sz * s);
        group.add(rod(at(0, top - 0.01), at(0, bar), 0.009, material, 10));
        group.add(rod(at(-off - 0.008, bar), at(off + 0.008, bar), 0.006, material, 10));
        for (const s of [-off, off]) group.add(rod(at(s, bar), at(s, y - off), 0.0048, material, 8));
        break;
      }
    }
  }
}

/** Peinture d'une voie : la couleur de la piste. */
export function ridePaint(trackColors, track) {
  const paint = mat.enamel(0x8a1f1f).clone();
  paint.userData.tinted = true; // d'une piste à l'autre, seule la couleur change : fusionnées ensemble (freeze.js)
  paint.userData.track = track ?? 0; // sa voix (core/voices.js)
  if (trackColors[track]) paint.color.copy(trackColors[track]).multiplyScalar(0.8);
  return paint;
}

/** Monte le grand huit d'un instrument sans rangée (batterie, cordes frottées ; voir ride.js). */
export function buildRide(ride, group, paint) {
  return buildMachines({ options: { pipeRadius: RIDE.tube }, ballRadius: ride.ball, machines: { ride } }, group, { metal: twoSided(mat.steel()), dark: mat.gunmetal(), chrome: mat.chrome(), paint });
}

/**
 * Monte les machines d'une rangée dans `group` (repère de l'instrument). Rend les pièces
 * animées ; `update(t)` les fait tourner.
 * @param look { pipe, horn } métaux de l'instrument (rails et mâts en reprennent le premier)
 */
export function buildMachines(row, group, { metal, dark, chrome, paint = dark }) {
  const R = row.options.pipeRadius;
  const b = row.ballRadius;
  const thin = 0.0075;
  const glass = mat.glass();
  const board = mat.wood(0x7a5232); // (vert sombre, ces panneaux faisaient de loin un trou noir au milieu de l'orchestre)
  const brass = mat.brass();
  const screws = [];
  const wheels = [];
  const speed = TRUNK_DEFAULTS.riserSpeed;

  // Raccord du retour : il sort du collecteur à travers le coude, côté Out.
  if (row.loop) {
    const [, yc, zc] = row.loop[0];
    group.add(rod(V(row.backAt - row.dir * 0.16, yc, zc), V(row.backAt + row.dir * 0.02, yc, zc), R, metal, 14));
  }

  // Tubes de verre : tous ceux des deux machines en un seul maillage (transparent, il ne
  // fusionne pas avec les pièces fixes : un appel de rendu par tube, sinon).
  const glassGeos = [];
  const gears = [];
  for (const [bayName, bay] of Object.entries(row.machines).filter(([, m]) => m?.pieces)) {
    const railR = bay.times ? RIDE.rail : thin; // parcours de retour : une vraie voie, plus forte
    for (const piece of bay.pieces) {
      if (piece.look === 'glass') glassGeos.push(sweepGeometry(piece.points, R, 10));
      else if (piece.look === 'rails') {
        // Pièces sans nom : la fusion des pièces fixes (freeze.js) les regroupe.
        const pair = railPair(piece.points, b, railR, piece.ups);
        if (bay.times && !piece.ties) buildSpine(group, piece, pair, b, paint);
        // Traverses en V, sous le passage de la bille.
        if (piece.ties)
          for (const i of [0, 2, 4]) {
            const [x, y, z] = piece.points[i];
            for (const pts of pair) group.add(rod(V(...pts[i]), V(x, y - b - 0.014, z), 0.0055, metal, 8, { exact: true }));
          }
        for (const pts of pair) {
          const mesh = new THREE.Mesh(sweepGeometry(pts, railR, 6), metal);
          mesh.castShadow = true;
          group.add(mesh);
        }
      }
    }
    if (!bay.times) railSaddles(bay, b, railR, group, dark);
    for (const part of bay.parts) {
      if (part.type === 'rod') group.add(rod(V(...part.a), V(...part.b), part.radius, dark, 10, { exact: true }));
      else if (part.type === 'foot') {
        const foot = new THREE.Mesh(softCylinder(0.06, 0.075, 0.03, 18), dark);
        foot.position.set(part.at[0], 0.015, part.at[2]);
        group.add(foot);
      } else if (part.type === 'board') {
        const [x0, y0, z0] = part.min;
        const [x1, y1, z1] = part.max;
        // Un cadre à lattes, pas une planche : pleine, elle faisait de loin un carré noir au milieu de l'orchestre.
        const slat = 0.034;
        const bar = (w, h, x, y) => {
          const b = roundedBox(w, h, z1 - z0, 0.005, board);
          b.position.set(x, y, (z0 + z1) / 2);
          b.receiveShadow = true;
          group.add(b);
        };
        const rows = Math.max(2, Math.round((y1 - y0) / 0.16) + 1);
        for (let i = 0; i < rows; i++) bar(x1 - x0, slat, (x0 + x1) / 2, y0 + slat / 2 + ((y1 - y0 - slat) * i) / (rows - 1));
        // (Montants au ras des lattes : derrière elles, ils se confondraient en une seule planche.)
        for (const x of [x0 + slat / 2, x1 - slat / 2]) bar(slat * 0.98, y1 - y0 - slat, x, (y0 + y1) / 2);
        // Liseré de laiton en haut du panneau.
        const trim = rod(V(x0, y1, z1), V(x1, y1, z1), 0.008, chrome, 8);
        group.add(trim);
      } else if (part.type === 'screw') {
        // Vis sans âme dans la colonne : une spirale d'acier qui pousse la bille à la vitesse de montée.
        const h = part.height;
        if (h < 0.1) continue;
        const turns = h / SCREW_PITCH;
        const helix = Array.from({ length: Math.ceil(turns * 20) + 1 }, (_, i) => {
          const a = (i / 20) * Math.PI * 2;
          return [Math.cos(a) * (R - 0.014), (a / (Math.PI * 2)) * SCREW_PITCH, Math.sin(a) * (R - 0.014)];
        }).filter((p) => p[1] <= h);
        const screw = new THREE.Mesh(sweepGeometry(helix, 0.0055, 6), chrome);
        screw.name = 'vis';
        screw.position.set(...part.at);
        screw.castShadow = true;
        group.add(screw);
        screws.push({ mesh: screw, bay: bayName });
        // Moteur au pied de la colonne : sa couronne dentée entraîne la vis ; elle ne tourne
        // qu'avec elle, quand une bille monte.
        const [mx, my, mz] = part.motorAt ?? [part.at[0], part.at[1] + 0.01, part.at[2]];
        const base = new THREE.Mesh(softCylinder(R + 0.03, R + 0.03, 0.04, 20), dark);
        base.position.set(mx, my, mz);
        group.add(base);
        const Rc = R + 0.03; // même empreinte que le socle
        const crown = new THREE.Mesh(gearGeometry(Rc, 22, R + 0.004, 0.016), metal);
        crown.name = 'couronne';
        crown.position.set(mx, my + 0.02, mz);
        group.add(crown);
        gears.push({ crown, bay: bayName });
      } else if (part.type === 'mast') {
        const [x, , z] = part.at;
        group.add(rod(V(x, 0, z), V(x, part.top, z), part.radius, chrome, 14, { exact: true }));
        const cap = new THREE.Mesh(new THREE.SphereGeometry(part.radius * 1.6, 16, 10), metal);
        cap.position.set(x, part.top, z);
        // Socle étroit : le tire-bouchon tourne à corkR (13 cm) de l'axe, ses billes le survolent.
        const base = new THREE.Mesh(softCylinder(0.065, 0.08, 0.04, 20), dark);
        base.position.set(x, 0.02, z);
        group.add(cap, base);
        if (part.arms) {
          // Bras radiaux, du mât au rail intérieur de la spirale, tous les quarts de tour.
          const { r, a0, a1, y0, y1 } = part.arms;
          const off = (b + railR) * RAIL_SPACE;
          const n = Math.floor(Math.abs(a1 - a0) / (Math.PI / 2));
          for (let k = 0; k <= n; k++) {
            const f = (k * Math.PI) / 2 / Math.abs(a1 - a0);
            const a = a0 + (a1 - a0) * f;
            const y = y0 + (y1 - y0) * f - off - railR;
            const c = Math.cos(a) * part.side;
            const s = Math.sin(a);
            // L'angle est mesuré dans le repère de la baie (u, z) : u est retourné du côté −x.
            group.add(rod(V(x + c * (part.radius + 0.002), y, z + s * (part.radius + 0.002)), V(x + c * (r - off), y, z + s * (r - off)), 0.007, dark, 6));
          }
        }
      } else if (part.type === 'blower') {
        const [x, , z] = part.at;
        const housing = new THREE.Mesh(softCylinder(0.06, 0.065, 0.14, 20), board);
        housing.position.set(x, 0.07, z);
        const grille = new THREE.Mesh(softTorus(0.06, 0.006, 6, 20), chrome);
        grille.rotation.x = Math.PI / 2;
        grille.position.set(x, 0.14, z);
        group.add(housing, grille);
      } else if (part.type === 'wheel') {
        wheels.push({ ...buildWheel(group, part, { metal, dark, chrome, speed }), bay: bayName });
      } else if (part.type === 'bowl') {
        buildBowl(group, part, { metal, dark, chrome: part.bold ? paint : chrome });
      } else if (part.type === 'hoop') {
        // Cerceau de laiton, en travers du vol de la bille.
        const hoop = new THREE.Mesh(softTorus(part.radius, 0.013, 12, 40), brass);
        hoop.rotation.y = Math.PI / 2;
        hoop.rotation.order = 'ZYX';
        hoop.rotation.z = part.side * part.tilt;
        hoop.position.set(...part.at);
        hoop.castShadow = true;
        group.add(hoop);
      } else if (part.type === 'pad') {
        // Tambour de ricochet : une peau tendue dans un cercle peint, sur un petit fût.
        const drum = lathe([[0, 0], [part.radius - 0.012, 0], [part.radius - 0.012, -0.002]], 40, mat.rubber());
        const hoop = lathe([[part.radius - 0.012, -0.002], [part.radius - 0.006, 0.002], [part.radius, -0.002], [part.radius, -0.016], [part.radius - 0.012, -0.022], [0.03, -0.05], [0, -0.05]], 40, paint);
        for (const m of [drum, hoop]) {
          m.position.set(...part.at);
          m.castShadow = m.receiveShadow = true;
          group.add(m);
        }
      } else if (part.type === 'collar') {
        const collar = new THREE.Mesh(softTorus(R + 0.004, 0.007, 8, 24), chrome);
        if (part.upright) collar.rotation.x = Math.PI / 2;
        else collar.rotation.y = Math.PI / 2;
        collar.position.set(...part.at);
        group.add(collar);
      } else if (part.type === 'reservoir') {
        buildReservoir(group, part, glassGeos, b, { metal, dark, chrome });
      }
    }
  }
  if (glassGeos.length) {
    const tubes = new THREE.Mesh(mergeGeometries(glassGeos), glass);
    tubes.renderOrder = 2;
    tubes.name = 'colonne du réseau';
    group.add(tubes);
    for (const g of glassGeos) g.dispose();
  }
  return {
    screws,
    wheels,
    // Marche de chaque baie (voir riserDuty dans trunks.js) : sans elle, elles tournent sans arrêt.
    drive: null,
    update(t) {
      const run = (bay) => (this.drive?.[bay] ? dutyAt(this.drive[bay], t) : t);
      const turn = { feed: run('feed'), back: run('back') };
      const spinOf = (bay) => ((2 * Math.PI * speed * turn[bay]) / SCREW_PITCH) % (2 * Math.PI);
      for (const s of screws) s.mesh.rotation.y = spinOf(s.bay);
      for (const g of gears) g.crown.rotation.y = spinOf(g.bay);
      for (const w of wheels) w.mesh.rotation.z = (w.omega * turn[w.bay]) % (2 * Math.PI);
    },
  };
}

/** Poutre sous une voie du parcours de retour, et traverses qui la relient aux deux rails. */
function buildSpine(group, piece, [A, B], b, paint) {
  const pts = piece.points;
  if (pts.length < 2) return;
  // Le dessous de la voie : du centre de la bille vers le milieu des rails, prolongé.
  const spine = pts.map((p, i) => {
    const m = p.map((_, k) => (A[i][k] + B[i][k]) / 2 - p[k]);
    const l = Math.hypot(...m) || 1;
    return p.map((v, k) => v + (m[k] / l) * (b + RIDE.beam));
  });
  const beam = new THREE.Mesh(sweepGeometry(spine, RIDE.beamR, 10), paint);
  beam.castShadow = true;
  group.add(beam);
  let run = 0.05;
  for (let i = 1; i < pts.length; i++) {
    run += Math.hypot(...pts[i].map((v, k) => v - pts[i - 1][k]));
    if (run < 0.12) continue;
    run = 0;
    for (const side of [A, B]) group.add(new THREE.Mesh(sweepGeometry([spine[i], side[i]], 0.0075, 6), paint));
  }
}

/**
 * Roue : jante à gorge entre deux flasques, rayons, moyeu sur un axe porté par un chevalet
 * en A derrière (−z) ; rail de garde fixe autour de la demi-roue où passent les billes.
 */
function buildWheel(group, part, { metal, dark, chrome, speed }) {
  const [x, y, z] = part.center;
  const R = part.radius;
  const b = part.ball;
  const wheel = new THREE.Group();
  wheel.position.set(x, y, z);
  const band = new THREE.Mesh(softCylinder(R, R, 1.7 * b + 0.014, 48, 1, true), dark);
  band.rotation.x = Math.PI / 2;
  band.material = twoSided(dark.clone());
  wheel.add(band);
  for (const s of [-1, 1]) {
    const flange = new THREE.Mesh(softTorus(R + 0.35 * b, 0.006, 6, 64), metal);
    flange.position.z = s * (0.85 * b + 0.008);
    wheel.add(flange);
  }
  const hub = new THREE.Mesh(softCylinder(0.05, 0.05, 0.08, 20), chrome);
  hub.rotation.x = Math.PI / 2;
  wheel.add(hub);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    wheel.add(rod(V(0, 0, 0), V(Math.cos(a) * (R - 0.01), Math.sin(a) * (R - 0.01), 0), 0.012, metal, 8));
  }
  group.add(wheel);
  // Axe et chevalet, derrière la roue.
  const zs = z - 0.15;
  group.add(rod(V(x, y, z - 0.04), V(x, y, zs), 0.018, chrome, 12));
  group.add(rod(V(x, y, zs), V(x - 0.32, 0, zs), 0.022, dark, 10));
  group.add(rod(V(x, y, zs), V(x + 0.32, 0, zs), 0.022, dark, 10));
  group.add(rod(V(x - 0.22, y * 0.3, zs), V(x + 0.22, y * 0.3, zs), 0.014, dark, 8));
  // Rail de garde : demi-cercle à l'extérieur des billes, du côté où elles descendent.
  const g = R + 2 * b + 0.012;
  const [a0, a1] = part.guide;
  const guide = Array.from({ length: 33 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / 32;
    return [x + part.side * Math.cos(a) * g, y + Math.sin(a) * g, z];
  });
  group.add(new THREE.Mesh(sweepGeometry(guide, 0.008, 6), metal));
  group.add(rod(V(x + part.side * g, y, z), V(x + part.side * g, y, zs), 0.008, dark, 6));
  // La bille est portée par la jante : vitesse angulaire = vitesse de la bille / rayon de son centre.
  // Elle descend côté extérieur (+u) : sens horaire dans le repère de la baie, retourné avec lui.
  return { mesh: wheel, omega: (part.spin * part.side * speed) / (R + b) };
}

/** Vasque à vortex : la paroi du modèle (la bille la touche partout), son bord roulé, son goulot et trois pieds. */
export function buildBowl(group, part, { metal, dark, chrome }) {
  const [x, , z] = part.at;
  const [lipR, lipY] = part.lip;
  const [neckR, neckY] = part.profile[0];
  const n = Math.max(neckR, part.neck + 0.002);
  const bowl = lathe([[part.neck + 0.006, neckY - 0.03], [part.neck + 0.006, neckY - 0.012], [n, neckY], ...part.profile.slice(1)], 44, twoSided(metal.clone()));
  bowl.position.set(x, part.y, z);
  group.add(bowl);
  for (const [r, y, w] of [[lipR + 0.004, lipY, 0.008], [part.neck + 0.01, neckY - 0.024, 0.008]]) {
    const ring = new THREE.Mesh(softTorus(r, w, 8, 44), chrome);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(x, part.y + y, z);
    group.add(ring);
  }
  for (const a of part.legs) {
    const [c, s] = [Math.cos(a) * part.side, Math.sin(a)];
    const at = (r, y) => V(x + c * r, y, z + s * r);
    group.add(rod(at(lipR + 0.07, 0), at(lipR + 0.008, part.y + lipY - 0.006), 0.011, dark, 10, { exact: true }));
    const foot = new THREE.Mesh(softCylinder(0.028, 0.036, 0.02, 14), dark);
    foot.position.copy(at(lipR + 0.07, 0.01));
    group.add(foot);
  }
}

/**
 * Réservoir d'alimentation : colonne de verre sur un socle, graduée d'une bague de laiton
 * toutes les cinq billes, coiffée d'un chapeau où entre le tuyau d'arrivée, qui sort du
 * plancher à côté. Les billes y attendent leur montée (voir trunks.js, scheduleTrunks).
 */
function buildReservoir(group, part, glassGeos, ball, { metal, dark, chrome }) {
  const [x, , z] = part.at;
  const h = part.height;
  const r = ball + 0.014;
  glassGeos.push(sweepGeometry([[x, 0.05, z], [x, h, z]], r, 14));
  const base = new THREE.Mesh(softCylinder(r + 0.035, r + 0.045, 0.07, 20), dark);
  base.position.set(x, 0.035, z);
  base.castShadow = base.receiveShadow = true;
  // Chapeau : une bague, que la bille traverse.
  const cap = new THREE.Mesh(new THREE.LatheGeometry([[r + 0.001, -0.02], [r + 0.016, -0.02], [r + 0.02, -0.014], [r + 0.02, 0.014], [r + 0.016, 0.02], [r + 0.001, 0.02], [r + 0.001, -0.02]].map(([a, b]) => new THREE.Vector2(a, b)), 32), metal);
  cap.position.set(x, h, z);
  cap.castShadow = true;
  group.add(base, cap);
  // Graduation : une bague toutes les cinq billes.
  const pitch = 2.04 * ball;
  const ring = softTorus(r + 0.004, 0.004, 6, 24);
  ring.rotateX(Math.PI / 2);
  for (let y = 0.06 + 5 * pitch; y < h - 0.05; y += 5 * pitch) {
    const m = new THREE.Mesh(ring, chrome);
    m.position.set(x, y, z);
    group.add(m);
  }
  // Tuyau d'arrivée, en verre : du caniveau du plateau, à côté de la colonne, jusque dans le chapeau (voir finishChannel, trunks.js).
  const [ix, , iz] = reservoirInlet(part, ball);
  const pipe = fillet([[ix, 0.002, iz], [ix, h + RESERVOIR_TOP, iz], [x, h + RESERVOIR_TOP, z], [x, h, z]], 0.1, 0.02);
  glassGeos.push(sweepGeometry(pipe, ball + 0.012, 16));
  const collar = new THREE.Mesh(new THREE.LatheGeometry([[ball + 0.013, 0.002], [ball + 0.03, 0.002], [ball + 0.026, 0.02], [ball + 0.013, 0.024], [ball + 0.013, 0.002]].map(([a, b]) => new THREE.Vector2(a, b)), 32), dark);
  collar.position.set(ix, 0, iz);
  group.add(collar);
}
