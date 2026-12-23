// Voix : module pur. La couleur vive est réservée à ce qui joue. Chaque piste a une « voix »
// (0 : silencieuse, 1 : elle vient de jouer), allumée pendant ses phrases et éteinte dans ses
// silences. Tout ce qui est peint à la couleur d'une piste sans jouer lui-même (rails, voies
// aériennes, vasques, billes en attente) la suit : sourd au repos, vif quand la piste joue.
// L'œil va donc à ce que l'on entend.

import { clamp, smoothstep, upperBound } from './util.js';

export const VOICE = {
  lead: 1.6, // (s) la voix s'éveille avant sa première note : ses billes sont déjà en route
  hold: 2.2, // (s) un silence plus court ne l'éteint pas : elle ne clignote pas entre deux notes
  fade: 1.8, // (s) extinction
  phrase: 0.55, // niveau pendant une phrase ; chaque note le porte à 1
  rest: 0.16, // au repos : part de la teinte qui reste…
  dim: 0.24, // … et clarté
};

/** Places du tableau des voix (lu par les shaders, taille fixe) ; au-delà, les pistes se partagent. */
export const VOICES = 64;

/** Niveau de chaque piste à l'instant affiché. Plein par défaut : hors du film (export, contrôles), tout est à sa couleur. */
export const voiceLevels = new Array(VOICES).fill(1);

/** Niveau de la piste `track` à l'instant affiché. */
export const voiceOf = (track) => voiceLevels[track % VOICES] ?? 1;

/** Attaques de chaque piste, d'après les instruments qui la jouent : Map piste → instants triés. */
export function voiceOnsets(instruments) {
  const out = new Map();
  for (const { tracks, onsets } of instruments) for (const track of tracks ?? []) out.set(track, out.has(track) ? [...out.get(track), ...onsets].sort((a, b) => a - b) : onsets);
  return out;
}

/** Niveau (0..1) d'une piste dont les attaques sont `onsets`, à l'instant t. */
export function voiceAt(onsets, t, o = VOICE) {
  const i = upperBound(onsets, t, (x) => x);
  const since = i > 0 ? t - onsets[i - 1] : Infinity;
  const until = i < onsets.length ? onsets[i] - t : Infinity;
  const wake = 1 - smoothstep(clamp(until / o.lead, 0, 1));
  const held = 1 - smoothstep(clamp((since - o.hold) / o.fade, 0, 1));
  return Math.max(o.phrase * Math.max(wake, held), held * Math.exp(-since * 1.5));
}

/** Met à jour les niveaux de toutes les pistes (voiceOnsets) à l'instant t ; une piste sans note reste au repos. */
export function updateVoices(voices, t) {
  voiceLevels.fill(0);
  for (const [track, onsets] of voices) voiceLevels[track % VOICES] = Math.max(voiceLevels[track % VOICES], voiceAt(onsets, t));
}

/** Couleur `c` ({ r, g, b }) assourdie selon le niveau de sa voix, écrite dans `out` : même règle que le shader (nodes.voiced). */
export function voicedColor(out, c, level) {
  const gray = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const k = VOICE.dim + (1 - VOICE.dim) * level;
  const s = VOICE.rest + (1 - VOICE.rest) * level;
  out.r = (gray + (c.r - gray) * s) * k;
  out.g = (gray + (c.g - gray) * s) * k;
  out.b = (gray + (c.b - gray) * s) * k;
  return out;
}
