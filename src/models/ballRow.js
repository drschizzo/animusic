// Rangée de stations de billes : module pur (sans Three.js).
//
// Pour les instruments faits d'une rangée de cibles verticales alignées le long de x
// (cloches tubulaires, cordes) : devant chaque cible, une buse crache la bille presque à
// l'horizontale, elle frappe la face avant (+z), rebondit vers l'avant et tombe dans un
// cornet. Toutes les buses sortent d'une même rampe, tous les cornets se vident dans un
// même collecteur, et les deux sont reliés par un coude : un seul circuit.
// Les trajectoires sont dans des plans x = constante, donc parallèles : deux billes de
// cibles voisines ne peuvent pas se croiser.

import { planStrike, buildStation, assignShots, maxConcurrent, fallTime, fillet, stationBall, rowShots, holdShots, lastHop, GRAVITY, withKick, springShots } from './ballistics.js';
import { planCircuit, CIRCUIT_RECIPES } from './circuits.js';

export const ROW_DEFAULTS = {
  vIn: [0, -1.5, -3.2], // vitesse à l'impact : vers la cible, en descendant
  flightIn: 0.26,
  restitution: 0.55,
  drop: 0.75, // hauteur du cornet sous le point de frappe
  reach: 0.34, // longueur d'une buse ou d'un cornet, jusqu'à l'axe de son tuyau
  hide: 0.2, // la bille naît et disparaît à cette profondeur
  pipeRadius: 0.058,
  maxBall: 0.047,
  margin: 0.35, // débord de la rampe au-delà des cibles extrêmes
  kick: 0.24, // renvoi (voir withKick) : la buse tire à la verticale, cette hauteur sous la palette ; 0 = tir direct
};

const unit = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const along = (p, d, s) => [p[0] + d[0] * s, p[1] + d[1] * s, p[2] + d[2] * s];

/**
 * @param targets [{ x, hits }] cibles, de gauche à droite
 * @param face { y, z } hauteur du point de frappe et position de la surface frappée
 * @param spacing écart entre deux cibles voisines
 * @returns stations (une par cible, avec ses frappes servies `shots`), toutes les billes
 *   triées (`shots`), le tuyau du circuit (`loop`), ses supports et son encombrement
 */
export function buildBallRow(targets, face, spacing, options = {}) {
  const o = { ...ROW_DEFAULTS, ...options };
  // Bille et cornet à la mesure de l'écart entre cibles : deux cornets voisins ne se touchent pas.
  const ballRadius = Math.min(o.maxBall, spacing * 0.34);
  const tubeRadius = ballRadius + 0.016;
  const hornRadius = Math.max(tubeRadius, Math.min(0.12, spacing / 2 - 0.004));
  const flightOut = fallTime(o.vIn[1], o.drop);
  // Station de référence : frappe à la hauteur commune `face.y`. Toutes les buses sortent de
  // la même rampe, tous les cornets versent dans le même collecteur (voir circuit).
  const reference = (x) => {
    const strike = planStrike({ hit: [x, face.y, face.z + ballRadius], normal: [0, 0, 1], vIn: o.vIn, flightIn: o.flightIn, restitution: o.restitution, flightOut });
    const n = unit(strike.v0);
    const m = unit(strike.vCatch);
    const drain = [strike.catch, along(strike.catch, m, o.reach)];
    const k = o.kick > 0 && withKick(strike, o.kick, o.reach);
    if (k) return buildStation(k.strike, { ballRadius, feed: k.feed, drain, hide: o.hide });
    return buildStation(strike, { ballRadius, feed: [along(strike.mouth, n, -o.reach), strike.mouth], drain, hide: o.hide });
  };
  const stations = targets.map((target) => {
    const ref = reference(target.x);
    const station = target.hitY === undefined || Math.abs(target.hitY - face.y) < 1e-9 ? ref : (offHeight(ref, target.hitY, o, ballRadius) ?? ref);
    // (Des frappes à elle : le détour de chaque bille y est noté, pas dans la partition.)
    if (o.spring) {
      // (Une cloche ne plie pas ; sous une corde couchée, il y en a une autre : la bille n'y glisse pas.)
      const rigid = target.type === 'bell' || target.flat || !target.ends;
      Object.assign(station, { spring: [0, 0, 1], slip: rigid ? 0 : Math.max(0.004, station.hit[1] - (o.floor ?? 0) - target.ends[0][1] - ballRadius - 0.03) });
    }
    station.shots = assignShots(station, target.hits).map((h) => ({ ...h }));
    springShots(station);
    station.target = target;
    return station;
  });
  const shots = rowShots(stations);

  const first = reference(targets[0].x);
  return {
    options: o,
    ballRadius,
    tubeRadius,
    hornRadius,
    stations,
    shots,
    maxBalls: maxConcurrent(shots),
    before: Math.max(...stations.map((st) => st.before)),
    after: afterOf(stations),
    ...circuit(first, ...(o.span ?? [targets[0].x - o.margin, targets[targets.length - 1].x + o.margin]), o.pipeRadius, o, ballRadius),
  };
}

