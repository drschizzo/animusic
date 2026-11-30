// Passes : par moments, la bille d'une note n'est pas crachée par la buse de son
// instrument mais tirée, d'un long lob, par un canon : celui dressé derrière l'instrument
// voisin de devant, s'il y en a un bien placé. Module pur (sans Three.js), en coordonnées
// de la scène.
//
// La cible (tube de cloche, corde) est un cylindre vertical : on choisit le point
// d'impact sur son pourtour pour que le rebond (loi de réflexion) retombe dans le cornet
// habituel de la cible, quel que soit l'angle d'arrivée. Trois inconnues (azimut du
// point d'impact, durée du lob, durée du rebond), trois équations (la parabole remontée
// depuis l'impact passe par la bouche du canon) : résolues par Newton.

import { GRAVITY, buildStation, stationBall, maxConcurrent } from './ballistics.js';
import { analyzeSong, deployAt } from '../core/sections.js';
import { lowerBound, drain, clamp, smoothstep, easeBack } from '../core/util.js';
import { ballPosition, activeBallRange } from './choreography.js';
import { trunkDistance, floorGrid, TRUNK_DEFAULTS } from './trunks.js';

export const PASS_DEFAULTS = {
  barrel: 0.6, // longueur du fût, de la rotule à la bouche
  pivotAbove: [0.75, 1.4, 2.1, 2.8], // hauteurs possibles de la rotule au-dessus de l'estrade de l'instrument qui tire (la plus basse qui convient)
  behind: 0.36, // distance du canon derrière le bord arrière de cette estrade
  minRange: 2, // portée (distance horizontale canon → cible), dans le repère de la cible
  maxRange: 14,
  maxFlight: 2.6, // durée maximale (s) d'un lob
  maxAzimuth: 0.8, // écart latéral maximal (rad) du canon, vu de la cible
  cannonGap: 0.25, // délai minimal entre deux tirs d'un canon (le temps de viser)
  aimWindow: 0.3,
  hide: 0.3,
  clearance: 1.12, // distance minimale entre deux billes, en diamètres
  solvable: 0.5, // part minimale de cibles atteignables pour installer un canon
  windowMax: 12, // durée maximale (s) d'un échange dans une section
  windowPeak: 30, // … dans une section du sommet du morceau
  peakShare: 0.7, // sommet : les sections au-dessus de ce rang d'intensité (part des sections)…
  peakEnergy: 0.5, // … et d'au moins cette intensité
  windowOn: 8, // sans sections : durée (s) d'un échange…
  windowOff: 16, // … et de la pause qui le suit
  // Champ de lanceurs (voir planField) : des tubes plantés dans le plancher qui, dans les
  // sections les plus intenses, tirent de longs lobs vers les rangées.
  field: true,
  fieldHeights: [1.1, 1.6, 2.2, 2.9], // hauteurs possibles de la rotule au-dessus du plancher
  fieldPerReceiver: 6, // tubes au plus dans la batterie d'une rangée
  fieldSpacing: 0.55, // (m) écart minimal entre deux tubes : une batterie est une forêt serrée
  fieldBarrel: 0.4, // (m) fût d'un tube du champ (plus court que celui d'un canon : les tubes sont serrés)
  fieldCluster: 1.7, // (m) distance maximale d'un tube au premier de sa batterie
  fieldAway: 0.85, // (m) distance minimale à un canon voisin ou à une autre batterie
  fieldStep: 0.5, // (m) pas du semis des emplacements possibles
  fieldRise: 1.6, // (s) sortie du sol d'une batterie (et rentrée)
  fieldLead: 2.4, // (s) la batterie est sortie au moins ce temps avant son premier tir
  fieldTail: 1.5, // (s) … et rentre ce temps après son dernier
  fieldMerge: 8, // (s) deux salves plus proches restent dans la même sortie
  fieldClear: 0.3, // (m) rayon du socle d'un lanceur, à garder libre
  fieldSolvable: 0.4, // part minimale de cibles atteignables
  fieldFlight: 2.0, // (s) au-delà, un lob plus long ne compte pas plus au repérage
  fieldShare: 0.5, // part des sections (les plus intenses) où tire le champ…
  fieldEnergy: 0.35, // … d'au moins cette intensité
  domePad: 1.6, // (m) au-delà de l'arc de lames : le marimba, que les lobs du champ survolent de haut
  domeY: 3.4, // (m) hauteur minimale d'un lob au-dessus du marimba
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
    if (slope < 0.6 || slope > 1.0 || f.toLocal(add(hit, vIn, -0.1))[2] * row.sign < f.toLocal(hit)[2] * row.sign) continue;
    let ok = true;
    const p = [0, 0, 0];
    for (let s = 0.02; s < T && ok; s += 0.01) {
      p[0] = hit[0] - vIn[0] * s;
      p[1] = hit[1] - vIn[1] * s - 0.5 * GRAVITY * s * s;
      p[2] = hit[2] - vIn[2] * s;
      const q = f.toLocal(p);
      if (tooLow(p, obstacles) || (obstacles.dome && overRow(q, row, target.hit[0])) || Math.hypot(q[1] - ramp[1], q[2] - ramp[2]) < 0.26 || Math.hypot(q[1] - nozzle[1], q[2] - nozzle[2]) < 0.19) ok = false;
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

function passStation(pivot, receiver, target, o, obstacles = []) {
  const row = receiver.inst.model.row;
  if (row.kind === 'cups') return cupPassStation(pivot, receiver, target, o, obstacles);
  const f = receiver.frame;
  const local = target.hit; // centre de la bille du tir habituel : sur l'axe, à rho devant
  const rho = local[2];
  const [ax, , az] = f.toWorld([local[0], 0, 0]);
  const y = f.toWorld(local)[1];
  const caught = f.toWorld(target.catch);
  const strike = solvePass({ pivot, axis: [ax, az], y, rho, caught, restitution: row.options.restitution, barrel: o.barrel });
  if (!strike) return o.debug?.('pas de solution') ?? null;
  if (strike.flightOut < 0.045 || strike.flightOut > 0.5 || strike.flightIn < 0.45 || strike.flightIn > o.maxFlight) return o.debug?.(`durées ${strike.flightIn.toFixed(2)} ${strike.flightOut.toFixed(2)}`) ?? null;
  // Rebond franc, sur la face avant du cylindre.
  const n = strike.normal;
  if (-dot(unit(strike.vIn), n) < 0.55) return o.debug?.('rasant') ?? null;
  const front = f.dirToWorld([0, 0, 1]);
  if (dot(n, front) < 0.6) return o.debug?.('face arrière') ?? null;
  // Entrée dans le cornet proche de son axe.
  const hornAxis = f.dirToWorld(target.drain.tangentAt(0));
  if (dot(unit(strike.vCatch), hornAxis) < Math.cos(0.3)) return o.debug?.(`cornet ${Math.acos(dot(unit(strike.vCatch), hornAxis)).toFixed(2)}`) ?? null;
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
    if (tooLow(p, obstacles)) return o.debug?.('survol') ?? null;
    if (q[2] < 0) return o.debug?.('derrière') ?? null;
    if (obstacles.dome && overRow(q, row, local[0])) return o.debug?.('au-dessus de la rangée') ?? null;
    if (q[2] < ramp[2] + 0.7 && (Math.hypot(q[1] - ramp[1], q[2] - ramp[2]) < 0.26 || Math.hypot(q[1] - nozzle[1], q[2] - nozzle[2]) < 0.19)) return o.debug?.('rampe') ?? null;
    if (q[2] < row.extent.maxZ + 0.9 && q[1] < 0.5) return o.debug?.(`bord ${q[2].toFixed(2)} ${q[1].toFixed(2)}`) ?? null;
  }
  const station = buildStation(strike, { ballRadius: row.ballRadius, feed: [pivot, strike.mouth], drain: target.drain.points.map(f.toWorld), hide: o.hide, hideOut: target.hideOut });
  station.dir = strike.dir;
  return station;
}

/**
 * Fenêtres d'échange : le début d'une section sur deux, et tout le sommet du morceau (ses
 * sections les plus intenses), où la scène se couvre de lobs ; ou une alternance régulière
 * s'il n'y a qu'une section.
 */
export function exchangeWindows(song, ensemble, o = PASS_DEFAULTS) {
  const secs = song.sections;
  if (secs.length >= 3) {
    const ranked = secs.map((s) => s.energy).sort((a, b) => a - b);
    const peak = Math.max(o.peakEnergy, ranked[Math.floor(o.peakShare * (ranked.length - 1))]);
    return secs
      .filter((s) => s.index % 2 === 1 || s.energy >= peak)
      .map((s) => [s.start, Math.min(s.end, s.start + (s.energy >= peak ? o.windowPeak : o.windowMax))]);
  }
  const out = [];
  for (let t = ensemble.start + o.windowOn; t < ensemble.end; t += o.windowOn + o.windowOff) out.push([t, t + o.windowOn]);
  return out;
}

/**
 * Installe les canons de passe et choisit les notes qu'ils servent. Les frappes servies
 * sont retirées des billes habituelles de la rangée (row.shots, station.shots).
 * @returns { cannons: [{ sender, receiver, pivot, base, restDir, launches, shots, ballRadius, before, after, maxBalls }] }
 */
export function planPasses(ensemble, options = {}) {
  return drain(planPassSteps(ensemble, options));
}

/** La même chose, par étapes (voir `sliced` dans util.js) : une rangée à la fois. */
export function* planPassSteps(ensemble, options = {}) {
  const o = { ...PASS_DEFAULTS, ...options };
  const inst = ensemble.instruments;
  const song = analyzeSong(ensemble);
  const windows = exchangeWindows(song, ensemble, o);
  const inWindow = (t) => windows.some(([a, b]) => t >= a && t < b);
  const cannons = [];
  const taken = []; // emplacements de canon déjà pris
  const mounts = new Map(); // un canon (mât, fût) peut servir plusieurs instruments : ses tirs sont communs
  let mountId = 0;
  const flying = new Map(); // billes des canons, par seconde de frappe (voir clear)
  const tower = inst.find((i) => i.kind === 'balls')?.model ?? null; // le marimba
  const pending = []; // canons en cours d'attribution (leurs billes comptent déjà pour les croisements)

  for (const [k, recv] of inst.entries()) {
    const row = recv.model.row;
    // Les touches d'un clavier, plates, renverraient la bille de travers : il ne reçoit pas de passes.
    if (!row || row.kind === 'keys') continue;
    const frame = frameOf(recv);
    const receiver = { inst: recv, frame };
    const mid = (row.stations[0].hit[0] + row.stations[row.stations.length - 1].hit[0]) / 2;
    const aim = [mid, row.stations[0].hit[1], 0];

    // Instrument qui tire : celui dont l'arrière d'estrade est le mieux placé, devant la rangée.
    let best = null;
    inst.forEach((send, j) => {
      const fp = send.footprint;
      if (j === k || !fp) return;
      const c = Math.cos(fp.yaw);
      const s = Math.sin(fp.yaw);
      const place = (lx, lz) => [fp.center[0] + c * lx + s * lz, fp.center[1] - s * lx + c * lz];
      // Le long du bord arrière, au plus près de l'axe de la rangée visée.
      const target = frame.toWorld(aim);
      const dx = target[0] - fp.center[0];
      const dz = target[2] - fp.center[1];
      const lx = Math.max(-(fp.halfW - 0.3), Math.min(fp.halfW - 0.3, c * dx - s * dz));
      const [x, z] = place(lx, -(fp.halfD + o.behind));
      const q = frame.toLocal([x, 0, z]);
      const range = q[2];
      o.debug?.(`${recv.kind} ← ${send.kind} : portée ${range.toFixed(1)}, latéral ${(q[0] - mid).toFixed(1)}`);
      if (range < o.minRange || range > o.maxRange || Math.abs(Math.atan2(q[0] - mid, range)) > o.maxAzimuth) return;
      // Emplacement libre : hors de toute estrade, loin d'un autre canon.
      const blocked = [...inst, ...(ensemble.props ?? []).map((footprint) => ({ footprint }))].some((other) => {
        const g = other.footprint;
        if (!g) return false;
        const gc = Math.cos(g.yaw);
        const gs = Math.sin(g.yaw);
        const ox = x - g.center[0];
        const oz = z - g.center[1];
        return Math.abs(gc * ox - gs * oz) < g.halfW + 0.3 && Math.abs(gs * ox + gc * oz) < g.halfD + 0.3;
      });
      if (blocked) o.debug?.(`${send.kind} : emplacement occupé`);
      // … et pas sur un tuyau du réseau posé au sol.
      if (blocked || o.trunks?.occupied(x, z, 0.32) || taken.some((t) => Math.hypot(t[0] - x, t[1] - z) < 0.8)) return;
      if (!best || range < best.range) best = { j, k, x, z, range };
    });
    if (best) install(best, (shot) => inWindow(shot.time));
    yield;
  }
  // Champ de lanceurs : dans les sections les plus intenses, des tubes plantés dans le plancher
  // tirent de longs lobs vers les rangées (voir planField).
  const batteries = [];
  const field = o.field ? yield* planField() : { windows: [] };
  for (const mount of mounts.values()) mount.launches.sort((a, b) => a.time - b.time);
  for (const b of batteries) b.launchers = b.launchers.map((c) => cannons.indexOf(c));
  return { options: o, cannons, windows, fieldWindows: field.windows, batteries };

  /**
   * Prépare un canon : rotule à la plus petite hauteur d'où la plupart des cibles de la rangée
   * de `recv` sont atteignables. `best` : { j (instrument qui le porte, ou null : au sol), k
   * (instrument visé), x, z, heights (hauteurs de rotule essayées, au-dessus de l'estrade de j
   * ou du plancher) }. Renvoie le canon, sans frappes, ou null.
   */
  function prepare(best) {
    const recv = inst[best.k];
    const k = best.k;
    const row = recv.model.row;
    const frame = frameOf(recv);
    const receiver = { inst: recv, frame };
    const mid = (row.stations[0].hit[0] + row.stations[row.stations.length - 1].hit[0]) / 2;
    const aim = [mid, row.stations[0].hit[1], 0];
    let stations = null;
    const obstacles = [...inst.filter((other, i) => other.footprint && i !== k && i !== best.j).map((other) => other.footprint), ...(ensemble.props ?? [])];
    obstacles.trunks = o.trunks;
    obstacles.dome = best.j === null ? ensemble.radius + (o.domePad ?? 1.6) : 0;
    // Fût plus court (tubes du champ) : la bille naît plus près de la bouche, hors de la rotule.
    const oo = best.barrel ? { ...o, barrel: best.barrel, hide: Math.min(o.hide, best.barrel / 2) } : o;
    const base = best.j === null ? 0 : (inst[best.j].riser ?? 0);
    for (const above of best.heights ?? o.pivotAbove) {
      const pivot = [best.x, base + above, best.z];
      const tried = row.stations.map((target) => passStation(pivot, receiver, target, oo, obstacles));
      if (tried.filter(Boolean).length >= (best.solvable ?? o.solvable) * tried.length) {
        stations = tried;
        best.pivot = pivot;
        break;
      }
    }
    if (!stations) return null;
    const key = mountId++;
    mounts.set(key, { launches: [] });
    const mount = mounts.get(key);
    const toRow = unit(sub(frame.toWorld(aim), best.pivot));
    return {
      sender: best.j,
      receiver: k,
      field: best.j === null,
      pivot: best.pivot,
      mount: key,
      baseY: 0,
      restDir: unit([toRow[0], 1.1, toRow[2]]),
      barrel: oo.barrel,
      ballRadius: row.ballRadius,
      track: best.j === null ? (recv.mainTrack ?? recv.tracks?.[0] ?? 0) : (inst[best.j].mainTrack ?? inst[best.j].tracks?.[0] ?? 0),
      stations,
      launches: mount.launches,
      shots: [],
      frame,
    };
  }

  /**
   * Confie au canon la frappe `shot` de la rangée qu'il vise, si elle est faisable : cible
   * atteignable, canon prêt (délai entre deux tirs), instruments en place, et lob qui ne frôle
   * aucune autre bille (de la rangée, ou d'un autre canon). La frappe est alors retirée des
   * billes habituelles de la rangée.
   */
  function serve(cannon, shot) {
    const k = cannon.receiver;
    const row = inst[k].model.row;
    const station = cannon.stations[shot.index];
    if (!station) return false;
    const launch = shot.time - station.flightIn;
    if (cannon.launches.some((l) => Math.abs(l.time - launch) < o.cannonGap)) return false;
    // Les deux instruments sont en place du tir à la capture.
    const live = (i, t) => i === null || deployAt(song, i, t) >= 1;
    if (!live(cannon.sender, launch - o.aimWindow) || !live(k, launch - 0.2) || !live(k, shot.time + 0.5)) return false;
    if (!clear(cannon, station, shot.time, shot.hold ?? 0)) return false;
    cannon.launches.push({ time: launch, dir: station.dir, velocity: shot.velocity });
    cannon.shots.push({ time: shot.time, track: shot.track, velocity: shot.velocity, station, index: shot.index, hold: shot.hold ?? 0 });
    const b = Math.floor(shot.time);
    (flying.get(b) ?? flying.set(b, []).get(b)).push({ time: shot.time, station, hold: shot.hold ?? 0, cannon });
    // La buse habituelle ne tire pas cette note. Une coupelle garde la frappe en mémoire
    // (elle s'enfonce aussi sous une bille de passe), marquée pour que sa buse ne s'allume pas.
    row.shots.splice(row.shots.indexOf(shot), 1);
    const own = row.stations[shot.index].shots;
    const i = own.findIndex((h) => h.time === shot.time);
    if (i >= 0 && row.kind === 'cups') own[i].pass = true;
    else if (i >= 0) own.splice(i, 1);
    return true;
  }

  /** Vrai si la bille de `station` (frappe à `time`) ne frôle aucune autre bille, en coordonnées de la scène. */
  function clear(cannon, station, time, hold) {
    const row = inst[cannon.receiver].model.row;
    const need = 2 * row.ballRadius * o.clearance;
    const p = [0, 0, 0];
    const q = [0, 0, 0];
    const others = [];
    // Billes de la rangée (triées par instant de frappe), dans son repère.
    for (let i = lowerBound(row.shots, time - 3, (s) => s.time); i < row.shots.length && row.shots[i].time < time + 3; i++)
      if (row.shots[i].time !== time) others.push({ ...row.shots[i], frame: cannon.frame });
    // Billes des autres canons (champ compris) : leurs lobs se croisent au-dessus de la scène.
    for (let b = Math.floor(time - 3); b <= Math.floor(time + 3); b++)
      for (const s of flying.get(b) ?? []) if (Math.abs(s.time - time) < 3 && !(s.cannon === cannon && s.time === time)) others.push(s);
    // Lanceurs du champ : leurs lobs peuvent aussi croiser les billes du marimba.
    const marimba = cannon.field ? tower : null;
    const needM = marimba && (row.ballRadius + marimba.options.ballRadius) * o.clearance;
    if (!others.length && !marimba) return true;
    for (let dt = -station.before; dt < station.after + hold; dt += 1 / 120) {
      stationBall(station, dt, p, hold);
      for (const other of others) {
        if (!stationBall(other.station, time + dt - other.time, q, other.hold ?? 0)) continue;
        const w = other.frame ? other.frame.toWorld(q) : q;
        if (Math.hypot(p[0] - w[0], p[1] - w[1], p[2] - w[2]) < need) return false;
      }
      if (marimba) {
        const t = time + dt;
        const [a, b] = activeBallRange(marimba, t);
        for (let i = a; i < b; i++) {
          const ball = marimba.balls[i];
          if (t < ball.launch || t >= ball.end) continue;
          ballPosition(marimba, ball, t, q);
          if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < needM) return false;
        }
      }
    }
    return true;
  }

  /** Clôt un canon : durées de vie de ses billes, ou abandon s'il n'a rien à tirer. */
  function finish(cannon) {
    pending.splice(pending.indexOf(cannon), 1);
    if (!cannon.shots.length) {
      mounts.delete(cannon.mount);
      return;
    }
    const used = cannon.shots.map((s) => s.station);
    cannon.before = Math.max(...used.map((s) => s.before));
    cannon.after = Math.max(...cannon.shots.map((s) => s.station.after + s.hold));
    cannon.maxBalls = maxConcurrent(cannon.shots);
    delete cannon.frame;
    cannons.push(cannon);
  }

  /** Installe le canon `best` vers la rangée de `recv` et lui confie les frappes que `accept` retient. */
  function install(best, accept) {
    const cannon = prepare(best);
    if (!cannon) return;
    pending.push(cannon);
    taken.push([cannon.pivot[0], cannon.pivot[2]]);
    const row = inst[best.k].model.row;
    for (const shot of [...row.shots]) if (accept(shot)) serve(cannon, shot);
    finish(cannon);
  }

  /**
   * Champ de lanceurs : des tubes plantés dans le plancher, partout où il est libre (surtout
   * dans la couronne réservée entre l'arc de lames et le premier gradin), chacun voué à une
   * rangée. Pendant les sections les plus intenses du morceau, ils prennent à leur compte les
   * notes de leur rangée : la scène se couvre de longs lobs qui se croisent. Les lanceurs d'une
   * même rangée se partagent ses notes de gauche à droite (chacun sa part du clavier), sans que
   * leurs lobs se croisent.
   */
  function* planField() {
    const fieldWins = fieldWindows(song, ensemble, o);
    const inField = (t) => fieldWins.some(([a, b]) => t >= a && t < b);
    const sites = fieldSites(ensemble, o, taken);
    yield;
    for (const [k, recv] of inst.entries()) {
      const row = recv.model.row;
      if (!row || row.kind === 'keys') continue;
      const frame = frameOf(recv);
      const receiver = { inst: recv, frame };
      const n = row.stations.length;
      // Repérage : chaque site est essayé sur trois cibles (les deux bouts et le milieu de la rangée).
      const probe = [0, Math.floor(n / 2), n - 1].map((i) => row.stations[i]);
      const scored = [];
      for (const site of sites) {
        if (site.used) continue;
        const q = frame.toLocal([site.x, 0, site.z]);
        const lateral = q[0] - (row.stations[0].hit[0] + row.stations[n - 1].hit[0]) / 2;
        if (q[2] < o.minRange || q[2] > o.maxRange || Math.abs(Math.atan2(lateral, q[2])) > o.maxAzimuth) continue;
        let score = 0;
        const obstacles = inst.filter((other, i) => other.footprint && i !== k).map((other) => other.footprint);
        obstacles.trunks = o.trunks;
        obstacles.dome = ensemble.radius + o.domePad;
        for (const h of [o.fieldHeights[1]]) {
          const flights = probe.map((target) => passStation([site.x, h, site.z], receiver, target, { ...o, barrel: o.fieldBarrel, hide: o.fieldBarrel / 2 }, obstacles)).filter(Boolean).map((st) => st.flightIn);
          // Les lobs longs d'abord : c'est eux qu'on voit de loin.
          score = Math.max(score, flights.length * 2 + flights.reduce((x, f) => x + Math.min(f, o.fieldFlight), 0));
        }
        if (score > 0) scored.push({ site, q, score });
      }
      scored.sort((a, b) => b.score - a.score);
      // Une batterie : le meilleur site, puis les meilleurs de ses voisins (une forêt de tubes serrés).
      const chosen = [];
      for (const c of scored) {
        if (chosen.length >= o.fieldPerReceiver) break;
        if (c.site.used) continue;
        if (chosen.length && Math.hypot(chosen[0].site.x - c.site.x, chosen[0].site.z - c.site.z) > o.fieldCluster) continue;
        if (chosen.some((d) => Math.hypot(d.site.x - c.site.x, d.site.z - c.site.z) < o.fieldSpacing - 1e-6)) continue;
        chosen.push(c);
      }
      // De gauche à droite, vu de la rangée : chacun sa part des cibles.
      chosen.sort((a, b) => a.q[0] - b.q[0]);
      const launchers = [];
      chosen.forEach((c, m) => {
        // Hauteurs essayées à partir d'un rang propre à chaque tube : une forêt aux cimes inégales.
        const H = o.fieldHeights;
        const start = (m * 3 + k) % H.length;
        const heights = [...H.slice(start), ...H.slice(0, start)];
        const cannon = prepare({ j: null, k, x: c.site.x, z: c.site.z, heights, solvable: o.fieldSolvable, barrel: o.fieldBarrel });
        if (!cannon) return;
        c.site.used = true;
        pending.push(cannon);
        launchers.push(cannon);
      });
      // Dans la forêt, un lob ne frôle ni la tige ni le fût d'un tube voisin : ces cibles-là
      // restent aux autres tubes.
      for (const c of launchers) c.stations = c.stations.map((st) => (st && launchers.every((d) => d === c || besideTube(st, d)) ? st : null));
      // La batterie et ses abords sont pris : une autre batterie se plante ailleurs.
      for (const c of launchers) for (const other of sites) if (Math.hypot(other.x - c.pivot[0], other.z - c.pivot[2]) < o.fieldAway) other.used = true;
      yield;
      if (!launchers.length) continue;
      const M = launchers.length;
      for (const shot of [...row.shots]) {
        if (!inField(shot.time)) continue;
        // Le lanceur de sa part du clavier, sinon ses voisins.
        const own = Math.min(M - 1, Math.floor((shot.index * M) / n));
        const order = launchers.map((c, m) => [Math.abs(m - own), m]).sort((a, b) => a[0] - b[0]).map(([, m]) => launchers[m]);
        for (const cannon of order) if (serve(cannon, shot)) break;
      }
      for (const cannon of launchers) finish(cannon);
      const kept = launchers.filter((c) => c.shots.length);
      if (kept.length) batteries.push(batteryOf(kept, recv, o));
      yield;
    }
    return { windows: fieldWins };
  }
}

