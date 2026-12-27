// Jeu à distance : les rangs du fond sont joués par des batteries de tubes groupés en gerbes
// (voir sheafPlan), qui leur tirent leurs billes en longs lobs par-dessus le premier rang
// (voir planPasses).
// Module pur (sans Three.js), en coordonnées de la scène.
//
// La cible (tube de cloche, corde) est un cylindre vertical : on choisit le point
// d'impact sur son pourtour pour que le rebond (loi de réflexion) retombe dans le cornet
// habituel de la cible, quel que soit l'angle d'arrivée. Trois inconnues (azimut du
// point d'impact, durée du lob, durée du rebond), trois équations (la parabole remontée
// depuis l'impact passe par la bouche du canon) : résolues par Newton.

import { GRAVITY, ballistic, buildStation, maxConcurrent, stationBall, lastHop, polyline } from './ballistics.js';
import { analyzeSong } from '../core/sections.js';
import { drain, clamp, smoothstep, easeBack } from '../core/util.js';
import { trunkWithin, floorGrid, TRUNK_DEFAULTS } from './trunks.js';
import { remoteRow } from './ballRow.js';
import { RELAY, relayKick, paddlePlate, segDist } from './relay.js';
import { RAMP, rampBranch, rampLift, rampRails, resample, pathIndex, cutRails } from './rampGeometry.js';

export { RAMP, RELAY };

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
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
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
    /** toLocal, dans un tableau réutilisé (boucles des lobs). */
    into: (p, q) => {
      const [dx, dz] = [p[0] - ox, p[2] - oz];
      q[0] = dx * c - dz * s;
      q[1] = p[1] - oy;
      q[2] = dx * s + dz * c;
      return q;
    },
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
/**
 * Tubes (voir tooLow) dont le disque peut contenir le point p : index au sol par cases de 1 m,
 * reconstruit quand la liste change (les lobs essayés en font des millions de tests).
 */
const tubeIndex = new WeakMap();
const NO_TUBES = [];
function tubesNear(tubes, p) {
  if (!tubes?.length) return NO_TUBES;
  let entry = tubeIndex.get(tubes);
  if (!entry || entry.n !== tubes.length) {
    const cells = new Map();
    for (const tube of tubes) {
      const [x, z, , r = 0.2] = tube;
      for (let i = Math.floor(x - r); i <= Math.floor(x + r); i++)
        for (let k = Math.floor(z - r); k <= Math.floor(z + r); k++) {
          const key = i * 4096 + k;
          (cells.get(key) ?? cells.set(key, []).get(key)).push(tube);
        }
    }
    entry = { n: tubes.length, cells };
    tubeIndex.set(tubes, entry);
  }
  return entry.cells.get(Math.floor(p[0]) * 4096 + Math.floor(p[2])) ?? NO_TUBES;
}

/**
 * Points [x, y, z] d'une liste qui tombent dans les cases de 40 cm autour de (x, z) : tous ceux à
 * moins de 40 cm au sol, et d'autres. Index reconstruit quand la liste s'allonge.
 */
const pointIndex = new WeakMap();
const POINT_CELL = 0.4;
function pointsNear(points, x, z) {
  if (!points.length) return NO_TUBES;
  let entry = pointIndex.get(points);
  if (!entry || entry.n !== points.length) {
    const cells = new Map();
    for (const q of points) {
      const key = Math.floor(q[0] / POINT_CELL) * 4096 + Math.floor(q[2] / POINT_CELL);
      (cells.get(key) ?? cells.set(key, []).get(key)).push(q);
    }
    entry = { n: points.length, cells, near: new Map() };
    pointIndex.set(points, entry);
  }
  const ci = Math.floor(x / POINT_CELL);
  const ck = Math.floor(z / POINT_CELL);
  const key = ci * 4096 + ck;
  let near = entry.near.get(key);
  if (!near) {
    near = [];
    for (let i = ci - 1; i <= ci + 1; i++) for (let k = ck - 1; k <= ck + 1; k++) near.push(...(entry.cells.get(i * 4096 + k) ?? NO_TUBES));
    entry.near.set(key, near);
  }
  return near;
}

function inTube(tubes, p) {
  for (const t of tubes) {
    const r = t[3] ?? 0.2;
    if (p[1] < t[2] + 0.12 && p[1] > (t[4] ?? -Infinity) - 0.12 && (p[0] - t[0]) ** 2 + (p[2] - t[1]) ** 2 < r * r) return true;
  }
  return false;
}

