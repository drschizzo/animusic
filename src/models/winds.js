// Vents (cuivres, anches, flûtes) : module pur.
//
// Un tuyau par hauteur jouée. Le son naît du souffle : une soupape s'ouvre juste
// avant la note (anticipation), l'air passe pendant toute sa durée et sort par le
// pavillon (cuivres, anches) ou par le haut du tuyau (flûtes de Pan), puis la soupape
// se referme. Le style dépend du timbre de la piste :
//   brass : cors dorés à pavillon évasé, piston enfoncé pendant la note ;
//   reed  : corps noir et pavillon argenté (clarinette, saxophone) ;
//   flute : flûte de Pan, tuyaux verticaux argentés soufflés par une buse.
//
// Coordonnées locales : x le long de la rangée, y vers le haut, z vers le public.

import { recipeFor } from './circuits.js';
import { lerp, controlAt, byPitch, pitchRow, upperBound } from '../core/util.js';
import { cupLift } from './ballistics.js';
import { sustainState } from './pipes.js';
import { buildCupRow, CUP_DEFAULTS } from './ballRow.js';

export const WIND_DEFAULTS = {
  spacing: 0.34,
  maxWidth: 5.2,
  lenLow: 1.5, // longueur du tuyau le plus grave
  lenHigh: 0.55,
  attack: 0.05,
  release: 0.16,
  anticipation: 0.15,
  player: 'valves', // 'valves' = la soupape s'ouvre seule, 'balls' = une bille dans une coupelle tient la note
  cupY: 1.0,
  cupFront: 0.65, // flûtes : coupelles devant les tuyaux
  cupBack: -0.95, // cors et anches : derrière, du côté des pistons (le pavillon occupe l'avant)
};

/**
 * Variantes d'une instance à l'autre (voir l'arrangeur) : facture et disposition des tuyaux
 * (windsView.js : `finish`, `fan` = ouverture en éventail, `tilt` = élévation des pavillons)
 * et circuit des billes (hauteur des coupelles, côté des colonnes).
 */
export const WIND_VARIANTS = [
  { finish: 0, fan: 0, tilt: 0.25 },
  { finish: 1, fan: 0.1, tilt: 0.42, cupY: 1.12, mirror: true },
  { finish: 2, fan: 0.08, tilt: 0.1, cupY: 0.9, mirror: true },
];

/** Style visuel d'après le programme General MIDI de la piste principale. */
export function windStyle(program) {
  if (program >= 56 && program <= 63) return 'brass';
  if ((program >= 64 && program <= 71) || program === 109 || program === 111) return 'reed';
  return 'flute';
}

export function buildWinds(notes, options = {}) {
  const variant = options.variant ?? 0;
  const o = { ...WIND_DEFAULTS, ...WIND_VARIANTS[variant % WIND_VARIANTS.length], ...options };
  // Vents mêlés (instrument hybride) : cuivres dans le grave, anches dans l'aigu, sur la même
  // rangée (ils prennent tous deux la bille par l'arrière, voir cupBack).
  const { sorted, pitches } = byPitch(notes);
  const { spacing, slots } = pitchRow(pitches, o);
  const n = slots.length;
  const pipes = slots.map((slot) => ({ ...slot, length: lerp(o.lenLow, o.lenHigh, slot.u), notes: [], maxDur: 0 }));
  const byMidi = new Map(pipes.map((p) => [p.midi, p]));
  for (const note of sorted) {
    const p = byMidi.get(note.midi);
    const duration = Math.max(0.06, note.duration);
    p.notes.push({ start: note.time, end: note.time + duration, velocity: note.velocity, track: note.track });
    p.maxDur = Math.max(p.maxDur, duration);
  }
  const style = o.style ?? 'brass';
  // Vents mêlés (voir trackSplit dans l'arrangeur) : les hauteurs de la piste grave sont des
  // cuivres pointés vers le public, celles de la piste aiguë des anches dressées.
  const cut = o.hybrid?.cut;
  if (cut !== undefined && style !== 'flute') {
    for (const p of pipes) {
      p.style = p.midi < cut ? 'brass' : 'reed';
      if (p.style === 'reed') p.tilt = 1.3;
    }
  }
  const model = {
    options: o,
    variant,
    origin: o.origin ?? [0, 0, 0],
    yaw: o.yaw ?? 0,
    style,
    spacing,
    width: n * spacing + 0.7,
    pipes,
    controls: o.controls ?? {},
    onsets: sorted.map((x) => x.time),
  };
  if (style !== 'flute') fitBells(model);
  if (o.player === 'balls') {
    o.anticipation = 0.03;
    const flute = model.style === 'flute';
    // Cors et anches : la palette renvoie la bille droit sur le piston du cor, qui porte une
    // cuvette ; son poids l'enfonce et le cor sonne tant qu'elle y reste. Flûtes : coupelles.
    const ballRadius = Math.min(CUP_DEFAULTS.maxBall, spacing * 0.34);
    const targets = flute ? pipes : pipes.map((p) => {
      p.key = pistonPose(p.horn, ballRadius);
      return { x: p.x, notes: p.notes, hit: p.key.hit };
    });
    model.row = buildCupRow(targets, { y: o.cupY, z: flute ? o.cupFront : o.cupBack }, spacing, { sign: flute ? 1 : -1, mirror: o.mirror, recipe: recipeFor('winds', variant) });
  }
  return model;
}