/**
 * Sections où tire le champ de lanceurs : les plus intenses du morceau (la part `fieldShare`
 * des sections, et au moins `fieldEnergy`), ou une alternance régulière sans sections.
 */
export function fieldWindows(song, ensemble, o = PASS_DEFAULTS) {
  const secs = song.sections;
  if (secs.length >= 3) {
    const ranked = secs.map((s) => s.energy).sort((a, b) => a - b);
    const floor = Math.max(o.fieldEnergy, ranked[Math.floor((1 - o.fieldShare) * (ranked.length - 1))]);
    return secs.filter((s) => s.energy >= floor).map((s) => [s.start, s.end]);
  }
  const out = [];
  const period = o.windowOn + o.windowOff;
  for (let t = ensemble.start + period / 2; t < ensemble.end; t += period) out.push([t, t + o.windowOn]);
  return out;
}

/**
 * Emplacements possibles d'un lanceur au sol : un semis régulier sur le plancher, hors des
 * estrades, des pièces du marimba (pieds, gouttière, entonnoirs, tubes), du réseau et des
 * salles des machines, loin des canons déjà posés.
 */
function fieldSites(ensemble, o, taken) {
  const grid = floorGrid(ensemble, TRUNK_DEFAULTS);
  const step = o.fieldStep;
  const reach = ensemble.stageRadius - 1;
  const banks = o.trunks?.banks ?? [];
  const sites = [];
  for (let x = -reach; x <= reach; x += step)
    for (let z = -reach; z <= reach; z += step) {
      if (Math.hypot(x, z) > reach || Math.hypot(x, z) < ensemble.radius + o.domePad - 0.6) continue;
      // Tout le disque du socle sur des cases libres.
      const [ci, cj] = grid.toCell(x, z);
      const n = Math.ceil(o.fieldClear / grid.cell);
      let free = true;
      for (let i = ci - n; i <= ci + n && free; i++) for (let j = cj - n; j <= cj + n && free; j++) if (!grid.inside(i, j) || grid.blocked[grid.index(i, j)]) free = false;
      if (!free) continue;
      if (o.trunks?.occupied(x, z, o.fieldClear)) continue;
      // Salles des machines : la rangée des départs, l'arbre, la machine et sa courroie.
      if (banks.some((b) => Math.abs(x - (b.x + b.side * 1.2)) < 4.2 && z > b.z - 2.2 && z < b.z + 4.6)) continue;
      if (taken.some((t) => Math.hypot(t[0] - x, t[1] - z) < o.fieldAway)) continue;
      sites.push({ x, z });
    }
  return sites;
}

