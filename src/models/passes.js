// Jeu à distance : les rangs du fond sont joués par des batteries de tubes plantées au sol,
// qui leur tirent leurs billes en longs lobs par-dessus le premier rang (voir planPasses).
// Module pur (sans Three.js), en coordonnées de la scène.
//
// La cible (tube de cloche, corde) est un cylindre vertical : on choisit le point
// d'impact sur son pourtour pour que le rebond (loi de réflexion) retombe dans le cornet
// habituel de la cible, quel que soit l'angle d'arrivée. Trois inconnues (azimut du
// point d'impact, durée du lob, durée du rebond), trois équations (la parabole remontée
// depuis l'impact passe par la bouche du canon) : résolues par Newton.

import { GRAVITY, ballistic, buildStation, maxConcurrent, stationBall, polyline } from './ballistics.js';
import { analyzeSong } from '../core/sections.js';
import { drain, clamp, smoothstep, easeBack } from '../core/util.js';
import { trunkDistance, floorGrid, TRUNK_DEFAULTS } from './trunks.js';
import { remoteRow } from './ballRow.js';

/** Rampe d'air d'une batterie : à cette distance des tubes côté marimba, et à cette hauteur. */
export const TUBE_MANIFOLD_Z = 0.16;
export const TUBE_MANIFOLD_Y = 0.11;

export const PASS_DEFAULTS = {
  minRange: 2, // portée (distance horizontale tube → cible), dans le repère de la cible
  maxRange: 14,
  maxFlight: 2.6, // durée maximale (s) d'un lob
  hide: 0.3,
  aimWindow: 0.3,
  // Batteries (voir planPasses) : une ligne de tubes plantés au sol, un par cible.
  tubeHeights: Array.from({ length: 13 }, (_, i) => 1.1 + i * 0.15), // hauteurs possibles de la rotule au-dessus du plancher
  tubeBarrel: 0.4, // (m) fût d'un tube
  tubeStep: 0.2, // (m) pas de la recherche de la ligne des tubes
  tubeStagger: [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9], // (m) écarts permis d'un tube à sa ligne (quinconce)
  tubeClear: 0.14, // (m) rayon du pied d'un tube, à garder libre
  tubeAway: 0.22, // (m) écart minimal entre deux tubes de batteries voisines
  clearance: 1.12, // distance minimale entre deux billes, en diamètres
  minHold: 0.05, // (s) tenue minimale d'une bille dans sa coupelle
  domePad: 1.6, // (m) au-delà de l'arc de lames : le marimba, que les lobs survolent de haut
  domeY: 3.4, // (m) hauteur minimale d'un lob au-dessus du marimba
  // Arrivée des lobs : le cornet habituel (fait pour la buse, qui tire presque à plat) ne
  // reçoit le rebond que d'une bille arrivée à ~35° ; une bille tombée de haut arrive plus
  // raide. Une fois la batterie posée, chaque cible joue de loin reçoit un cornet plus
  // proche sous elle, pour une arrivée vers `steep` (rad sous l'horizontale).
  steep: 0.9,
};

const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Repère d'un instrument posé sur son estrade : passage local ↔ scène. */
export function frameOf(inst) {
  const [ox, , oz] = inst.model.origin ?? [0, 0, 0];
  const yaw = inst.model.yaw ?? 0;
  const oy = inst.riser ? inst.riser + 0.003 : 0;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return {
    toWorld: ([x, y, z]) => [ox + x * c + z * s, oy + y, oz - x * s + z * c],
    dirToWorld: ([x, y, z]) => [x * c + z * s, y, -x * s + z * c],
    toLocal: ([x, y, z]) => [(x - ox) * c - (z - oz) * s, y - oy, (x - ox) * s + (z - oz) * c],
  };
}

/**
 * Passe d'un canon vers une cible cylindrique.
 * @param pivot rotule du canon
 * @param axis [x, z] de l'axe du cylindre ; y hauteur de l'impact ; rho rayon du cylindre + rayon de la bille
 * @param caught centre de la bouche du cornet
 * @returns frappe (comme planStrike), avec `dir` l'orientation du fût, ou null sans solution
 */
