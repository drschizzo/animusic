// Machines d'alimentation et de retour d'une rangée de billes : module pur (sans Three.js).
//
//   alimentation, au bout de la rampe : la bille sort du sol (réseau), un élévateur la monte plus
//     haut que la rampe, puis elle redescend par un module de descente jusqu'au bout de la rampe ;
//   retour : elle sort du bout du collecteur, monte à 3 m et traverse toute la largeur de
//     l'instrument, derrière lui, avant de rejoindre le sol (voir ride.js).
// Élévateurs : 'screw' (colonne de verre et vis d'Archimède), 'corkscrew' (tube de verre
// enroulé autour d'un mât, soufflé). Descentes : 'cascade' (rails en lacets, épingles de
// verre, sur un panneau), 'helix' (spirale de rails ouverts autour d'un mât), 'wheel' (la
// bille descend sur la jante d'une roue qui tourne, tenue par un rail de garde), 'vortex' (une
// vasque où la bille tourne en spirale jusqu'au goulot, voir vortex.js), 'loops' (un tube de
// verre soufflé qui fait deux loopings, l'un derrière l'autre, tenus par un portique).
//
// Rien n'est simulé : la bille parcourt l'alimentation à vitesse constante (voir trunks.js), les
// roues et les vis tournent à la vitesse qui va avec.
//
// Repère d'une baie : u s'éloigne du bout de la rangée (u = 0 au bout), y vers le haut, z
// comme l'instrument. La vue et le réseau reçoivent les tracés déjà convertis en x local.

import { fillet } from './ballistics.js';
import { planRide, placeRide } from './ride.js';
import { vortex, vortexLead } from './vortex.js';

/** Tuyau d'arrivée d'un réservoir : hauteur de sa crosse au-dessus de la colonne, et son pied (repère de l'instrument). */
export const RESERVOIR_TOP = 0.12;
export function reservoirInlet(part, ball) {
  const off = ball + 0.104;
  return [part.at[0] + part.away[0] * (part.side ?? 1) * off, 0, part.at[2] + part.away[1] * off];
}

export const CIRCUIT_DEFAULTS = {
  tube: 0.058, // rayon des tubes de verre
  rail: 0.0075, // rayon d'un rail
  slope: 0.085, // pente des rails de la cascade
  hairpin: 0.078, // rayon des épingles de la cascade
  helixR: 0.21, // rayon de la spirale de descente
  helixPitch: 0.24, // pas de cette spirale
  corkR: 0.13, // rayon du tire-bouchon
  corkPitch: 0.3,
  resHeight: 1.5, // hauteur de la colonne du réservoir d'alimentation
  resRadius: 0.06, // rayon de cette colonne
  bowlR: 0.25, // première orbite dans la vasque
  bowlDepth: 0.3,
  loopR: 0.21, // rayon des loopings
  loopPitch: 0.15, // décalage en profondeur d'un looping au suivant
};

/** Combinaisons : alimentation (élévateur puis descente) et parcours de retour (voir ride.js). */
export const CIRCUIT_RECIPES = [
  { feed: ['screw', 'vortex'], back: 'coaster' },
  { feed: ['corkscrew', 'helix'], back: 'leap' },
  { feed: ['screw', 'wheel'], back: 'bounce' },
  { feed: ['corkscrew', 'cascade'], back: 'bowls' },
  { feed: ['screw', 'loops'], back: 'corkscrew' },
  { feed: ['corkscrew', 'vortex'], back: 'loops' },
  { feed: ['screw', 'helix'], back: 'bowls' },
  { feed: ['corkscrew', 'wheel'], back: 'corkscrew' },
  { feed: ['corkscrew', 'cascade'], back: 'bounce' },
];

// Décalage par type d'instrument : deux instruments voisins n'ont pas les mêmes machines.
const KIND_OFFSET = { keys: 0, bass: 1, plucked: 2, winds: 3, laser: 4, pads: 5, bells: 2, glass: 1, choir: 3, tesla: 4, steelpan: 5, kalimba: 0, foley: 2, marimba: 3, bowed: 0 };

