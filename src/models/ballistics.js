// Moteur de billes générique : module pur (aucune dépendance à Three.js).
//
// Une « station » joue une cible fixe (peau, cymbale, lame, corde…) : un tuyau crache la
// bille, elle vole en parabole, frappe la cible à l'instant exact de la note, rebondit
// (loi de réflexion, restitution e) et tombe dans un cornet qui l'avale. Toutes les
// billes d'une station suivent la même trajectoire, décalée dans le temps : tuyau et
// cornet sont donc fixes, et la position d'une bille ne dépend que de (t − instant de
// frappe). Rien n'est simulé : tout se calcule à n'importe quel instant.

import { upperBound } from '../core/util.js';

export const GRAVITY = 9.8;

const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Point d'une parabole partie de p à la vitesse v, dt secondes plus tard. */
export function ballistic(p, v, dt, out = [0, 0, 0]) {
  out[0] = p[0] + v[0] * dt;
  out[1] = p[1] + v[1] * dt - 0.5 * GRAVITY * dt * dt;
  out[2] = p[2] + v[2] * dt;
  return out;
}

/** Vitesse après rebond sur une surface de normale n : composante normale inversée × e. */
export function bounce(v, n, e) {
  return add(v, n, -(1 + e) * dot(v, n));
}

/** Durée pour descendre de `drop` (m, négatif = monter) en partant à la vitesse verticale vy (phase descendante). */
export function fallTime(vy, drop) {
  const disc = vy * vy + 2 * GRAVITY * drop;
  if (disc < 0) throw new Error('Hauteur jamais atteinte');
  return (vy + Math.sqrt(disc)) / GRAVITY;
}

/**
 * Polyligne aux angles arrondis en arcs de cercle de rayon `radius` (réduit si un
 * segment est trop court). Les extrémités et leurs directions sont conservées.
 */
export function fillet(corners, radius, step = 0.03) {
  const out = [corners[0]];
  for (let i = 1; i < corners.length - 1; i++) {
    const [A, B, C] = [corners[i - 1], corners[i], corners[i + 1]];
    const u = unit(sub(B, A));
    const w = unit(sub(C, B));
    const theta = Math.acos(Math.min(1, Math.max(-1, dot(u, w))));
    if (theta < 1e-3) {
      out.push(B);
      continue;
    }
    const room = 0.48 * Math.min(len(sub(B, A)), len(sub(C, B)));
    const tl = Math.min(radius * Math.tan(theta / 2), room);
    const r = tl / Math.tan(theta / 2);
    const P1 = add(B, u, -tl);
    const nrm = unit(add(w, u, -dot(w, u)));
    const O = add(P1, nrm, r);
    const n = Math.max(2, Math.ceil((r * theta) / step));
    for (let k = 0; k <= n; k++) {
      const phi = (theta * k) / n;
      out.push(add(add(O, nrm, -r * Math.cos(phi)), u, r * Math.sin(phi)));
    }
  }
  out.push(corners[corners.length - 1]);
  return out;
}

/** Polyligne paramétrée par l'abscisse curviligne (ou par les abscisses `given` de ses points, croissantes). */
export function polyline(points, given = null) {
  const cum = given ?? [0];
  if (!given) for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + len(sub(points[i], points[i - 1])));
  const length = cum[cum.length - 1];
  return {
    points,
    cum,
    length,
    pointAt(s, out = [0, 0, 0]) {
      s = Math.min(length, Math.max(0, s));
      let lo = 0;
      let hi = cum.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] <= s) lo = mid;
        else hi = mid;
      }
      const f = (s - cum[lo]) / Math.max(1e-9, cum[hi] - cum[lo]);
      const a = points[lo];
      const b = points[hi];
      out[0] = a[0] + (b[0] - a[0]) * f;
      out[1] = a[1] + (b[1] - a[1]) * f;
      out[2] = a[2] + (b[2] - a[2]) * f;
      return out;
    },
    /** Direction (unitaire) de la polyligne à l'abscisse s. */
    tangentAt(s) {
      const a = this.pointAt(Math.max(0, s - 1e-3));
      const b = this.pointAt(Math.min(length, s + 1e-3));
      return unit(sub(b, a));
    },
  };
}