export function solvePass({ pivot, axis, y, rho, caught, restitution, barrel }) {
  const state = (phi, tau, T) => {
    const n = [Math.cos(phi), 0, Math.sin(phi)];
    const hit = [axis[0] + rho * n[0], y, axis[1] + rho * n[2]];
    const vOut = [(caught[0] - hit[0]) / tau, (caught[1] - hit[1] + 0.5 * GRAVITY * tau * tau) / tau, (caught[2] - hit[2]) / tau];
    const vn = dot(vOut, n);
    // Rebond inversé : la composante normale d'arrivée vaut −(celle de départ) / e.
    const vIn = add(vOut, n, -vn * (1 + 1 / restitution));
    const v0 = [vIn[0], vIn[1] + GRAVITY * T, vIn[2]];
    const dir = unit(v0);
    const mouth = add(pivot, dir, barrel);
    const start = [hit[0] - v0[0] * T, hit[1] - v0[1] * T + 0.5 * GRAVITY * T * T, hit[2] - v0[2] * T];
    return { n, hit, vOut, vn, vIn, v0, dir, mouth, residual: sub(start, mouth) };
  };
  // Départ : normale à mi-chemin entre le canon et le cornet, durées d'un tir de face.
  const toC = unit([pivot[0] - axis[0], 0, pivot[2] - axis[1]]);
  const toM = unit([caught[0] - axis[0], 0, caught[2] - axis[1]]);
  const range = Math.hypot(pivot[0] - axis[0], pivot[2] - axis[1]);
  const k = Math.max(0.05, Math.hypot(caught[0] - axis[0], caught[2] - axis[1]) - rho) / restitution;
  const drop = y - caught[1];
  const tau2 = (drop * range) / k - (pivot[1] - y);
  let u = [Math.atan2(toC[2] + toM[2], toC[0] + toM[0]), Math.sqrt(Math.max(0.01, tau2 / (0.5 * GRAVITY * (range / k + (range * range) / (k * k))))), 0];
  u[2] = (range * u[1]) / k;
  for (let it = 0; it < 40; it++) {
    const f = state(...u).residual;
    if (len(f) < 1e-9) break;
    // Jacobien par différences finies, système 3 × 3 résolu par la règle de Cramer.
    const J = [0, 1, 2].map((j) => {
      const v = [...u];
      v[j] += 1e-6;
      const g = state(...v).residual;
      return [(g[0] - f[0]) / 1e-6, (g[1] - f[1]) / 1e-6, (g[2] - f[2]) / 1e-6];
    }); // J[j] = colonne j
    const det3 = (a, b, c) => a[0] * (b[1] * c[2] - b[2] * c[1]) - b[0] * (a[1] * c[2] - a[2] * c[1]) + c[0] * (a[1] * b[2] - a[2] * b[1]);
    const D = det3(J[0], J[1], J[2]);
    if (Math.abs(D) < 1e-12) return null;
    const step = [det3(f, J[1], J[2]) / D, det3(J[0], f, J[2]) / D, det3(J[0], J[1], f) / D];
    const damp = Math.min(1, 0.5 / Math.max(1e-9, Math.abs(step[0])), (0.5 * u[1]) / Math.max(1e-9, Math.abs(step[1])), (0.5 * u[2]) / Math.max(1e-9, Math.abs(step[2])));
    u = [u[0] - damp * step[0], Math.max(0.03, u[1] - damp * step[1]), Math.max(0.1, u[2] - damp * step[2])];
  }
  const [, tau, T] = u;
  const s = state(...u);
  if (!(len(s.residual) < 1e-6) || !(s.vn > 0)) return null;
  return {
    hit: s.hit,
    normal: s.n,
    vIn: s.vIn,
    v0: s.v0,
    mouth: s.mouth,
    vOut: s.vOut,
    catch: caught,
    vCatch: [s.vOut[0], s.vOut[1] - GRAVITY * tau, s.vOut[2]],
    flightIn: T,
    flightOut: tau,
    dir: s.dir,
  };
}

/**
 * Station de passe d'un canon vers la cible d'une rangée (voir ballRow.js), ou null si
 * le tir n'est pas propre : rebond trop rasant, entrée de biais dans le cornet, lob qui
 * frôle la rampe des buses ou le bord de l'estrade.
 */
/** Vrai si le point p (scène) survole de trop près l'un des encombrements, ou frôle un tuyau du réseau. */
function tooLow(p, obstacles) {
  if (obstacles.trunks && trunkDistance(obstacles.trunks, p) < 0.3) return true;
  // Les tubes des batteries déjà plantées (tige, rotule et fût).
  for (const [x, z, top] of obstacles.tubes ?? []) if (p[1] < top + 0.12 && Math.hypot(p[0] - x, p[2] - z) < 0.2) return true;
  // Le marimba : ses billes volent de la tourelle aux lames, sa gouttière et ses entonnoirs l'entourent.
  if (obstacles.dome && Math.hypot(p[0], p[2]) < obstacles.dome && p[1] < PASS_DEFAULTS.domeY) return true;
  for (const g of obstacles) {
    const ox = p[0] - g.center[0];
    const oz = p[2] - g.center[1];
    const gc = Math.cos(g.yaw);
    const gs = Math.sin(g.yaw);
    if (p[1] < g.top + 0.4 && Math.abs(gc * ox - gs * oz) < g.halfW + 0.3 && Math.abs(gs * ox + gc * oz) < g.halfD + 0.3) return true;
  }
  return false;
}