/** Combinaison d'une instance : son type et sa variante (voir l'arrangeur). */
export function recipeFor(kind, variant = 0) {
  return CIRCUIT_RECIPES[((KIND_OFFSET[kind] ?? 0) + variant) % CIRCUIT_RECIPES.length];
}

const TAU = 2 * Math.PI;
const STEP = 0.03;

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const lerp3 = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];

function straight(a, b) {
  const n = Math.max(1, Math.ceil(dist(a, b) / STEP));
  return Array.from({ length: n + 1 }, (_, i) => lerp3(a, b, i / n));
}

/** Arc dans le plan vertical (u, y) à z constant, de l'angle a0 à a1. */
function arcUY([cu, cy], z, r, a0, a1) {
  const n = Math.max(2, Math.ceil((Math.abs(a1 - a0) * r) / STEP));
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return [cu + r * Math.cos(a), cy + r * Math.sin(a), z];
  });
}

/** Hélice d'axe vertical (cu, cz), de l'angle a0 à a1 (sens direct dans le plan u, z), y de y0 à y1. */
function helix([cu, cz], r, a0, a1, y0, y1) {
  const n = Math.max(2, Math.ceil((Math.abs(a1 - a0) * r) / STEP));
  return Array.from({ length: n + 1 }, (_, i) => {
    const f = i / n;
    const a = a0 + (a1 - a0) * f;
    return [cu + r * Math.cos(a), y0 + (y1 - y0) * f, cz + r * Math.sin(a)];
  });
}

/** Tracé fait de morceaux : chaque morceau a son rendu (verre, rails, roue…). */
class Track {
  constructor() {
    this.points = [];
    this.pieces = [];
  }

  add(look, pts, extra = {}) {
    const last = this.points[this.points.length - 1];
    const body = last && dist(last, pts[0]) < 1e-6 ? pts.slice(1) : pts;
    this.points.push(...body);
    this.pieces.push({ look, points: last ? [last, ...body] : pts, ...extra });
    return pts[pts.length - 1];
  }
}

// --- Élévateurs ----------------------------------------------------------------------

/**
 * Élévateur d'alimentation : du sol jusqu'à E, où la bille repart dans la direction h
 * (horizontale, [hu, hz]). La colonne (ou l'axe du tire-bouchon) est à `d` derrière E.
 */
function feedLift(track, parts, kind, E, h, d, o) {
  const pre = [E[0] - h[0] * d, E[1], E[2] - h[1] * d];
  if (kind === 'corkscrew') {
    const r = o.corkR;
    const a1 = Math.atan2(-h[0], h[1]); // tangente de sortie = h
    const c = [pre[0] - r * Math.cos(a1), pre[2] - r * Math.sin(a1)];
    const turns = Math.max(1.5, E[1] / o.corkPitch);
    const pts = helix(c, r, a1 - TAU * turns, a1, 0, E[1]);
    track.add('glass', [...pts, ...straight(pts[pts.length - 1], E).slice(1)]);
    parts.push({ type: 'mast', at: [c[0], 0, c[1]], top: E[1] + 0.12, radius: 0.03 });
    parts.push({ type: 'blower', at: [c[0], 0, c[1]] });
    return { at: c, reach: r + o.tube };
  }
  const bend = Math.min(0.12, d * 0.9);
  const pts = fillet([[pre[0], 0, pre[2]], pre, E], bend, 0.02);
  track.add('glass', pts);
  parts.push({ type: 'screw', at: [pre[0], 0, pre[2]], height: E[1] - bend - 0.02 });
  return { at: [pre[0], pre[2]], reach: o.tube + 0.03 };
}