/**
 * Frappe par une bille, calculée à l'envers depuis l'impact.
 * @param hit centre de la bille à l'impact
 * @param normal normale (unitaire) de la surface frappée, vers la bille
 * @param vIn vitesse de la bille juste avant l'impact
 * @param flightIn durée du vol entre la bouche du tuyau et l'impact
 * @param restitution part de la vitesse normale rendue par le rebond
 * @param flightOut durée du vol entre l'impact et le cornet
 * @returns bouche du tuyau (mouth, v0), rebond (vOut), cornet (catch, vCatch)
 */
export function planStrike({ hit, normal, vIn, flightIn, restitution, flightOut }) {
  const v0 = [vIn[0], vIn[1] + GRAVITY * flightIn, vIn[2]];
  const mouth = [hit[0] - v0[0] * flightIn, hit[1] - v0[1] * flightIn + 0.5 * GRAVITY * flightIn * flightIn, hit[2] - v0[2] * flightIn];
  const vOut = bounce(vIn, normal, restitution);
  const caught = ballistic(hit, vOut, flightOut);
  const vCatch = [vOut[0], vOut[1] - GRAVITY * flightOut, vOut[2]];
  return { hit, normal, vIn, v0, mouth, vOut, catch: caught, vCatch, flightIn, flightOut, restitution };
}

/**
 * Station complète : une frappe, plus le trajet de la bille dans le tuyau avant la
 * bouche (`feed`, polyligne qui finit à la bouche, dans l'axe de v0) et dans le cornet
 * après la capture (`drain`, polyligne qui part du cornet, dans l'axe de vCatch). La
 * bille naît cachée à `hide` m de la bouche et disparaît à `hide` m dans le cornet.
 */
/**
 * Renvoi : au lieu de viser sa cible, la buse tire la bille à la verticale, `rise` m sous la
 * bouche prévue ; à cet endroit une palette inclinée la renvoie (choc élastique) avec la
 * vitesse prévue. La trajectoire vers la cible ne change pas. Renvoie la frappe complétée de
 * `kick` { from, v, T, at, normal } et le bout du tuyau d'alimentation (vertical, sous la buse).
 */
/** Temps (s) qu'il reste à la bille, à l'abscisse s d'un trajet horaire, pour atteindre la bouche. */
function feedClockAt(path, s) {
  const { cum, timeTo: T, speeds: v } = path;
  let i = 0;
  while (i < cum.length - 2 && cum[i + 1] < s) i++;
  const L = cum[i + 1] - cum[i];
  const u = L > 0 ? (s - cum[i]) / L : 0;
  // Accélération constante sur le segment : temps écoulé depuis son début pour parcourir u·L.
  const a = (v[i + 1] * v[i + 1] - v[i] * v[i]) / (2 * Math.max(1e-9, L));
  const d = u * L;
  const dt = Math.abs(a) < 1e-6 ? d / Math.max(0.05, v[i]) : (Math.sqrt(Math.max(0, v[i] * v[i] + 2 * a * d)) - v[i]) / a;
  return T[i] - dt;
}

/** Point d'un trajet horaire où se trouve la bille `tau` s avant la bouche. */
function feedPointAt(path, tau, out) {
  const { cum, timeTo: T, speeds: v } = path;
  if (tau >= T[0]) return path.pointAt(0, out);
  let lo = 0;
  let hi = T.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (T[mid] >= tau) lo = mid;
    else hi = mid;
  }
  const L = cum[hi] - cum[lo];
  const dt = T[lo] - tau; // depuis le début du segment
  const a = (v[hi] * v[hi] - v[lo] * v[lo]) / (2 * Math.max(1e-9, L));
  const d = Math.min(L, v[lo] * dt + 0.5 * a * dt * dt);
  return path.pointAt(cum[lo] + Math.max(0, d), out);
}

export function withKick(strike, rise, reach) {
  const s = len(strike.v0);
  const vb = [0, s, 0];
  const d = sub(strike.v0, vb);
  if (len(d) < 0.3 * s) return null; // déjà presque vertical : pas de palette
  const normal = unit(d);
  const from = [strike.mouth[0], strike.mouth[1] - rise, strike.mouth[2]];
  const u0 = Math.sqrt(s * s + 2 * GRAVITY * rise);
  const kick = { from, v: [0, u0, 0], T: (u0 - s) / GRAVITY, at: strike.mouth, normal };
  return { strike: { ...strike, kick }, feed: [[from[0], from[1] - reach, from[2]], from] };
}