/** Vrai si le point p (scène) survole de trop près l'un des encombrements, ou frôle un tuyau du réseau. */
function tooLow(p, obstacles) {
  if (obstacles.trunks && trunkWithin(obstacles.trunks, p, 0.3)) return true;
  // Les tubes des batteries déjà plantées (rotule et fût ; tiges des gerbes, plus fines : rayon donné ;
  // pièces suspendues de la passerelle : bas donné).
  // (`more` : ceux de la batterie qui se cherche, à part : l'index des autres n'est pas refait à chaque essai.)
  if (inTube(tubesNear(obstacles.tubes, p), p) || (obstacles.more && inTube(tubesNear(obstacles.more, p), p))) return true;
  // Le marimba : ses billes volent de la tourelle aux lames, sa gouttière et ses entonnoirs l'entourent.
  if (obstacles.dome && p[0] * p[0] + p[2] * p[2] < obstacles.dome * obstacles.dome && p[1] < PASS_DEFAULTS.domeY) return true;
  for (const g of obstacles) {
    if (p[1] >= g.top + 0.4) continue; // la plupart des points d'un lob passent au-dessus
    const ox = p[0] - g.center[0];
    const oz = p[2] - g.center[1];
    const reach = g.halfW + g.halfD + 0.6;
    if (ox > reach || ox < -reach || oz > reach || oz < -reach) continue;
    const gc = Math.cos(g.yaw);
    const gs = Math.sin(g.yaw);
    if (Math.abs(gc * ox - gs * oz) < g.halfW + 0.3 && Math.abs(gs * ox + gc * oz) < g.halfD + 0.3) return true;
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
  const hitZ = f.toLocal(hit)[2] * row.sign;
  // Lobs possibles, du mieux incliné (45° environ) au moins bon : le premier dégagé est le bon.
  // (Calcul à plat, sans tableaux : il se répète des centaines de milliers de fois.)
  const lobs = [];
  const [hx, hy, hz] = hit;
  const [ux, uy, uz] = unit(sub(hit, pivot));
  for (let T = 0.55; T <= 2.6; T += 0.05) {
    let [dx, dy, dz] = [ux, uy, uz];
    let [mx, my, mz, vx, vy, vz] = [0, 0, 0, 0, 0, 0];
    for (let it = 0; it < 4; it++) {
      mx = pivot[0] + dx * o.barrel;
      my = pivot[1] + dy * o.barrel;
      mz = pivot[2] + dz * o.barrel;
      vx = (hx - mx) / T;
      vy = (hy - my + 0.5 * GRAVITY * T * T) / T;
      vz = (hz - mz) / T;
      const l = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
      dx = vx / l;
      dy = vy / l;
      dz = vz / l;
    }
    const down = vy - GRAVITY * T; // vitesse verticale à l'arrivée
    const slope = Math.atan2(Math.sqrt(vx * vx + vz * vz), -down); // angle d'arrivée, depuis la verticale
    if (slope < 0.2 || slope > 1.0 || f.toLocal([hx - vx * 0.1, hy - down * 0.1, hz - vz * 0.1])[2] * row.sign < hitZ) continue;
    lobs.push({ T, v0: [vx, vy, vz], mouth: [mx, my, mz], vIn: [vx, down, vz], dir: [dx, dy, dz], slope });
  }
  lobs.sort((a, b) => Math.abs(a.slope - 0.78) - Math.abs(b.slope - 0.78));
  const p = [0, 0, 0];
  const q = [0, 0, 0];
  const bad = ({ vIn }, s) => {
    p[0] = hx - vIn[0] * s;
    p[1] = hy - vIn[1] * s - 0.5 * GRAVITY * s * s;
    p[2] = hz - vIn[2] * s;
    f.into(p, q);
    return (
      (q[1] - ramp[1]) ** 2 + (q[2] - ramp[2]) ** 2 < 0.26 ** 2 ||
      (q[1] - nozzle[1]) ** 2 + (q[2] - nozzle[2]) ** 2 < 0.19 ** 2 ||
      underDeck(p, receiver.inst) ||
      (obstacles.rows && overRow(q, row, target.hit[0])) ||
      tooLow(p, obstacles)
    );
  };
  // Ce qui a gêné le lob d'avant gêne presque toujours le suivant : on y regarde d'abord.
  let culprit = 0;
  const best = lobs.find((lob) => {
    if (culprit && culprit < lob.T && bad(lob, culprit)) return false;
    for (let s = 0.02; s < lob.T; s += 0.01) if (bad(lob, s)) return (culprit = s), false;
    return true;
  });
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

let stuck = 0.02; // (s avant la frappe) là où le dernier lob essayé butait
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
  const q = [0, 0, 0];
  const trouble = (s) => {
    p[0] = strike.hit[0] - strike.vIn[0] * s;
    p[1] = strike.hit[1] - strike.vIn[1] * s - 0.5 * GRAVITY * s * s;
    p[2] = strike.hit[2] - strike.vIn[2] * s;
    f.into(p, q);
    // Le lob survole franchement les instruments qu'il croise.
    if (tooLow(p, obstacles) || underDeck(p, receiver.inst)) return 'survol';
    if (q[2] < 0) return 'derrière';
    if (obstacles.rows && overRow(q, row, local[0])) return 'au-dessus de la rangée';
    if (q[2] < ramp[2] + 0.7 && ((q[1] - ramp[1]) ** 2 + (q[2] - ramp[2]) ** 2 < 0.26 ** 2 || (q[1] - nozzle[1]) ** 2 + (q[2] - nozzle[2]) ** 2 < 0.19 ** 2)) return 'rampe';
    if (q[2] < row.extent.maxZ + 0.9 && q[1] < 0.5) return `bord ${q[2].toFixed(2)} ${q[1].toFixed(2)}`;
    return null;
  };
  // Ce qui a gêné le lob d'avant gêne presque toujours le suivant : on y regarde d'abord.
  if (stuck < strike.flightIn) {
    const why = trouble(stuck);
    if (why) return o.debug?.(why) ?? null;
  }
  for (let s = 0.02; s < strike.flightIn; s += 0.01) {
    const why = trouble(s);
    if (!why) continue;
    stuck = s;
    return o.debug?.(why) ?? null;
  }
  const station = buildStation(strike, { ballRadius: row.ballRadius, feed: [pivot, strike.mouth], drain: drainLocal.map(f.toWorld), hide: o.hide, hideOut: target.hideOut });
  if (target.spring) Object.assign(station, { spring: unit([n[0], 0, n[2]]), slip: target.slip }); // une corde : elle plie et relance la bille (voir SPRING, ballistics.js)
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
  const boxes = []; // emprises des tremplins déjà posés (comme celles des instruments)
  const lobs = []; // points des lobs des batteries déjà plantées
  const grid = floorGrid(ensemble, TRUNK_DEFAULTS);
  // Colonnes de verre des machines des rangées (repère de la scène) : un lob ne les frôle pas.
  const columns = { segments: [] };
  for (const ins of inst) {
    const row = ins.model.row;
    const ride = ins.model.ride?.points;
    if (!row?.risers && !ride) continue;
    const f = frameOf(ins);
    for (const pts of ride ? [ride] : [row.risers.feed, row.risers.back]) {
      const w = (pts ?? []).map(f.toWorld);
      for (let i = 3; i < w.length; i += 3) {
        const [a, b] = [w[i - 3], w[Math.min(w.length - 1, i)]];
        columns.segments.push({ a, b, min: [0, 1, 2].map((c) => Math.min(a[c], b[c])), max: [0, 1, 2].map((c) => Math.max(a[c], b[c])) });
      }
    }
  }
  // Le dôme du marimba géant, s'il est en scène : les lobs le survolent, aucun tube ne s'y plante.
  const dome = inst.some((i) => i.kind === 'balls') ? ensemble.radius + o.domePad : 0;
  // Billes des batteries déjà posées, par seconde de frappe.
  const flying = new Map();
  let dropped = 0;
  const p = [0, 0, 0];
  const q = [0, 0, 0];
  // Boîtes englobantes de la trajectoire d'une bille, une par dixième de seconde (échantillonnée finement, avec
  // une marge pour ce qui passe entre deux échantillons) : un tri rapide avant la comparaison point par point.
  // Rendues à plat, six nombres par boîte ; les billes d'une station, notes brèves, ont toutes la même.
  const BOX = 48; // échantillons par boîte
  const same = new WeakMap(); // station → boîtes par durée de tenue
  const boxOf = (shot) => {
    const st = shot.station;
    const known = same.get(st) ?? same.set(st, new Map()).get(st);
    const key = shot.hops ? null : (shot.hold ?? 0);
    if (key !== null && known.has(key)) return known.get(key);
    const list = [];
    const end = st.after + (shot.hold ?? 0);
    let n = 0;
    let at = -6;
    for (let dt = -st.before; dt < end; dt += 1 / 480, n++) {
      if (n % BOX === 0) (at += 6), list.push(Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity);
      if (!stationBall(st, dt, p, shot.hold, shot.hops)) continue;
      for (let c = 0; c < 3; c++) {
        if (p[c] < list[at + c]) list[at + c] = p[c];
        if (p[c] > list[at + c + 3]) list[at + c + 3] = p[c];
      }
    }
    for (let k = 0; k < list.length; k++) list[k] += k % 6 < 3 ? -0.1 : 0.1;
    if (key !== null) known.set(key, list);
    return list;
  };
  const boxes3 = new WeakMap(); // trajectoires des billes déjà posées (elles ne changent plus)
  const clearOfOthers = (shot) => {
    const st = shot.station;
    let mine = null;
    const t0 = shot.time - st.before;
    const t1 = shot.time + st.after + (shot.hold ?? 0);
    const end = st.after + shot.hold;
    const span = BOX / 480;
    for (let b = Math.floor(shot.time - 4); b <= Math.floor(shot.time + 4); b++)
      for (const x of flying.get(b) ?? []) {
        const x0 = x.time - x.station.before;
        if (x.time + x.station.after + (x.hold ?? 0) <= t0 || x0 >= t1) continue;
        let xb = boxes3.get(x);
        if (!xb) boxes3.set(x, (xb = boxOf(x)));
        mine ??= boxOf(shot);
        const gap = (st.ballRadius + x.station.ballRadius) * o.clearance;
        for (let m = 0; m < mine.length; m += 6) {
          // Boîtes de l'autre bille pendant ce dixième de seconde (et un peu autour).
          const from = t0 + (m / 6) * span - x0;
          const k0 = Math.max(0, Math.floor((from - 0.01) / span)) * 6;
          const k1 = Math.min(xb.length - 6, Math.floor((from + span + 0.01) / span) * 6);
          let near = false;
          for (let k = k0; k <= k1 && !near; k += 6)
            near = !(xb[k] > mine[m + 3] + gap || xb[k + 3] < mine[m] - gap || xb[k + 1] > mine[m + 4] + gap || xb[k + 4] < mine[m + 1] - gap || xb[k + 2] > mine[m + 5] + gap || xb[k + 5] < mine[m + 2] - gap);
          if (!near) continue;
          for (let i = 0; i < BOX / 4; i++) {
            const dt = -st.before + (m / 6) * span + i / 120;
            if (dt >= end || !stationBall(st, dt, p, shot.hold, shot.hops) || !stationBall(x.station, shot.time + dt - x.time, q, x.hold, x.hops)) continue;
            if ((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2 < gap * gap) return false;
          }
        }
      }
    return true;
  };
  const freeFloor = (x, z) => {
    const [ci, cj] = grid.toCell(x, z);
    return grid.inside(ci, cj) && !grid.blocked[grid.index(ci, cj)];
  };
  // Gouttière en arc du marimba (et ses vasques, au bout) : aucun tube ne la traverse.
  const tower = inst.find((i) => i.kind === 'balls')?.model;
  const Rt = tower ? tower.radius + tower.options.troughGap : 0;
  const troughEnd = tower ? tower.arc / 2 + 0.14 + 1.5 / Rt : 0;
  const onTrough = (x, z) => tower && Math.abs(Math.atan2(x, -z)) < troughEnd && Math.abs(Math.hypot(x, z) - Rt) < 0.45 + o.tubeClear;
  const freeAt = (x, z) => {
    if (Math.hypot(x, z) < dome - 0.4 || onTrough(x, z)) return false;
    const [ci, cj] = grid.toCell(x, z);
    const n = Math.ceil(o.tubeClear / grid.cell);
    for (let i = ci - n; i <= ci + n; i++) for (let j = cj - n; j <= cj + n; j++) if (!grid.inside(i, j) || grid.blocked[grid.index(i, j)]) return false;
    if (tubes.some((t) => (t[0] - x) ** 2 + (t[1] - z) ** 2 < o.tubeAway * o.tubeAway)) return false;
    if (boxes.some((g) => {
      const [dx, dz] = [x - g.center[0], z - g.center[1]];
      const [c, sn] = [Math.cos(g.yaw), Math.sin(g.yaw)];
      return Math.abs(c * dx - sn * dz) < g.halfW + o.tubeClear && Math.abs(sn * dx + c * dz) < g.halfD + o.tubeClear;
    })) return false;
    // Ni sous les lobs des batteries déjà plantées (le tube, rotule et fût compris, monte à ~3,5 m).
    const top = o.tubeHeights[o.tubeHeights.length - 1] + o.tubeBarrel + 0.12;
    return !pointsNear(lobs, x, z).some((l) => l[1] < top && (l[0] - x) ** 2 + (l[2] - z) ** 2 < 0.04);
  };

  for (const [k, recv] of inst.entries()) {
    const row = recv.model.row;
    // Rangs du fond seulement (servis par l'arrière, voir arranger.js), et pas les claviers (touches plates).
    // … ni les vents à étages : leurs rampes sont dans leur bâti.
    if (!row || row.kind === 'keys' || row.columns || recv.footSide !== -1) continue;
    const frame = frameOf(recv);
    const receiver = { inst: recv, frame };
    const obstacles = inst.filter((other, i) => other.footprint && i !== k).map((other) => other.footprint);
    obstacles.trunks = columns;
    obstacles.tubes = tubes;
    obstacles.more = null;
    obstacles.dome = dome;
    obstacles.rows = true; // un vrai lob : il n'approche sa cible que dans l'axe de sa colonne (voir overRow)
    obstacles.push(...boxes);
    const oo = { ...o, barrel: o.tubeBarrel, hide: o.tubeBarrel / 2 };
    const or = { ...o, barrel: REVOLVER.barrel, hide: REVOLVER.barrel / 2 };
    // Tubes : chacun dans l'axe de sa cible (les lobs restent en plans parallèles), groupés
    // en gerbes de 3 à 5 (voir sheafPlan) : un mât par gerbe, dont les tiges s'écartent en
    // quinconce. Les mâts suivent une ligne ondulée vers la distance zL devant la rangée,
    // chaque gerbe à un pas près en avant ou en arrière si elle bute sur un obstacle. Du plus
    // loin (au plus près du marimba : les plus longs lobs) au plus près.
    const n = row.stations.length;
    const H = o.tubeHeights;
    const yaw = recv.model.yaw ?? 0;
    const plan = sheafPlan(row.stations.map((st) => st.hit[0]), k);
    const searchSheaves = () => {
    let found = null;
    for (let zL = o.maxRange; zL >= o.minRange && !found; zL -= o.tubeStep) {
      const zs = [];
      const spots = [];
      const masts = [];
      let ok = true;
      for (const sh of plan) {
        const dz = o.tubeStagger.find((d) => {
          const zc = zL + sh.wave + d;
          if (zc + Math.min(...sh.dz) < o.minRange) return false;
          const at = (x, z) => frame.toWorld([x, 0, z]);
          const [mx, , mz] = at(sh.x, zc);
          if (!freeAt(mx, mz)) return false;
          return sh.members.every((i, j) => {
            const [x, , z] = at(row.stations[i].hit[0], zc + sh.dz[j]);
            const [hx, , hz] = at((row.stations[i].hit[0] + sh.x) / 2, zc + sh.dz[j] / 2);
            return freeAt(x, z) && freeAt(hx, hz);
          });
        });
        if (dz === undefined) {
          o.debug?.('place gerbe');
          ok = false;
          break;
        }
        const zc = zL + sh.wave + dz;
        const [mx, , mz] = frame.toWorld([sh.x, 0, zc]);
        masts.push({ zc, foot: [mx, mz] });
        sh.members.forEach((i, j) => {
          const [x, , z] = frame.toWorld([row.stations[i].hit[0], 0, zc + sh.dz[j]]);
          zs[i] = zc + sh.dz[j];
          spots[i] = [x, z];
        });
      }
      if (!ok) continue;
      // La rampe d'air qui relie les pieds des mâts passe aussi sur du sol libre.
      const feet = plan.map((sh, k2) => frame.toWorld([sh.x, 0, masts[k2].zc + TUBE_MANIFOLD_Z]));
      const floorOk = feet.every((p, i) => {
        const q = feet[i - 1] ?? p;
        for (let f = 0; f <= 1; f += 0.1) if (!freeFloor(q[0] + (p[0] - q[0]) * f, q[2] + (p[2] - q[2]) * f)) return false;
        return true;
      });
      if (!floorOk) {
        o.debug?.('rampe au sol');
        continue;
      }
      // Hauteur voulue : silhouette d'orgue du grave (le plus haut) à l'aigu, et dans chaque
      // gerbe, les tubes du fond plus hauts que ceux de devant (leurs lobs passent au-dessus).
      const want = row.stations.map((_, i) => H[H.length - 1] - ((H[H.length - 1] - H[0]) * i) / Math.max(1, n - 1));
      plan.forEach((sh) => sh.members.forEach((i, j) => (want[i] = clamp(want[i] + (sh.dz[j] > 0.05 ? 0.3 : sh.dz[j] < -0.05 ? -0.2 : 0.1), H[0], H[H.length - 1]))));
      const height = [...want];
      // Tige de chaque tube, du mât à sa rotule (projetée au sol) : le lob d'un voisin passe à côté.
      const stemPts = (i) => {
        const sh = plan.find((s2) => s2.members.includes(i));
        const [mx, mz] = masts[plan.indexOf(sh)].foot;
        const [x, z] = spots[i];
        const out = [];
        for (let f = 0; f < 1; f += 0.15) out.push([mx + (x - mx) * f, mz + (z - mz) * f, f]);
        return out;
      };
      const stems = row.stations.map((_, i) => stemPts(i));
      // Hauteur d'une tige à la fraction f de son trajet au sol, du mât à la rotule (par excès, voir sheafStem).
      const stemTop = (h, f) => Math.min(h, H[0] - 0.4 + (h - H[0] + 0.4) * (0.5 + 0.6 * f));
      // Du plus proche de la cible au plus loin : un lob ne passe qu'au-dessus des tubes de devant, déjà posés.
      const order = row.stations.map((_, i) => i).sort((a2, b2) => zs[a2] - zs[b2]);
      const stations = [];
      for (const i of order) {
        const target = row.stations[i];
        const sh = plan.find((s2) => s2.members.includes(i));
        const m = plan.indexOf(sh);
        const dz0 = zs[i] - masts[m].zc;
        let st = null;
        // Recul prévu dans la gerbe, sinon de l'autre côté du mât, au ras du mât, à mi-chemin.
        for (const dz of [dz0, -dz0, 0, dz0 / 2].filter((d, u, all) => all.indexOf(d) === u)) {
          const [x, , z] = frame.toWorld([target.hit[0], 0, masts[m].zc + dz]);
          const [hx, , hz] = frame.toWorld([(target.hit[0] + sh.x) / 2, 0, masts[m].zc + dz / 2]);
          if (dz !== dz0 && (masts[m].zc + dz < o.minRange || !freeAt(x, z) || !freeAt(hx, hz))) continue;
          spots[i] = [x, z];
          zs[i] = masts[m].zc + dz;
          stems[i] = stemPts(i);
          obstacles.more = spots.flatMap(([sx, sz], j) => (j === i ? [] : [[sx, sz, height[j] + oo.barrel], ...stems[j].map(([px, pz, f]) => [px, pz, stemTop(height[j], f), 0.12])]));
          for (const h of [...H].sort((a2, b2) => Math.abs(a2 - want[i]) - Math.abs(b2 - want[i]))) {
            const pivot = [spots[i][0], h, spots[i][1]];
            st = passStation(pivot, receiver, target, oo, obstacles, null, true);
            if (st) st.pivot = pivot;
            // Arrivée plus raide : un cornet plus proche sous la cible, si le lob le permet (et
            // obligatoirement si celui de la buse ne reçoit pas ce rebond).
            if (st) st = steeperStation(pivot, receiver, target, oo, obstacles, st);
            if (st) {
              height[i] = h;
              break;
            }
          }
          if (st) break;
        }
        if (!st) {
          o.debug?.(`tube ${i} (${order.indexOf(i)}e)`);
          break;
        }
        stations[i] = st;
      }
      if (stations.filter(Boolean).length !== n) continue;
      found = { zL, zs, spots, stations, masts };
    }
    return found && { ...found, kind: 'sheaf', plan };
    };
    // Passerelle (voir BRIDGE) : une poutre en treillis pendue au gril au-dessus de la couronne,
    // parallèle à la rangée, à la distance zB devant elle ; sous elle, dans l'axe de chaque
    // cible, un tube pend au bout d'une tige dont la longueur ondule, et tire vers le bas. Une
    // colonne de service, à un bout, descend au plancher : le tapis et l'air y arrivent.
    const nearLob = (q, r) => pointsNear(lobs, q[0], q[2]).some((l) => Math.abs(l[1] - q[1]) < r && (l[0] - q[0]) ** 2 + (l[2] - q[2]) ** 2 < r * r);
    // Une pièce de la passerelle : hors du marimba, au-dessus des instruments, loin des lobs déjà tirés.
    const structClear = (q) => Math.hypot(q[0], q[2]) >= dome - 0.4 && !tooLow(q, obstacles) && !nearLob(q, 0.35);
    const searchBridge = () => {
      const xs = row.stations.map((st) => st.hit[0]);
      const x0 = Math.min(...xs) - BRIDGE.overhang;
      const x1 = Math.max(...xs) + BRIDGE.overhang;
      const wave = xs.map((_, i) => 0.5 + 0.5 * Math.sin((3.6 * i) / Math.max(1, n - 1) + k));
      const want = wave.map((w) => BRIDGE.drop[0] + (BRIDGE.drop[1] - BRIDGE.drop[0]) * w);
      for (let zB = o.maxRange; zB >= o.minRange; zB -= o.tubeStep)
        for (const Y of BRIDGE.heights) {
          obstacles.more = null;
          const deck = [];
          for (let x = x0; x <= x1 + 1e-9; x += 0.15) deck.push(frame.toWorld([x, 0, zB + BRIDGE.back]));
          if (!deck.every(([x, , z]) => structClear([x, Y - 0.1, z]) && structClear([x, Y + BRIDGE.depth, z]))) continue;
          let col = null;
          for (const xL of [x1 + BRIDGE.column, x0 - BRIDGE.column]) {
            const [x, , z] = frame.toWorld([xL, 0, zB + BRIDGE.back]);
            if (!freeAt(x, z)) continue;
            let ok = true;
            for (let y = 0.3; y < Y && ok; y += 0.25) ok = structClear([x, y, z]);
            if (ok) {
              col = { xL, foot: [x, z] };
              break;
            }
          }
          if (!col) {
            o.debug?.('colonne de passerelle');
            continue;
          }
          const spots = xs.map((x) => {
            const [wx, , wz] = frame.toWorld([x, 0, zB]);
            return [wx, wz];
          });
          const fwd = frame.dirToWorld([0, 0, -0.3]); // vers la cible
          const back = frame.dirToWorld([0, 0, BRIDGE.back]); // la tige pend derrière la rotule
          const fixed = [
            ...deck.map(([x, , z]) => [x, z, Y + BRIDGE.depth, 0.3, Y - 0.12]),
            [...col.foot, Y + BRIDGE.depth, BRIDGE.columnR + 0.12],
          ];
          const stations = [];
          const pivots = [];
          for (const [i, target] of row.stations.entries()) {
            let st = null;
            const [sx, sz] = spots[i];
            // La longueur de tige la plus proche de la vague qui convient (au pas de 5 cm : le profil reste continu).
            const drops = Array.from({ length: Math.round((BRIDGE.drop[1] - BRIDGE.drop[0]) / 0.05) + 1 }, (_, u) => BRIDGE.drop[0] + u * 0.05);
            drops.sort((a2, b2) => Math.abs(a2 - want[i]) - Math.abs(b2 - want[i]));
            for (const d of drops) {
              const pivot = [sx, Y - 0.12 - d, sz];
              if (!structClear(pivot)) continue;
              // Les autres tubes : leur tige, leur rotule et leur fût (vers la cible) ; la sienne aussi.
              obstacles.more = fixed.concat(spots.flatMap(([x, z], j) => {
                  const py = j === i ? pivot[1] : Y - 0.12 - want[j];
                  if (j === i) return [[x + back[0], z + back[2], Y, 0.06, py]];
                  return [
                    [x + back[0], z + back[2], Y, 0.1, py - 0.15],
                    [x, z, py + 0.15, 0.12, py - 0.15],
                    [x + fwd[0], z + fwd[2], py + 0.25, 0.12, py - 0.25],
                  ];
                }));
              st = passStation(pivot, receiver, target, oo, obstacles, null, true);
              // Le fût vise la cible, jamais à la verticale (sa tige descend derrière lui, voir BRIDGE.back).
              if (st && st.dir[1] > 0.94) st = null;
              if (st) st.pivot = pivot;
              if (st) st = steeperStation(pivot, receiver, target, oo, obstacles, st);
              if (st) break;
            }
            if (!st) {
              o.debug?.(`passerelle : tube ${i}`);
              break;
            }
            stations.push(st);
            pivots.push(st.pivot);
          }
          obstacles.more = null;
          if (stations.length === n) return { kind: 'bridge', zL: zB, zs: xs.map(() => zB), spots, stations, Y, x0, x1, col };
        }
      return null;
    };
    // Tourelles à barillet (voir REVOLVER) : les cibles groupées par voisines, une tourelle par
    // groupe, plantée devant lui ; elle pivote et vise chaque note de son groupe tour à tour.
    // Temps qu'il faut à une tourelle pour passer d'une visée à l'autre (rien pour la même cible).
    const turnTime = (a2, b2) => REVOLVER.gap * Math.min(1, Math.acos(clamp(dot(a2.dir, b2.dir), -1, 1)) / REVOLVER.swing);
    const searchRevolver = () => {
      for (const per of REVOLVER.per) {
        const found2 = searchTurrets(per);
        if (found2) return found2;
      }
      return null;
    };
    const searchTurrets = (per) => {
      const xs = row.stations.map((st) => st.hit[0]);
      const groups = [];
      const count = Math.ceil(n / per);
      for (let g = 0; g < count; g++) groups.push(xs.map((_, i) => i).filter((i) => Math.floor((i * count) / n) === g));
      const turrets = [];
      const stations = [];
      for (const [g, members] of groups.entries()) {
        const xc = (xs[members[0]] + xs[members[members.length - 1]]) / 2;
        let ok = null;
        for (let zL = o.maxRange; zL >= o.minRange && !ok; zL -= 0.25)
          for (const dx of [0, 0.4, -0.4, 0.8, -0.8]) {
            const [fx, , fz] = frame.toWorld([xc + dx, 0, zL + (g % 2) * 0.35]);
            if (![[0, 0], [0.16, 0], [-0.16, 0], [0, 0.16], [0, -0.16]].every(([a2, b2]) => freeAt(fx + a2, fz + b2))) continue;
            if (turrets.some((t) => Math.hypot(t.foot[0] - fx, t.foot[1] - fz) < REVOLVER.apart)) continue;
            // Ni sous les lobs des tourelles déjà posées (fût couché compris).
            const under = (top) =>
              turrets.some((t) => t.sts.some((st) => {
                for (let u = 0; u < st.flightIn; u += 0.02) {
                  const q = ballistic(st.mouth, st.v0, u);
                  if (q[1] < top + 0.12 && Math.hypot(q[0] - fx, q[2] - fz) < REVOLVER.clear) return true;
                }
                return false;
              }));
            obstacles.more = turrets.map((t) => [...t.foot, t.pivot[1] + REVOLVER.barrel, REVOLVER.clear]);
            for (const h of REVOLVER.heights) {
              if (under(h + REVOLVER.barrel)) continue;
              const pivot = [fx, h, fz];
              // D'abord un tir possible vers chaque cible du groupe, puis seulement le cornet plus
              // raide (une centaine de lobs essayés par cible) : un groupe qui échoue en route ne le paie pas.
              const sts = [];
              for (const i of members) {
                const st = passStation(pivot, receiver, row.stations[i], or, obstacles, null, true);
                // Le fût ne plonge pas vers son pied.
                if (!st || st.dir[1] < -0.3) break;
                st.pivot = pivot;
                sts.push(st);
              }
              if (sts.length === members.length)
                for (const [j, i] of members.entries()) {
                  sts[j] = steeperStation(pivot, receiver, row.stations[i], or, obstacles, sts[j]);
                  if (!sts[j]) {
                    sts.length = j;
                    break;
                  }
                }
              if (sts.length === members.length) {
                ok = { foot: [fx, fz], pivot, members, sts };
                break;
              }
            }
            if (ok) break;
          }
        obstacles.more = null;
        if (!ok) {
          o.debug?.(`barillet : groupe ${g}`);
          return null;
        }
        turrets.push(ok);
        ok.members.forEach((i, j) => (stations[i] = ok.sts[j]));
        // Une tourelle ne tire qu'une note à la fois : pas pour un groupe qui joue des accords (quelques
        // doubles cordes, au plus `MISS` de ses notes, partent sans bille).
        // (Deux notes de suite sur la même cible : la tourelle n'a pas à se retourner.)
        const exits = row.shots
          .filter((s2) => ok.members.includes(s2.index))
          .map((s2) => ({ t: s2.time - stations[s2.index].before, i: s2.index }))
          .sort((a2, b2) => a2.t - b2.t);
        const clash = exits.filter((e, u) => u && e.t - exits[u - 1].t < turnTime(stations[exits[u - 1].i], stations[e.i])).length;
        if (clash > MISS * exits.length) {
          o.debug?.(`barillet : ${clash} notes trop serrées sur ${exits.length}`);
          return null;
        }
      }
      return { kind: 'revolver', zL: Math.max(...turrets.map((t) => frame.toLocal([t.foot[0], 0, t.foot[1]])[2])), stations, turrets, spots: stations.map((st) => [st.pivot[0], st.pivot[2]]) };
    };
    // Les tirs d'une tourelle : toutes les frappes de son groupe, dans l'ordre ; une frappe qui
    // suit la précédente de trop près pour que la tourelle se retourne, ou dont la bille
    // frôlerait une autre, n'est pas tirée.
    const buildTurrets = (launchers) => {
      for (const t of found.turrets) {
        // (Dans l'ordre des départs, qui n'est pas toujours celui des frappes : les vols n'ont pas tous la même durée.)
        const exitOf = (s2) => s2.time - found.stations[s2.index].before;
        const own = row.shots.filter((s2) => t.members.includes(s2.index)).sort((a2, b2) => exitOf(a2) - exitOf(b2));
        const shots = [];
        for (const s2 of own) {
          const st = found.stations[s2.index];
          const shot = { time: s2.time, track: s2.track, velocity: s2.velocity, station: st, index: s2.index, hold: s2.hold ?? 0, hops: s2.hops };
          const last = shots[shots.length - 1];
          if (last && shot.time - st.before - (last.time - last.station.before) < turnTime(last.station, st)) {
            dropped++;
            continue;
          }
          const prev = [...shots].reverse().find((x) => x.index === shot.index);
          if (prev && !makeRoom(st, prev, shot, o)) continue;
          if (!clearOfOthers(shot)) {
            dropped++;
            continue;
          }
          shots.push(shot);
          const b = Math.floor(shot.time);
          (flying.get(b) ?? flying.set(b, []).get(b)).push(shot);
        }
        shots.sort((a2, b2) => a2.time - b2.time);
        for (const i of t.members) {
          const target = row.stations[i];
          for (const shot of shots.filter((x) => x.index === i)) {
            const h = target.shots.find((x) => x.time === shot.time);
            if (h && h.hold !== undefined) Object.assign(h, { hold: shot.hold, by: shot.station });
          }
          for (const h of target.shots) h.pass = true;
        }
        const stations = [];
        for (const i of t.members) stations[i] = found.stations[i];
        launchers.push(cannons.length);
        cannons.push({
          sender: null,
          receiver: k,
          field: true,
          revolver: true,
          pivot: t.pivot,
          mount: cannons.length,
          baseY: 0,
          restDir: t.sts[Math.floor(t.sts.length / 2)].dir,
          barrel: REVOLVER.barrel,
          ballRadius: row.ballRadius,
          track: recv.mainTrack ?? recv.tracks?.[0] ?? 0,
          stations,
          // Visée calée dès que la bille paraît dans le fût.
          launches: shots.map((x) => ({ time: x.time - x.station.before, dir: x.station.dir, velocity: x.velocity })).sort((a2, b2) => a2.time - b2.time),
          shots,
          before: Math.max(...t.sts.map((x) => x.before)),
          after: Math.max(...t.sts.map((x) => x.after)) + Math.max(0, ...shots.map((x) => x.hold)),
          maxBalls: Math.max(1, maxConcurrent(shots)),
        });
        tubes.push([...t.foot, t.pivot[1] + REVOLVER.barrel, REVOLVER.clear]);
        for (const st of t.sts) for (let u = 0; u < st.flightIn; u += 0.02) lobs.push(ballistic(st.mouth, st.v0, u));
      }
    };
    const revolverLayout = () => {
      const feet = found.turrets.map((t) => t.foot);
      const loc = feet.map(([x, z]) => frame.toLocal([x, 0, z]));
      const [lx0, lx1] = [Math.min(...loc.map((q) => q[0])), Math.max(...loc.map((q) => q[0]))];
      const [lz0, lz1] = [Math.min(...loc.map((q) => q[2])), Math.max(...loc.map((q) => q[2]))];
      const [cx, , cz] = frame.toWorld([(lx0 + lx1) / 2, 0, (lz0 + lz1) / 2]);
      const manifold = loc.map((q) => {
        const [mx, , mz] = frame.toWorld([q[0], 0, q[2] + REVOLVER.base + 0.08]);
        return [mx, mz];
      });
      return {
        center: [cx, cz],
        halfW: (lx1 - lx0) / 2 + REVOLVER.base + 0.1,
        halfD: (lz1 - lz0) / 2 + REVOLVER.base + 0.1,
        manifold,
        turrets: found.turrets.map((t, j) => ({ foot: t.foot, pivot: t.pivot, launcher: launchers0[j] })),
        blocks: [
          ...feet.map((f) => ({ center: f, yaw, halfW: REVOLVER.base + 0.08, halfD: REVOLVER.base + 0.08 })),
          ...manifold.slice(1).map((b, i) => {
            const a = manifold[i];
            return { center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], yaw: Math.atan2(-(b[1] - a[1]), b[0] - a[0]), halfW: Math.hypot(b[0] - a[0], b[1] - a[1]) / 2 + 0.05, halfD: 0.08 };
          }),
        ],
      };
    };
    // Tremplins (voir rampGeometry.js) : un ascenseur, un rail de distribution derrière la
    // rangée, et pour chaque cible une piste qui plonge puis remonte en tremplin vers elle.
    const orp = { ...o, barrel: RAMP.barrel, hide: RAMP.barrel / 2 };
    const W = ([x, y, z]) => {
      const w = frame.toWorld([x, 0, z]);
      w[1] = y;
      return w;
    };
    const dirLocal = (v) => {
      const a = frame.toLocal([0, 0, 0]);
      const b = frame.toLocal(v);
      return [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    };
    // Écart minimal entre deux billes entrant dans l'ascenseur (même vitesse sur le chemin commun).
    const rampGap = (2 * row.ballRadius * o.clearance * 1.3) / RAMP.vTop;
    const searchRamp = () => {
      const xs = row.stations.map((st) => st.hit[0]);
      const r = row.ballRadius;
      const wave = xs.map((_, i) => 0.5 + 0.5 * Math.sin((4.1 * i) / Math.max(1, n - 1) + 1.7 * k));
      const want = wave.map((w) => RAMP.lip[0] + (RAMP.lip[1] - RAMP.lip[0]) * w);
      // Lèvre de la cible i à (y, z) : station, site et recul minimal du rail ; null si impossible.
      // Mémorisée : les écarts d'une ligne recouvrent ceux de la suivante.
      const memo = new Map();
      const Hmax = Math.max(...RAMP.heights);
      // `full` : avec le cornet plus raide (coûteux : seulement une fois la ligne trouvée).
      const lipAt = (i, y, z, full) => {
        const key = `${i} ${Math.round(y * 100)} ${Math.round(z * 100)} ${full}`;
        if (memo.has(key)) return memo.get(key);
        let res = null;
        const pivot = W([xs[i], y, z]);
        const raw = full ? lipAt(i, y, z, false) : null;
        if (full ? raw : structClear(pivot)) {
          let st = full ? raw.st : passStation(pivot, receiver, row.stations[i], orp, obstacles, null, true);
          if (st) st.pivot = pivot;
          if (st && full) st = steeperStation(pivot, receiver, row.stations[i], orp, obstacles, st);
          if (st) {
            const dL = dirLocal(st.dir);
            const theta = Math.atan2(dL[1], -dL[2]);
            // Vers la cible, pas de biais, pas à la verticale.
            if (theta >= -0.3 && theta <= 1.45 && Math.abs(dL[0]) <= 0.1) res = { st, y, z, theta };
          }
        }
        memo.set(key, res);
        return res;
      };
      const ys = [];
      for (let y = RAMP.lip[0] - 0.3; y <= Hmax - 1.2; y += 0.05) ys.push(y);
      let order = xs.map((_, i) => i);
      for (let zL = o.maxRange; zL >= o.minRange; zL -= 0.25) {
        // Lèvres : à l'aplomb de chaque cible, à la hauteur de la vague qui convient, un peu en
        // avant ou en arrière de la ligne s'il le faut (la ligne ondule aussi en plan). La lèvre
        // qui a manqué à la ligne précédente est cherchée la première.
        const lips = [];
        const seek = (i, full) => {
          const byY = [...ys].sort((a2, b2) => Math.abs(a2 - want[i]) - Math.abs(b2 - want[i]));
          for (const dz of RAMP.stagger) for (const y of byY) if ((lips[i] = lipAt(i, y, zL + dz, full))) return true;
          return false;
        };
        for (const i of order)
          if (!seek(i, false)) {
            o.debug?.(`tremplin : lèvre ${i}`);
            order = [i, ...order.filter((j) => j !== i)];
            break;
          }
        if (lips.filter(Boolean).length < n) continue;
        // Rail, pieds et quille, pour cette ligne de lèvres.
        const layout = (lips) => {
          for (const H of RAMP.heights) {
            // Le rail assez haut au-dessus de chaque lèvre pour sa descente.
            let tall = true;
            for (const [i, l] of lips.entries()) {
              const geo = l.y <= H - 1.2 && rampBranch({ x: xs[i], s: 1, rho: 0, H, pivot: [l.y, l.z], theta: l.theta });
              if (!geo) tall = false;
              else l.zBase = geo.zNeed;
            }
            if (!tall) {
              o.debug?.('tremplin : rail trop bas');
              continue;
            }
            for (const [s, back] of [[1, 0.05], [-1, 0.05], [1, 0.45], [-1, 0.45], [1, 0.85], [-1, 0.85]]) {
              const ord = xs.map((_, i) => i).sort((a2, b2) => s * (xs[a2] - xs[b2]));
              // Virage à plat : moins large que l'écart à la cible d'amont.
              const rho = [];
              ord.forEach((i, j) => (rho[i] = j ? Math.min(RAMP.turn, 0.85 * Math.abs(xs[i] - xs[ord[j - 1]])) : RAMP.turn));
              if (Math.min(...rho) < 0.07) continue;
              // Le rail au plus près des pistes, ou un peu plus en arrière (paliers plus longs) pour trouver ses pieds.
              const zTop = Math.max(...lips.map((l, i) => l.zBase + rho[i])) + back;
              const first = ord[0];
              const last = ord[n - 1];
              // Pieds au plancher : l'ascenseur (au besoin un peu plus loin du premier aiguillage) et
              // le poteau du bout du rail.
              const floorAt = (x, z) => {
                const w = W([x, 0, z]);
                return freeAt(w[0], w[2]);
              };
              const xLift = [0, 0.35, 0.7, 1.05, 1.4, 1.75].map((d) => xs[first] - s * (rho[first] + RAMP.rhoLift + 0.04 + d)).find((x) => floorAt(x, zTop) && floorAt(x, zTop + 0.2));
              const xEnd = [0.22, 0.5, 0.8, 1.1, 1.4].map((d) => xs[last] + s * d).find((x) => floorAt(x + s * 0.1, zTop + 0.2));
              if (xLift === undefined || xEnd === undefined) {
                o.debug?.('tremplin : pieds');
                continue;
              }
              const lift = rampLift(xLift, zTop, H, s);
              const branches = [];
              for (const [i, l] of lips.entries()) branches[i] = rampBranch({ x: xs[i], s, rho: rho[i], zTop, H, pivot: [l.y, l.z], theta: l.theta });
              if (branches.some((b2) => !b2)) continue;
              // Quille : sous les points bas des tremplins, lissée ; jambes de force jusqu'à elle.
              const byX = xs.map((_, i) => i).sort((a2, b2) => xs[a2] - xs[b2]);
              const low = byX.map((i) => branches[i].bottom);
              const ky = low.map((_, j) => Math.min(...low.slice(Math.max(0, j - 2), j + 3).map((b2) => b2[1])) - 0.2);
              const kys = ky.map((_, j) => {
                const w2 = ky.slice(Math.max(0, j - 2), j + 3);
                return Math.min(ky[j], w2.reduce((a2, b2) => a2 + b2, 0) / w2.length);
              });
              const keel = low.map((b2, j) => [b2[0], kys[j], b2[2]]);
              keel.unshift([keel[0][0] - 0.15, keel[0][1], keel[0][2]]);
              keel.push([keel[keel.length - 1][0] + 0.15, keel[keel.length - 1][1], keel[keel.length - 1][2]]);
              const posts = [];
              for (const j0 of [0, keel.length - 1, Math.floor(keel.length / 2)]) {
                for (let d = 0; d < 6; d++) {
                  const j = j0 === 0 ? j0 + d : j0 === keel.length - 1 ? j0 - d : j0 + (d % 2 ? -1 : 1) * Math.ceil(d / 2);
                  const q = keel[Math.max(0, Math.min(keel.length - 1, j))];
                  const [fx, , fz] = W([q[0], 0, q[2]]);
                  if (!freeAt(fx, fz)) continue;
                  let ok = true;
                  for (let y = 0.3; y < q[1] && ok; y += 0.25) ok = structClear([fx, y, fz]);
                  if (ok) {
                    posts.push(q);
                    break;
                  }
                }
              }
              if (posts.length < 2 || keel.some((q) => q[1] < 0.35)) {
                o.debug?.('tremplin : quille');
                continue;
              }
              // Chemins de la bille (scène) : ascenseur, rail jusqu'à l'aiguillage, piste, lèvre.
              const liftW = lift.map(W);
              const main = [lift[lift.length - 1], [xEnd, H, zTop]];
              const stations = [];
              const paths = [];
              for (const [i, l] of lips.entries()) {
                const b2 = branches[i];
                const local = [...lift, ...b2.pts];
                const pts = local.map(W);
                pts[pts.length - 1] = l.st.pivot;
                pts.push(l.st.mouth);
                const v0 = Math.hypot(...l.st.v0);
                // Vitesse : celle du rail jusqu'au haut de la descente, puis la chute (sans dépasser la vitesse de tir) ; la molette fait le reste.
                const drop = pts.findIndex((p, m) => m >= lift.length && p[1] < H - 1e-6);
              const speeds = pts.map((p, m) => (m === pts.length - 1 ? v0 : m < drop ? RAMP.vTop : Math.min(0.95 * v0, Math.sqrt(RAMP.vTop * RAMP.vTop + 2 * GRAVITY * Math.max(0, H - p[1])))));
                let L = 0;
                for (let m = 1; m < pts.length; m++) L += Math.hypot(...sub(pts[m], pts[m - 1]));
                const st = restation(l.st, pts, speeds, L - 0.25);
                st.minGap = rampGap;
                stations[i] = st;
                paths.push(pts.slice(lift.length - 1));
              }
              if (!paths.every((pts) => resample(pts, 0.15).every((q) => structClear(q))) || !resample(liftW, 0.15).every((q) => structClear(q))) {
                o.debug?.('tremplin : encombrement');
                continue;
              }
              // Rail commun : au plus `MISS` des notes trop serrées pour y passer.
              const entries = row.shots.map((s2) => s2.time - stations[s2.index].before).sort((a2, b2) => a2 - b2);
              const clash = entries.filter((e, u) => u && e - entries[u - 1] < rampGap).length;
              if (clash > MISS * entries.length) {
                o.debug?.(`tremplin : ${clash} notes trop serrées sur ${entries.length}`);
                continue;
              }
              return { kind: 'ramp', zL, stations, spots: stations.map((st) => [st.pivot[0], st.pivot[2]]), zs: lips.map((l) => l.z), shape: { s, H, zTop, xLift, xEnd, lift, main, branches, keel, posts, rho, r } };
            }
          }
          return null;
        };
        // D'abord avec les tirs bruts (le cornet plus raide est coûteux) ; si la ligne tient,
        // chaque lèvre prend son cornet plus raide et l'on refait le tracé.
        if (!layout(lips.map((l) => ({ ...l })))) continue;
        let steep = true;
        for (const i of order) {
          const l = lips[i];
          if ((lips[i] = lipAt(i, l.y, l.z, true)) || seek(i, true)) continue;
          o.debug?.(`tremplin : cornet ${i}`);
          steep = false;
          break;
        }
        const done = steep && layout(lips.map((l) => ({ ...l })));
        if (done) return done;
      }
      return null;
    };
    // Station refaite avec le trajet complet de la bille (ascenseur, rail, piste, lèvre).
    const restation = (st, feed, speeds, hide) => {
      const strike = {};
      for (const key of ['hit', 'normal', 'vIn', 'v0', 'mouth', 'vOut', 'catch', 'vCatch', 'flightIn', 'flightOut', 'out0', 'spring', 'slip']) if (st[key] !== undefined) strike[key] = st[key];
      const ns = buildStation(strike, { ballRadius: st.ballRadius, feed, drain: st.drain.points, hide, hideOut: st.hideOut, feedSpeeds: speeds });
      for (const key of ['cup', 'cupTravel', 'dir', 'pivot', 'horn', 'hornOk']) if (st[key] !== undefined) ns[key] = st[key];
      return ns;
    };
    // Les billes du tremplin : toutes les frappes de la rangée, dans l'ordre d'entrée dans
    // l'ascenseur ; une bille qui suivrait la précédente de trop près sur le rail commun, ou en
    // frôlerait une autre, n'est pas tirée. Un canon par cible (sa lèvre).
    const buildRamp = (launchers) => {
      const all2 = row.shots
        .map((s2) => ({ time: s2.time, track: s2.track, velocity: s2.velocity, station: found.stations[s2.index], index: s2.index, hold: s2.hold ?? 0, hops: s2.hops }))
        .sort((a2, b2) => a2.time - a2.station.before - (b2.time - b2.station.before));
      const kept = [];
      const lastOf = [];
      for (const shot of all2) {
        const st = shot.station;
        const e = shot.time - st.before;
        const prevE = kept.length ? kept[kept.length - 1].time - kept[kept.length - 1].station.before : -Infinity;
        if (e - prevE < rampGap) {
          dropped++;
          continue;
        }
        const prev = lastOf[shot.index];
        if (prev) {
          if (!makeRoom(st, prev, shot, o)) {
            dropped++;
            continue;
          }
        }
        if (!kept.slice(-3).every((x) => x.index === shot.index || shotsApart(x, shot, o)) || !clearOfOthers(shot)) {
          dropped++;
          continue;
        }
        kept.push(shot);
        lastOf[shot.index] = shot;
        const b = Math.floor(shot.time);
        (flying.get(b) ?? flying.set(b, []).get(b)).push(shot);
      }
      for (const [i, st] of found.stations.entries()) {
        const target = row.stations[i];
        const shots = kept.filter((x) => x.index === i).sort((a2, b2) => a2.time - b2.time);
        for (const shot of shots) {
          const h = target.shots.find((x) => x.time === shot.time);
          if (h && h.hold !== undefined) Object.assign(h, { hold: shot.hold, by: shot.station });
        }
        for (const h of target.shots) h.pass = true;
        const stations = [];
        stations[i] = st;
        launchers.push(cannons.length);
        cannons.push({
          sender: null,
          receiver: k,
          field: true,
          ramp: true,
          pivot: st.pivot,
          mount: cannons.length,
          baseY: 0,
          restDir: st.dir,
          barrel: RAMP.barrel,
          ballRadius: row.ballRadius,
          track: recv.mainTrack ?? recv.tracks?.[0] ?? 0,
          stations,
          launches: shots.map((x) => ({ time: x.time - st.flightIn, dir: st.dir, velocity: x.velocity })),
          shots,
          before: st.before,
          after: st.after + Math.max(0, ...shots.map((x) => x.hold)),
          maxBalls: Math.max(1, maxConcurrent(shots)),
        });
        for (let u = 0; u < st.flightIn; u += 0.02) lobs.push(ballistic(st.mouth, st.v0, u));
      }
    };
    // Pièces du tremplin (scène), pour la vue, les contrôles et les batteries suivantes.
    const rampLayout = (launchers) => {
      const { s, H, zTop, xLift, xEnd, lift, branches, keel, posts, r } = found.shape;
      const xs = row.stations.map((st) => st.hit[0]);
      const ballPaths = found.stations.map((st) => st.feed.points);
      const index = pathIndex(ballPaths.map((p) => resample(p, 0.03)));
      const mainPts = resample([lift[lift.length - 1], [xEnd, H, zTop]].map(W), 0.02);
      const rails = [rampRails(mainPts, r)];
      // Pistes : de l'aiguillage (fin du rail commun) à la bouche.
      for (const st of found.stations) rails.push(rampRails(resample(st.feed.points.slice(lift.length), 0.02), r));
      const wires = cutRails(rails.flat(), index, r);
      const lowW = found.stations.map((st, i) => W(branches[i].bottom));
      const solids = [];
      for (const pts of [...ballPaths.map((p) => p.slice(0, -1)), keel.map(W)]) for (const q of resample(pts, 0.3)) solids.push([...q, 0.15]);
      for (const q of posts) for (let y = 0.3; y < q[1]; y += 0.4) solids.push([...W([q[0], y, q[2]]), 0.08]);
      for (let y = 0.3; y < H; y += 0.4) solids.push([...W([xEnd + s * 0.1, y, zTop + 0.2]), 0.08], [...W([xLift, y, zTop + 0.1]), 0.15]);
      // Emprise : de la ligne des lèvres (et de leurs bouches) au rail, d'un bout à l'autre.
      const lx = [xLift, xEnd, ...xs];
      const [lx0, lx1] = [Math.min(...lx) - 0.2, Math.max(...lx) + 0.2];
      const lz = [zTop + 0.35, ...found.stations.map((st) => frame.toLocal(st.mouth)[2] - 0.1), ...keel.map((q) => q[2])];
      const [lz0, lz1] = [Math.min(...lz), Math.max(...lz)];
      const [cx, , cz] = frame.toWorld([(lx0 + lx1) / 2, 0, (lz0 + lz1) / 2]);
      const box = { center: [cx, cz], yaw, halfW: (lx1 - lx0) / 2, halfD: (lz1 - lz0) / 2, top: H + 0.3 };
      boxes.push(box);
      const liftFoot = W([xLift, 0, zTop]);
      const mastFoot = W([xLift, 0, zTop + 0.2]);
      const endFoot = W([xEnd + s * 0.1, 0, zTop + 0.2]);
      const feet = [[liftFoot[0], liftFoot[2]], [mastFoot[0], mastFoot[2]], [endFoot[0], endFoot[2]], ...posts.map((q) => {
        const w = W([q[0], 0, q[2]]);
        return [w[0], w[2]];
      })];
      return {
        center: [cx, cz],
        halfW: box.halfW,
        halfD: box.halfD,
        manifold: [feet[0]],
        blocks: feet.map((f) => ({ center: f, yaw, halfW: 0.2, halfD: 0.2 })),
        ramp: {
          H,
          side: s,
          ballRadius: r,
          box,
          lift: lift.map(W),
          main: [W(lift[lift.length - 1]), W([xEnd, H, zTop])],
          // Mât de l'ascenseur et poteau du bout, poutre de l'un à l'autre derrière le rail, bras
          // jusqu'au fil arrière du rail ; colliers du mât au tube de verre.
          mast: [mastFoot, W([xLift, H + 0.12, zTop + 0.2])],
          endPost: [endFoot, W([xEnd + s * 0.1, H + 0.12, zTop + 0.2])],
          beam: [W([xLift, H + 0.12, zTop + 0.2]), W([xEnd + s * 0.1, H + 0.12, zTop + 0.2])],
          arms: (() => {
            const [wa, wb] = rails[0];
            const back = frame.toLocal(wa[0])[2] > frame.toLocal(wb[0])[2] ? wa : wb;
            const out = [];
            for (let m = 5; m < back.length - 2; m += 22) {
              const q = frame.toLocal(back[m]);
              out.push([back[m], W([q[0], H + 0.12, zTop + 0.2])]);
            }
            return out;
          })(),
          clamps: (() => {
            const out = [];
            for (let y = 0.7; y < H - 0.5; y += 0.9) out.push([W([xLift, y, zTop + 0.2]), W([xLift, y, zTop + r + 0.02])]);
            return out;
          })(),
          feet,
          wires,
          keel: keel.map(W),
          posts: posts.map(W),
          struts: lowW.map((b2, i) => {
            const j = keel.findIndex((q) => Math.abs(q[0] - branches[i].bottom[0]) < 1e-9);
            return [b2, keel.map(W)[j]];
          }),
          branches: found.stations.map((st, i) => {
            const sw = W([branches[i].xsw, H, zTop]);
            // Molette pinceuse : au-dessus de la bille sur la lèvre, axe en travers de la piste ;
            // sa fourche descend de part et d'autre jusque sous la piste.
            const d = st.dir;
            const lat = unit(cross3(d, [0, 1, 0]));
            const up = unit(cross3(lat, d));
            const at = add(st.pivot, d, RAMP.barrel * 0.45);
            const wheel = add(at, up, r + RAMP.wheel + 0.003);
            const fork = [1, -1].map((side) => [add(wheel, lat, side * 0.062), add(add(at, up, -(r + 0.04)), lat, side * 0.062)]);
            return {
              launcher: launchers[i],
              switch: sw,
              along: frame.dirToWorld([s, 0, 0]),
              front: frame.dirToWorld([0, 0, -1]),
              lip: st.pivot,
              mouth: st.mouth,
              dir: d,
              rho: found.shape.rho[i],
              wheel,
              axis: lat,
              fork,
              // Secondes avant la frappe où la bille passe l'aiguillage.
              arrive: st.feed.timeTo[lift.length] + st.flightIn,
            };
          }),
        },
        solids,
      };
    };
    // Relais en vol (voir relay.js) : par groupe de cibles voisines, une tourelle au sol tire
    // chaque bille presque à la verticale vers une palette du lustre suspendu au-dessus d'elle ;
    // la palette la renvoie vers sa cible. Le lustre pend au bras d'une potence plantée derrière.
    const orl = { ...o, barrel: 0, hide: 0 };
    // Station complète : la montée (fût → palette) puis le lob de la palette à la cible.
    const relayStation = (st, kick, pivot) => {
      const strike = {};
      for (const key of ['hit', 'normal', 'vIn', 'v0', 'mouth', 'vOut', 'catch', 'vCatch', 'flightIn', 'flightOut', 'out0', 'spring', 'slip']) if (st[key] !== undefined) strike[key] = st[key];
      strike.kick = { from: kick.from, v: kick.v, T: kick.T, at: kick.at, normal: kick.normal };
      const ns = buildStation(strike, { ballRadius: st.ballRadius, feed: [pivot, kick.from], drain: st.drain.points, hide: REVOLVER.barrel / 2, hideOut: st.hideOut });
      for (const key of ['cup', 'cupTravel', 'horn', 'hornOk']) if (st[key] !== undefined) ns[key] = st[key];
      ns.dir = kick.dir;
      ns.pivot = pivot;
      ns.paddle = paddlePlate(kick.at, kick.normal, st.ballRadius);
      return ns;
    };
    // Points de la montée et du début du lob d'une station de relais.
    const relayPath = (st) => {
      const pts = [];
      for (let u = 0; u <= st.kick.T; u += 0.01) pts.push(ballistic(st.kick.from, st.kick.v, u));
      for (let u = 0.01; u < Math.min(st.flightIn, 0.8); u += 0.01) pts.push(ballistic(st.mouth, st.v0, u));
      return pts;
    };
    // Pièces d'un lustre : segments [a, b, rayon] (potence, bras, rayons, tiges) et plaques des palettes.
    const chandelierParts = (c) => {
      // Jambe de force : de la potence au milieu du bras.
      const knee = [c.armTop[0], c.armTop[1] - 0.32, c.armTop[2]];
      const mid = c.armTop.map((v, m) => (v + c.hubTop[m]) / 2);
      const segs = [[c.gallows, c.armTop, 0.065], [c.armTop, c.hubTop, 0.035], [c.hubTop, c.hub, RELAY.hubR], [knee, mid, 0.018]];
      for (const p of c.paddles) segs.push([c.hub, p.spoke, 0.012], [p.spoke, p.plate.hook, 0.008]);
      return { segs, plates: c.paddles.map((p) => p.plate.center) };
    };
    // Vrai si les points `pts` d'une bille de rayon r passent au large des pièces (sauf la plaque `own`).
    const clearOfParts = (pts, parts, r, own = null) => {
      for (const q of pts) {
        for (const [a, b, rr] of parts.segs) if (segDist(q, a, b) < r + rr + RELAY.clear) return false;
        for (const c of parts.plates) if (c !== own && Math.hypot(q[0] - c[0], q[1] - c[1], q[2] - c[2]) < r + RELAY.paddle + RELAY.clear) return false;
      }
      return true;
    };
    const searchRelay = function* () {
      for (const per of RELAY.per) {
        const found2 = yield* searchChandeliers(per);
        if (found2) return found2;
      }
      return null;
    };
    const searchChandeliers = function* (per) {
      const xs = row.stations.map((st) => st.hit[0]);
      const r = row.ballRadius;
      const groups = [];
      const count = Math.ceil(n / per);
      for (let g = 0; g < count; g++) groups.push(xs.map((_, i) => i).filter((i) => Math.floor((i * count) / n) === g));
      const turrets = [];
      const stations = [];
      const allParts = { segs: [], plates: [] };
      for (const [g, members] of groups.entries()) {
        const xc = (xs[members[0]] + xs[members[members.length - 1]]) / 2;
        const m = members.length;
        let ok = null;
        // Le lustre (moyeu en zH, potence derrière lui) ; la tourelle en avant, côté cible : la
        // bille monte en arrière vers sa palette, qui la renvoie franchement vers l'avant.
        for (let zL = o.maxRange; zL >= o.minRange && !ok; zL -= 0.25)
          for (const dx of [0, 0.4, -0.4, 0.8, -0.8]) {
            const zH = zL + (g % 2) * 0.35;
            const xH = xc + dx;
            const [gx, , gz] = W([xH, 0, zH + RELAY.gallows]);
            if (!freeAt(gx, gz)) continue;
            const [hx, , hz] = W([xH, 0, zH]);
            if (turrets.some((t) => Math.hypot(t.chandelier.hub[0] - hx, t.chandelier.hub[2] - hz) < 2.2)) continue;
            for (const Hc of RELAY.hubHeights) {
              yield;
              // La potence et son bras, libres de tout.
              let free = true;
              for (let y = 0.3; y < Hc + 0.2 && free; y += 0.25) free = structClear([gx, y, gz]);
              if (!free || !structClear(W([xH, Hc, zH])) || !structClear(W([xH, Hc + 0.2, zH + RELAY.gallows / 2]))) continue;
              for (const rho of RELAY.rings) {
                // Palettes : en couronne face à la rangée, dans l'ordre des cibles ; leur chute ondule.
                const spots = members.map((i, j) => {
                  const phi = -RELAY.arc / 2 + (RELAY.arc * (j + 0.5)) / m;
                  const d = RELAY.drop[0] + (RELAY.drop[1] - RELAY.drop[0]) * (0.5 + 0.5 * Math.sin(2.3 * j + g + k));
                  return W([xH + rho * Math.sin(phi), Hc - d, zH - rho * Math.cos(phi)]);
                });
                if (!spots.every((sp) => structClear(sp))) continue;
                // D'abord un tir brut depuis chaque palette, puis le cornet plus raide.
                const lobsOf = [];
                for (const [j, i] of members.entries()) {
                  const st = passStation(spots[j], receiver, row.stations[i], orl, obstacles, null, true);
                  if (!st) break;
                  st.pivot = spots[j];
                  lobsOf.push(st);
                }
                if (lobsOf.length < m) continue;
                // Tourelle et dégagements, d'abord avec les lobs bruts (le cornet plus raide est coûteux),
                // puis avec les lobs définitifs.
                const place = (lobs2) => {
                  for (const lead of RELAY.lead) {
                    const [fx, , fz] = W([xH, 0, zH - lead]);
                    if (![[0, 0], [0.16, 0], [-0.16, 0], [0, 0.16], [0, -0.16]].every(([a2, b2]) => freeAt(fx + a2, fz + b2))) continue;
                    for (const th of RELAY.turretHeights) {
                      const pivot = [fx, th, fz];
                      if (!structClear([fx, th + 0.3, fz])) continue;
                      const sts = [];
                      for (const st of lobs2) {
                        const kick = relayKick(pivot, REVOLVER.barrel, st.mouth, st.v0);
                        // La tourelle tire vers le haut.
                        if (!kick || kick.dir[1] < 0.3) break;
                        sts.push(relayStation(st, kick, pivot));
                      }
                      if (sts.length < m) continue;
                      const c = {
                        gallows: [gx, 0.1, gz],
                        armTop: [gx, Hc + 0.2, gz],
                        hubTop: [hx, Hc + 0.2, hz],
                        hub: [hx, Hc, hz],
                        // Tige verticale de l'attache de la palette (derrière sa plaque) au rayon du lustre.
                        paddles: sts.map((st) => ({ spoke: [st.paddle.hook[0], Hc, st.paddle.hook[2]], plate: st.paddle, at: st.kick.at, normal: st.kick.normal })),
                      };
                      const parts = chandelierParts(c);
                      const both = { segs: [...parts.segs, ...allParts.segs], plates: [...parts.plates, ...allParts.plates] };
                      // La montée et le lob de chaque bille au large des pièces (la sienne exceptée),
                      // et les billes des lustres déjà posés au large de celui-ci.
                      if (!sts.every((st) => clearOfParts(relayPath(st), both, r, st.paddle.center))) continue;
                      if (!turrets.every((t) => t.sts.every((st) => clearOfParts(relayPath(st), parts, r)))) continue;
                      return { foot: [fx, fz], pivot, members, sts, chandelier: c, parts };
                    }
                  }
                  return null;
                };
                if (!place(lobsOf)) continue;
                for (const [j, i] of members.entries()) if (!(lobsOf[j] = steeperStation(spots[j], receiver, row.stations[i], orl, obstacles, lobsOf[j]))) break;
                if (!lobsOf.every(Boolean)) continue;
                ok = place(lobsOf);
                if (ok) break;
              }
              if (ok) break;
            }
            if (ok) break;
          }
        if (!ok) {
          o.debug?.(`relais : groupe ${g}`);
          return null;
        }
        turrets.push(ok);
        allParts.segs.push(...ok.parts.segs);
        allParts.plates.push(...ok.parts.plates);
        ok.members.forEach((i, j) => (stations[i] = ok.sts[j]));
        const exits = row.shots
          .filter((s2) => ok.members.includes(s2.index))
          .map((s2) => ({ t: s2.time - stations[s2.index].before, i: s2.index }))
          .sort((a2, b2) => a2.t - b2.t);
        const clash = exits.filter((e, u) => u && e.t - exits[u - 1].t < turnTime(stations[exits[u - 1].i], stations[e.i])).length;
        if (clash > MISS * exits.length) {
          o.debug?.(`relais : ${clash} notes trop serrées sur ${exits.length}`);
          return null;
        }
      }
      return { kind: 'relay', zL: Math.max(...turrets.map((t) => frame.toLocal([t.foot[0], 0, t.foot[1]])[2])), stations, turrets, spots: stations.map((st) => [st.pivot[0], st.pivot[2]]) };
    };
    // Emprise : les tourelles et les potences au sol ; en l'air, les lustres (pour les batteries
    // suivantes, les conduites d'air et la caméra).
    const relayLayout = () => {
      const base = revolverLayout();
      const solids = [];
      const chandeliers = found.turrets.map((t) => {
        const c = t.chandelier;
        for (const [a, b, rr] of t.parts.segs) for (let f = 0; f <= 1; f += 0.1) solids.push([...a.map((v, m) => v + (b[m] - v) * f), rr + 0.1]);
        for (const p of t.parts.plates) solids.push([...p, RELAY.paddle + 0.1]);
        for (const st of t.sts) for (let u = 0; u <= st.kick.T; u += 0.03) solids.push([...ballistic(st.kick.from, st.kick.v, u), st.ballRadius]);
        // Pour les batteries suivantes : le lustre (rayons et palettes) et la potence.
        const lowest = Math.min(...c.paddles.map((p) => p.plate.center[1]));
        const reach = Math.max(...c.paddles.map((p) => Math.hypot(p.plate.center[0] - c.hub[0], p.plate.center[2] - c.hub[2])));
        tubes.push([c.hub[0], c.hub[2], c.hubTop[1] + 0.1, reach + 0.2, lowest - 0.15], [c.gallows[0], c.gallows[2], c.armTop[1] + 0.1, 0.15]);
        for (const st of t.sts) for (let u = 0; u <= st.kick.T; u += 0.02) lobs.push(ballistic(st.kick.from, st.kick.v, u));
        return { ...c, paddles: c.paddles.map((p, j) => ({ ...p, index: t.members[j] })), brace: t.parts.segs[3].slice(0, 2), launcher: base.turrets[found.turrets.indexOf(t)].launcher, top: c.hubTop[1] + 0.1, reach };
      });
      return {
        ...base,
        blocks: [...base.blocks, ...chandeliers.map((c) => ({ center: [c.gallows[0], c.gallows[2]], yaw, halfW: 0.18, halfD: 0.18 }))],
        relay: { chandeliers, ballRadius: row.ballRadius },
        solids,
      };
    };
    let launchers0 = [];
    // Emprise de la passerelle : au sol, la seule colonne ; en l'air, poutre, tiges et colonne,
    // pour les batteries suivantes, les conduites d'air et la caméra.
    const bridgeLayout = (launchers) => {
      const { Y, x0, x1, col, zL: zB } = found;
      const lo = Math.min(x0, col.xL);
      const hi = Math.max(x1, col.xL);
      const [ax, , az] = frame.toWorld([lo, 0, zB + BRIDGE.back]);
      const [bx, , bz] = frame.toWorld([hi, 0, zB + BRIDGE.back]);
      const back = frame.dirToWorld([0, 0, BRIDGE.back]);
      const solids = [];
      for (let x = lo; x <= hi + 1e-9; x += 0.2) {
        const [wx, , wz] = frame.toWorld([x, 0, zB + BRIDGE.back]);
        tubes.push([wx, wz, Y + BRIDGE.depth, 0.3, Y - 0.12]);
        solids.push([wx, Y, wz, 0.3], [wx, Y + BRIDGE.depth, wz, 0.3]);
      }
      tubes.push([...col.foot, Y + BRIDGE.depth, BRIDGE.columnR + 0.12]);
      for (let y = 0.3; y < Y; y += 0.4) solids.push([col.foot[0], y, col.foot[1], BRIDGE.columnR]);
      for (const i of launchers) {
        const c = cannons[i];
        tubes.push([c.pivot[0] + back[0], c.pivot[2] + back[2], Y, 0.12, c.pivot[1] - 0.15], [c.pivot[0], c.pivot[2], c.pivot[1] + 0.15, 0.12, c.pivot[1] - 0.15]);
        for (let y = c.pivot[1]; y < Y; y += 0.3) solids.push([c.pivot[0] + back[0], y, c.pivot[2] + back[2], 0.1]);
        solids.push(c.pivot.map((v, m) => v + c.restDir[m] * c.barrel * 0.6).concat(0.12));
      }
      return {
        center: col.foot,
        halfW: BRIDGE.columnR + 0.15,
        halfD: BRIDGE.columnR + 0.15,
        manifold: [col.foot],
        blocks: [{ center: col.foot, yaw, halfW: BRIDGE.columnR + 0.15, halfD: BRIDGE.columnR + 0.15 }],
        bridge: { y: Y, depth: BRIDGE.depth, ends: [[ax, az], [bx, bz]], column: col.foot },
        solids,
      };
    };
    // Mécanisme : chacun son tour d'une batterie à l'autre, ceux que le morceau n'a pas encore
    // d'abord ; les autres en repli.
    const all = ['ramp', 'bridge', 'relay', 'revolver', 'sheaf'];
    const used = (kind) => batteries.filter((b) => b.kind === kind).length;
    const kinds = all.map((_, j) => all[(batteries.length + j) % all.length]).sort((a, b) => used(a) - used(b));
    // Notes que ce mécanisme laisserait sans bille : elles en toucheraient une autre en vol. L'instrument garde ses
    // propres buses plutôt que d'en perdre.
    const missed = ({ stations }) => {
      const trial = [];
      const last = [];
      let lost = 0;
      for (const s2 of [...row.shots].sort((a, b) => a.time - b.time)) {
        const st = stations[s2.index];
        const shot = { ...s2, station: st, hold: s2.hold ?? 0 };
        const prev = last[s2.index];
        if ((prev && !makeRoom(st, prev, shot, o)) || !clearOfOthers(shot)) {
          lost++;
          if (lost > MISS * row.shots.length) break;
          continue;
        }
        last[s2.index] = shot;
        const b = Math.floor(shot.time);
        const list = flying.get(b) ?? flying.set(b, []).get(b);
        list.push(shot);
        trial.push([list, shot]);
      }
      for (const [list, shot] of trial) list.splice(list.indexOf(shot), 1);
      return lost;
    };
    let found = null;
    // Mécanisme choisi à la main (voir edits.js) : essayé d'abord, les autres en repli.
    const asked = ensemble.edits?.launchers?.[recv.key];
    for (const kind of options.kinds ?? (asked ? [asked, ...kinds.filter((q) => q !== asked)] : kinds)) {
      found = kind === 'relay' ? yield* searchRelay() : { sheaf: searchSheaves, bridge: searchBridge, revolver: searchRevolver, ramp: searchRamp }[kind]();
      if (found && missed(found) <= MISS * row.shots.length) break;
      if (found) o.debug?.(`${kind} : trop de notes sans bille`);
      found = null;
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
    if (found.kind === 'revolver' || found.kind === 'relay') {
      buildTurrets(launchers);
      launchers0 = launchers;
    }
    if (found.kind === 'ramp') buildRamp(launchers);
    for (const [i, st] of found.kind === 'revolver' || found.kind === 'relay' || found.kind === 'ramp' ? [] : found.stations.entries()) {
      const target = row.stations[i];
      const own = row.shots.filter((s) => s.index === i);
      // Mêmes frappes que la buse remplacée, moins celles qui suivent la précédente de trop
      // près pour que deux billes du même tube passent sans se toucher.
      // Coupelles : la bille tenue est éjectée plus tôt s'il le faut pour laisser la place.
      const shots = [];
      for (const s of own) {
        const shot = { time: s.time, track: s.track, velocity: s.velocity, station: st, index: i, hold: s.hold ?? 0, hops: s.hops };
        const prev = shots[shots.length - 1];
        if (prev && !makeRoom(st, prev, shot, o)) continue;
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
        if (h && h.hold !== undefined) Object.assign(h, { hold: shot.hold, by: shot.station });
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
      if (found.kind === 'sheaf') tubes.push([...found.spots[i], st.pivot[1] + oo.barrel]);
      for (let u = 0; u < st.flightIn; u += 0.02) lobs.push(ballistic(st.mouth, st.v0, u));
    }
    row.shots.length = 0;
    remoteRow(row);
    const sheafLayout = () => {
    // Gerbes : pour chaque mât, son pied, la hauteur de son nœud et la tige de chaque tube,
    // du nœud à la rotule (scène). Les tiges des tubes comptent pour les batteries suivantes.
    const plan = found.plan;
    const sheaves = plan.map((sh, m) => {
      const { foot, zc } = found.masts[m];
      const members = sh.members;
      const low = Math.min(...members.map((i) => found.stations[i].pivot[1]));
      const hubY = Math.max(0.45, low - 0.55);
      const starts = sheafStarts(members.map((i) => [found.spots[i][0] - foot[0], found.spots[i][1] - foot[1]]));
      const stems = members.map((i, j) => sheafStem(foot, hubY, found.stations[i].pivot, starts[j]));
      for (const [j, stem] of stems.entries()) for (const q of stem) tubes.push([q[0], q[2], q[1], 0.12]);
      tubes.push([...foot, hubY + SHEAF_HUB.height]);
      return { foot, zc, hubY, launchers: members.map((i) => launchers[i]), stems };
    });
    // Emprise de la batterie : les gerbes, dans le repère de l'instrument ; une platine au pied
    // de chaque mât, et la rampe d'air qui serpente de l'un à l'autre, côté marimba.
    const xs = row.stations.map((st) => st.hit[0]);
    const zMin = Math.min(...found.zs);
    const zMax = Math.max(...found.zs);
    const [cx, , cz] = frame.toWorld([(Math.min(...xs) + Math.max(...xs)) / 2, 0, (zMin + zMax) / 2]);
    const manifold = plan.map((sh, m) => {
      const [mx, , mz] = frame.toWorld([sh.x, 0, found.masts[m].zc + TUBE_MANIFOLD_Z]);
      return [mx, mz];
    });
    const blocks = [
      ...found.spots.map(([x, z]) => ({ center: [x, z], yaw, halfW: o.tubeClear + 0.08, halfD: o.tubeClear + 0.08 })),
      ...sheaves.map((s2) => ({ center: s2.foot, yaw, halfW: SHEAF_HUB.radius + 0.08, halfD: SHEAF_HUB.radius + 0.08 })),
      ...manifold.slice(1).map((b, i) => {
        const a = manifold[i];
        return { center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], yaw: Math.atan2(-(b[1] - a[1]), b[0] - a[0]), halfW: Math.hypot(b[0] - a[0], b[1] - a[1]) / 2 + 0.05, halfD: 0.08 };
      }),
    ];
    return {
      center: [cx, cz],
      halfW: (Math.max(...xs) - Math.min(...xs)) / 2 + o.tubeClear + 0.1,
      halfD: (zMax - zMin) / 2 + o.tubeClear + 0.1,
      manifold,
      sheaves,
      blocks,
    };
    };
    const layout = found.kind === 'sheaf' ? sheafLayout() : found.kind === 'bridge' ? bridgeLayout(launchers) : found.kind === 'ramp' ? rampLayout(launchers) : found.kind === 'relay' ? relayLayout() : revolverLayout();
    batteries.push({
      receiver: k,
      track: recv.mainTrack ?? recv.tracks?.[0] ?? 0,
      launchers,
      kind: found.kind,
      yaw,
      zL: found.zL,
      ...layout,
      launchTimes: launchers.flatMap((i) => cannons[i].launches.map((l) => l.time)).sort((a, b) => a - b),
      // En place dès le début, comme tout l'ensemble (voir sections.js) :
      // un instrument encore sous le sol laisserait ses tuyaux aboutir dans le vide.
      spans: [],
      rise: song.options.rise,
      fall: song.options.fall,
    });
    recv.battery = batteries.length - 1;
  }
  return { options: o, cannons, batteries, dropped };
}

/** Part des notes d'un instrument joué de loin qui peuvent rester sans bille : presque aucune. */
const MISS = 0.002;

/**
 * Tourelle à barillet : cibles par tourelle au plus (essais successifs), hauteurs essayées de la rotule, fût,
 * délai minimal entre deux tirs (la tourelle se retourne : délai entier pour un pivot
 * de `swing` rad ou plus, en proportion en deçà), écart entre deux tourelles et
 * rayon gardé libre autour d'elles pour les lobs, rayon du socle au sol ; `look` : hauteur
 * de la fourche (de la platine tournante à la rotule), axe du barillet sous l'axe de tir,
 * chambres, demi-écart des bras de la fourche.
 */
export const REVOLVER = { per: [10, 7, 5], heights: [1.9, 2.3, 1.6, 2.7], barrel: 0.55, gap: 0.1, swing: 0.3, apart: 1.3, clear: 0.6, base: 0.24, look: { yoke: 0.48, rc: 0.09, chambers: 6, fork: 0.19 } };

/**
 * Passerelle suspendue : hauteurs essayées du bas de la poutre, hauteur de la poutre, longueur
 * des tiges des tubes, débord de la poutre, colonne de service (écart au dernier tube, rayon),
 * recul de la poutre et des tiges derrière les rotules (un bras coudé relie chaque tige à sa rotule).
 */
export const BRIDGE = { heights: [4.6, 5.1, 4.2, 3.9], depth: 0.34, halfD: 0.17, drop: [0.3, 1.5], overhang: 0.35, column: 0.55, columnR: 0.11, back: 0.16 };

/** Nœud d'une gerbe : tambour au sommet du mât, d'où partent les tiges. */
/**
 * Suspentes d'une passerelle : du milieu de chaque membrure haute au gril, aux points libres
 * les plus proches d'un pas régulier ; deux au moins. Elles évitent la colonne de service, le
 * pont des projecteurs (`rigAt(a)` : point [x, z] de son ellipse à l'angle a) et les conduites
 * d'air. Utilisé par la vue (passesView.js).
 * @returns [{ s, center: [x, z], sides: [[x, z], [x, z]] }]
 */
/** Points des lobs des canons (vol de la bouche à la cible), relevés une fois par liste. */
const lobPointCache = new WeakMap();
function lobPointsOf(cannons) {
  let pts = lobPointCache.get(cannons);
  if (pts) return pts;
  pts = [];
  const q = [0, 0, 0];
  for (const c of cannons)
    for (const st of new Set(c.shots.map((s) => s.station)))
      for (let dt = -st.flightIn; dt <= 0; dt += 0.01) if (stationBall(st, dt, q)) pts.push([q[0], q[1], q[2], st.ballRadius]);
  lobPointCache.set(cannons, pts);
  return pts;
}

export function bridgeHangers(b, { rigAt = null, air = null, cannons = null } = {}) {
  const [[ax, az], [bx, bz]] = b.bridge.ends;
  const lobs = cannons ? lobPointsOf(cannons) : [];
  const bottom = b.bridge.y + b.bridge.depth;
  const L = Math.hypot(bx - ax, bz - az);
  const [ux, uz] = [(bx - ax) / L, (bz - az) / L];
  const at = (s, side) => [ax + ux * s - uz * side * BRIDGE.halfD, az + uz * s + ux * side * BRIDGE.halfD];
  const clear = (s) => {
    const [x, z] = at(s, 0);
    const col = b.bridge.column;
    if (Math.hypot(x - col[0], z - col[1]) < 0.4) return false;
    // La suspente (et sa manille) au large des billes qui volent au-dessus de la poutre, avec une marge.
    // Il y en a une au bord de chaque membrure : c'est là qu'on mesure, pas seulement dans l'axe.
    const rods = [[x, z], at(s, -1), at(s, 1)];
    for (const [lx, ly, lz, r] of lobs) if (ly > bottom - r && rods.some(([hx, hz]) => Math.hypot(lx - hx, lz - hz) < r + 0.06)) return false;
    if (rigAt)
      for (let i = 0; i < 180; i++) {
        const [qx, qz] = rigAt((i / 180) * Math.PI * 2);
        if (Math.hypot(qx - x, qz - z) < 0.75) return false;
      }
    for (const c of air?.zones ?? []) {
      const path = c.drop ?? [];
      for (let i = 1; i < path.length; i++) {
        const [a, q] = [path[i - 1], path[i]];
        const dx = q[0] - a[0];
        const dz = q[2] - a[2];
        const l2 = dx * dx + dz * dz;
        const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[2]) * dz) / l2)) : 0;
        if (Math.hypot(a[0] + dx * t - x, a[2] + dz * t - z) < 0.45) return false;
      }
    }
    for (const c of air?.compressors ?? []) for (const q of c.path ?? []) if (Math.hypot(q[0] - x, q[2] - z) < 0.45) return false;
    return true;
  };
  const want = [];
  const count = Math.max(2, Math.round(L / 2.4) + 1);
  for (let i = 0; i < count; i++) want.push(0.15 + ((L - 0.3) * i) / (count - 1));
  const placed = [];
  for (const s0 of want) {
    const s = [0, 0.15, -0.15, 0.3, -0.3, 0.5, -0.5, 0.8, -0.8].map((d) => s0 + d).find((v) => v > 0.05 && v < L - 0.05 && clear(v) && placed.every((p) => Math.abs(p - v) > 0.6));
    if (s !== undefined) placed.push(s);
  }
  return placed.map((s) => ({ s, center: at(s, 0), sides: [at(s, -1), at(s, 1)] }));
}