/**
 * Réservoir de l'alimentation : colonne de verre graduée, à côté de l'élévateur, du côté
 * opposé au module de descente (`away` de `center` vers l'élévateur). Le réseau y livre les
 * billes quelques secondes avant leur montée ; l'élévateur les reprend par le bas (voir
 * scheduleTrunks) : son niveau annonce ce que l'instrument va jouer.
 */
function reservoir(parts, lift, center, o) {
  let [au, az] = [lift.at[0] - center[0], lift.at[1] - center[1]];
  const l = Math.hypot(au, az) || 1;
  [au, az] = [au / l, az / l];
  const gap = lift.reach + o.resRadius + 0.08;
  const at = [lift.at[0] + au * gap, 0, lift.at[1] + az * gap];
  parts.push({ type: 'reservoir', at, height: o.resHeight, radius: o.resRadius, away: [au, az] });
  return at;
}

// --- Descentes -------------------------------------------------------------------------

/**
 * Cascade : rails en lacets dans le plan z, épingles de verre aux bouts, sur un panneau
 * posé derrière (−z). `from` : début du rail du haut ; les rails alternent entre uLo et uHi.
 * Rend les jambes (rails) et épingles ; le dernier rail va jusqu'à `endU`.
 */
function cascadeLegs({ uLo, uHi, n, yLow, endU, firstU, z, dirLast }, o) {
  const s = o.slope;
  const rh = o.hairpin;
  // De bas en haut : la jambe 0 est la dernière parcourue, de uFar vers endU.
  const legs = [];
  const startOf0 = dirLast < 0 ? uHi : uLo;
  let ys = yLow + s * Math.abs(startOf0 - endU);
  legs.unshift({ a: [startOf0, ys], b: [endU, yLow] });
  for (let k = 1; k < n; k++) {
    const yEnd = ys + 2 * rh;
    // Sens de la jambe k : alterne avec la suivante.
    const heading = (k % 2 === 1 ? -dirLast : dirLast) > 0 ? 1 : -1;
    const [ua, ub] = heading > 0 ? [uLo, uHi] : [uHi, uLo];
    const last = k === n - 1;
    const uStart = last ? firstU : ua;
    ys = yEnd + s * Math.abs(ub - uStart);
    legs.unshift({ a: [uStart, ys], b: [ub, yEnd] });
  }
  const pieces = [];
  legs.forEach((leg, i) => {
    pieces.push(['rails', straight([leg.a[0], leg.a[1], z], [leg.b[0], leg.b[1], z])]);
    if (!legs[i + 1]) return;
    // Épingle : demi-cercle vertical vers le bas, du côté où le rail finit (en avant de son cap).
    const c = [leg.b[0], leg.b[1] - rh];
    const forward = leg.b[0] > leg.a[0];
    pieces.push(['glass', arcUY(c, z, rh, Math.PI / 2, forward ? -Math.PI / 2 : (3 * Math.PI) / 2)]);
  });
  return { pieces, top: legs[0].a[1], legs };
}

/** Panneau de la cascade, de uLo à uHi (épingles comprises), derrière les rails (−z). */
function cascadeBoard(parts, legs, z, o, back, uLo, uHi) {
  const u0 = uLo - o.hairpin - 0.04;
  const u1 = uHi + o.hairpin + 0.04;
  const top = Math.max(...legs.map((l) => l.a[1])) + 0.1;
  // Le panneau ne couvre que les rails ; deux pieds le portent jusqu'à l'estrade.
  const bottom = Math.max(0, Math.min(...legs.map((l) => Math.min(l.a[1], l.b[1]))) - o.ballR - 0.1);
  const zb = z - back;
  parts.push({ type: 'board', min: [u0, bottom, zb - 0.012], max: [u1, top, zb + 0.012] });
  if (bottom > 0.05)
    for (const u of [u0 + 0.06, u1 - 0.06]) {
      parts.push({ type: 'rod', a: [u, 0, zb - 0.03], b: [u, bottom + 0.05, zb - 0.03], radius: 0.02 });
      parts.push({ type: 'foot', at: [u, 0, zb - 0.03] });
    }
  // Équerres : du dessous de chaque rail jusqu'au panneau, aux deux tiers de chaque jambe.
  for (const l of legs)
    for (const f of [0.25, 0.75]) {
      const u = l.a[0] + (l.b[0] - l.a[0]) * f;
      if (u < u0 + 0.03 || u > u1 - 0.03) continue;
      const y = l.a[1] + (l.b[1] - l.a[1]) * f - o.ballR - 0.012;
      parts.push({ type: 'rod', a: [u, y, z], b: [u, y, zb + 0.012], radius: 0.007 });
    }
}

