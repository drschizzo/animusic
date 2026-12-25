// Harmonica de verre (l'armonica de Franklin) pour les nappes de synthé : module pur.
//
// Des bols de verre de tailles décroissantes, emboîtés les uns dans les autres, sont
// enfilés sur un axe horizontal qui tourne sans arrêt (un moteur, une courroie). Le grave
// est le plus grand bol, à gauche ; chaque bol plus petit est logé dans le précédent et
// n'en dépasse que par son bord, si bien qu'on voit une enfilade de lèvres de verre.
// On joue en posant un doigt de feutre sur la lèvre d'un bol qui tourne : le verre chante
// tant que le doigt y reste. Chaque bol a son doigt, au bout d'un levier articulé sur une
// barre à l'arrière ; l'autre bout du levier, à l'avant, est tiré vers le bas par une
// vergette. Avec les billes, c'est la bille posée dans sa coupelle qui tire la vergette :
// tant qu'elle y reste, le feutre frotte le verre.
//
// Coordonnées locales : x le long de l'axe (grave à gauche), y vers le haut, z vers le public.
// Dans le plan (y, z) d'un bol, un angle a désigne le point (y = cos a, z = sin a) de sa
// lèvre : 0 en haut, π/2 vers le public.

import { recipeFor } from './circuits.js';
import { lerp, byPitch, pitchRow, upperBound } from '../core/util.js';
import { cupLift } from './ballistics.js';
import { buildCupRow, CUP_DEFAULTS } from './ballRow.js';
import { sustainState } from './pipes.js';

export const GLASS_DEFAULTS = {
  spacing: 0.12, // d'une lèvre à la suivante
  maxWidth: 5,
  rLow: 0.34, // rayon de la lèvre du bol le plus grave
  rHigh: 0.14,
  neck: 0.034, // rayon du goulot (le bouchon de liège qui serre l'axe)
  neckLen: 0.05,
  thick: 0.005, // épaisseur du verre
  axisY: 0.86, // hauteur de l'axe au-dessus de l'estrade
  touch: 0.45, // angle du point de contact du doigt sur la lèvre (vers le public)
  felt: 0.024, // épaisseur du feutre
  reach: 0.075, // de la surface du feutre au levier (feutre, sabot, tige)
  travel: CUP_DEFAULTS.cupTravel, // course de la vergette
  attack: 0.12,
  release: 0.7, // le verre chante encore un peu après que le doigt s'est levé
  anticipation: 0.2,
  player: 'fingers', // 'fingers' = les leviers s'abaissent seuls, 'balls' = une bille par note dans une coupelle
  cupY: 0.98,
  // Coupelles : plus écartées que les lèvres (la rampe de buses, les palettes et les cornets
  // ont besoin de place) ; les vergettes montent en éventail jusqu'aux leviers, comme les
  // tirants de l'abrégé d'un orgue.
  cupSpacing: 0.17,
  cupMaxWidth: 7,
};

/** Place de l'entraînement (poulie, courroie, moteur) au-delà du palier grave. */
export const DRIVE = 0.42;

/**
 * Profil d'un bol : rayon extérieur à la distance s en arrière de sa lèvre (0 ≤ s ≤ depth),
 * du rayon de la lèvre au rayon du goulot. Calotte arrondie, presque droite près de la lèvre.
 */
export function bowlRadius(bowl, s, o) {
  const f = Math.min(1, Math.max(0, s / bowl.depth));
  return o.neck + (bowl.r - o.neck) * Math.sqrt(1 - f * f);
}