export const SHEAF_HUB = { radius: 0.17, height: 0.12, stem: 0.03, mast: 0.075, seat: 0.11 };
const SHEAF_SIZES = [4, 3, 5, 4, 5, 3, 4];
const SHEAF_DZ = [0.24, 0.3, 0.2, 0.27, 0.22];

/**
 * Gerbes d'une batterie : les cibles (abscisses `xs`, dans l'ordre) groupées par 3 à 5,
 * tailles tirées d'une suite fixe décalée par `seed`. Pour chacune : ses membres, l'abscisse
 * de son mât (au milieu), l'ondulation de la ligne des mâts (`wave`, m) et le recul de chaque
 * tube par rapport au mât (`dz`) : en quinconce, celui du milieu d'une gerbe impaire droit
 * au-dessus du nœud.
 */
export function sheafPlan(xs, seed = 0) {
  const n = xs.length;
  const out = [];
  let i = 0;
  let k = seed;
  while (i < n) {
    const left = n - i;
    let size = SHEAF_SIZES[k % SHEAF_SIZES.length];
    if (left <= 5) size = left;
    else if (left - size < 3) size = left - 3;
    const members = Array.from({ length: size }, (_, j) => i + j);
    const mid = (size - 1) / 2;
    const dz = members.map((_, j) => (j === mid ? 0 : ((j + (size % 2 ? 0 : k)) % 2 ? 1 : -1) * SHEAF_DZ[(j + k) % SHEAF_DZ.length]));
    const x = (xs[members[0]] + xs[members[size - 1]]) / 2;
    out.push({ members, x, dz, wave: 0.28 * Math.sin(1.9 * out.length + seed * 0.7) });
    i += size;
    k++;
  }
  return out;
}