/**
 * Station frappée plus haut ou plus bas que la hauteur commune (cordes couchées d'une machine
 * fusionnée, voir strings.js) : la buse reste plantée dans la rampe commune mais s'oriente et
 * s'allonge à sa façon ; la bille frappe la face avant à la hauteur `y`, rebondit et entre dans
 * un cornet qui verse au même point du collecteur. On cherche l'arrivée (vitesse, angle) dont
 * la parabole, remontée, passe dans l'axe d'une buse plantée dans la rampe, et dont le rebond
 * entre le plus droit dans son cornet. Null si rien ne convient.
 */
function offHeight(ref, y, o, ballRadius) {
  if (ref.kick) return offHeightKick(ref, y, o, ballRadius);
  const R0 = ref.feed.points[0];
  const dRef = unit(sub3(ref.mouth, R0));
  const C = ref.drain.points[ref.drain.points.length - 1];
  const H = [ref.hit[0], y, ref.hit[2]];
  let best = null;
  for (let speed = 2; speed <= 5.5; speed += 0.1)
    for (let a = -0.95; a <= 0.95; a += 0.025) {
      // Arrivée : vers −z, inclinée de `a` (a > 0 : en descendant).
      const vIn = [0, -speed * Math.sin(a), -speed * Math.cos(a)];
      // Remonter la parabole : à quel instant sa tangente passe-t-elle par la base de la buse ?
      let prev = null;
      for (let t = 0.12; t <= 0.6; t += 0.01) {
        const P = [H[1] - vIn[1] * t - 0.5 * GRAVITY * t * t, H[2] - vIn[2] * t];
        const v = [vIn[1] + GRAVITY * t, vIn[2]];
        const w = [R0[1] - P[0], R0[2] - P[1]];
        const cross = w[0] * v[1] - w[1] * v[0];
        if (prev !== null && Math.sign(cross) !== Math.sign(prev)) {
          const L = Math.hypot(w[0], w[1]);
          const vl = Math.hypot(v[0], v[1]);
          // La base est derrière la bouche (−v), à bonne distance.
          if (L > 0.26 && L < 0.6 && (w[0] * v[0] + w[1] * v[1]) / (L * vl) < -0.98) {
            const dir = [0, v[0] / vl, v[1] / vl];
            const vOut = [0, vIn[1], -o.restitution * vIn[2]];
            for (let tau = 0.03; tau < 0.7; tau += 0.005) {
              const p = [H[0], H[1] + vOut[1] * tau - 0.5 * GRAVITY * tau * tau, H[2] + vOut[2] * tau];
              const toC = sub3(C, p);
              const dist = Math.hypot(toC[1], toC[2]);
              if (dist > o.reach) continue;
              const vC = [0, vOut[1] - GRAVITY * tau, vOut[2]];
              const cos = (vC[1] * toC[1] + vC[2] * toC[2]) / (Math.hypot(vC[1], vC[2]) * dist);
              const score = cos + 0.3 * (dir[1] * dRef[1] + dir[2] * dRef[2]);
              if (cos > Math.cos(0.35) && (!best || score > best.score))
                best = { score, T: t, mouth: [H[0], P[0], P[1]], v0: [0, v[0], v[1]], vIn, vOut, tau, p, vC };
              break;
            }
          }
          break;
        }
        prev = cross;
      }
    }
  if (!best) return null;
  const strike = { hit: H, normal: [0, 0, 1], vIn: best.vIn, v0: best.v0, mouth: best.mouth, vOut: best.vOut, catch: best.p, vCatch: best.vC, flightIn: best.T, flightOut: best.tau, restitution: o.restitution };
  // La bille n'apparaît qu'une fois sortie de la rampe.
  const L = Math.hypot(best.mouth[1] - R0[1], best.mouth[2] - R0[2]);
  return buildStation(strike, { ballRadius, feed: [R0, best.mouth], drain: [best.p, C], hide: Math.min(o.hide, L - o.pipeRadius - ballRadius - 0.01) });
}