/** Pied sous un rail droit, à l'abscisse u (le rail va de a à b, à z constant). */
function railPost(parts, a, b, u, o) {
  const f = (u - a[0]) / (b[0] - a[0]);
  const y = a[1] + (b[1] - a[1]) * f - o.ballR - o.rail - 0.02;
  parts.push({ type: 'rod', a: [u, 0, a[2]], b: [u, y, a[2]], radius: 0.014 });
  parts.push({ type: 'foot', at: [u, 0, a[2]] });
}

/** Alimentation par cascade : rail du haut cap −u, dernier rail jusqu'au bout de la rampe. */
function feedCascade(track, parts, lift, A, o) {
  const uLo = 0.36;
  const uHi = 1.0;
  const firstU = uHi + 0.16;
  const { pieces, legs } = cascadeLegs({ uLo, uHi, n: 3, yLow: A[1], endU: A[0], firstU, z: A[2], dirLast: -1 }, o);
  const E = [firstU, legs[0].a[1], A[2]];
  const at = feedLift(track, parts, lift, E, [-1, 0], lift === 'corkscrew' ? 0.2 : 0.18, o);
  for (const [look, pts] of pieces) track.add(look, pts);
  cascadeBoard(parts, legs, A[2], o, 0.11, uLo, uHi);
  reservoir(parts, at, [(uLo + uHi) / 2, A[2]], o);
}

/** Alimentation par spirale : la bille tourne autour d'un mât en descendant, puis file vers la rampe. */
function feedHelix(track, parts, lift, A, o) {
  const r = o.helixR;
  const c = [0.56, A[2] - r];
  const yEnd = A[1] + o.slope * (c[0] - A[0]);
  const turns = 1.75;
  const a1 = Math.PI / 2; // sortie au point (c.u, A.z), cap −u
  const a0 = a1 - TAU * turns; // entrée : cap +z
  const yTop = yEnd + turns * o.helixPitch;
  const spiral = helix(c, r, a0, a1, yTop, yEnd);
  const E = spiral[0];
  const h = [-Math.sin(a0), Math.cos(a0)];
  const at = feedLift(track, parts, lift, E, h, lift === 'corkscrew' ? 0.52 : 0.36, o);
  reservoir(parts, at, c, o);
  track.add('rails', spiral);
  track.add('rails', straight(spiral[spiral.length - 1], A));
  railPost(parts, spiral[spiral.length - 1], A, 0.24, o);
  parts.push({ type: 'mast', at: [c[0], 0, c[1]], top: yTop + 0.14, radius: 0.035, arms: { r, a0, a1, y0: yTop, y1: yEnd } });
}

/** Alimentation par roue : la bille se pose en haut de la jante, descend côté extérieur, repart en bas vers la rampe. */
function feedWheel(track, parts, lift, A, o) {
  const b = o.ballR;
  const R = 0.3;
  const uw = 0.66;
  const cy = A[1] + R + b;
  const top = [uw, cy + R + b, A[2]];
  const jog = [uw - 0.16, top[1], A[2] - 0.16];
  const at = feedLift(track, parts, lift, jog, [0, 1], lift === 'corkscrew' ? 0.24 : 0.2, o);
  reservoir(parts, at, [uw, A[2]], o);
  track.add('glass', fillet([jog, [uw - 0.16, top[1], A[2]], top], 0.12, 0.02));
  track.add('wheel', arcUY([uw, cy], A[2], R + b, Math.PI / 2, -Math.PI / 2), { wheel: true });
  track.add('rails', straight([uw, A[1], A[2]], A));
  railPost(parts, [uw, A[1], A[2]], A, 0.22, o);
  parts.push({ type: 'wheel', center: [uw, cy, A[2]], radius: R, ball: b, spin: -1, guide: [Math.PI / 2, -Math.PI / 2] });
}

