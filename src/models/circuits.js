// Machines d'alimentation et de retour d'une rangée de billes : module pur (sans Three.js).
//
// Chaque instrument à rangée a deux baies, une à chaque bout de la rangée :
//   alimentation : la bille sort du sol (réseau), un élévateur la monte plus haut que la
//     rampe, puis elle redescend par un module de descente jusqu'au bout de la rampe ;
//   retour : elle sort du bout du collecteur, un élévateur la remonte, puis un module de
//     descente la ramène au sol, où le réseau la reprend.
// Élévateurs : 'screw' (colonne de verre et vis d'Archimède), 'corkscrew' (tube de verre
// enroulé autour d'un mât, soufflé). Descentes : 'cascade' (rails en lacets, épingles de
// verre, sur un panneau), 'helix' (spirale de rails ouverts autour d'un mât), 'wheel' (la
// bille descend sur la jante d'une roue qui tourne, tenue par un rail de garde).
//
// Rien n'est simulé : la bille parcourt le tracé à vitesse constante (voir trunks.js), les
// roues et les vis tournent à la vitesse qui va avec.
//
// Repère d'une baie : u s'éloigne du bout de la rangée (u = 0 au bout), y vers le haut, z
// comme l'instrument. La vue et le réseau reçoivent les tracés déjà convertis en x local.

import { fillet } from './ballistics.js';

export const CIRCUIT_DEFAULTS = {
  tube: 0.058, // rayon des tubes de verre
  rail: 0.0075, // rayon d'un rail
  slope: 0.085, // pente des rails de la cascade
  hairpin: 0.078, // rayon des épingles de la cascade
  helixR: 0.21, // rayon de la spirale de descente
  helixPitch: 0.24, // pas de cette spirale
  corkR: 0.13, // rayon du tire-bouchon
  corkPitch: 0.3,
  liftU: 0.3, // élévateur du retour : à cette distance du bout de la rangée
  resHeight: 1.5, // hauteur de la colonne du réservoir d'alimentation
  resRadius: 0.06, // rayon de cette colonne
  low: 0.2, // hauteur minimale d'un rail au-dessus de l'estrade
};

/** Combinaisons (alimentation, retour) : élévateur puis descente. */
export const CIRCUIT_RECIPES = [
  { feed: ['screw', 'cascade'], back: ['screw', 'helix'] },
  { feed: ['corkscrew', 'helix'], back: ['screw', 'wheel'] },
  { feed: ['screw', 'wheel'], back: ['corkscrew', 'cascade'] },
  { feed: ['corkscrew', 'cascade'], back: ['corkscrew', 'wheel'] },
  { feed: ['screw', 'helix'], back: ['corkscrew', 'helix'] },
  { feed: ['corkscrew', 'wheel'], back: ['screw', 'cascade'] },
];

// Décalage par type d'instrument : deux instruments voisins n'ont pas les mêmes machines.
const KIND_OFFSET = { keys: 0, bass: 1, plucked: 2, winds: 3, laser: 4, pads: 5, bells: 2, glass: 1, choir: 3, tesla: 4, steelpan: 5, kalimba: 0, foley: 2 };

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

/**
 * Élévateur de retour : depuis S (bout du collecteur, cap +u), il remonte à liftU jusqu'à
 * la hauteur de E, puis rejoint E (cap +u). Rend le point de sortie.
 */