/**
 * Batterie du champ : ses tubes, son centre, ses sorties du sol (de quoi tirer toutes ses
 * salves, voir fieldLead / fieldTail) et son lien au sol vers l'estrade de la rangée qu'elle
 * joue (du centre de la batterie au point le plus proche du bord de l'estrade).
 */
function batteryOf(launchers, recv, o) {
  const cx = launchers.reduce((a, c) => a + c.pivot[0], 0) / launchers.length;
  const cz = launchers.reduce((a, c) => a + c.pivot[2], 0) / launchers.length;
  const times = launchers.flatMap((c) => c.launches.map((l) => l.time)).sort((a, b) => a - b);
  const spans = [];
  for (const t of times) {
    const last = spans[spans.length - 1];
    if (last && t - o.fieldLead - last[1] <= o.fieldMerge) last[1] = t + o.fieldTail;
    else spans.push([t - o.fieldLead, t + o.fieldTail]);
  }
  const g = recv.footprint;
  let link = null;
  if (g) {
    const c = Math.cos(g.yaw);
    const s = Math.sin(g.yaw);
    const dx = cx - g.center[0];
    const dz = cz - g.center[1];
    const lx = Math.max(-g.halfW, Math.min(g.halfW, c * dx - s * dz));
    const lz = Math.max(-g.halfD, Math.min(g.halfD, s * dx + c * dz));
    link = [[cx, cz], [g.center[0] + c * lx + s * lz, g.center[1] - s * lx + c * lz]];
  }
  const radius = Math.max(...launchers.map((c) => Math.hypot(c.pivot[0] - cx, c.pivot[2] - cz))) + 0.35;
  return { receiver: launchers[0].receiver, track: launchers[0].track, launchers, center: [cx, cz], radius, spans, times, link };
}