/**
 * `feedSpeeds` (facultatif) : vitesse de la bille à chaque point de `feed` (tremplins : lente
 * dans l'ascenseur, accélérée par la descente) ; sans elle, la vitesse de sortie tout du long.
 */
export function buildStation(strike, { ballRadius, feed, drain, hide = 0.3, hideOut = hide, feedSpeeds = null }) {
  const feedPath = polyline(feed);
  const drainPath = polyline(drain);
  const speedIn = len(strike.kick ? strike.kick.v : strike.v0);
  const speedOut = len(strike.vCatch);
  const hideIn = Math.min(hide, feedPath.length);
  hideOut = Math.min(hideOut, drainPath.length);
  // Horaire du trajet : temps restant jusqu'à la bouche à chaque point (accélération constante par segment).
  let feedT = null;
  if (feedSpeeds) {
    feedT = new Array(feed.length).fill(0);
    for (let i = feed.length - 2; i >= 0; i--) feedT[i] = feedT[i + 1] + (feedPath.cum[i + 1] - feedPath.cum[i]) / Math.max(0.05, (feedSpeeds[i] + feedSpeeds[i + 1]) / 2);
    feedPath.timeTo = feedT;
    feedPath.speeds = feedSpeeds;
  }
  const hideTime = feedT ? feedClockAt(feedPath, feedPath.length - hideIn) : hideIn / speedIn;
  const station = {
    ...strike,
    ballRadius,
    feed: feedPath,
    drain: drainPath,
    speedIn,
    speedOut,
    hideIn,
    hideOut,
    /** Vie d'une bille autour de l'instant de frappe : de −before à +after. */
    before: strike.flightIn + (strike.kick?.T ?? 0) + hideTime,
    after: strike.flightOut + hideOut / speedOut,
  };
  // Écart minimal entre deux frappes : coûteux, calculé à la première lecture (les passes
  // essaient bien des stations qu'elles n'utilisent pas).
  let minGap;
  Object.defineProperty(station, 'minGap', {
    get: () => (minGap ??= minShotGap(station)),
    set: (v) => (minGap = v),
    enumerable: true,
    configurable: true,
  });
  return station;
}

/**
 * Coupelle à poussoir (stations `cup`) : décalage vertical de la coupelle, et de la bille
 * qu'elle porte, dt secondes après l'arrivée d'une bille tenue `hold` secondes. Le poids
 * de la bille l'enfonce (rebond amorti) ; à la fin de la note elle remonte d'un coup sec
 * et éjecte la bille.
 */
export function cupLift(station, dt, hold, hops = null) {
  if (hops && dt >= 0) {
    // Entre deux sauts sur place, le poussoir s'enfonce puis donne son coup sec, comme à la fin d'une note.
    const k = hopAt(hops, dt);
    const from = k ? hops[k - 1] : 0;
    return cupLift(station, dt - from, k < hops.length ? hops[k] - from - hopTime(station, hops[k] - from) : hold - from);
  }
  const D = station.cupTravel;
  if (dt < 0) return 0;
  if (dt >= hold) return 0.4 * D * Math.exp(-(dt - hold) * 25);
  const settle = -D * (1 - Math.exp(-30 * dt) * Math.cos(38 * dt));
  const w = Math.min(0.05, hold / 2);
  const x = (dt - (hold - w)) / w;
  const pop = x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
  return settle * (1 - pop) + 0.4 * D * pop;
}

/**
 * Sauts sur place. Deux notes trop serrées pour que deux billes se croisent sur la même cible sont jouées par une
 * seule : elle retombe où elle a frappé, et c'est sa retombée qui joue la note suivante. Sur une coupelle, le
 * poussoir la relance ; sur une lame, une touche ou une peau, elle rebondit à peine, comme une baguette qui roule.
 * `hops` : instants des retombées, en secondes après la première frappe.
 */
export const HOP = { merge: 0.03, high: 0.17, share: 0.8, reach: 0.24 }; // (s) en deçà, une même frappe ; vol le plus long ; part de l'écart passée en l'air ; écart au-delà duquel elle ne ressaute plus
const hopTime = (station, gap) => (station.cup ? Math.min(HOP.high, HOP.share * gap) : gap);
/** Rang du saut en cours, dt secondes après la première frappe (hops.length : plus aucun). */
const hopAt = (hops, dt) => {
  let k = 0;
  while (k < hops.length && dt >= hops[k]) k++;
  return k;
};
function hopLift(station, dt, hold, hops) {
  const k = hopAt(hops, dt);
  if (k === hops.length) return cupLift0(station, dt, hold, hops);
  const T = hopTime(station, hops[k] - (k ? hops[k - 1] : 0));
  const left = hops[k] - dt;
  if (left >= T) return cupLift0(station, dt, hold, hops);
  return 0.4 * (station.cupTravel ?? 0) * (left / T) + 0.5 * GRAVITY * left * (T - left);
}
const cupLift0 = (station, dt, hold, hops) => (station.cup ? cupLift(station, dt, hold, hops) : 0);