/**
 * Même chose avec renvoi : la buse reste verticale, plantée dans la rampe commune ; c'est la
 * palette qui monte ou descend sur son axe. On cherche l'arrivée (vitesse, angle) dont la
 * parabole, remontée, coupe l'axe de la buse à une hauteur de palette raisonnable.
 */
function offHeightKick(ref, y, o, ballRadius) {
  const R0 = ref.feed.points[0];
  const top = ref.kick.from[1]; // bouche de la buse
  const C = ref.drain.points[ref.drain.points.length - 1];
  const H = [ref.hit[0], y, ref.hit[2]];
  let best = null;
  for (let speed = 1.5; speed <= 5.5; speed += 0.1)
    for (let a = -0.95; a <= 0.95; a += 0.025) {
      const vIn = [0, -speed * Math.sin(a), -speed * Math.cos(a)];
      if (vIn[2] > -0.3) continue;
      const t = (R0[2] - H[2]) / -vIn[2]; // remonter jusqu'à l'axe de la buse
      if (t < 0.12 || t > 0.6) continue;
      const D = [H[0], H[1] - vIn[1] * t - 0.5 * GRAVITY * t * t, R0[2]];
      const rise = D[1] - top;
      if (rise < 0.12 || rise > 0.6) continue;
      const v0 = [0, vIn[1] + GRAVITY * t, vIn[2]];
      const vOut = [0, vIn[1], -o.restitution * vIn[2]];
      for (let tau = 0.03; tau < 0.7; tau += 0.005) {
        const p = [H[0], H[1] + vOut[1] * tau - 0.5 * GRAVITY * tau * tau, H[2] + vOut[2] * tau];
        const toC = sub3(C, p);
        const dist = Math.hypot(toC[1], toC[2]);
        if (dist > o.reach) continue;
        const vC = [0, vOut[1] - GRAVITY * tau, vOut[2]];
        const cos = (vC[1] * toC[1] + vC[2] * toC[2]) / (Math.hypot(vC[1], vC[2]) * dist);
        const score = cos - 0.3 * Math.abs(rise - o.kick);
        if (cos > Math.cos(0.35) && (!best || score > best.score)) best = { score, T: t, mouth: D, v0, vIn, vOut, tau, p, vC, rise };
        break;
      }
    }
  if (!best) return null;
  const strike = { hit: H, normal: [0, 0, 1], vIn: best.vIn, v0: best.v0, mouth: best.mouth, vOut: best.vOut, catch: best.p, vCatch: best.vC, flightIn: best.T, flightOut: best.tau, restitution: o.restitution };
  const k = withKick(strike, best.rise, top - R0[1]);
  if (!k) return null;
  return buildStation(k.strike, { ballRadius, feed: k.feed, drain: [best.p, C], hide: o.hide });
}

const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

// --- Coupelles : notes tenues ---------------------------------------------------------
//
// Une bille ne peut pas tenir un son : elle tombe dans une coupelle montée sur un
// poussoir, son poids l'enfonce et ouvre la soupape (ou l'iris, ou la valve) de la note ;
// à la fin de la note le poussoir remonte d'un coup sec et éjecte la bille vers un
// cornet. Même circuit que les rangées à rebond : rampe de buses, collecteur de cornets.

export const CUP_DEFAULTS = {
  ...ROW_DEFAULTS,
  vIn: [0, -4, -0.8], // arrivée presque verticale dans la coupelle
  flightIn: 0.45, // palette de renvoi loin de la coupelle : les lobs des batteries passent entre elles
  kick: 0.4, // buse longue : la rampe descend au niveau de la coupelle, hors du chemin des lobs
  vExit: [0, 1.2, 0.9], // éjection : petit saut vers le cornet
  drop: 0.45,
  cupTravel: 0.035, // course du poussoir
  minGap: 0.24, // écart minimal entre deux billes d'une même coupelle
  exitMargin: 0.16, // la bille précédente est éjectée au moins ce délai avant la suivante
  minHold: 0.05,
  slope: 0.35, // (rad) coupelle portée par l'instrument : arrivée préférée, écart à la verticale
};

/**
 * @param targets [{ x, notes: [{ start, end, velocity, track }] }] cibles, de gauche à droite
 * @param place { y, z } centre de la bille posée dans la coupelle ; sign = −1 : rangée
 *   derrière l'instrument (buses et cornets du côté −z)
 */