/**
 * Départs des tiges sur le dessus du nœud (décalages au sol depuis le mât) : une rotule droit
 * au-dessus du mât part du centre ; les autres, régulièrement réparties sur un cercle, dans
 * l'ordre angulaire de leurs rotules (les tiges ne se croisent pas).
 */
export function sheafStarts(offsets) {
  const r = SHEAF_HUB.radius - SHEAF_HUB.stem - 0.035;
  const out = offsets.map(() => [0, 0]);
  const ring = offsets.map((o, j) => ({ j, a: Math.atan2(o[1], o[0]) })).filter(({ j }) => Math.hypot(...offsets[j]) > 0.05);
  ring.sort((u, v) => u.a - v.a);
  const m = ring.length;
  if (!m) return out;
  // Décalage de l'anneau : moyenne circulaire des écarts à la répartition régulière.
  let sx = 0;
  let sy = 0;
  ring.forEach(({ a }, k) => {
    sx += Math.cos(a - (2 * Math.PI * k) / m);
    sy += Math.sin(a - (2 * Math.PI * k) / m);
  });
  const a0 = Math.atan2(sy, sx);
  ring.forEach(({ j }, k) => (out[j] = [r * Math.cos(a0 + (2 * Math.PI * k) / m), r * Math.sin(a0 + (2 * Math.PI * k) / m)]));
  return out;
}