/**
 * Vrai si le point q (repère de la rangée visée) passe au-dessus de la rangée, à l'écart de la
 * colonne de sa cible (abscisse x) : il y frôlerait les tuyaux, cordes ou cloches voisins. Un
 * lob doit arriver sur sa cible dans l'axe de sa colonne, pas en survolant les autres.
 */
function overRow(q, row, x) {
  const e = row.extent;
  // Le corps de l'instrument : la bande des tuyaux, cordes ou cloches, autour de son axe (z = 0) ;
  // la rampe des buses et les cornets, devant, ont leurs propres contrôles.
  if (q[0] < e.minX - 0.1 || q[0] > e.maxX + 0.1 || Math.abs(q[0] - x) < 0.22) return false;
  if (q[2] > -1.1 && q[2] < 0.4) return q[1] < e.top + 0.15;
  // Devant : la rampe des buses, les coupelles et les cornets des voisines.
  const ramp = row.loop[row.loop.length - 1];
  return q[2] >= 0.4 && q[2] < Math.max(e.maxZ, e.machineZ ?? 0) + 0.15 && q[1] < ramp[1] + 0.3;
}

/** Vrai si p (scène) passe sous le plateau de l'estrade de la rangée visée (ou le frôle). */
function underDeck(p, inst) {
  const g = inst.footprint;
  if (!g || !inst.riser) return false;
  const [dx, dz] = [p[0] - g.center[0], p[2] - g.center[1]];
  const [c, s] = [Math.cos(g.yaw), Math.sin(g.yaw)];
  return p[1] < inst.riser + 0.15 && Math.abs(c * dx - s * dz) < g.halfW + 0.1 && Math.abs(s * dx + c * dz) < g.halfD + 0.1;
}

/**
 * Station de passe vers une coupelle (rangées de notes tenues) : le lob y tombe à 45°
 * environ, la bille y reste le temps de la note, puis elle est éjectée vers son cornet
 * comme une bille de la rampe. Pas de rebond : seule la durée du lob est à choisir.
 */
function cupPassStation(pivot, receiver, target, o, obstacles) {
  const row = receiver.inst.model.row;
  const f = receiver.frame;
  const hit = f.toWorld(target.hit);
  const ramp = row.loop[row.loop.length - 1];
  const nozzle = target.mouth;
  let best = null;
  for (let T = 0.55; T <= 2.6; T += 0.05) {
    let dir = unit(sub(hit, pivot));
    let v0;
    let mouth;
    for (let it = 0; it < 4; it++) {
      mouth = add(pivot, dir, o.barrel);
      v0 = [(hit[0] - mouth[0]) / T, (hit[1] - mouth[1] + 0.5 * GRAVITY * T * T) / T, (hit[2] - mouth[2]) / T];
      dir = unit(v0);
    }
    const vIn = [v0[0], v0[1] - GRAVITY * T, v0[2]];
    const slope = Math.atan2(Math.hypot(vIn[0], vIn[2]), -vIn[1]); // angle d'arrivée, depuis la verticale
    if (slope < 0.2 || slope > 1.0 || f.toLocal(add(hit, vIn, -0.1))[2] * row.sign < f.toLocal(hit)[2] * row.sign) continue;
    let ok = true;
    const p = [0, 0, 0];
    for (let s = 0.02; s < T && ok; s += 0.01) {
      p[0] = hit[0] - vIn[0] * s;
      p[1] = hit[1] - vIn[1] * s - 0.5 * GRAVITY * s * s;
      p[2] = hit[2] - vIn[2] * s;
      const q = f.toLocal(p);
      if (tooLow(p, obstacles) || underDeck(p, receiver.inst) || (obstacles.dome && overRow(q, row, target.hit[0])) || Math.hypot(q[1] - ramp[1], q[2] - ramp[2]) < 0.26 || Math.hypot(q[1] - nozzle[1], q[2] - nozzle[2]) < 0.19) ok = false;
    }
    if (ok && (!best || Math.abs(slope - 0.78) < Math.abs(best.slope - 0.78))) best = { T, v0, mouth, vIn, dir, slope };
  }
  if (!best) return o.debug?.('coupelle hors d\'atteinte') ?? null;
  const strike = {
    hit,
    normal: [0, 1, 0],
    vIn: best.vIn,
    v0: best.v0,
    mouth: best.mouth,
    vOut: f.dirToWorld(target.vOut),
    catch: f.toWorld(target.catch),
    vCatch: f.dirToWorld(target.vCatch),
    flightIn: best.T,
    flightOut: target.flightOut,
  };
  const station = buildStation(strike, { ballRadius: row.ballRadius, feed: [pivot, best.mouth], drain: target.drain.points.map(f.toWorld), hide: o.hide, hideOut: target.hideOut });
  Object.assign(station, { cup: true, cupTravel: target.cupTravel, out0: f.toWorld(target.out0), dir: best.dir });
  return station;
}