export function buildCupRow(targets, place, spacing, options = {}) {
  const o = { ...CUP_DEFAULTS, ...options };
  const sign = o.sign ?? 1;
  const ballRadius = Math.min(o.maxBall, spacing * 0.34);
  const tubeRadius = ballRadius + 0.016;
  const hornRadius = Math.max(tubeRadius, Math.min(0.12, spacing / 2 - 0.004));
  const vIn = [0, o.vIn[1], o.vIn[2] * sign];
  const vOut = [0, o.vExit[1], o.vExit[2] * sign];
  const lift = 0.4 * o.cupTravel;
  const flightOut = fallTime(vOut[1], o.drop + lift);
  const T = o.flightIn;
  const stations = targets.map((target) => {
    const hit = [target.x, place.y, place.z];
    const v0 = [vIn[0], vIn[1] + 9.8 * T, vIn[2]];
    const mouth = [hit[0] - v0[0] * T, hit[1] - v0[1] * T + 4.9 * T * T, hit[2] - v0[2] * T];
    const out0 = [hit[0], hit[1] + lift, hit[2]];
    const caught = [out0[0], out0[1] + vOut[1] * flightOut - 4.9 * flightOut * flightOut, out0[2] + vOut[2] * flightOut];
    const strike = { hit, normal: [0, 1, 0], vIn, v0, mouth, vOut, catch: caught, vCatch: [0, vOut[1] - 9.8 * flightOut, vOut[2]], flightIn: T, flightOut, restitution: 0 };
    const n = unit(strike.v0);
    const m = unit(strike.vCatch);
    const k = o.kick > 0 && withKick(strike, o.kick, o.reach);
    let station = buildStation(k ? k.strike : strike, { ballRadius, feed: k ? k.feed : [along(mouth, n, -o.reach), mouth], drain: [caught, along(caught, m, o.reach)], hide: o.hide });
    // Coupelle portée par l'instrument lui-même (`target.hit`, ex. le piston d'un cor) : même
    // buse, même cornet, la palette monte ou descend et renvoie la bille jusque-là.
    if (target.hit) station = onTarget(station, target.hit, lift, o, ballRadius);
    Object.assign(station, { cup: true, cupTravel: o.cupTravel, out0: station.out0 ?? out0, minGap: o.minGap, target });
    const exitMargin = Math.max(o.exitMargin, station.exitMargin ?? 0);
    station.shots = holdShots(target.notes, { need: Math.max(o.minGap, exitMargin + o.minHold), leave: exitMargin, minHold: o.minHold });
    return station;
  });
  const shots = rowShots(stations);
  // Le circuit (rampe, collecteur) est commun ; la palette la plus haute compte pour l'encombrement.
  const first = stations.reduce((a, b) => (b.mouth[1] > a.mouth[1] ? b : a), stations[0]);
  return {
    kind: 'cups',
    ownCups: targets.some((t) => t.hit),
    options: o,
    sign,
    ballRadius,
    tubeRadius,
    hornRadius,
    stations,
    shots,
    maxBalls: maxConcurrent(shots),
    before: Math.max(...stations.map((st) => st.before)),
    after: Math.max(...stations.map((st) => st.after)) + Math.max(0, ...shots.map((s) => s.hold)),
    ...circuit(first, ...(o.span ?? [targets[0].x - o.margin, targets[targets.length - 1].x + o.margin]), o.pipeRadius, o, ballRadius),
  };
}

/**
 * Coupelles à étages (voir windTower.js) : une rampe et un collecteur par étage, un seul
 * circuit. L'étage du bas porte les machines du réseau ; du côté du coude, une colonne monte
 * de rampe en rampe et une autre de collecteur en collecteur.
 * @param tiers [{ targets, y, z }] de bas en haut, chacun comme pour buildCupRow ; tous de
 *   même largeur (`options.span`) et régulièrement en retrait, si bien que les colonnes sont droites
 * @returns une rangée ordinaire : stations et billes de tous les étages (`station.tier`)
 */
export function buildTieredRow(tiers, spacing, options) {
  return joinRows(tiers.map((t) => buildCupRow(t.targets, t, spacing, options)));
}

/**
 * Trajet d'une bille dans le tuyau de verre de la rangée (repère local) : du bout de la rampe au pied de la
 * buse `p` (`feed`), ou du pied du cornet `p` au bout du collecteur (`back`). Une rampe ou un
 * collecteur de plus (touches noires, étages) passe par le bout du coude, où tous se raccordent.
 */
