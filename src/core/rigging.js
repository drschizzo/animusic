// Géométrie de la machinerie au-dessus du plateau : module pur (sans Three.js).
//
// Le pont circulaire des projecteurs, le gril de perches, les porteuses et la conque sont
// dessinés par environment.js ; leurs dimensions se calculent ici, pour que d'autres
// modules purs (les échanges, voir exchange.js) sachent ce qui occupe
// le haut de la scène sans construire la scène.

import { spreadOf } from './util.js';

const BATTEN_MAX = 40;
/** Demi-écart des membrures hautes du pont, de part et d'autre de l'ellipse (environment.js). */
export const TRUSS_HALF = 0.22;

/**
 * @param ensemble l'ensemble (rayon, plateau, emprise des instruments, réseau d'air)
 * @returns {{ R, stageR, wallR, cz, ax, az, rigY, grilY, shellTop, battens: number[], battenHalf: (z) => number, hook: [number, number], porteuses: { x, z0, z1, y }[] }}
 */
export function riggingLayout(ensemble) {
  const air = ensemble.air;
  return riggingFor({
    R: ensemble.radius,
    stage: ensemble.stageRadius ?? ensemble.radius + 6.2,
    spread: spreadOf(ensemble),
    airTop: air ? air.headerY + air.options.headerR : 0,
    wallGap: air ? air.options.wallGap : 5,
    crown: ensemble.rosace ? ensemble.rosace.center[1] + ensemble.rosace.R : 0,
  });
}

/** Même calcul, à partir des grandeurs que reçoit Environment.setRadius. */
export function riggingFor({ R, stage, spread, airTop = 0, wallGap = 5, crown = 0 }) {
  const stageR = Math.max(R + 6.2, stage);
  // Pont des projecteurs : une ellipse au-dessus de tout l'ensemble.
  const base = R * 0.95 + 2;
  const cz = spread ? spread.cz : -R * 0.25;
  const ax = spread ? Math.max(base * 0.7, spread.halfX * 0.8) : base;
  const az = spread ? Math.max(base * 0.7, spread.halfZ * 0.8) : base;
  // Plus le pont est grand, plus il monte ; au-dessus des conduites d'air suspendues.
  const rigY = Math.max(R * 0.55 + 6.5, Math.max(ax, az) * 0.45 + 5, airTop + 1.3, crown - 0.6); // (`crown` : sommet de la rosace, qu'il ne doit pas barrer)
  const wallR = stageR + wallGap;
  const grilY = Math.max(rigY + 4, stageR * 0.42 + 6);
  // Perches : tous les 3 m environ, du fond de la conque jusqu'en avant du pont.
  const zBack = -(wallR - 3);
  const zFront = cz + az + 2;
  const count = Math.min(BATTEN_MAX, Math.max(2, Math.round((zFront - zBack) / 3) + 1));
  const battens = Array.from({ length: count }, (_, i) => zBack + ((zFront - zBack) * i) / (count - 1));
  const battenHalf = (z) => Math.sqrt(Math.max(1, wallR * wallR - z * z)) - 1;
  // Porteuses (sous les perches) : à l'aplomb des crochets des élingues du pont.
  const hook = ellipsePoint(ax, az, Math.PI / 4, TRUSS_HALF);
  const porteuses = [-1, 1].map((side) => ({ x: side * hook[0], z0: cz - hook[1] - 1, z1: cz + hook[1] + 1, y: grilY - 0.1 }));
  return { R, stageR, wallR, cz, ax, az, rigY, grilY, shellTop: grilY + 2.5, battens, battenHalf, hook, porteuses };
}

/**
 * Point (x, z) de l'ellipse du pont (centrée sur l'origine en x, sur cz en z : à ajouter) à
 * l'angle a, décalé de `off` le long de sa normale.
 */
export function ellipsePoint(ax, az, a, off = 0) {
  const nx = az * Math.sin(a);
  const nz = ax * Math.cos(a);
  const k = off / Math.hypot(nx, nz);
  return [ax * Math.sin(a) + nx * k, az * Math.cos(a) + nz * k];
}