export function buildGlassHarmonica(notes, options = {}) {
  const o = { ...GLASS_DEFAULTS, ...options };
  const { sorted, pitches } = byPitch(notes);
  const { spacing, slots } = pitchRow(pitches, o);
  // Profondeur d'un bol : assez pour que le suivant, logé dedans, s'y enfonce franchement (son
  // fond passe derrière la lèvre du précédent). Les bols vont en profondeur décroissante : le
  // fond d'un bol ne rattrape jamais celui du bol qui le contient.
  const depthOf = (r) => Math.max(0.7 * r, 1.3 * spacing);
  const bowls = slots.map((slot) => {
    const r = lerp(o.rLow, o.rHigh, slot.u);
    return { ...slot, r, depth: depthOf(r), notes: [], maxDur: 0 };
  });
  // L'enfilade déborde du côté grave (le corps du premier bol) : on la recentre.
  const first = bowls[0];
  const shift = (first.depth + o.neckLen) / 2;
  for (const b of bowls) b.x += shift;
  const byMidi = new Map(bowls.map((b) => [b.midi, b]));
  for (const note of sorted) {
    const b = byMidi.get(note.midi);
    const duration = Math.max(0.08, note.duration);
    b.notes.push({ start: note.time, end: note.time + duration, velocity: note.velocity, track: note.track });
    b.maxDur = Math.max(b.maxDur, duration);
  }

  // Leviers : articulés à l'avant (z = pivotZ), tirés à l'arrière (z = tailZ, côté des
  // coupelles : l'instrument est bas, sa rangée de billes est derrière lui pour ne pas le
  // cacher), horizontaux quand le feutre touche le verre. Le doigt, à l'avant de la lèvre (vu
  // du public), est porté le long de la normale au point de contact, à `reach` de la lèvre.
  const pivotZ = o.rLow + 0.12;
  const tailZ = -(o.rLow + 0.14);
  const lever = pivotZ - tailZ;
  const [cy, sz] = [Math.cos(o.touch), Math.sin(o.touch)];
  // Au repos, le levier est relevé d'un angle tel que le feutre touche le verre quand la
  // vergette est tirée des neuf dixièmes de sa course ; au-delà, le feutre s'écrase un peu.
  const rest = (0.9 * o.travel) / lever;
  for (const b of bowls) {
    b.contact = [o.axisY + b.r * cy, b.r * sz];
    b.hand = [b.contact[0] + o.reach * cy, b.contact[1] + o.reach * sz]; // attache du doigt au levier
    b.armY = b.hand[0];
  }
  // Paliers aux deux bouts de l'axe ; au-delà du palier grave, la poulie et le moteur (DRIVE).
  // L'ensemble est recentré en x.
  const center = (bowls[0].x - first.depth - o.neckLen - 0.12 - DRIVE + bowls[bowls.length - 1].x + 0.12) / 2;
  for (const b of bowls) b.x -= center;
  const left = bowls[0].x - first.depth - o.neckLen - 0.12;
  const right = bowls[bowls.length - 1].x + 0.12;
  const model = {
    options: o,
    origin: o.origin ?? [0, 0, 0],
    yaw: o.yaw ?? 0,
    spacing,
    bowls,
    pivotZ,
    tailZ,
    lever,
    rest,
    axis: { y: o.axisY, x0: left, x1: right },
    width: right - left + DRIVE,
    onsets: sorted.map((n) => n.time),
  };
  if (o.player === 'balls') {
    // Le doigt ne descend plus d'avance : c'est le poids de la bille qui le pose.
    o.anticipation = 0.03;
    const n = bowls.length;
    const cs = Math.max(spacing, Math.min(o.cupSpacing, o.cupMaxWidth / n));
    const mid = (bowls[0].x + bowls[n - 1].x) / 2;
    bowls.forEach((b, i) => (b.cupX = mid + (i - (n - 1) / 2) * cs));
    // Bille assez petite pour passer entre les fourches des palettes voisines.
    const maxBall = Math.min(CUP_DEFAULTS.maxBall, (cs - 0.04) / 2.05);
    model.row = buildCupRow(bowls.map((b) => ({ x: b.cupX, notes: b.notes })), { y: o.cupY, z: tailZ - 0.32 }, cs, { sign: -1, recipe: recipeFor('glass'), maxBall });
  }
  return model;
}

/** Le verre chante-t-il (0..1), le doigt est-il posé (valve 0..1) et pour quelle piste. */
export function glassState(model, bowl, t) {
  return sustainState(bowl.notes, bowl.maxDur, model.options, t);
}

/**
 * Pose du doigt d'un bol pour un déplacement vertical `lift` du bout arrière du levier
 * (négatif : tiré vers le bas). angle : rotation du levier autour de son pivot, autour de +x
 * (positif : relevé ; 0 : feutre au contact). press : écrasement du feutre (m), quand la vergette
 * tire au-delà du contact. Rien ne traverse le verre : le feutre s'écrase à la place.
 */
export function fingerPose(model, bowl, lift) {
  const angle = model.rest + lift / model.lever;
  if (angle >= 0) return { angle, press: 0 };
  // Levier abaissé au-delà du contact : le point du feutre qui touchait la lèvre tourne
  // autour du pivot et s'enfoncerait d'autant dans le verre ; le feutre absorbe cet écart.
  const { axisY } = model.options;
  const py = bowl.armY;
  const pz = model.pivotZ;
  const [y, z] = bowl.contact;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const ry = py + (y - py) * c - (z - pz) * s;
  const rz = pz + (y - py) * s + (z - pz) * c;
  return { angle, press: Math.max(0, bowl.r - Math.hypot(ry - axisY, rz)) };
}

/**
 * Déplacement vertical du bout arrière du levier du bol n° i à l'instant t (négatif : tiré vers
 * le bas). Avec les billes, la vergette suit le poussoir de la coupelle ; sinon, le levier
 * suit l'ouverture anticipée de la note.
 */
export function leverLift(model, i, t) {
  const st = model.row?.stations[i];
  if (!st) return -model.options.travel * glassState(model, model.bowls[i], t).valve;
  const shot = st.shots[upperBound(st.shots, t, (s) => s.time) - 1];
  return shot ? cupLift(st, t - shot.time, shot.hold, shot.hops) : 0;
}

/**
 * Plus petit jeu (m) entre deux bols voisins : la face extérieure de chaque bol logé et la
 * face intérieure de celui qui le contient, partout où ils se recouvrent (goulot compris).
 */
export function nestClearance(model) {
  const o = model.options;
  let best = Infinity;
  for (let i = 0; i + 1 < model.bowls.length; i++) {
    const outer = model.bowls[i];
    const inner = model.bowls[i + 1];
    const back = inner.x - inner.depth - o.neckLen;
    for (let x = Math.max(back, outer.x - outer.depth); x <= outer.x; x += 0.002) {
      const rIn = bowlRadius(outer, outer.x - x, o) - o.thick;
      const rOut = x >= inner.x - inner.depth ? bowlRadius(inner, inner.x - x, o) : o.neck;
      best = Math.min(best, rIn - rOut);
    }
  }
  return best;
}