export function rowRun(row, kind, p) {
  const E = kind === 'feed' ? row.risers.feed[row.risers.feed.length - 1] : row.risers.back[0];
  const Out = row.backAt;
  const same = Math.abs(p[1] - E[1]) < 1e-3 && Math.abs(p[2] - E[2]) < 1e-3;
  const pts = same ? [p, E] : [p, [Out, p[1], p[2]], [Out, E[1], E[2]], ...(kind === 'feed' ? [E] : [])];
  const path = pts.filter((q, i) => !i || Math.hypot(...q.map((v, k) => v - pts[i - 1][k])) > 1e-6);
  return kind === 'feed' ? path.reverse() : path;
}

/** Vie la plus longue d'une bille après sa première frappe (tenue ou sauts sur place compris). */
const afterOf = (stations) => Math.max(...stations.map((st) => st.after)) + Math.max(0, ...stations.flatMap((st) => st.shots.map((h) => h.hold ?? 0)));

/** Réunit des rangées de même largeur en une seule : celle du bas porte les machines du réseau. */
export function joinRows(rows) {
  const base = rows[0];
  rows.forEach((r, k) => r.stations.forEach((st) => (st.tier = k)));
  const stations = rows.flatMap((r) => r.stations);
  const index = new Map(stations.map((st, i) => [st, i]));
  const shots = rows.flatMap((r) => r.shots.map((s) => ({ ...s, index: index.get(s.station) }))).sort((a, b) => a.time - b.time);
  const Out = base.backAt;
  const In = base.loop[0][0];
  const ramp = (r) => r.stations[0].feed.points[0];
  const drain = (r) => r.stations[0].drain.points.at(-1);
  const upper = rows.slice(1);
  const pipes = upper.flatMap((r) => [ramp(r), drain(r)].map(([, y, z]) => [[In, y, z], [Out, y, z]]));
  const columns = [ramp, drain].map((end) => rows.map((r) => [Out, end(r)[1], end(r)[2]]));
  for (const c of upper.length ? columns : []) for (let k = c.length - 1; k > 0; k--) pipes.push([c[k], c[k - 1]]);
  const e = base.extent;
  return {
    ...base,
    stations,
    shots,
    pipes,
    columns,
    maxBalls: maxConcurrent(shots),
    before: Math.max(...rows.map((r) => r.before)),
    after: Math.max(...rows.map((r) => r.after)),
    extent: {
      ...e,
      maxZ: Math.max(...rows.map((r) => r.extent.maxZ)),
      backZ: Math.min(...rows.map((r) => r.extent.backZ)),
      minZ: Math.min(...rows.map((r) => r.extent.minZ)),
      frontZ: Math.max(...rows.map((r) => r.extent.frontZ)),
      top: Math.max(...rows.map((r) => r.extent.top)),
    },
  };
}

/**
 * Station dont la coupelle est sur l'instrument, au point `H` (centre de la bille posée) : la
 * buse et le cornet de la station de référence `ref` ne bougent pas (rampe et collecteur
 * communs) ; la palette glisse sur l'axe de la buse jusqu'à la hauteur d'où la parabole tombe
 * dans la coupelle presque à la verticale ; à la fin de la note, la bille est éjectée en
 * cloche jusqu'au cornet, où elle entre dans son axe. Garde `ref` si rien ne convient.
 */