/**
 * Corde qui prend la bille (stations `spring` : direction, unitaire et horizontale, d'où la bille vient). Sur une cible
 * verticale, la bille gardait toute sa chute : de face, elle passait devant la corde sans rien heurter à l'œil, et
 * n'en restait qu'un éclair. La corde plie, freine la chute, puis relance la bille devant elle, vers le haut ; elle
 * retombe dans le même cornet. `hold` : ce que ce détour ajoute au vol direct, d'autant plus court que la note
 * suivante est proche (voir springShots).
 */
export const SPRING = { contact: 0.06, holds: [0.42, 0.34, 0.26, 0.18, 0.1, 0] };

/**
 * Durée du contact entre la bille et la corde, pour un détour de `hold` s. Elle descend avec la corde : le contact est
 * plus bref si le pied de celle-ci est proche (`slip` : ce qu'elle peut glisser sans toucher la cheville). `slip` nul :
 * une cloche, qui ne plie pas, ou une corde couchée au-dessus d'une autre ; la bille en repart aussitôt.
 */
export const springContact = (station, hold) => station.slip === 0 ? 0 : Math.min(SPRING.contact, 0.5 * hold, (1.6 * Math.max(0.004, station.slip ?? 1)) / Math.max(0.1, -station.vIn[1]));

/** Élan de la bille quand la corde la relâche, pour qu'elle retombe dans son cornet à hold + flightOut. */
function springThrow(station, hold, out) {
  const { hit, vIn, catch: to, spring: n } = station;
  const c = springContact(station, hold);
  const tau = hold + station.flightOut - c;
  const depth = dot(sub(to, hit), n) / tau; // vers le cornet, d'une allure constante
  const into = dot(vIn, n);
  for (let k = 0; k < 3; k++) {
    const g = k === 1 ? 0.5 * GRAVITY * tau * tau : 0;
    const slide = vIn[k] - into * n[k]; // le long de la corde
    const way = to[k] - hit[k] - depth * tau * n[k];
    out[k] = depth * n[k] + (way - 0.5 * c * slide + g) / (tau + 0.5 * c);
  }
  return out;
}

const _w = [0, 0, 0];
function springBall(station, dt, hold, out) {
  const { hit, vIn, spring: n } = station;
  const c = springContact(station, hold);
  const w = springThrow(station, hold, _w);
  const away = dot(w, n);
  const into = dot(vIn, n);
  const u = c > 0 ? Math.min(1, dt / c) : 1;
  const free = Math.max(0, dt - c);
  // En travers, la corde plie puis se redresse ; le long, elle freine la bille puis la renvoie.
  const bend = c * u * (1 - u) * (into * (1 - u) - away * u) + away * free;
  for (let k = 0; k < 3; k++) {
    const [a, b] = [vIn[k] - into * n[k], w[k] - away * n[k]];
    out[k] = hit[k] + bend * n[k] + c * (a * u + 0.5 * (b - a) * u * u) + b * free;
  }
  out[1] -= 0.5 * GRAVITY * free * free;
  return out;
}

/** Creux que la bille fait dans sa corde, dt s après la frappe : { depth (m), rise : où, le long de la corde, depuis le point frappé }, ou null. */
export function springDent(station, dt, hold = 0) {
  if (!station.spring || station.slip === 0 || !(hold > 0) || dt < 0 || dt > springContact(station, hold)) return null;
  const p = springBall(station, dt, hold, [0, 0, 0]);
  return { depth: -dot(sub(p, station.hit), station.spring), rise: p[1] - station.hit[1] };
}

/**
 * Écarts (s) à partir desquels une bille qui fait un détour de `a` s ne gêne plus la suivante, qui en fait un de
 * `b` s, pour tous les détours de SPRING.holds. L'écart décroît par pas de 20 ms et les billes se comparent toutes
 * les 5 ms : les deux trajets tombent toujours sur les mêmes instants, relevés une fois pour toutes.
 */