/** Hauteur du plateau du socle, d'où partent les tuyaux (windsView.js). */
export const WIND_DECK = 0.14;
const RIM = 0.012; // rayon du jonc roulé au bord du pavillon
const QUIVER = 1.035; // le pavillon vibre pendant la note (windsView.js) : il gonfle d'autant
const BELL_GAP = 0.02; // jeu minimal entre deux cors voisins
const STAGGER = 0.26; // rangée serrée : hauteur de l'étage des cors impairs

/**
 * Pose d'un cor (ou d'une anche) : embouchure `base`, axe `dir` (unitaire, vers le pavillon),
 * longueur L, tube de rayon r0 sur tubeLen, puis pavillon évasé jusqu'au rayon rb.
 */
function hornPose(model, p) {
  const o = model.options;
  const tilt = p.tilt ?? o.tilt ?? 0.25; // vents mêlés : les anches se dressent
  const turn = (o.fan ?? 0) * (model.pipes.length > 1 ? 2 * p.u - 1 : 0);
  return {
    // Rangée serrée : un cor sur deux monte d'un étage (fitBells), pour que les pavillons voisins
    // ne soient plus côte à côte.
    base: [p.x, WIND_DECK + 0.5 + 0.25 * (1 - p.u) + (model.stagger ?? 0) * (p.index % 2), -0.3],
    dir: [Math.cos(tilt) * Math.sin(turn), Math.sin(tilt), Math.cos(tilt) * Math.cos(turn)],
    L: p.length,
    tubeLen: p.length * 0.62,
    r0: (0.034 - 0.01 * p.u) * 1.2, // tube un peu charnu : il porte le pavillon
    rb: 0.17 - 0.07 * p.u,
  };
}

/** Piston à billes (windsView.js) : fourreau, course de la tige, hauteur du dessus du chapeau. */
export const PISTON = { sleeveDown: 0.08, sleeveUp: 0.03, sleeve: 1.3, capTop: 0.1025 };

/**
 * Piston d'un cor joué aux billes : dressé à la verticale sur le dessus du tube (la bille s'y
 * pose), tenu par une patte. `stand` : bas du fourreau, au-dessus du tube ; `foot` : point
 * d'attache de la patte sur le tube ; `hit` : centre de la bille posée dans la cuvette.
 */
function pistonPose(h, ballRadius) {
  const s = h.tubeLen * 0.35;
  const n = rotateUp(h.dir, [0, 0, -1]); // le dessus du tube (côté −z local du cor)
  const at = (k) => [0, 1, 2].map((q) => h.base[q] + h.dir[q] * s + n[q] * k);
  const stand = at(h.r0 * (1 + PISTON.sleeve) + 0.012); // le fourreau ne touche pas le tube, même dressé à côté (anches)
  const axis = [stand[0], stand[1] + PISTON.sleeveDown, stand[2]]; // repos de la tige
  return { foot: at(h.r0 * 0.6), stand, axis, hit: [axis[0], axis[1] + PISTON.capTop + ballRadius, axis[2]] };
}

/** Image de v par la rotation la plus courte qui amène (0, 1, 0) sur d (setFromUnitVectors de Three). */
function rotateUp(d, v) {
  const k0 = cross([0, 1, 0], d);
  const sin = Math.hypot(...k0);
  const cos = d[1];
  if (sin < 1e-9) return cos > 0 ? [...v] : [v[0], -v[1], -v[2]];
  const k = k0.map((x) => x / sin);
  const kv = cross(k, v);
  const kd = dot(k, v);
  return [0, 1, 2].map((q) => v[q] * cos + kv[q] * sin + k[q] * kd * (1 - cos));
}