function onTarget(ref, H, lift, o, ballRadius) {
  const top = ref.kick ? ref.kick.from : null;
  if (!top) return ref;
  const R0 = ref.feed.points[0];
  const C = ref.catch;
  const m = unit(ref.vCatch);
  const g = GRAVITY;
  let best = null;
  for (let rise = 0.12; rise <= 0.9; rise += 0.02)
    for (let T = 0.3; T <= 0.9; T += 0.01) {
      const D = [H[0], top[1] + rise, top[2]];
      const v0 = [0, (H[1] - D[1] + 0.5 * g * T * T) / T, (H[2] - D[2]) / T];
      const vIn = [0, v0[1] - g * T, v0[2]];
      // Arrivée dans la coupelle : plongeante (au plus 30° de la verticale).
      const slope = Math.atan2(Math.abs(vIn[2]), -vIn[1]);
      if (vIn[1] >= 0 || slope > Math.max(0.52, o.slope + 0.05)) continue;
      // La palette doit vraiment dévier la bille (voir withKick).
      const s = Math.hypot(v0[1], v0[2]);
      if (Math.hypot(v0[1] - s, v0[2]) < 0.3 * s) continue;
      const score = -Math.abs(slope - o.slope) - 0.4 * Math.abs(rise - o.kick) - 0.2 * T;
      if (!best || score > best.score) best = { score, D, v0, vIn, T, rise };
    }
  if (!best) return ref;
  // Éjection : la cloche la plus basse (la plus courte) qui entre encore dans le cornet près de
  // son axe ; elle passe sous la bille suivante, qui arrive de haut.
  const out0 = [H[0], H[1] + lift, H[2]];
  let ej = null;
  for (let t = 0.3; t <= 1.3; t += 0.005) {
    const vOut = [0, (C[1] - out0[1] + 0.5 * g * t * t) / t, (C[2] - out0[2]) / t];
    const vC = [0, vOut[1] - g * t, vOut[2]];
    const cos = (vC[1] * m[1] + vC[2] * m[2]) / Math.hypot(vC[1], vC[2]);
    if (vOut[1] > 0.5 && cos > Math.cos(0.35)) {
      ej = { cos, t, vOut, vC };
      break;
    }
    if (!ej || cos > ej.cos) ej = { cos, t, vOut, vC };
  }
  const strike = { hit: H, normal: [0, 1, 0], vIn: best.vIn, v0: best.v0, mouth: best.D, vOut: ej.vOut, catch: C, vCatch: ej.vC, flightIn: best.T, flightOut: ej.t, restitution: 0 };
  const k = withKick(strike, best.rise, top[1] - R0[1]);
  if (!k) return ref;
  const station = buildStation(k.strike, { ballRadius, feed: k.feed, drain: ref.drain.points, hide: o.hide });
  Object.assign(station, { out0, cupTravel: o.cupTravel });
  station.exitMargin = exitClearance(station, o);
  return station;
}

/**
 * Délai minimal entre l'éjection d'une bille et l'arrivée de la suivante dans la même coupelle,
 * pour que la bille qui repart ne heurte pas celle qui arrive (leurs paraboles se croisent).
 */
function exitClearance(st, o) {
  const need = 2 * st.ballRadius * 1.08;
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  const hold = 1;
  for (let e = 0.05; e < 1.5; e += 0.01) {
    let ok = true;
    // Bille A tenue de 0 à hold puis éjectée ; bille B arrive à hold + e.
    for (let t = hold - 0.05; t < hold + e + 0.02 && ok; t += 1 / 480) {
      if (!stationBall(st, t, a, hold) || !stationBall(st, t - hold - e, b, hold)) continue;
      ok = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) >= need;
    }
    if (ok) return e;
  }
  return 1.5;
}

/**
 * Circuit d'une rangée : collecteur, coude et montée, rampe ; poteaux et entretoise ; et
 * les deux machines du réseau (voir circuits.js). L'alimentation entre par le bout de la
 * rampe du côté In (W0, ou W1 avec `mirror`), le retour sort par le bout du collecteur côté
 * Out, à travers le coude. `loop[0]` est le bout du collecteur côté In.
 */
function circuit(first, W0, W1, R, o, ballRadius) {
  const mirror = !!o.mirror;
  const [, yc, zc] = first.drain.points[first.drain.points.length - 1];
  const [, ym, zm] = first.feed.points[0];
  // In : côté de l'alimentation ; Out : côté du coude et du retour ; dir : de l'un vers l'autre.
  const [In, Out, dir] = mirror ? [W1, W0, -1] : [W0, W1, 1];
  const machines = planCircuit({ feedEnd: [In, ym, zm], feedSide: -dir, backStart: [Out, yc, zc], backSide: dir, ballRadius, recipe: o.recipe ?? CIRCUIT_RECIPES[0], ride: o.ride, rear: o.rear });
  const e = machines.extent;
  return {
    loop: fillet(
      [
        [In, yc, zc],
        [Out, yc, zc],
        [Out, yc, zm],
        [Out, ym, zm],
        [In, ym, zm],
      ],
      0.15,
    ),
    posts: [
      [In, ym - R, zm],
      [Out, yc - R, zm],
    ],
    strut: [
      [In, yc, zm],
      [In, yc, zc],
    ],
    // Tracés des billes dans les machines : l'alimentation monte du sol jusqu'au bout de la
    // rampe ; le retour part du bout du collecteur et finit au sol.
    risers: { feed: machines.feed.points, back: machines.back.points },
    machines,
    backAt: Out,
    dir,
    extent: {
      minX: Math.min(W0 - R, e.minX),
      maxX: Math.max(W1 + R, e.maxX),
      maxZ: Math.max(Math.abs(zm), Math.abs(zc)) + R,
      machineZ: e.maxZ,
      minZ: Math.min(zm - R, zc - R, e.minZ), // encombrement signé, de l'arrière…
      frontZ: Math.max(zm + R, zc + R, e.frontZ), // … à l'avant
      // Ce qui dépasse le plus à l'arrière de la rangée (z < 0) : collecteur, rampe ou machines.
      backZ: Math.min(zm - R, zc - R, e.minZ),
      ride: e.ride,
      top: Math.max(ym, first.mouth[1] + (first.kick ? 0.12 : 0), e.top) + R + 0.05, // palette de renvoi comprise
    },
  };
}