/**
 * Sortie d'une batterie à l'instant t : 0 sous le plancher, 1 dressée (montée avec un léger
 * dépassement, comme un vérin qui se cale ; descente adoucie). Toujours 1 pendant ses salves.
 */
export function batteryDeploy(battery, t, o = PASS_DEFAULTS) {
  const spans = battery.spans;
  let i = spans.length - 1;
  while (i >= 0 && spans[i][0] - o.fieldRise > t) i--;
  if (i < 0) return 0;
  const [s, e] = spans[i];
  if (t < s) return easeBack(clamp((t - (s - o.fieldRise)) / o.fieldRise, 0, 1), 0.6);
  if (t <= e) return 1;
  return 1 - smoothstep((t - e) / o.fieldRise);
}

/** Éclat d'une batterie à l'instant t : 1 au tir, qui retombe en un quart de seconde. */
export function batteryFlash(battery, t) {
  const i = lowerBound(battery.times, t + 1e-9) - 1;
  if (i < 0) return 0;
  return Math.exp(-(t - battery.times[i]) * 8);
}

/**
 * Vrai si la bille de la station (de sa sortie du fût à la frappe) passe au large du tube `d`
 * de la même batterie : de sa tige (cylindre vertical jusqu'à la rotule) et de la sphère que
 * balaie son fût autour de la rotule.
 */
function besideTube(station, d) {
  const p = [0, 0, 0];
  const r = station.ballRadius;
  const stem = d.ballRadius + 0.09 + r; // tige, rotule et bagues comprises
  const reach = d.barrel + d.ballRadius + 0.07 + r;
  for (let dt = -station.before; dt <= 0; dt += 1 / 240) {
    stationBall(station, dt, p);
    const h = Math.hypot(p[0] - d.pivot[0], p[2] - d.pivot[2]);
    if (p[1] < d.pivot[1] + 0.05 && h < stem) return false;
    if (Math.hypot(h, p[1] - d.pivot[1]) < reach) return false;
  }
  return true;
}