/**
 * Tige d'un tube de gerbe (scène) : sort du dessus du nœud au décalage `start` (voir
 * sheafStarts), monte droit, s'incline vers la rotule et y arrive droite, sous elle.
 */
export function sheafStem(foot, hubY, pivot, start) {
  const P0 = [foot[0] + start[0], hubY + SHEAF_HUB.height, foot[1] + start[1]];
  const P3 = [pivot[0], pivot[1] - 0.07, pivot[2]];
  const rise = P3[1] - P0[1];
  const P1 = [P0[0], P0[1] + rise * 0.4, P0[2]];
  const P2 = [P3[0], P3[1] - rise * 0.45, P3[2]];
  const pts = [];
  const N = 16;
  for (let u = 0; u <= N; u++) {
    const t = u / N;
    const a = (1 - t) ** 3;
    const b = 3 * (1 - t) ** 2 * t;
    const c = 3 * (1 - t) * t * t;
    const d = t ** 3;
    pts.push([0, 1, 2].map((m) => a * P0[m] + b * P1[m] + c * P2[m] + d * P3[m]));
  }
  return pts;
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

/** Vrai si les billes de deux frappes `a` puis `b` (stations quelconques) ne se touchent jamais. */
function shotsApart(a, b, o) {
  const need = (a.station.ballRadius + b.station.ballRadius) * o.clearance;
  const p = [0, 0, 0];
  const q = [0, 0, 0];
  const t0 = Math.max(a.time - a.station.before, b.time - b.station.before);
  const t1 = Math.min(a.time + a.hold + a.station.after, b.time + b.hold + b.station.after);
  for (let t = t0; t < t1; t += 1 / 240) {
    if (!stationBall(a.station, t - a.time, p, a.hold, a.hops) || !stationBall(b.station, t - b.time, q, b.hold, b.hops)) continue;
    if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < need) return false;
  }
  return true;
}