// --- Touches : cibles horizontales alimentées par une même rampe -------------------------
//
// La bille tombe sur la touche, qui s'enfonce et actionne son marteau ; elle rebondit
// vers l'avant et tombe dans un cornet. Touches blanches et noires ne sont pas frappées
// à la même profondeur : chaque groupe a sa rangée de cornets et son collecteur, mais
// toutes les buses sortent de la même rampe (chaque buse est orientée pour cela).

export const KEYROW_DEFAULTS = { ...ROW_DEFAULTS, flightIn: 0.26, drop: 0.33, maxBall: 0.035 };
/** Gouttière de réception (catchStyle 'trough') : profondeur du fond sous le centre des billes à l'arrivée. */
export const TROUGH_DEPTH = 0.1;

/**
 * @param groups [{ targets: [{ x, hits }], y, z, axis: { y, z } }] un groupe par profondeur de frappe
 *   (y, z : surface frappée) ; axis : axe de la rampe de ses buses. Deux groupes dont les cibles
 *   s'intercalent (blanches et noires) ont des rampes à des hauteurs différentes : leurs buses ne se gênent pas.
 * @param spacing écart entre deux cibles voisines d'un même groupe
 */
export function buildKeyRow(groups, spacing, options = {}) {
  const o = { ...KEYROW_DEFAULTS, ...options };
  const ballRadius = Math.min(o.maxBall, spacing * 0.3);
  const tubeRadius = ballRadius + 0.014;
  const hornRadius = Math.max(tubeRadius, Math.min(0.1, spacing / 2 - 0.004));
  const T = o.flightIn;
  const catchY = Math.min(...groups.map((g) => g.y)) + ballRadius - o.drop;
  const live = groups.filter((g) => g.targets.length);
  let collectorY = null;
  const sets = live.map((g) => {
    const axis = g.axis;
    const stations = g.targets.map((target) => {
      const hit = [target.x, g.y + ballRadius, g.z];
      // Vitesse de sortie : dans l'axe de la buse, qui part de la rampe (voir l'en-tête).
      const d = [0, hit[1] - axis.y + 4.9 * T * T, hit[2] - axis.z];
      const speed = (Math.hypot(d[1], d[2]) - o.reach) / T;
      const v0 = unit(d).map((c) => c * speed);
      const vIn = [0, v0[1] - 9.8 * T, v0[2]];
      const strike = planStrike({ hit, normal: [0, 1, 0], vIn, flightIn: T, restitution: o.restitution, flightOut: fallTime(-o.restitution * vIn[1], hit[1] - catchY) });
      const m = unit(strike.vCatch);
      // Tous les collecteurs à la même hauteur : ils se rejoignent au bout du clavier.
      collectorY ??= strike.catch[1] + m[1] * o.reach;
      // Gouttière : la bille y tombe, puis file à la verticale par un trou du fond, où elle disparaît.
      const trough = o.catchStyle === 'trough';
      const drain = trough ? [strike.catch, [strike.catch[0], collectorY, strike.catch[2]]] : [strike.catch, along(strike.catch, m, (collectorY - strike.catch[1]) / m[1])];
      const station = buildStation(strike, { ballRadius, feed: [[target.x, axis.y, axis.z], strike.mouth], drain, hide: o.hide, ...(trough ? { hideOut: TROUGH_DEPTH - ballRadius } : {}) });
      station.shots = assignShots(station, target.hits);
      station.target = target;
      return station;
    });
    return stations;
  });
  const stations = sets.flat();
  if (pruneConflicts(stations, 2 * ballRadius * 1.06) && !o.slim) {
    // Des demi-tons joués presque ensemble : avec des billes un peu plus fines, celles de deux cibles voisines se
    // croisent sans se toucher, et chaque note garde la sienne.
    const xs = stations.map((st) => st.hit[0]).sort((a, b) => a - b);
    const near = Math.min(...xs.map((x, i) => (i && x - xs[i - 1] > 1e-6 ? x - xs[i - 1] : Infinity)));
    if (near / 2.13 > 0.6 * ballRadius) return buildKeyRow(groups, spacing, { ...options, maxBall: Math.min(ballRadius, near / 2.13), slim: true });
  }
  const shots = rowShots(stations);
  const xs = stations.map((st) => st.hit[0]);
  const [W0, W1] = o.span ?? [Math.min(...xs) - o.margin, Math.max(...xs) + o.margin];
  // Le circuit part du collecteur le plus en avant ; les autres s'y raccordent au coude.
  const ends = sets.map((set) => set[0].drain.points[1]);
  const front = sets[ends.indexOf(ends.reduce((a, b) => (b[2] > a[2] ? b : a)))][0];
  // … et monte jusqu'à la rampe la plus haute ; les autres rampes s'y raccordent de même.
  const ramps = sets.map((set) => set[0].feed.points[0]);
  const top = ramps.reduce((a, b) => (b[1] > a[1] ? b : a));
  const c = circuit({ drain: front.drain, feed: { points: [top] }, mouth: front.mouth }, W0, W1, o.pipeRadius, o, ballRadius);
  // Bout bouché du côté des colonnes, raccord au coude de l'autre côté.
  const [In, Out] = o.mirror ? [W1, W0] : [W0, W1];
  const extra = [...ends.filter((e) => e !== front.drain.points[1]), ...ramps.filter((e) => e !== top)].map((e) => [
    [In, e[1], e[2]],
    [Out, e[1], e[2]],
  ]);
  return {
    kind: 'keys',
    catchStyle: o.catchStyle ?? 'horns',
    troughDepth: TROUGH_DEPTH,
    options: o,
    ballRadius,
    tubeRadius,
    hornRadius,
    stations,
    shots,
    maxBalls: maxConcurrent(shots),
    before: Math.max(...stations.map((st) => st.before)),
    after: afterOf(stations),
    ...c,
    pipes: extra,
  };
}