/** Rayon extérieur d'un cor à la distance s de l'embouchure le long de son axe (−1 : hors du cor). */
function hornRadius(h, s) {
  if (s < -0.04 || s > h.L + RIM) return -1;
  if (s <= h.tubeLen) return h.r0 * 1.4; // embouchure et piston compris
  const u = Math.min(1, (s - h.tubeLen) / (h.L - h.tubeLen));
  return (h.r0 + (h.rb - h.r0) * u ** 3) * QUIVER + (s > h.L - 2 * RIM ? RIM : 0);
}

/** Plus petit jeu (m) entre la surface du cor a et l'enveloppe du cor b (négatif : ils se traversent). */
function hornGap(a, b) {
  let best = Infinity;
  const p = [0, 0, 0];
  // Repère orthonormé autour de l'axe de a.
  const [dx, dy, dz] = a.dir;
  const e1 = norm(cross(a.dir, Math.abs(dy) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  const e2 = cross(a.dir, e1);
  for (let k = 0; k <= 16; k++) {
    const s = a.tubeLen * 0.5 + (a.L + RIM - a.tubeLen * 0.5) * (k / 16);
    const r = hornRadius(a, Math.min(s, a.L));
    for (let j = 0; j < 32; j++) {
      const ang = (2 * Math.PI * j) / 32;
      const [c, si] = [Math.cos(ang) * r, Math.sin(ang) * r];
      for (let q = 0; q < 3; q++) p[q] = a.base[q] + [dx, dy, dz][q] * s + e1[q] * c + e2[q] * si;
      const rel = [p[0] - b.base[0], p[1] - b.base[1], p[2] - b.base[2]];
      const sb = dot(rel, b.dir);
      const rb = hornRadius(b, sb);
      if (rb < 0) continue;
      const d = Math.hypot(rel[0] - b.dir[0] * sb, rel[1] - b.dir[1] * sb, rel[2] - b.dir[2] * sb);
      best = Math.min(best, d - rb);
    }
  }
  return best;
}

/**
 * Plus petit jeu (m) entre deux cors voisins de la rangée (pavillons vibrants et joncs compris).
 * Infinity pour la flûte de Pan ou un tuyau seul.
 */
export function bellClearance(model) {
  let best = Infinity;
  const hs = model.pipes.map((p) => p.horn).filter(Boolean);
  for (let i = 0; i < hs.length; i++)
    for (let j = i + 1; j < Math.min(hs.length, i + 4); j++) best = Math.min(best, hornGap(hs[i], hs[j]), hornGap(hs[j], hs[i]));
  return best;
}

/**
 * Pose de chaque cor ; quand la rangée se resserre (beaucoup de hauteurs), les pavillons
 * voisins se chevaucheraient : on rétrécit ceux qui se gênent, jusqu'au jeu minimal.
 */
function fitBells(model) {
  for (const p of model.pipes) p.horn = hornPose(model, p);
  if (bellClearance(model) < BELL_GAP) {
    model.stagger = STAGGER;
    for (const p of model.pipes) p.horn = hornPose(model, p);
  }
  const hs = model.pipes.map((p) => p.horn);
  for (let pass = 0; pass < 80; pass++) {
    let moved = false;
    for (let i = 0; i < hs.length; i++)
      for (let j = i + 1; j < Math.min(hs.length, i + 4); j++) {
        const [a, b] = [hs[i], hs[j]];
        if (Math.min(hornGap(a, b), hornGap(b, a)) >= BELL_GAP) continue;
        for (const h of [a, b]) h.rb = Math.max(h.r0 * 1.3, h.rb * 0.96);
        moved = true;
      }
    if (!moved) break;
  }
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => {
  const l = Math.hypot(...a);
  return a.map((x) => x / l);
};

/**
 * Enfoncement du piston n° i à l'instant t (négatif : enfoncé), avec les billes : il suit la
 * cuvette sous le poids de la bille (voir cupLift).
 */
export function pistonLift(model, i, t) {
  const st = model.row?.stations[i];
  if (!st?.target.hit) return 0;
  const shot = st.shots[upperBound(st.shots, t, (s) => s.time) - 1];
  return shot ? cupLift(st, t - shot.time, shot.hold) : 0;
}

/** État d'un tuyau : souffle (level 0..1), soupape (valve 0..1), piste, vibrato (modulation). */
export function windState(model, pipe, t) {
  const s = sustainState(pipe.notes, pipe.maxDur, model.options, t);
  const vibrato = s.track >= 0 ? controlAt(model.controls[s.track]?.mod, t) : 0;
  return { ...s, vibrato };
}