function springGaps(st) {
  const need = 2 * st.ballRadius * 1.1;
  const p = [0, 0, 0];
  const track = (from, step, n, hold) => {
    const out = new Float64Array(3 * n).fill(NaN); // (NaN : bille cachée, jamais trop près)
    for (let i = 0; i < n; i++) if (stationBall(st, from + i * step, p, hold)) out.set(p, 3 * i);
    return out;
  };
  const steps = (hold) => Math.ceil((hold + st.before + st.after) * 200) + 1;
  const firsts = SPRING.holds.map((a) => a && track(a + st.after, -1 / 200, steps(a), a)); // depuis sa fin, à rebours
  const nexts = SPRING.holds.map((b) => track(-st.before, 1 / 200, steps(b), b)); // depuis son départ
  return SPRING.holds.map((a, i) =>
    nexts.map((Q) => {
      if (!a) return 0;
      const P = firsts[i];
      let gap = a + st.before + st.after;
      for (let last = 4; gap > 0.04; last += 4, gap -= 0.02) {
        const n = Math.min(last, Q.length / 3);
        for (let k = 0; k < n; k++) {
          const [u, v] = [3 * (last - k), 3 * k];
          if ((P[u] - Q[v]) ** 2 + (P[u + 1] - Q[v + 1]) ** 2 + (P[u + 2] - Q[v + 2]) ** 2 < need * need) return gap;
        }
      }
      return gap;
    }),
  );
}

const gaps = new Map(); // forme d'une station → écarts entre deux détours
/** Donne à chaque bille d'une corde le plus long détour que lui laisse la note suivante. */
export function springShots(st) {
  if (!st.spring || !st.shots.length) return st.shots;
  const rel = (p) => sub(p, st.hit).map((v) => v.toFixed(3));
  const key = [(st.slip ?? 1).toFixed(2), rel(st.mouth), rel(st.catch), st.vIn.map((v) => v.toFixed(3)), st.flightIn.toFixed(3), st.ballRadius.toFixed(4), st.before.toFixed(3), st.after.toFixed(3)].join();
  let table = gaps.get(key);
  if (!table) gaps.set(key, (table = springGaps(st)));
  let next = null;
  for (let i = st.shots.length - 1; i >= 0; i--) {
    const s = st.shots[i];
    const gap = next ? next.time - s.time : Infinity;
    const j = next ? SPRING.holds.indexOf(next.hold) : 0;
    // (Elle rejoint aussi le collecteur avant la suivante.)
    const k = SPRING.holds.findIndex((h, q) => !h || (table[q][j] <= gap && h + st.minGap <= gap + (next?.hold ?? 0)));
    s.hold = SPRING.holds[k];
    next = s;
  }
  return st.shots;
}

/** Dernière retombée d'une bille (0 : elle ne saute pas). */
export const lastHop = (shot) => shot.hops?.[shot.hops.length - 1] ?? 0;

/**
 * Centre de la bille d'une station, dt secondes après (ou avant, dt < 0) sa frappe.
 * @param hold durée pendant laquelle la bille reste posée sur sa cible (coupelles : la durée de la note)
 * @returns false hors de sa vie (bille cachée dans le tuyau ou le cornet)
 */
export function stationBall(station, dt, out = [0, 0, 0], hold = 0, hops = null) {
  if (dt < -station.before || dt >= hold + station.after) return false;
  const kT = station.kick ? station.kick.T : 0;
  if (dt < -station.flightIn - kT) {
    // Dans le tuyau : vitesse de sortie constante, le long de son axe (ou selon l'horaire du trajet).
    if (station.feed.timeTo) feedPointAt(station.feed, -station.flightIn - kT - dt, out);
    else station.feed.pointAt(station.feed.length - (-station.flightIn - kT - dt) * station.speedIn, out);
  } else if (dt < -station.flightIn) ballistic(station.kick.from, station.kick.v, dt + station.flightIn + kT, out); // vers la palette de renvoi
  else if (dt < 0) ballistic(station.mouth, station.v0, dt + station.flightIn, out);
  else if (station.spring && hold > 0 && dt < hold + station.flightOut) springBall(station, dt, hold, out);
  else if (dt < hold) {
    out[0] = station.hit[0];
    out[1] = station.hit[1] + (hops ? hopLift(station, dt, hold, hops) : cupLift(station, dt, hold));
    out[2] = station.hit[2];
  } else if (dt - hold < station.flightOut) ballistic(station.out0 ?? station.hit, station.vOut, dt - hold, out);
  else station.drain.pointAt((dt - hold - station.flightOut) * station.speedOut, out);
  return true;
}