/**
 * Retire les billes qui toucheraient celle d'une cible voisine (demi-tons joués presque
 * ensemble sur deux rangées qui s'intercalent) : la première arrivée garde la sienne. Rend leur nombre.
 */
function pruneConflicts(stations, need) {
  const all = stations.flatMap((station) => station.shots.map((shot) => ({ shot, station }))).sort((a, b) => a.shot.time - b.shot.time);
  const kept = [];
  const longest = Math.max(0, ...all.map((c) => lastHop(c.shot)));
  const p = [0, 0, 0];
  const q = [0, 0, 0];
  for (const cand of all) {
    const st = cand.station;
    let clash = false;
    for (let i = kept.length - 1; i >= 0 && !clash; i--) {
      const other = kept[i];
      const gap = cand.shot.time - other.shot.time;
      if (gap > st.before + other.station.after + longest) break;
      if (other.station === st || Math.abs(other.station.hit[0] - st.hit[0]) >= need) continue;
      for (let dt = -st.before; dt < st.after + (cand.shot.hold ?? 0) && !clash; dt += 1 / 240) {
        if (!stationBall(st, dt, p, cand.shot.hold, cand.shot.hops) || !stationBall(other.station, dt + gap, q, other.shot.hold, other.shot.hops)) continue;
        clash = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < need;
      }
    }
    if (clash) st.shots.splice(st.shots.indexOf(cand.shot), 1);
    else kept.push(cand);
  }
  return all.length - kept.length;
}

/**
 * Rangée jouée de loin (voir planPasses) : ses billes arrivent en lob depuis une batterie au
 * sol. Elle perd sa rampe de buses, sa montée et sa machine d'alimentation ; restent les
 * cibles, les cornets, le collecteur et la machine de retour. Modifie la rangée en place.
 */
export function remoteRow(row) {
  const R = row.options.pipeRadius;
  const [In, yc, zc] = row.loop[0];
  const Out = row.backAt;
  row.remote = true;
  row.loop = [
    [In, yc, zc],
    [Out, yc, zc],
  ];
  // Poteaux en retrait des bouts : la machine de retour part du bout du collecteur, côté Out.
  const d = row.dir ?? 1;
  row.posts = [
    [In + d * 0.3, yc - R, zc],
    [Out - d * 0.4, yc - R, zc],
  ];
  row.strut = null;
  row.risers = { ...row.risers, feed: null };
  row.machines = { ...row.machines, feed: { points: [], pieces: [], parts: [], reservoir: null } };
  return row;
}