/** Spirale dans une vasque d'axe (cu, cz), à partir de l'angle a0 (sens direct dans le plan u, z), bord à la hauteur y. */
function bowl([cu, cz], a0, y, o) {
  const v = vortex({ b: o.ballR, rho0: o.bowlR, rho1: Math.max(0.004, o.tube - o.ballR - 0.004), depth: o.bowlDepth, turns: 2.6 });
  const n = Math.ceil((TAU * 2.6 * o.bowlR) / STEP);
  const pts = Array.from({ length: n + 1 }, (_, i) => {
    const q = v.at(i / n);
    return [cu + q.rho * Math.cos(a0 + q.a), y + q.y, cz + q.rho * Math.sin(a0 + q.a)];
  });
  return { pts, part: { type: 'bowl', at: [cu, 0, cz], y, profile: v.profile, lip: v.lip, neck: o.tube } };
}

/** Couloir d'entrée d'une vasque : deux rails, de `p` (au-dessus de la lèvre) à la paroi, cap [hu, hz]. */
function bowlEntry(p, [hu, hz], lead) {
  return Array.from({ length: 7 }, (_, k) => {
    const f = k / 6;
    return [p[0] + hu * lead.length * f, p[1] - lead.rise * f * f, p[2] + hz * lead.length * f];
  });
}

/** Alimentation par vasque : la bille y tourne, tombe dans le goulot et file vers la rampe. */
function feedVortex(track, parts, lift, A, o) {
  const lead = vortexLead(o.ballR, o.bowlR);
  const c = [0.62, A[2]];
  const y = A[1] + o.bowlDepth + 0.17;
  const E = [c[0] + o.bowlR, y + lead.rise, c[1] - lead.length];
  const at = feedLift(track, parts, lift, E, [0, 1], lift === 'corkscrew' ? 0.46 : 0.26, o);
  reservoir(parts, at, c, o);
  track.add('rails', bowlEntry(E, [0, 1], lead), { ties: true });
  const { pts, part } = bowl(c, 0, y, o);
  track.add('bowl', pts);
  const end = pts[pts.length - 1];
  const neck = [c[0], end[1] - 0.04, c[1]];
  track.add('glass', fillet([end, neck, [c[0], A[1], c[1]], A], 0.1, 0.02));
  parts.push({ ...part, legs: [0.7, 2.2, -2.2] });
}

/** Deux loopings dans le plan (u, y), à partir de P (au bas du premier), cap `s` (±u), décalés de `dz` à chaque tour. */
function loopTwice(P, s, dz, o) {
  const r = o.loopR;
  const n = Math.ceil((2 * TAU * r) / STEP);
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = (2 * TAU * i) / n;
    return [P[0] + s * r * Math.sin(a), P[1] + r * (1 - Math.cos(a)), P[2] + (dz * a) / TAU];
  });
}

