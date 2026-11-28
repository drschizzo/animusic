// Rendu des machines d'alimentation et de retour d'une rangée (voir circuits.js) : tubes de
// verre, paires de rails, vis d'Archimède et roues qui tournent, mâts, panneaux, chevalets.

import * as THREE from 'three';
import { mat } from './materials.js';
import { rod, roundedBox, V } from './parts.js';
import { sweepGeometry } from './trunksView.js';
import { TRUNK_DEFAULTS } from './trunks.js';

const SCREW_PITCH = 0.1; // pas de la vis d'Archimède des colonnes
const RAIL_SPACE = Math.SQRT1_2; // les deux rails tiennent la bille à 45° de part et d'autre du dessous

/** Les deux rails sous un tracé : décalés vers le bas et de part et d'autre du cap. */
function railPair(points, ball, rail) {
  const off = (ball + rail) * RAIL_SPACE;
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
    U.copy(up).addScaledVector(T, -T.y);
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
 * Monte les machines d'une rangée dans `group` (repère de l'instrument). Rend les pièces
 * animées ; `update(t)` les fait tourner.
 * @param look { pipe, horn } métaux de l'instrument (rails et mâts en reprennent le premier)
 */
export function buildMachines(row, group, { metal, dark, chrome }) {
  const R = row.options.pipeRadius;
  const b = row.ballRadius;
  const railR = 0.0075;
  const glass = mat.glass();
  const board = mat.enamel(0x24453a);
  const screws = [];
  const wheels = [];
  const speed = TRUNK_DEFAULTS.riserSpeed;

  // Raccord du retour : il sort du collecteur à travers le coude, côté Out.
  const [, yc, zc] = row.loop[0];
  group.add(rod(V(row.backAt - row.dir * 0.16, yc, zc), V(row.backAt + row.dir * 0.02, yc, zc), R, metal, 14));

  for (const bay of [row.machines.feed, row.machines.back]) {
    for (const piece of bay.pieces) {
      if (piece.look === 'glass') {
        const tube = new THREE.Mesh(sweepGeometry(piece.points, R, 10), glass);
        tube.renderOrder = 2;
        tube.name = 'colonne du réseau';
        group.add(tube);
      } else if (piece.look === 'rails') {
        for (const pts of railPair(piece.points, b, railR)) {
          const mesh = new THREE.Mesh(sweepGeometry(pts, railR, 6), metal);
          mesh.castShadow = true;
          mesh.name = 'rail';
          group.add(mesh);
        }
      }
    }
    for (const part of bay.parts) {
      if (part.type === 'rod') group.add(rod(V(...part.a), V(...part.b), part.radius, dark, 10));
      else if (part.type === 'foot') {
        const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.03, 18), dark);
        foot.position.set(part.at[0], 0.015, part.at[2]);
        group.add(foot);
      } else if (part.type === 'board') {
        const [x0, y0, z0] = part.min;
        const [x1, y1, z1] = part.max;
        const panel = roundedBox(x1 - x0, y1 - y0, z1 - z0, 0.006, board);
        panel.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
        panel.receiveShadow = true;
        // Liseré de laiton en haut du panneau.
        const trim = rod(V(x0, y1, z1), V(x1, y1, z1), 0.008, chrome, 8);
        group.add(panel, trim);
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
        screws.push(screw);
        // Moteur au pied de la colonne.
        const motor = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.03, R + 0.03, 0.06, 20), dark);
        motor.position.set(...(part.motorAt ?? [part.at[0], part.at[1] + 0.01, part.at[2]]));
        group.add(motor);
      } else if (part.type === 'mast') {
        const [x, , z] = part.at;
        group.add(rod(V(x, 0, z), V(x, part.top, z), part.radius, chrome, 14));
        const cap = new THREE.Mesh(new THREE.SphereGeometry(part.radius * 1.6, 16, 10), metal);
        cap.position.set(x, part.top, z);
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.04, 20), dark);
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
        const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.065, 0.14, 20), board);
        housing.position.set(x, 0.07, z);
        const grille = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.006, 6, 20), chrome);
        grille.rotation.x = Math.PI / 2;
        grille.position.set(x, 0.14, z);
        group.add(housing, grille);
      } else if (part.type === 'wheel') {
        wheels.push(buildWheel(group, part, { metal, dark, chrome, speed }));
      }
    }
  }
  return {
    screws,
    wheels,
    update(t) {
      const spin = ((2 * Math.PI * speed * t) / SCREW_PITCH) % (2 * Math.PI);
      for (const screw of screws) screw.rotation.y = spin;
      for (const w of wheels) w.mesh.rotation.z = (w.omega * t) % (2 * Math.PI);
    },
  };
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
  const band = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 1.7 * b + 0.014, 48, 1, true), dark);
  band.rotation.x = Math.PI / 2;
  band.material = Object.assign(dark.clone(), { side: THREE.DoubleSide });
  wheel.add(band);
  for (const s of [-1, 1]) {
    const flange = new THREE.Mesh(new THREE.TorusGeometry(R + 0.35 * b, 0.006, 6, 64), metal);
    flange.position.z = s * (0.85 * b + 0.008);
    wheel.add(flange);
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.08, 20), chrome);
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
  const rail = new THREE.Mesh(sweepGeometry(guide, 0.008, 6), metal);
  rail.name = 'rail';
  group.add(rail);
  group.add(rod(V(x + part.side * g, y, z), V(x + part.side * g, y, zs), 0.008, dark, 6));
  // La bille est portée par la jante : vitesse angulaire = vitesse de la bille / rayon de son centre.
  // Elle descend côté extérieur (+u) : sens horaire dans le repère de la baie, retourné avec lui.
  return { mesh: wheel, omega: (part.spin * part.side * speed) / (R + b) };
}