function passStation(pivot, receiver, target, o, obstacles = [], horn = null, loose = false) {
  const row = receiver.inst.model.row;
  if (row.kind === 'cups') return cupPassStation(pivot, receiver, target, o, obstacles);
  const f = receiver.frame;
  const local = target.hit; // centre de la bille du tir habituel : sur l'axe, à rho devant
  const rho = local[2];
  const [ax, , az] = f.toWorld([local[0], 0, 0]);
  const y = f.toWorld(local)[1];
  // `horn` : un autre cornet (repère de la rangée) que celui de la buse, versant au même point du collecteur.
  const drainLocal = horn ? horn.points : target.drain.points;
  const caught = f.toWorld(drainLocal[0]);
  const strike = solvePass({ pivot, axis: [ax, az], y, rho, caught, restitution: row.options.restitution, barrel: o.barrel });
  if (!strike) return o.debug?.('pas de solution') ?? null;
  if (strike.flightOut < 0.045 || strike.flightOut > 0.5 || strike.flightIn < 0.45 || strike.flightIn > o.maxFlight) return o.debug?.(`durées ${strike.flightIn.toFixed(2)} ${strike.flightOut.toFixed(2)}`) ?? null;
  // Rebond franc, sur la face avant du cylindre.
  const n = strike.normal;
  if (-dot(unit(strike.vIn), n) < 0.55) return o.debug?.('rasant') ?? null;
  const front = f.dirToWorld([0, 0, 1]);
  if (dot(n, front) < 0.6) return o.debug?.('face arrière') ?? null;
  // Entrée dans le cornet proche de son axe.
  const hornAxis = f.dirToWorld(horn ? horn.axis : target.drain.tangentAt(0));
  // `loose` : le cornet de la buse peut ne pas convenir, un autre sera cherché (voir steeperStation).
  const hornOk = dot(unit(strike.vCatch), hornAxis) >= Math.cos(0.3);
  if (!hornOk && !loose) return o.debug?.(`cornet ${Math.acos(dot(unit(strike.vCatch), hornAxis)).toFixed(2)}`) ?? null;
  // Le lob passe franchement au-dessus de la rampe des buses et arrive par-dessus le bord de l'estrade.
  const ramp = row.loop[row.loop.length - 1]; // axe de la rampe : [x, y, z] local
  const nozzle = target.mouth; // bouche de la buse habituelle : [x, y, z] local
  const p = [0, 0, 0];
  for (let s = 0.02; s < strike.flightIn; s += 0.01) {
    p[0] = strike.hit[0] - strike.vIn[0] * s;
    p[1] = strike.hit[1] - strike.vIn[1] * s - 0.5 * GRAVITY * s * s;
    p[2] = strike.hit[2] - strike.vIn[2] * s;
    const q = f.toLocal(p);
    // Le lob survole franchement les instruments qu'il croise.
    if (tooLow(p, obstacles) || underDeck(p, receiver.inst)) return o.debug?.('survol') ?? null;
    if (q[2] < 0) return o.debug?.('derrière') ?? null;
    if (obstacles.dome && overRow(q, row, local[0])) return o.debug?.('au-dessus de la rangée') ?? null;
    if (q[2] < ramp[2] + 0.7 && (Math.hypot(q[1] - ramp[1], q[2] - ramp[2]) < 0.26 || Math.hypot(q[1] - nozzle[1], q[2] - nozzle[2]) < 0.19)) return o.debug?.('rampe') ?? null;
    if (q[2] < row.extent.maxZ + 0.9 && q[1] < 0.5) return o.debug?.(`bord ${q[2].toFixed(2)} ${q[1].toFixed(2)}`) ?? null;
  }
  const station = buildStation(strike, { ballRadius: row.ballRadius, feed: [pivot, strike.mouth], drain: drainLocal.map(f.toWorld), hide: o.hide, hideOut: target.hideOut });
  station.dir = strike.dir;
  station.hornOk = hornOk;
  return station;
}

