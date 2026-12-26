// Steelpans pour les percussions accordées (programmes General MIDI 113 à 118 : agogo, steel
// drums, woodblock, taiko, tom mélodique, tom de synthèse) : module pur.
//
// Une ligne de pans de steelband, suspendus face au public à un portique. Chaque pan est
// une lentille de deux coques d'acier, comme un handpan ; il porte quelques zones de note (des méplats ovales martelés), du grave à gauche à
// l'aigu à droite, en zigzag, toutes à des abscisses distinctes : une buse par zone. La bille
// frappe sa zone, qui s'allume, et rebondit vers son cornet. Sans billes, une mailloche par
// zone, articulée sous elle, se lève et la frappe.
//
// Coordonnées locales : x le long de la rangée (grave à gauche), y vers le haut, z vers le
// public. Les sommets des zones sont tous dans le plan z = 0 (la face frappée) ; la coque
// du pan se bombe derrière elles.

import { recipeFor } from './circuits.js';
import { lerp, byPitch, strikeLift, lastHitPulse } from '../core/util.js';
import { buildBallRow } from './ballRow.js';

export const PAN_DEFAULTS = {
  zoneSpacing: 0.17, // écart en x entre deux zones voisines d'un même pan
  minSpacing: 0.13,
  perPan: 4, // zones par pan, au plus
  maxWidth: 5.4,
  panY: 2.0, // hauteur du centre des pans (assez haut pour que la rampe des buses, sous eux, laisse passer le tapis qui la sert)
  zigzag: 0.09, // décalage en hauteur d'une zone à la suivante
  dish: 0.1, // recul du bord de la coque derrière ses notes
  pulseDecay: 6,
  strikeTime: 0.22,
  restLift: 0.3,
  hammerLift: 0.9,
  player: 'mallets', // 'mallets' = une mailloche par zone, 'balls' = billes (voir ballRow.js)
};

export function buildSteelpans(notes, options = {}) {
  const o = { ...PAN_DEFAULTS, ...options };
  const { sorted, pitches } = byPitch(notes);
  const n = pitches.length;
  const panCount = Math.ceil(n / o.perPan);
  // Répartition équilibrée des hauteurs entre les pans (les premiers en ont une de plus).
  const sizes = Array.from({ length: panCount }, (_, i) => Math.floor(n / panCount) + (i < n % panCount ? 1 : 0));
  // Rayon d'un pan de k zones : la zone la plus éloignée du centre (décalage en x et en
  // zigzag), sa bosse et un bord de 3 cm. Les pans se suivent bord à bord, 5 cm entre eux.
  const zig = (k) => (k > 1 ? o.zigzag : 0);
  const radius = (k, s) => Math.hypot(((k - 1) / 2) * s, zig(k)) + 0.085 + 0.03;
  const width = (s) => sizes.reduce((w, k) => w + 2 * radius(k, s), 0) + (panCount - 1) * 0.05;
  let s = o.zoneSpacing;
  while (s > o.minSpacing && width(s) > o.maxWidth) s -= 0.005;
  const total = width(s);
  const zones = [];
  const pans = [];
  let left = -total / 2;
  let index = 0;
  sizes.forEach((k, p) => {
    const r = radius(k, s);
    const pan = { index: p, x: left + r, y: o.panY, r, zones: [] };
    for (let j = 0; j < k; j++) {
      const u = n > 1 ? index / (n - 1) : 0.5;
      const zone = {
        index,
        midi: pitches[index],
        u,
        pan: p,
        x: pan.x + (j - (k - 1) / 2) * s,
        y: o.panY + (j % 2 ? -1 : 1) * zig(k),
        rx: Math.min(s * 0.42, lerp(0.075, 0.055, u)), // demi-axes de la bosse
        ry: lerp(0.085, 0.06, u),
        hits: [],
      };
      zones.push(zone);
      pan.zones.push(zone);
      index++;
    }
    pans.push(pan);
    left += 2 * r + 0.05;
  });
  const byMidi = new Map(zones.map((z) => [z.midi, z]));
  for (const note of sorted) byMidi.get(note.midi).hits.push({ time: note.time, velocity: note.velocity, track: note.track });
  const model = {
    options: o,
    variant: o.variant ?? 0,
    origin: o.origin ?? [0, 0, 0],
    yaw: o.yaw ?? 0,
    spacing: s,
    width: total + 0.5,
    zones,
    pans,
    onsets: sorted.map((x) => x.time),
  };
  if (o.player === 'balls') {
    // Les billes montent frapper les zones par en dessous, comme une mailloche qui remonte :
    // buses, palettes et cornets restent sous les pans, qui se voient en entier.
    model.row = buildBallRow(zones.map((z) => ({ x: z.x, hits: z.hits, hitY: z.y })), { y: o.panY, z: 0 }, s, { vIn: [0, 2.0, -2.4], flightIn: 0.32, drop: 0.9, recipe: recipeFor('steelpan', model.variant) });
    // La zone est là où la bille frappe vraiment (une hauteur hors d'atteinte retombe à celle du pan).
    model.row.stations.forEach((st, i) => (zones[i].y = st.hit[1]));
  }
  return model;
}

/** Coque du pan (z ≤ 0) à la distance `rho` de son centre : presque plate sous les notes, elle fuit vers le bord. */
export function dishZ(model, pan, rho) {
  const f = Math.min(1, rho / pan.r);
  return -0.012 - model.options.dish * (0.25 * f * f + 0.75 * f ** 6);
}

/** Éclat d'une zone (pulse 0..1, piste) : il s'allume à la frappe et s'éteint en sonnant. */
export function zoneState(model, zone, t) {
  return lastHitPulse(zone.hits, t, model.options.pulseDecay);
}

/** Angle de la mailloche d'une zone (rad) : 0 au contact, positif écartée vers le public. */
export function malletAngle(model, zone, t) {
  const o = model.options;
  return o.hammerLift * strikeLift(zone.hits, t, { rest: o.restLift, window: o.strikeTime });
}