/** Temps le plus court qu'une bille passe sur sa cible ; une corde peut la laisser filer aussitôt. */
const leastHold = (shot, o) => (shot.station.spring ? 0 : o.minHold + lastHop(shot));

/** Vrai si les billes de deux frappes successives `a` puis `b` d'une même station ne se touchent jamais. */
function apart(st, a, b, o) {
  const need = 2 * st.ballRadius * o.clearance;
  const p = [0, 0, 0];
  const q = [0, 0, 0];
  const end = a.time + a.hold + st.after;
  const meets = (t) => {
    if (t >= end || !stationBall(st, t - a.time, p, a.hold, a.hops) || !stationBall(st, t - b.time, q, b.hold, b.hops)) return false;
    return (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2 < need * need;
  };
  // Là où deux billes de cette station se sont touchées la dernière fois : on y regarde d'abord.
  const from = b.time - st.before;
  const last = touched.get(st);
  if (last !== undefined && meets(from + last / 240)) return false;
  for (let k = 0; from + k / 240 < end; k++) if (meets(from + k / 240)) return touched.set(st, k), false;
  return true;
}
const touched = new WeakMap();

/** Écourte la tenue de la bille d'avant jusqu'à ce que la suivante passe sans la toucher ; faux si rien n'y fait. */
function makeRoom(st, prev, shot, o) {
  let ok;
  while (!(ok = apart(st, prev, shot, o)) && prev.hold > leastHold(prev, o)) prev.hold = Math.max(leastHold(prev, o), prev.hold - 0.04);
  return ok;
}