/** Angle d'arrivée d'une station (rad sous l'horizontale). */
const slopeOf = (st) => Math.atan2(-st.vIn[1], Math.hypot(st.vIn[0], st.vIn[2]));

/**
 * Station plus raide pour le tube posé en `pivot` : cornets essayés de plus en plus près sous
 * la cible (même bouche sur le collecteur), celui dont l'arrivée approche le plus `o.steep`.
 * Le cornet reste devant la cible, sous la frappe, assez long et pas plus couché que 50°.
 * Null si aucun ne fait mieux que la station donnée.
 */
function steeperStation(pivot, receiver, target, o, obstacles, current) {
  const row = receiver.inst.model.row;
  if (row.kind === 'cups' || row.catchStyle === 'trough') return current.hornOk === false ? null : current;
  const C = target.drain.points[target.drain.points.length - 1];
  const [hx, hy, hz] = target.hit;
  const clearZ = hz + row.ballRadius + row.hornRadius * 0.6;
  // Le cornet de la buse ne compte que s'il reçoit vraiment le rebond de ce lob.
  let best = current.hornOk === false ? { st: current, gap: Infinity } : { st: current, gap: Math.abs(slopeOf(current) - o.steep) };
  for (let dz = 0.1; dz <= 0.4; dz += 0.03)
    for (let drop = 0.22; drop <= 0.72; drop += 0.05) {
      const p = [hx, hy - drop, hz + dz];
      if (p[2] < clearZ) continue;
      const v = [0, C[1] - p[1], C[2] - p[2]];
      const L = Math.hypot(v[1], v[2]);
      // Cornet : assez long pour sa forme, plongeant (pas plus couché que 50° sur l'horizontale).
      if (L < 0.24 || L > 0.85 || -v[1] / L < Math.sin(0.7)) continue;
      const st = passStation(pivot, receiver, target, o, obstacles, { points: [p, C], axis: [0, v[1] / L, v[2] / L] });
      if (!st) continue;
      const gap = Math.abs(slopeOf(st) - o.steep);
      if (gap < best.gap - 0.02) best = { st, gap, horn: [p, C] };
    }
  if (!best.horn) return current.hornOk === false ? null : current;
  best.st.pivot = pivot;
  best.st.horn = best.horn;
  return best.st;
}


/**
 * Batteries : les rangs du fond sont trop loin et trop haut pour leurs propres buses. Chacun
 * est joué, par-dessus le premier rang, par une batterie de tubes plantée au sol devant lui,
 * dans la couronne autour du marimba : un tube par cible, aligné sur elle (le tube n° 5 tire
 * toujours sur la corde n° 5). Ses lobs partent en plans parallèles, sans se croiser ; chaque
 * tube a les mêmes contraintes de cadence que la buse qu'il remplace. L'instrument perd alors
 * sa rampe, ses buses et sa machine d'alimentation (voir remoteRow) ; la ligne d'alimentation
 * du réseau aboutit sous sa batterie. Un instrument dont une cible n'est pas atteignable garde
 * ses buses, sans batterie : jamais les deux à la fois.
 * À appeler avant le tracé du réseau : les batteries sont des obstacles et des arrivées pour lui.
 * @returns { options, cannons: [tube…], batteries: [{ receiver, track, launchers, center, yaw, halfW, halfD, spans, rise, fall }] }
 */
export function planPasses(ensemble, options = {}) {
  return drain(planPassSteps(ensemble, options));
}