/** Portique des loopings : deux poteaux, de part et d'autre, et une barre d'où pendent deux brides. */
function loopGantry(parts, P, s, dz, o) {
  const r = o.loopR;
  const top = P[1] + 2 * r + o.tube + 0.09;
  const z = [P[2] + 0.5 * dz, P[2] + 1.5 * dz];
  const ends = [Math.min(...z, P[2], P[2] + 2 * dz) - 0.14, Math.max(...z, P[2], P[2] + 2 * dz) + 0.14];
  for (const e of ends) {
    parts.push({ type: 'rod', a: [P[0], 0, e], b: [P[0], top + 0.02, e], radius: 0.016 });
    parts.push({ type: 'foot', at: [P[0], 0, e] });
  }
  // Bagues chromées sur les flancs et au bas de chaque boucle : le verre se lit même vide.
  for (const k of [0, 1])
    for (const [du, dy, f, upright] of [[1, 1, 0.25, true], [-1, 1, 0.75, true], [0, 0, 0, false]]) parts.push({ type: 'collar', at: [P[0] + s * du * r, P[1] + dy * r, P[2] + dz * (k + f)], upright });
  parts.push({ type: 'rod', a: [P[0], top, ends[0]], b: [P[0], top, ends[1]], radius: 0.013 });
  for (const h of z) {
    parts.push({ type: 'rod', a: [P[0], top, h], b: [P[0], P[1] + 2 * r + o.tube, h], radius: 0.009 });
    parts.push({ type: 'collar', at: [P[0], P[1] + 2 * r, h] });
  }
}

/** Alimentation par double looping : l'air pousse la bille deux fois sur elle-même avant la rampe. */
function feedLoops(track, parts, lift, A, o) {
  const dz = -o.loopPitch;
  const P = [0.44, A[1], A[2] - 2 * dz];
  const E = [P[0] + 0.43, A[1], P[2]];
  const top = [E[0], A[1] + 2 * o.loopR + 0.12, E[2]];
  const at = feedLift(track, parts, lift, top, [-1, 0], lift === 'corkscrew' ? 0.36 : 0.22, o);
  reservoir(parts, at, [P[0], P[2]], o);
  // Du haut de l'élévateur, un plongeon donne l'élan.
  const low = [E[0] - 0.12, A[1], E[2]];
  track.add('glass', fillet([top, [low[0], top[1], E[2]], low, P], 0.1, 0.02));
  const pts = loopTwice(P, -1, dz, o);
  track.add('glass', pts);
  track.add('glass', straight(pts[pts.length - 1], A));
  loopGantry(parts, P, -1, dz, o);
}

const FEEDS = { cascade: feedCascade, helix: feedHelix, wheel: feedWheel, vortex: feedVortex, loops: feedLoops };

/**
 * Machines d'une rangée.
 * @param feedEnd [x, y, z] bout de la rampe (le tracé s'arrête juste avant) ; feedSide : signe de x vers
 *   l'extérieur de ce bout de rangée
 * @param backStart [x, y, z] bout du collecteur (la bille en sort) ; backSide : idem
 * @param recipe { feed: [élévateur, descente], back: parcours de retour } ; ride { z, lane, top } : ligne, hauteur et crête du parcours
 * @returns tracés (`feed`, `back`, en x local), pièces de décor de chaque baie et encombrement
 */