function backLift(track, parts, kind, S, E, o) {
  const u = o.liftU;
  if (kind === 'corkscrew') {
    const r = o.corkR;
    const c = [u, S[2] + r];
    const entry = [u, S[1], S[2]];
    track.add('glass', straight(S, entry));
    // Sortie au même angle que l'entrée (cap +u) : un nombre entier de tours.
    const turns = Math.max(1, Math.round((E[1] - S[1]) / o.corkPitch));
    const pts = helix(c, r, -Math.PI / 2, -Math.PI / 2 + TAU * turns, S[1], E[1]);
    track.add('glass', pts);
    track.add('glass', straight(pts[pts.length - 1], E));
    parts.push({ type: 'mast', at: [c[0], 0, c[1]], top: E[1] + 0.12, radius: 0.03 });
    parts.push({ type: 'blower', at: [c[0], 0, c[1]] });
    return;
  }
  const pts = fillet([S, [u, S[1], S[2]], [u, E[1], S[2]], E], 0.09, 0.02);
  track.add('glass', pts);
  // La vis commence au-dessus du coude ; son moteur est sous le coude, porté par un pied.
  const motorY = S[1] - o.tube - 0.035;
  parts.push({ type: 'screw', at: [u, S[1] + 0.09, S[2]], height: E[1] - S[1] - 0.2, motorAt: [u, motorY, S[2]] });
  parts.push({ type: 'rod', a: [u, 0, S[2]], b: [u, motorY - 0.03, S[2]], radius: 0.026 });
  parts.push({ type: 'foot', at: [u, 0, S[2]] });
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

/** Retour par cascade : du haut de l'élévateur, lacets vers l'extérieur, puis plongeon au sol. */
function backCascade(track, parts, lift, S, o) {
  const uLo = 0.7;
  const uHi = 1.22;
  const firstU = 0.48;
  const endU = uHi + o.hairpin + 0.16;
  let n = 3;
  let res;
  for (;;) {
    res = cascadeLegs({ uLo, uHi, n, yLow: o.low + 0.02, endU, firstU, z: S[2], dirLast: 1 }, o);
    if (res.top >= S[1] + 0.32 || n >= 9) break;
    n += 2;
  }
  const E = [firstU, res.legs[0].a[1], S[2]];
  backLift(track, parts, lift, S, E, o);
  for (const [look, pts] of res.pieces) track.add(look, pts);
  const end = res.legs[res.legs.length - 1].b;
  track.add('glass', fillet([[end[0], end[1], S[2]], [end[0] + 0.12, end[1], S[2]], [end[0] + 0.12, 0, S[2]]], 0.08, 0.02));
  cascadeBoard(parts, res.legs, S[2], o, 0.11, uLo, uHi);
}

/** Retour par spirale : la bille fait plusieurs tours autour d'un mât jusqu'au ras de l'estrade. */
function backHelix(track, parts, lift, S, o) {
  const r = o.helixR;
  const c = [0.86, S[2] + r];
  const yTop = Math.max(S[1] + 0.42, 0.95);
  const yEnd = o.low - 0.04;
  const turns = Math.max(1.5, (yTop - yEnd) / o.helixPitch);
  const a0 = -Math.PI / 2; // entrée cap +u
  const a1 = a0 + TAU * turns;
  const E = [c[0], yTop, S[2]];
  backLift(track, parts, lift, S, E, o);
  const spiral = helix(c, r, a0, a1, yTop, yEnd);
  track.add('rails', spiral);
  const end = spiral[spiral.length - 1];
  const t = [-Math.sin(a1), Math.cos(a1)];
  const out = [end[0] + t[0] * 0.14, end[1], end[2] + t[1] * 0.14];
  track.add('glass', fillet([end, out, [out[0], 0, out[2]]], 0.07, 0.02));
  parts.push({ type: 'mast', at: [c[0], 0, c[1]], top: yTop + 0.14, radius: 0.035, arms: { r, a0, a1, y0: yTop, y1: yEnd } });
}

/** Retour par roue : en haut de la jante, descente côté extérieur, puis plongeon sous la roue. */
function backWheel(track, parts, lift, S, o) {
  const b = o.ballR;
  const uw = 0.92;
  const yTop = Math.max(S[1] + 0.36, 0.92);
  const R = Math.min(0.36, (yTop - o.low) / 2 - b);
  const cy = yTop - R - b;
  const yBottom = cy - R - b;
  const E = [uw, yTop, S[2]];
  backLift(track, parts, lift, S, E, o);
  track.add('wheel', arcUY([uw, cy], S[2], R + b, Math.PI / 2, -Math.PI / 2), { wheel: true });
  track.add('glass', fillet([[uw, yBottom, S[2]], [uw - 0.16, yBottom, S[2]], [uw - 0.16, 0, S[2]]], 0.08, 0.02));
  parts.push({ type: 'wheel', center: [uw, cy, S[2]], radius: R, ball: b, spin: -1, guide: [Math.PI / 2, -Math.PI / 2] });
}

const FEEDS = { cascade: feedCascade, helix: feedHelix, wheel: feedWheel };
const BACKS = { cascade: backCascade, helix: backHelix, wheel: backWheel };

/**
 * Machines d'une rangée.
 * @param feedEnd [x, y, z] bout de la rampe (le tracé s'arrête juste avant) ; feedSide : signe de x vers
 *   l'extérieur de ce bout de rangée
 * @param backStart [x, y, z] bout du collecteur (la bille en sort) ; backSide : idem
 * @param recipe { feed: [élévateur, descente], back: [élévateur, descente] }
 * @returns tracés (`feed`, `back`, en x local), pièces de décor de chaque baie et encombrement
 */
export function planCircuit({ feedEnd, feedSide, backStart, backSide, ballRadius, recipe }, options = {}) {
  const o = { ...CIRCUIT_DEFAULTS, ...options, ballR: ballRadius };
  const lip = o.tube + 0.012;
  const bay = (x0, side, build, anchor) => {
    const track = new Track();
    const parts = [];
    build(track, parts, anchor, o);
    const toX = (p) => [x0 + side * p[0], p[1], p[2]];
    const conv = (part) => {
      const out = { ...part, side };
      for (const k of ['at', 'center', 'a', 'b']) if (part[k]) out[k] = toX(part[k]);
      if (part.min) {
        const [a, b] = [toX(part.min), toX(part.max)];
        out.min = [Math.min(a[0], b[0]), a[1], a[2]];
        out.max = [Math.max(a[0], b[0]), b[1], b[2]];
      }
      return out;
    };
    const out = parts.map(conv);
    return {
      points: track.points.map(toX),
      pieces: track.pieces.map((p) => ({ ...p, side, points: p.points.map(toX) })),
      parts: out,
      reservoir: out.find((p) => p.type === 'reservoir') ?? null,
    };
  };
  const [fl, fd] = recipe.feed;
  const [bl, bd] = recipe.back;
  const feed = bay(feedEnd[0], feedSide, (track, parts, A) => FEEDS[fd](track, parts, fl, A, o), [lip, feedEnd[1], feedEnd[2]]);
  // La rampe reçoit la bille au bout du tracé : il finit à l'entrée de la rampe, cap vers la rangée.
  const back = bay(backStart[0], backSide, (track, parts, S) => BACKS[bd](track, parts, bl, S, o), [0, backStart[1], backStart[2]]);

  // Encombrement : tracés, rayon des tubes compris, et pièces (panneaux, roues, mâts).
  const e = { minX: Infinity, maxX: -Infinity, maxZ: 0, minZ: 0, top: 0 };
  const grow = (x, y, z, pad) => {
    e.minX = Math.min(e.minX, x - pad);
    e.maxX = Math.max(e.maxX, x + pad);
    e.maxZ = Math.max(e.maxZ, Math.abs(z) + pad);
    e.minZ = Math.min(e.minZ, z - pad); // côté arrière (z < 0), signé
    e.top = Math.max(e.top, y + pad);
  };
  for (const b of [feed, back]) {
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
      if (part.type === 'mast') grow(part.at[0], part.top, part.at[2], 0.06);
      if (part.type === 'blower') grow(part.at[0], 0.2, part.at[2], 0.12);
      if (part.type === 'reservoir') {
        grow(part.at[0], part.height + 0.15, part.at[2], part.radius + 0.2);
        grow(part.at[0] + part.away[0] * part.side * 0.16, part.height + 0.15, part.at[2] + part.away[1] * 0.16, 0.1);
      }
    }
  }
  return { feed, back, extent: e };
}