/** La même chose, par étapes (voir `sliced` dans util.js) : une rangée à la fois. */
export function* planPassSteps(ensemble, options = {}) {
  const o = { ...PASS_DEFAULTS, ...options };
  const inst = ensemble.instruments;
  const song = analyzeSong(ensemble);
  const cannons = [];
  const batteries = [];
  const tubes = []; // tubes déjà plantés : [x, z, haut du fût]
  const lobs = []; // points des lobs des batteries déjà plantées
  const grid = floorGrid(ensemble, TRUNK_DEFAULTS);
  // Colonnes de verre des machines des rangées (repère de la scène) : un lob ne les frôle pas.
  const columns = { segments: [] };
  for (const ins of inst) {
    const row = ins.model.row;
    if (!row?.risers) continue;
    const f = frameOf(ins);
    for (const pts of [row.risers.feed, row.risers.back]) {
      const w = (pts ?? []).map(f.toWorld);
      for (let i = 3; i < w.length; i += 3) {
        const [a, b] = [w[i - 3], w[Math.min(w.length - 1, i)]];
        columns.segments.push({ a, b, min: [0, 1, 2].map((c) => Math.min(a[c], b[c])), max: [0, 1, 2].map((c) => Math.max(a[c], b[c])) });
      }
    }
  }
  const dome = ensemble.radius + o.domePad;
  // Billes des batteries déjà posées, par seconde de frappe.
  const flying = new Map();
  let dropped = 0;
  const p = [0, 0, 0];
  const q = [0, 0, 0];
  const clearOfOthers = (shot) => {
    const st = shot.station;
    const others = [];
    for (let b = Math.floor(shot.time - 4); b <= Math.floor(shot.time + 4); b++) for (const x of flying.get(b) ?? []) others.push(x);
    if (!others.length) return true;
    for (let dt = -st.before; dt < st.after + shot.hold; dt += 1 / 120) {
      if (!stationBall(st, dt, p, shot.hold)) continue;
      const t = shot.time + dt;
      for (const x of others) {
        if (!stationBall(x.station, t - x.time, q, x.hold)) continue;
        if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < (st.ballRadius + x.station.ballRadius) * o.clearance) return false;
      }
    }
    return true;
  };
  const freeFloor = (x, z) => {
    const [ci, cj] = grid.toCell(x, z);
    return grid.inside(ci, cj) && !grid.blocked[grid.index(ci, cj)];
  };
  // Gouttière en arc du marimba (et ses entonnoirs, au bout) : aucun tube ne la traverse.
  const tower = inst.find((i) => i.kind === 'balls')?.model;
  const Rt = tower ? tower.radius + tower.options.troughGap : 0;
  const troughEnd = tower ? tower.arc / 2 + 0.14 + 0.25 / Rt + 0.12 : 0;
  const onTrough = (x, z) => tower && Math.abs(Math.atan2(x, -z)) < troughEnd && Math.abs(Math.hypot(x, z) - Rt) < 0.45 + o.tubeClear;
  const freeAt = (x, z) => {
    if (Math.hypot(x, z) < dome - 0.4 || onTrough(x, z)) return false;
    const [ci, cj] = grid.toCell(x, z);
    const n = Math.ceil(o.tubeClear / grid.cell);
    for (let i = ci - n; i <= ci + n; i++) for (let j = cj - n; j <= cj + n; j++) if (!grid.inside(i, j) || grid.blocked[grid.index(i, j)]) return false;
    if (tubes.some(([tx, tz]) => Math.hypot(tx - x, tz - z) < o.tubeAway)) return false;
    // Ni sous les lobs des batteries déjà plantées (le tube, rotule et fût compris, monte à ~3,5 m).
    const top = o.tubeHeights[o.tubeHeights.length - 1] + o.tubeBarrel + 0.12;
    return !lobs.some(([lx, ly, lz]) => ly < top && Math.hypot(lx - x, lz - z) < 0.2);
  };

  for (const [k, recv] of inst.entries()) {
    const row = recv.model.row;
    // Rangs du fond seulement (servis par l'arrière, voir arranger.js), et pas les claviers (touches plates).
    if (!row || row.kind === 'keys' || recv.footSide !== -1) continue;
    const frame = frameOf(recv);
    const receiver = { inst: recv, frame };
    const obstacles = inst.filter((other, i) => other.footprint && i !== k).map((other) => other.footprint);
    obstacles.trunks = columns;
    obstacles.tubes = tubes;
    obstacles.dome = dome;
    const oo = { ...o, barrel: o.tubeBarrel, hide: o.tubeBarrel / 2 };
    // Tubes : chacun dans l'axe de sa cible (les lobs restent en plans parallèles), vers la
    // distance zL devant la rangée, à un pas près en avant ou en arrière s'il bute sur un
    // obstacle : une forêt en quinconce. Du plus loin (au plus près du marimba : les plus
    // longs lobs) au plus près.
    let found = null;
    for (let zL = o.maxRange; zL >= o.minRange && !found; zL -= o.tubeStep) {
      const zs = [];
      const spots = [];
      for (const st of row.stations) {
        const dz = o.tubeStagger.find((d) => {
          const [x, , z] = frame.toWorld([st.hit[0], 0, zL + d]);
          return zL + d >= o.minRange && freeAt(x, z);
        });
        if (dz === undefined) break;
        const [x, , z] = frame.toWorld([st.hit[0], 0, zL + dz]);
        zs.push(zL + dz);
        spots.push([x, z]);
      }
      if (spots.length < row.stations.length) continue;
      // La rampe d'air qui relie leurs pieds passe aussi sur du sol libre.
      const feet = row.stations.map((st, i) => frame.toWorld([st.hit[0], 0, zs[i] + TUBE_MANIFOLD_Z]));
      const floorOk = feet.every((p, i) => {
        const q = feet[i - 1] ?? p;
        for (let f = 0; f <= 1; f += 0.1) if (!freeFloor(q[0] + (p[0] - q[0]) * f, q[2] + (p[2] - q[2]) * f)) return false;
        return true;
      });
      if (!floorOk) continue;
      const stations = [];
      for (const [i, target] of row.stations.entries()) {
        let st = null;
        // Silhouette d'orgue : du grave (le plus haut) à l'aigu, la hauteur la plus proche qui convient.
        const n = row.stations.length;
        const H = o.tubeHeights;
        const want = H[H.length - 1] - ((H[H.length - 1] - H[0]) * i) / Math.max(1, n - 1);
        // Les autres tubes de la batterie (à leur plus haut) : le lob passe à côté d'eux aussi.
        obstacles.tubes = tubes.concat(spots.filter((_, j) => j !== i).map(([x, z]) => [x, z, H[H.length - 1] + oo.barrel]));
        for (const h of [...H].sort((a, b) => Math.abs(a - want) - Math.abs(b - want))) {
          const pivot = [spots[i][0], h, spots[i][1]];
          st = passStation(pivot, receiver, target, oo, obstacles, null, true);
          if (st) st.pivot = pivot;
          // Arrivée plus raide : un cornet plus proche sous la cible, si le lob le permet (et
          // obligatoirement si celui de la buse ne reçoit pas ce rebond).
          if (st) st = steeperStation(pivot, receiver, target, oo, obstacles, st);
          if (st) break;
        }
        if (!st) break;
        stations.push(st);
      }
      if (stations.length === row.stations.length) found = { zL, zs, spots, stations };
    }
    yield;
    if (!found) continue;
    for (const [i, steep] of found.stations.entries()) {
      if (!steep.horn) continue;
      // La cible reçoit le cornet des lobs (la vue le dessine à la place du sien) ; sa
      // trajectoire de buse, qu'aucune bille ne suit plus, reste telle quelle.
      const target = row.stations[i];
      const [p, C] = steep.horn;
      const dirLocal = (v) => {
        const a = frame.toLocal([0, 0, 0]);
        const b = frame.toLocal(v);
        return [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      };
      target.passHorn = { catch: p, drain: polyline([p, C]), vCatch: dirLocal(steep.vCatch), flightOut: steep.flightOut, hideOut: steep.hideOut };
    }

    // L'instrument est désormais joué de loin : chaque frappe passe à son tube.
    const launchers = [];
    for (const [i, st] of found.stations.entries()) {
      const target = row.stations[i];
      const own = row.shots.filter((s) => s.index === i);
      // Mêmes frappes que la buse remplacée, moins celles qui suivent la précédente de trop
      // près pour que deux billes du même tube passent sans se toucher.
      // Coupelles : la bille tenue est éjectée plus tôt s'il le faut pour laisser la place.
      const shots = [];
      for (const s of own) {
        const shot = { time: s.time, track: s.track, velocity: s.velocity, station: st, index: i, hold: s.hold ?? 0 };
        const prev = shots[shots.length - 1];
        if (prev) {
          while (!apart(st, prev, shot, o) && prev.hold > o.minHold) prev.hold = Math.max(o.minHold, prev.hold - 0.04);
          if (!apart(st, prev, shot, o)) continue;
        }
        // Les lobs de deux batteries voisines peuvent se croiser : une bille ne frôle jamais celle d'une autre.
        if (!clearOfOthers(shot)) {
          dropped++;
          continue;
        }
        shots.push(shot);
      }
      // La coupelle s'enfonce aussi longtemps que la bille y reste.
      for (const shot of shots) {
        const h = target.shots.find((x) => x.time === shot.time);
        if (h && h.hold !== undefined) h.hold = shot.hold;
      }
      for (const shot of shots) {
        const b = Math.floor(shot.time);
        (flying.get(b) ?? flying.set(b, []).get(b)).push(shot);
      }
      const stations = [];
      stations[i] = st;
      // La cible garde la mémoire de ses frappes (coupelles qui s'enfoncent, cornets qui
      // s'allument) ; marquées : aucune buse ne les tire.
      for (const h of target.shots) h.pass = true;
      const cannon = {
        sender: null,
        receiver: k,
        field: true,
        pivot: st.pivot,
        mount: cannons.length,
        baseY: 0,
        restDir: st.dir,
        barrel: o.tubeBarrel,
        ballRadius: row.ballRadius,
        track: recv.mainTrack ?? recv.tracks?.[0] ?? 0,
        stations,
        launches: shots.map((s) => ({ time: s.time - st.flightIn, dir: st.dir, velocity: s.velocity })),
        shots,
        before: st.before,
        after: st.after + Math.max(0, ...shots.map((s) => s.hold)),
        maxBalls: maxConcurrent(shots),
      };
      launchers.push(cannons.length);
      cannons.push(cannon);
      tubes.push([...found.spots[i], st.pivot[1] + oo.barrel]);
      for (let u = 0; u < st.flightIn; u += 0.02) lobs.push(ballistic(st.mouth, st.v0, u));
    }
    row.shots.length = 0;
    remoteRow(row);
    // Emprise de la batterie : les tubes, dans le repère de l'instrument ; une platine au pied
    // de chacun, et la rampe d'air qui serpente de l'un à l'autre, côté marimba.
    const xs = row.stations.map((st) => st.hit[0]);
    const zMin = Math.min(...found.zs);
    const zMax = Math.max(...found.zs);
    const [cx, , cz] = frame.toWorld([(Math.min(...xs) + Math.max(...xs)) / 2, 0, (zMin + zMax) / 2]);
    const manifold = xs.map((x, i) => {
      const [mx, , mz] = frame.toWorld([x, 0, found.zs[i] + TUBE_MANIFOLD_Z]);
      return [mx, mz];
    });
    const yaw = recv.model.yaw ?? 0;
    const blocks = [
      ...found.spots.map(([x, z]) => ({ center: [x, z], yaw, halfW: o.tubeClear + 0.08, halfD: o.tubeClear + 0.08 })),
      ...manifold.slice(1).map((b, i) => {
        const a = manifold[i];
        return { center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], yaw: Math.atan2(-(b[1] - a[1]), b[0] - a[0]), halfW: Math.hypot(b[0] - a[0], b[1] - a[1]) / 2 + 0.05, halfD: 0.08 };
      }),
    ];
    batteries.push({
      receiver: k,
      track: recv.mainTrack ?? recv.tracks?.[0] ?? 0,
      launchers,
      center: [cx, cz],
      yaw,
      halfW: (Math.max(...xs) - Math.min(...xs)) / 2 + o.tubeClear + 0.1,
      halfD: (zMax - zMin) / 2 + o.tubeClear + 0.1,
      zL: found.zL,
      manifold,
      blocks,
      launchTimes: launchers.flatMap((i) => cannons[i].launches.map((l) => l.time)).sort((a, b) => a - b),
      // En place dès le début, comme tout l'ensemble en style « billes » (voir sections.js) :
      // un instrument encore sous le sol laisserait ses tuyaux aboutir dans le vide.
      spans: [],
      rise: song.options.rise,
      fall: song.options.fall,
    });
    recv.battery = batteries.length - 1;
  }
  return { options: o, cannons, batteries, dropped };
}

/**
 * Sortie d'une batterie à l'instant t : comme son instrument, 0 sous le plancher, 1 dressée
 * (montée avec un léger dépassement, descente adoucie). Sans entrée tardive : toujours là.
 */
export function batteryDeploy(battery, t) {
  const spans = battery.spans;
  if (!spans?.length) return 1;
  let i = spans.length - 1;
  while (i >= 0 && spans[i][0] - battery.rise > t) i--;
  if (i < 0) return 0;
  const [s, e] = spans[i];
  if (t < s) return easeBack(clamp((t - (s - battery.rise)) / battery.rise, 0, 1), 0.6);
  if (t <= e) return 1;
  return 1 - smoothstep((t - e) / battery.fall);
}

/** Vrai si les billes de deux frappes successives `a` puis `b` d'une même station ne se touchent jamais. */
function apart(st, a, b, o) {
  const need = 2 * st.ballRadius * o.clearance;
  const p = [0, 0, 0];
  const q = [0, 0, 0];
  for (let t = b.time - st.before; t < a.time + a.hold + st.after; t += 1 / 240) {
    if (!stationBall(st, t - a.time, p, a.hold) || !stationBall(st, t - b.time, q, b.hold)) continue;
    if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < need) return false;
  }
  return true;
}