export function planCircuit({ feedEnd, feedSide, backStart, backSide, ballRadius, recipe, ride, rear = backStart[2] < 0 }, options = {}) {
  const o = { ...CIRCUIT_DEFAULTS, ...options, ballR: ballRadius };
  const lip = o.tube + 0.012;
  const bay = (x0, side, build, anchor) => {
    const track = new Track();
    const parts = [];
    build(track, parts, anchor, o);
    return placeRide({ points: track.points, pieces: track.pieces, parts }, x0, side);
  };
  const [fl, fd] = recipe.feed;
  const feed = bay(feedEnd[0], feedSide, (track, parts, A) => FEEDS[fd](track, parts, fl, A, o), [lip, feedEnd[1], feedEnd[2]]);
  // La rampe reçoit la bille au bout du tracé : il finit à l'entrée de la rampe, cap vers la rangée.
  // Le parcours de retour passe derrière la rangée ; il ne déborde du bout de l'alimentation que
  // si ses machines ne sont pas sur sa ligne.
  const width = Math.abs(backStart[0] - feedEnd[0]);
  // Rangée basse aux coupelles à l'arrière : la voie passe au-dessus et derrière elle ; sinon, dans
  // le vide derrière l'instrument, visible à travers lui.
  const r = rear ? { z: backStart[2] - 0.55, lane: 1.75, top: 3.5, loopR: 0.42, helixR: 0.25, bowlR: 0.28, ...ride } : { z: -1.05, lane: 0.85, top: 3.2, ...ride };
  const nearest = Math.min(...feed.points.map((p) => p[2]), ...feed.parts.flatMap((p) => [p.at, p.center, p.min, p.a, p.b].filter(Boolean).map((q) => q[2] - (p.lip?.[0] ?? 0.05))));
  const trip = planRide({ S: [0, backStart[1], backStart[2]], end: nearest > r.z + 0.45 ? width + 1.1 : width - 0.1, z: r.z, lane: r.lane, top: Math.max(r.top, backStart[1] + 0.6), ball: ballRadius, style: recipe.back }, r);
  const back = placeRide(trip, backStart[0], -backSide);

  // Encombrement : tracés, rayon des tubes compris, et pièces (panneaux, roues, mâts).
  const e = { minX: Infinity, maxX: -Infinity, maxZ: 0, minZ: Infinity, frontZ: -Infinity, top: 0, rideTop: 0 }; // rideTop : crête du parcours, derrière l'instrument
  let level = 'top';
  // Emprise du parcours de retour (repère de la rangée) : le reste de l'estrade est plus bas que lui.
  const zone = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity, top: 0 };
  const grow = (x, y, z, pad) => {
    e.minX = Math.min(e.minX, x - pad);
    e.maxX = Math.max(e.maxX, x + pad);
    e.maxZ = Math.max(e.maxZ, Math.abs(z) + pad);
    e.frontZ = Math.max(e.frontZ, z + pad);
    e.minZ = Math.min(e.minZ, z - pad); // côté arrière (z < 0), signé
    e[level] = Math.max(e[level], y + pad);
  };
  for (const b of [feed, back]) {
    level = b === back ? 'rideTop' : 'top';
    if (b === back)
      for (const p of b.points) {
        if (p[2] > r.z + 0.35) continue; // la traversée, du collecteur à la voie, reste basse
        zone.x0 = Math.min(zone.x0, p[0] - 0.2);
        zone.x1 = Math.max(zone.x1, p[0] + 0.2);
        zone.z0 = Math.min(zone.z0, p[2] - 0.2);
        zone.z1 = Math.max(zone.z1, p[2] + 0.2);
      }
    for (const p of b.points) grow(...p, o.tube + 0.01);
    for (const part of b.parts) {
      if (part.min) {
        grow(...part.min, 0);
        grow(...part.max, 0);
      }
      if (part.type === 'wheel') {
        const [x, y, z] = part.center;
        grow(x, y, z, part.radius + 2 * part.ball + 0.06);
        grow(x, 0, z - 0.2, 0.36); // chevalet
      }
      if (part.type === 'bowl') grow(part.at[0], part.y, part.at[2], part.lip[0] + 0.09);
      if (part.type === 'pad') grow(...part.at, part.radius + 0.02);
      if (part.type === 'hoop') grow(...part.at, part.radius + 0.02);
      if (part.type === 'rod') for (const p of [part.a, part.b]) grow(...p, 0.03);
      if (part.type === 'mast') grow(part.at[0], part.top, part.at[2], 0.06);
      if (part.type === 'blower') grow(part.at[0], 0.2, part.at[2], 0.12);
      if (part.type === 'reservoir') {
        grow(part.at[0], part.height + 0.17, part.at[2], part.radius + 0.2);
        grow(part.at[0] + part.away[0] * part.side * 0.16, part.height + 0.17, part.at[2] + part.away[1] * 0.16, 0.12);
      }
    }
  }
  zone.top = e.rideTop;
  return { feed, back, extent: { ...e, ride: zone } };
}