/** Plus petite distance entre deux billes d'une même station frappant à `gap` s d'écart. */
export function shotClearance(station, gap, step = 1 / 480) {
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  let min = Infinity;
  for (let dt = -station.before; dt < station.after + gap; dt += step) {
    if (!stationBall(station, dt, a) || !stationBall(station, dt - gap, b)) continue;
    min = Math.min(min, len(sub(a, b)));
  }
  return min;
}

/** Plus petit écart entre deux frappes pour que leurs billes ne se touchent jamais. */
function minShotGap(station) {
  const need = 2 * station.ballRadius * 1.08;
  const b = [0, 0, 0];
  // La première bille, relevée une fois ; la seconde passe aux mêmes points, `gap` s plus tard.
  const seen = [];
  for (let dt = -station.before; dt < station.after; dt += 1 / 480) {
    const a = [0, 0, 0];
    if (stationBall(station, dt, a)) seen.push([dt, a]);
  }
  const meets = ([dt, a], gap) => stationBall(station, dt - gap, b) && (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2 < need * need;
  // Là où deux billes se touchaient à l'écart d'avant, elles se touchent encore presque toujours : on y regarde d'abord.
  let culprit = null;
  for (let gap = 0.02; gap < 1; gap += 0.004) {
    if (culprit && meets(culprit, gap)) continue;
    culprit = seen.find((s) => meets(s, gap));
    if (!culprit) return gap;
  }
  return 1;
}

/**
 * Frappes servies par une bille. Celles qui suivent la précédente de trop près pour que deux billes passent
 * sans se toucher (roulement, trémolo) sont jouées par la même, qui saute sur place (voir HOP) ; sur une cible
 * verticale, où elle ne peut pas retomber, elles n'en ont pas.
 */
export function assignShots(station, hits) {
  const shots = [];
  const flat = station.normal[1] > 0.5;
  let last = -Infinity; // dernier contact
  for (const h of hits) {
    if (h.time - last < station.minGap) {
      if (!flat || h.time - last < HOP.merge) continue;
      const k = shots.length - 1;
      if (!shots[k].hops) shots[k] = { ...shots[k], hops: [] };
      shots[k].hops.push((shots[k].hold = h.time - shots[k].time));
    } else shots.push(h);
    last = h.time;
  }
  return shots;
}

/**
 * Notes tenues servies par une coupelle : une bille par note, posée jusqu'à la fin de la note ou jusqu'à ce qu'il
 * faille laisser la place à la suivante ; à moins de `need` s d'écart, la même bille ressaute (voir HOP).
 * @param notes [{ start, end, velocity, track }] triées ; leave : délai entre l'éjection et la bille suivante
 */
export function holdShots(notes, { need, leave, minHold }) {
  const shots = [];
  for (const n of notes) {
    const last = shots[shots.length - 1];
    const long = Math.max(minHold, n.end - n.start);
    const gap = last ? n.start - last.time - lastHop(last) : Infinity;
    if (gap < need) {
      const dt = n.start - last.time;
      if (gap >= HOP.merge) (last.hops ??= []).push(dt);
      last.hold = Math.max(last.hold, dt + long);
      continue;
    }
    if (last) last.hold = Math.max(lastHop(last) + minHold, Math.min(last.hold, n.start - last.time - leave));
    shots.push({ time: n.start, hold: long, velocity: n.velocity, track: n.track });
  }
  return shots;
}

/** Billes d'une rangée, toutes stations réunies, dans l'ordre des frappes. */
export const rowShots = (stations) =>
  stations.flatMap((station, index) => station.shots.map(({ time, track, velocity, hold, hops }) => ({ time, track, velocity, ...(hold !== undefined && { hold }), ...(hops && { hops }), station, index }))).sort((a, b) => a.time - b.time);

/** Nombre maximal de billes en vie en même temps, pour des listes de { time, station }. */
export function maxConcurrent(shots) {
  const events = [];
  for (const s of shots) events.push([s.time - s.station.before, 1], [s.time + (s.hold ?? 0) + s.station.after, -1]);
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let alive = 0;
  let max = 0;
  for (const [, d] of events) max = Math.max(max, (alive += d));
  return max;
}
