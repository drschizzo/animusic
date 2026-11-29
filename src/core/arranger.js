// Arrangeur : choisit l'instrument virtuel de chaque piste, puis construit et
// dispose tous les instruments de la scène (module pur).
//
// Principe : une partie musicale = un instrument visible, dont le mécanisme correspond
// au timbre (on frappe une marimba, on pince une guitare, on frotte un violon, on souffle
// dans un cor). Deux pistes ne partagent un instrument que si elles sont le même
// instrument (pistes doublées) ou si la scène serait trop chargée.

import { PROP_SIZES, BIG_PROPS, DECK_PROPS } from './props.js';
import { buildChoreography } from '../models/choreography.js';
import { buildDrumKit } from '../models/drums.js';
import { planPasses } from '../models/passes.js';
import { planTrunkSteps, scheduleTrunks } from '../models/trunks.js';
import { buildBassStrings } from '../models/strings.js';
import { buildPipes } from '../models/pipes.js';
import { buildBells } from '../models/bells.js';
import { buildLaserHarp } from '../models/laser.js';
import { buildKeyboard } from '../models/keys.js';
import { buildBowed } from '../models/bowed.js';
import { buildWinds, windStyle } from '../models/winds.js';
import { mergeEvents, clamp, drain, lowerBound } from './util.js';
import { mergeSpans } from './sections.js';
import { GM_ATTACK } from './gmAttack.js';


/** Statistiques simples d'une piste : hauteur moyenne, durée moyenne, polyphonie moyenne. */
export function trackStats(notes) {
  if (!notes.length) return { meanPitch: 0, meanDuration: 0, polyphony: 0 };
  let pitch = 0;
  let dur = 0;
  for (const n of notes) {
    pitch += n.midi;
    dur += n.duration;
  }
  // Polyphonie : nombre moyen de notes tenues au moment de chaque attaque.
  const sorted = [...notes].sort((a, b) => a.time - b.time);
  let poly = 0;
  let j = 0;
  const active = [];
  for (const n of sorted) {
    active.push(n.time + n.duration);
    for (let k = active.length - 1; k >= 0; k--) if (active[k] <= n.time) active.splice(k, 1);
    poly += active.length;
    j++;
  }
  return { meanPitch: pitch / notes.length, meanDuration: dur / notes.length, polyphony: poly / j };
}

/**
 * Famille de timbre d'un programme General MIDI : le mécanisme qui produit le son.
 * Renvoie null si le programme est inconnu (import audio) : les statistiques décident.
 */
export function familyOf(p) {
  if (p < 0 || p > 127 || !Number.isFinite(p)) return null;
  if (p <= 7) return 'keys'; // pianos, clavecin, clavinet
  if (p <= 15) return p === 12 || p === 13 || p === 15 ? 'balls' : 'bells'; // marimba, xylophone, tympanon | célesta, glockenspiel, vibraphone, cloches
  if (p <= 23) return 'pads'; // orgues, accordéons
  if (p <= 31) return 'plucked'; // guitares
  if (p <= 39) return 'bass';
  if (p <= 44) return 'bowed'; // violon, alto, violoncelle, contrebasse, trémolo
  if (p <= 46) return 'plucked'; // pizzicato, harpe
  if (p === 47) return 'balls'; // timbales
  if (p <= 51) return 'bowed'; // ensembles de cordes (tranché par la polyphonie)
  if (p <= 55) return 'pads'; // chœurs
  if (p <= 79) return 'winds'; // cuivres, anches, flûtes
  if (p <= 87) return 'laser'; // leads de synthé : un son électronique, un rayon
  if (p <= 95) return 'pads'; // nappes de synthé
  if (p <= 103) return p === 98 ? 'bells' : 'pads'; // effets
  if (p <= 107) return 'plucked'; // sitar, banjo, shamisen, koto
  if (p === 108) return 'bells'; // kalimba
  if (p === 110) return 'bowed'; // violon folk
  if (p <= 111) return 'winds'; // cornemuse, shehnai
  if (p === 112) return 'bells';
  return 'balls'; // percussions accordées, effets sonores
}

/**
 * Rôle par défaut d'une piste prise isolément : la famille du programme General MIDI
 * décide du mécanisme ; les statistiques des notes corrigent (une ligne grave et
 * monodique va à la basse, un ensemble de cordes en accords tenus à l'orgue).
 */
export function classifyTrack(track) {
  if (track.percussion) return 'drums';
  const p = track.program ?? -1;
  const s = trackStats(track.notes);
  const family = familyOf(p);
  const held = s.meanDuration > 0.9 || (s.polyphony >= 2.5 && s.meanDuration > 0.5);
  const lowLine = s.meanPitch < 50 && s.polyphony < 1.4;
  if (family === 'bass') return 'bass';
  if ((p === 42 || p === 43) && s.meanPitch < 55 && s.polyphony < 1.6) return 'bass';
  if (family === 'bowed') {
    if (p >= 48 && (s.polyphony >= 1.5 || held)) return 'pads'; // pupitre de cordes en accords
    return s.meanDuration > 0.18 ? 'bowed' : 'plucked'; // staccato : pincé
  }
  if (family === 'winds' || family === 'laser') return family;
  if (lowLine && family !== 'pads') return 'bass';
  if (family) return family;
  // Programme inconnu : d'après les notes.
  if (held) return 'pads';
  return 'balls';
}

/** Valeur d'un contrôleur à l'instant t (événements triés), ou `def` avant le premier. */
function ccAt(events, t, def) {
  let v = def;
  for (const e of events) {
    if (e.time > t + 1e-6) break;
    v = e.value;
  }
  return v;
}

const dB = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);

/**
 * Niveau sonore estimé d'une piste (dB, 0 = tout au maximum) : volume (CC7) et
 * expression (CC11) du fichier, vélocité, et part de l'attaque de l'instrument que
 * la note a le temps de jouer (des cordes qui mettent 0,3 s à s'établir ne font
 * qu'un souffle sur une note de 0,08 s). Moyenne en énergie sur les notes.
 */
export function trackLevel(track) {
  if (!track.notes?.length) return -Infinity;
  const ccs = track.ccs ?? [];
  const vol = ccs.filter((e) => e.number === 7);
  const expr = ccs.filter((e) => e.number === 11);
  const attack = track.percussion ? 0 : (GM_ATTACK[track.program] ?? 0);
  let energy = 0;
  for (const n of track.notes) {
    // Gains MIDI en loi carrée (convention General MIDI) : 40·log10(v/127).
    const gain = (ccAt(vol, n.time, 100) / 127) ** 2 * (ccAt(expr, n.time, 127) / 127) ** 2 * (n.velocity ?? 0.8) ** 2;
    const reached = attack > 0 ? Math.min(1, n.duration / attack) : 1;
    energy += (gain * reached) ** 2;
  }
  return dB(Math.sqrt(energy / track.notes.length));
}

/**
 * Pistes qui ne méritent pas d'instrument à l'écran parce qu'on ne les entend pas :
 * quasi muettes (plus de 30 dB sous la piste la plus forte), ou doublure couverte
 * (la plupart de leurs notes sont jouées en même temps, à la même hauteur, par une
 * piste plus forte d’au moins 10 dB). La batterie n'est jamais concernée.
 */
export function hiddenTracks(tracks) {
  const levels = tracks.map((t) => (t.percussion ? -Infinity : trackLevel(t)));
  const loudest = Math.max(...levels);
  if (!Number.isFinite(loudest)) return [];
  // Index par hauteur des instants d'attaque de chaque piste.
  const onsets = tracks.map((t) => {
    const m = new Map();
    for (const n of t.notes ?? []) (m.get(n.midi) ?? m.set(n.midi, []).get(n.midi)).push(n.time);
    for (const list of m.values()) list.sort((a, b) => a - b);
    return m;
  });
  const near = (list, t) => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid] < t - 0.05) lo = mid + 1;
      else hi = mid;
    }
    return lo < list.length && list[lo] <= t + 0.05;
  };
  const hidden = [];
  tracks.forEach((t, i) => {
    if (t.percussion || !t.notes?.length) return;
    if (levels[i] < loudest - 30) return hidden.push(i);
    const masked = tracks.some((u, j) => {
      if (j === i || u.percussion || levels[j] < levels[i] + 10) return false;
      let shared = 0;
      for (const n of t.notes) if (near(onsets[j].get(n.midi) ?? [], n.time)) shared++;
      return shared >= 0.6 * t.notes.length;
    });
    if (masked) hidden.push(i);
  });
  return hidden;
}

/**
 * Rôles de toutes les pistes d'un morceau : classification individuelle, puis
 * passe globale. S'il n'y a pas de basse, la piste mélodique nettement plus grave
 * que les autres (voix de basse d'un choral, violoncelle d'un quatuor) le devient.
 */
export function assignRoles(tracks) {
  const roles = tracks.map(classifyTrack);
  // Une piste qu'on n'entend pas ne doit pas avoir d'instrument à l'écran : elle reste jouée.
  hiddenTracks(tracks).forEach((i) => (roles[i] = 'sound'));
  if (!roles.includes('bass')) {
    const melodic = tracks
      .map((t, i) => ({ i, s: trackStats(t.notes) }))
      .filter(({ i }) => roles[i] !== 'drums' && roles[i] !== 'sound')
      .sort((a, b) => a.s.meanPitch - b.s.meanPitch);
    if (melodic.length >= 2) {
      const [low, next] = melodic;
      if (low.s.meanPitch < 58 && next.s.meanPitch - low.s.meanPitch >= 6 && low.s.polyphony < 1.6) roles[low.i] = 'bass';
    }
  }
  // Les billes sont l'instrument vedette, le plus spectaculaire : elles doivent porter
  // une partie fournie, présente tout au long du morceau. Si aucune piste ne leur va
  // (ou si la leur est maigre), la meilleure partie frappée ou pincée (clavier,
  // carillon, cordes pincées : même attaque, même voix) leur est confiée.
  const span = tracks.flatMap((t) => t.notes.map((n) => n.time));
  const t0 = Math.min(...span);
  const t1 = Math.max(...span);
  const presence = (t) => {
    if (!t.notes.length) return 0;
    const windows = Math.max(1, Math.ceil((t1 - t0) / 8));
    const hit = new Set(t.notes.map((n) => Math.floor((n.time - t0) / 8)));
    const s = trackStats(t.notes);
    const pitches = new Set(t.notes.map((n) => n.midi)).size;
    // Nombre de notes, part du morceau couverte, mélodie (assez de hauteurs différentes :
    // une piste de caisse claire ne fait pas jouer un arc de lames), attaque nette, peu d'accords.
    return Math.sqrt(t.notes.length) * (hit.size / windows) * Math.min(1, pitches / 6) * (s.meanDuration < 0.7 ? 1 : 0.6) * (s.polyphony <= 2.5 ? 1 : 0.7);
  };
  const ballsScore = tracks.reduce((a, t, i) => a + (roles[i] === 'balls' ? presence(t) : 0), 0);
  // D'abord les familles frappées ou pincées (même attaque) ; à défaut, un riff de synthé
  // ou de vents en notes brèves (le son vient des échantillons du programme : il ne change pas).
  const pick = (families, ok = () => true) =>
    tracks
      .map((t, i) => ({ i, score: families.includes(roles[i]) && (!ballsScore || t.notes.length >= 24) && ok(t) ? presence(t) : 0 }))
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score);
  let candidates = pick(['keys', 'bells', 'plucked']);
  if (!candidates.length) candidates = pick(['laser', 'winds'], (t) => trackStats(t.notes).meanDuration < 0.5);
  if (candidates.length && ballsScore < 0.6 * candidates[0].score) roles[candidates[0].i] = 'balls';
  return roles;
}

/** Intervalles d'activité d'une partie (notes avec durée), élargis de `before` / `after`. */
const spansOf = (notes, before, after) => mergeSpans(notes.map((n) => [n.time - before, n.time + n.duration + after]));
const tracksOf = (notes) => [...new Set((notes ?? []).map((n) => n.track))];
const lastEnd = (notes) => Math.max(...notes.map((n) => n.time + n.duration));
/** Ligne musicale d'une partie (pour le réalisateur) : notes triées, hauteur et force. */
const lineOf = (notes) => notes.map((n) => ({ time: n.time, midi: n.midi, velocity: n.velocity, duration: n.duration })).sort((a, b) => a.time - b.time);
/**
 * Force sonore d'une partie, note par note (pour le réalisateur) : [{time, end, energy}] trié.
 * Même estimation que `trackLevel` : volume (CC7) et expression (CC11) de la piste au moment
 * de la note, vélocité, en loi carrée ; l'énergie est l'amplitude au carré.
 */
function loudnessOf(notes, controls) {
  const byTrack = new Map();
  const curve = (tr, number) => {
    const key = `${tr}:${number}`;
    if (!byTrack.has(key)) {
      const ev = (controls[tr]?.ccs ?? []).filter((e) => e.number === number);
      byTrack.set(key, { ev, times: ev.map((e) => e.time) });
    }
    return byTrack.get(key);
  };
  const at = ({ ev, times }, t, def) => {
    const i = lowerBound(times, t + 1e-6);
    return i > 0 ? ev[i - 1].value : def;
  };
  return notes
    .map((n) => {
      const gain = (at(curve(n.track, 7), n.time, 100) / 127) ** 2 * (at(curve(n.track, 11), n.time, 127) / 127) ** 2 * (n.velocity ?? 0.8) ** 2;
      return { time: n.time, end: n.time + Math.max(0.15, n.duration ?? 0), energy: gain * gain };
    })
    .sort((a, b) => a.time - b.time);
}
/** Piste qui joue le plus de notes d'une partie : sa couleur identifie l'instrument. */
const mainTrack = (notes) => {
  const count = new Map();
  for (const n of notes) count.set(n.track, (count.get(n.track) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1;
};

/**
 * Regroupe les pistes en parties : une partie par piste, sauf la batterie (un seul kit)
 * et les billes (un seul arc de lames, chaque piste y garde sa couleur). Les pistes
 * doublées (même rôle, même programme) partagent leur instrument. Au-delà de
 * `maxParts`, les plus petites parties rejoignent la plus grosse de même type.
 * @param tracks pistes avec `role`, `program`, `notes`
 * @returns [{ kind, tracks: [indices], notes: [{…, track}] }]
 */
export function groupParts(tracks, { maxParts = 10 } = {}) {
  const parts = [];
  const byKey = new Map();
  tracks.forEach((t, i) => {
    const kind = t.role;
    if (!kind || kind === 'off' || kind === 'sound' || !t.notes?.length) return;
    const key = kind === 'drums' || kind === 'balls' ? kind : `${kind}:${t.program ?? -1}`;
    let part = byKey.get(key);
    if (!part) {
      part = { kind, tracks: [], notes: [] };
      byKey.set(key, part);
      parts.push(part);
    }
    part.tracks.push(i);
    part.notes.push(...t.notes.map((n) => ({ ...n, track: i })));
  });
  while (parts.length > maxParts) {
    const mergeable = parts.filter((p) => parts.some((q) => q !== p && q.kind === p.kind));
    if (!mergeable.length) break;
    const small = mergeable.sort((a, b) => a.notes.length - b.notes.length)[0];
    const into = parts.filter((q) => q !== small && q.kind === small.kind).sort((a, b) => b.notes.length - a.notes.length)[0];
    into.tracks.push(...small.tracks);
    into.notes.push(...small.notes);
    parts.splice(parts.indexOf(small), 1);
  }
  return parts;
}

/**
 * Fabriques d'instruments : modèle construit en coordonnées locales (le placement vient
 * ensuite), plus ce qu'il faut savoir pour le filmer et le placer.
 *   focusY : hauteur du centre d'intérêt au-dessus de son socle
 */
/** Avance (s) du geste sur la note : la vie d'une bille avant sa frappe, sinon celle du mécanisme. */
const leadOf = (model, fallback) => (model.row ? Math.max(fallback, model.row.before + 0.1) : fallback);

/**
 * Place d'un instrument joué par une rangée de billes : l'estrade doit couvrir la rampe
 * des buses, en avant de l'instrument (l'estrade est centrée, d'où le facteur 2).
 */
const rowSeat = (model, kind) =>
  model.row
    ? {
        seat: {
          depth: Math.max(SEATS[kind].depth, 2 * (Math.max(model.row.extent.maxZ, model.row.extent.machineZ ?? 0) + 0.3)),
          height: Math.max(SEATS[kind].height, model.row.extent.top + 0.1),
          // Les colonnes du réseau sont plantées au bout de la rangée, à gauche ou à droite (l'estrade est centrée, d'où le facteur 2).
          width: Math.max(model.width + (SEATS[kind].extraW ?? 0), 2 * (Math.max(-model.row.extent.minX, model.row.extent.maxX) + 0.15)),
        },
      }
    : {};

/** Interprète de l'instrument : les billes dans le style « billes », sinon son mécanisme. */
const playedBy = (ctx, mechanism) => (ctx.style === 'balls' ? 'balls' : mechanism);

/**
 * Plages d'activité et durée de présence en scène : le geste commence `lead` s avant chaque
 * note (`startLead` pour l'entrée en scène, s'il diffère) et se prolonge `after` s après
 * elle ; l'instrument reste en scène `tail` s après sa dernière note.
 */
const timing = (model, notes, { lead, startLead = lead, after, tail = after }) => ({
  busy: spansOf(notes, leadOf(model, lead), after),
  start: model.onsets[0] - leadOf(model, startLead),
  end: lastEnd(notes) + tail,
});

/** Voix tenues (tubes, rayons, vents) : la valve s'ouvre d'avance, la note s'éteint ensuite. */
const sustained = (model, notes) => {
  const o = model.options;
  return timing(model, notes, { lead: o.anticipation, after: o.release, tail: o.release + (model.row ? 1 : 0) });
};

const FACTORIES = {
  bass: (notes, ctx) => {
    const model = buildBassStrings(notes, { variant: ctx.variant, player: playedBy(ctx, 'picks') });
    return { model, focusY: 1.6, ...rowSeat(model, 'bass'), ...timing(model, notes, { lead: 0.3, after: 1 }) };
  },
  plucked: (notes, ctx) => {
    // Guitare, shamisen, harpe : cordes plus courtes, autant de médiators que d'accords serrés.
    const carriers = clamp(Math.ceil(trackStats(notes).polyphony) + 1, 2, 4);
    const model = buildBassStrings(notes, { lenLow: 2.1, lenHigh: 0.9, spacing: 0.24, maxWidth: 4.2, bottom: 0.55, pickY: 0.9, carriers, kind: 'plucked', variant: ctx.variant, player: playedBy(ctx, 'picks') });
    model.style = 'plucked';
    return { model, focusY: 1.3, ...rowSeat(model, 'plucked'), ...timing(model, notes, { lead: 0.3, after: 1 }) };
  },
  pads: (notes, ctx) => {
    const model = buildPipes(notes, { player: playedBy(ctx, 'valves') });
    return { model, focusY: 1.6, ...rowSeat(model, 'pads'), ...sustained(model, notes) };
  },
  bells: (notes, ctx) => {
    const model = buildBells(notes, { player: playedBy(ctx, 'hammers') });
    return {
      model,
      ...rowSeat(model, 'bells'),
      focusY: 2.3,
      camera: { distScale: 1.5, minHeight: 0.6, allowLow: false },
      ...timing(model, notes, { lead: 0.6, startLead: model.options.strikeTime * 2, after: 3 }),
      // Une cloche résonne bien après la fin de sa note.
      end: model.onsets[model.onsets.length - 1] + 3,
    };
  },
  bowed: (notes, ctx) => {
    const model = buildBowed(notes, { controls: ctx.controlsFor(['mod']) });
    const o = model.options;
    return {
      model,
      focusY: 1.7,
      camera: { distScale: 1.4, minHeight: 0.8, allowLow: false },
      busy: spansOf(notes, o.approach + 0.4, o.release + 0.5),
      start: model.onsets[0] - 1,
      end: lastEnd(notes) + 1,
    };
  },
  laser: (notes, ctx) => {
    const model = buildLaserHarp(notes, { controls: ctx.controlsFor(['bends', 'mod']), player: playedBy(ctx, 'iris') });
    return { model, ...rowSeat(model, 'laser'), focusY: 1.9, camera: { distScale: 1.5, minHeight: 0.6, allowLow: false }, ...sustained(model, notes) };
  },
  winds: (notes, ctx) => {
    const model = buildWinds(notes, { variant: ctx.variant, style: windStyle(ctx.program), controls: ctx.controlsFor(['mod']), player: playedBy(ctx, 'valves') });
    return { model, ...rowSeat(model, 'winds'), focusY: 1.2, camera: { distScale: 1.4, minHeight: 0.7, allowLow: false }, ...sustained(model, notes) };
  },
  keys: (notes, ctx) => {
    const sustain = mergeEvents(ctx.tracks.map((tr) => ctx.controls[tr]?.sustain));
    const model = buildKeyboard(notes, ctx.style === 'balls' ? { sustain, variant: ctx.variant, player: 'balls', press: 0.04 } : { sustain, variant: ctx.variant });
    return {
      model,
      ...rowSeat(model, 'keys'),
      focusY: 1.1,
      camera: { distScale: 1.2, minHeight: 2.2, allowLow: false },
      ...timing(model, notes, { lead: 0.4, startLead: model.options.strikeTime * 2, after: 1 }),
    };
  },
};

const side = (angle, r) => [Math.sin(angle) * r, 0, -Math.cos(angle) * r];
/** Orientation (yaw) pour que l'instrument fasse face au point (0, 0, z) : le « public ». */
const facing = ([x, , z], audienceZ) => Math.atan2(-x, audienceZ - z);

/**
 * Places d'orchestre. La scène est un amphithéâtre de gradins derrière l'arc de lames,
 * tourné vers le public : chaque gradin est plus haut que le précédent, si bien que
 * chaque instrument se voit par-dessus ceux de devant.
 *   gradin 0 : les voix mélodiques basses (vents, cordes pincées, harpe laser, cordes frottées),
 *              la plus basse au centre pour dégager la vue sur la rythmique ;
 *   gradin 1 : la section rythmique au centre, batterie puis basse à côté ;
 *   gradin 2 : les instruments hauts du fond (orgue, carillon).
 * `side` : côté préféré (−1 jardin, à gauche vu du public ; +1 cour), comme dans un
 * orchestre où les violons sont à gauche. `height` et `depth` : encombrement approché
 * (vérifié par tools/collide.mjs), utile au réalisateur pour ne jamais traverser un instrument.
 */
export const SEATS = {
  winds: { tier: 0, order: 0, height: 1.9, depth: 2.5, extraW: 0.1 },
  plucked: { tier: 0, order: 1, side: 1, height: 3.0, depth: 2.0, extraW: 0.6 },
  laser: { tier: 0, order: 2, height: 4.0, depth: 3.4, extraW: 1.3 },
  bowed: { tier: 0, order: 3, side: -1, height: 4.0, depth: 3.8, extraW: 0 },
  drums: { tier: 1, order: 0, height: 2.9, depth: 4.4, width: 6.2 },
  bass: { tier: 1, order: 1, height: 3.8, depth: 2.0, extraW: 0.6 },
  pads: { tier: 2, order: 0, height: 3.9, depth: 1.0, extraW: 0.1 },
  bells: { tier: 2, order: 1, height: 4.2, depth: 2.4, extraW: 1.3 },
  keys: { tier: -1, order: 0, height: 2.4, depth: 2.1, extraW: 0.5 },
};

const RISER_PAD = 0.35; // débord de l'estrade autour de l'instrument

/** Pseudo-aléatoire déterministe (0..1) : la même scène pour le même morceau. */
const hash = (k, salt) => {
  const x = Math.sin(k * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
};
/**
 * Placement « à la main » de l'estrade n° k (style billes) : décalage en profondeur (dz), lacet
 * (yaw, quelques degrés), écart de hauteur (dh) et facture de l'estrade (voir riserBlock).
 */
const handPlaced = (k) => ({
  dz: (hash(k, 1) - 0.5) * 0.5,
  yaw: (hash(k, 2) - 0.5) * 0.09,
  dh: (hash(k, 3) - 0.5) * 0.16,
  estrade: k % 3,
});
/** Ce que le lacet et le décalage ajoutent à la demi-profondeur d'une estrade. */
const reachOfYaw = (it) => {
  const j = handPlaced(it.index ?? 0);
  return Math.abs(j.dz) + Math.abs(Math.sin(j.yaw)) * (it.seatW / 2);
};
// Allée entre deux gradins (et entre l'arc de lames et le premier) et espace entre deux estrades
// voisines. Dans le style « billes », ils sont plus larges : c'est là que court le réseau de tuyaux.
const SPACING = { arms: { aisle: 0.7, gap: 0.8 }, balls: { aisle: 1.5, gap: 1.5 } };
const ROW_HALF = 24; // demi-largeur maximale d'une rangée d'estrades (style « billes »)
let AISLE = SPACING.arms.aisle;
let SEAT_GAP = SPACING.arms.gap;

/**
 * Hauteur d'estrade de chaque gradin, demi-ouverture maximale. Style « billes » : des gradins
 * nettement plus hauts (`steep`), pour que l'ensemble se lise comme une seule machine en
 * terrasses, chaque rangée dépassant franchement de celle de devant, plutôt que comme des
 * îlots posés sur un plancher.
 */
export const TIERS = [
  { riser: 0.45, steep: 0.5, maxA: (95 * Math.PI) / 180 },
  { riser: 1.35, steep: 2.0, maxA: (80 * Math.PI) / 180 },
  { riser: 2.25, steep: 3.4, maxA: (70 * Math.PI) / 180 },
  { riser: 3.1, steep: 4.6, maxA: (62 * Math.PI) / 180 },
];

/**
 * Remplit un gradin depuis le centre : le premier instrument au milieu, les suivants de
 * part et d'autre (du côté préféré s'il y a la place, sinon en alternance). Renvoie
 * ceux qui n'ont pas trouvé de place.
 */
function fillTier(items, r, maxA, place) {
  const left = [];
  let lo = 0;
  let hi = 0;
  let first = true;
  for (const it of items) {
    const w = (it.seatW + SEAT_GAP) / r; // angle occupé, marge comprise
    if (first) {
      if (w / 2 > maxA) {
        left.push(it);
        continue;
      }
      place(it, 0);
      lo = -w / 2;
      hi = w / 2;
      first = false;
      continue;
    }
    const canR = hi + w <= maxA;
    const canL = lo - w >= -maxA;
    const pref = it.side ?? 0;
    const right = pref > 0 ? canR : pref < 0 ? !canL && canR : canR && (!canL || hi <= -lo);
    if (right) {
      place(it, hi + w / 2);
      hi += w;
    } else if (canL) {
      place(it, lo - w / 2);
      lo -= w;
    } else left.push(it);
  }
  return left;
}

/** Deux rectangles orientés au sol ({ center, yaw, halfW, halfD }) se chevauchent-ils, à `gap` près ? */
function overlaps(a, b, gap) {
  const axes = [a.yaw, b.yaw].flatMap((y) => [[Math.cos(y), -Math.sin(y)], [Math.sin(y), Math.cos(y)]]);
  const extent = (r, [ax, az]) => {
    const ux = [Math.cos(r.yaw), -Math.sin(r.yaw)];
    const uz = [Math.sin(r.yaw), Math.cos(r.yaw)];
    const c = r.center[0] * ax + r.center[1] * az;
    const e = Math.abs(ux[0] * ax + ux[1] * az) * r.halfW + Math.abs(uz[0] * ax + uz[1] * az) * r.halfD;
    return [c - e, c + e];
  };
  return axes.every((axis) => {
    const [a0, a1] = extent(a, axis);
    const [b0, b1] = extent(b, axis);
    return a0 < b1 + gap && b0 < a1 + gap;
  });
}

// Profondeur des bandes de l'estrade qui portent les coulisses, devant et derrière l'instrument.
// Nettement plus que la profondeur des objets (0,5 à 0,7 m) : sinon ils s'alignent tous au milieu.
const DECK_APRON = 1.2;

/**
 * Coulisses d'une estrade, sans régularité : d'un à trois objets (tirage fixe d'après le
 * numéro de l'instrument), surtout devant, chacun à sa place le long du bord, plus ou moins
 * près de l'instrument, tourné de travers — les petits objets franchement, les grands un peu.
 * @param halfW demi-largeur utile ; front distance du centre au bord de l'instrument ; apron profondeur des bandes
 * @returns [{ kind, center: [x, z], yaw }] dans le repère de l'instrument
 */
function deckProps(index, halfW, front, apron, { backside = true } = {}) {
  const h = (salt) => hash(index * 31 + salt, 11);
  // Peu d'objets : ils disent qu'on enregistre l'orchestre, sans encombrer le cadre.
  const count = 1 + Math.floor(h(1) * 3);
  const placed = [];
  for (let attempt = 0; placed.length < count && attempt < count * 6; attempt++) {
    const r = (q) => h(100 + attempt * 7 + q);
    const kind = DECK_PROPS[Math.floor(r(1) * DECK_PROPS.length)];
    const k = PROP_SIZES[kind];
    const small = k.halfW < 0.5;
    let yaw = (r(2) - 0.5) * (small ? 1.6 : 0.5);
    // Encombrement tourné ; on redresse l'objet tant qu'il ne tient pas dans la bande.
    const ext = (y) => [Math.abs(Math.cos(y)) * k.halfW + Math.abs(Math.sin(y)) * k.halfD, Math.abs(Math.sin(y)) * k.halfW + Math.abs(Math.cos(y)) * k.halfD];
    while (2 * ext(yaw)[1] > apron - 0.12 && Math.abs(yaw) > 0.01) yaw *= 0.6;
    const [ex, ez] = ext(yaw);
    if (2 * ez > apron - 0.12 || ex > halfW) continue;
    const face = !backside || r(3) < 0.68 ? 1 : -1; // devant, plus souvent
    const x = (r(4) * 2 - 1) * (halfW - ex);
    // Recul tiré vers l'un ou l'autre bord de la bande plutôt qu'au milieu : au milieu, les
    // objets de la bande s'alignaient tous à la même distance de l'instrument.
    const u = r(5);
    const pull = u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u);
    const z = face * (front + 0.05 + ez + pull * (apron - 0.09 - 2 * ez));
    // Micros et retours regardent l'instrument : devant lui, on les retourne (encombrement inchangé).
    const cand = { kind, center: [x, z], yaw: yaw + (k.aim && face > 0 ? Math.PI : 0), halfW: k.halfW, halfD: k.halfD };
    if (placed.some((p) => overlaps(cand, p, 0.12))) continue;
    placed.push(cand);
  }
  return placed.map(({ kind, center, yaw }) => ({ kind, center, yaw }));
}

/**
 * Places des grandes coulisses au sol (étagère de pièces détachées, flight cases, palette,
 * établi), trois au plus : au bout des estrades, dans leur alignement, à une allée de distance.
 * (Les petites sont sur les estrades elles-mêmes, à leurs coins avant : voir deckProps.)
 * Une place est retenue si elle reste dans l'emprise de l'orchestre, hors de l'arc de lames
 * (`keep`), et laisse une allée libre autour d'elle (les tapis du réseau y passent).
 * @returns [{ kind, center: [x, z], yaw, halfW, halfD, top }]
 */
function placeProps(instruments, keep, free = () => true) {
  const seats = instruments.map((i) => i.footprint).filter(Boolean);
  if (!seats.length) return [];
  const reach = Math.max(...seats.map((f) => Math.hypot(...f.center) + Math.max(f.halfW, f.halfD)));
  const props = [];
  const tryPlace = (kind, center, yaw) => {
    const k = PROP_SIZES[kind];
    const cand = { kind, center, yaw, halfW: k.halfW + 0.05, halfD: k.halfD + 0.05, top: k.top };
    if (Math.hypot(...center) + Math.max(cand.halfW, cand.halfD) > reach + 0.5) return false;
    if (Math.hypot(...center) - Math.hypot(cand.halfW, cand.halfD) < keep) return false;
    if (seats.some((g) => overlaps(cand, g, 1.0)) || props.some((g) => overlaps(cand, g, 1.0))) return false;
    // Pas de tapis du réseau sous l'objet (cercle qui le contient).
    if (!free(center[0], center[1], Math.hypot(cand.halfW, cand.halfD))) return false;
    props.push(cand);
    return true;
  };
  // Repère d'une estrade : x le long de sa largeur, z vers le public.
  const at = (f, lx, lz) => [f.center[0] + lx * Math.cos(f.yaw) + lz * Math.sin(f.yaw), f.center[1] - lx * Math.sin(f.yaw) + lz * Math.cos(f.yaw)];
  // Bouts de rangée : les estrades du devant d'abord, ce sont les plus filmées.
  const sorted = [...seats].sort((a, b) => b.center[1] - a.center[1]);
  let big = 0;
  let turn = 0;
  for (const f of sorted)
    for (const side of turn++ % 2 ? [1, -1] : [-1, 1]) {
      if (big >= 3) break;
      // Pas à tous les bouts, et jamais au même endroit : plus ou moins loin, avancé ou reculé, de biais.
      const q = (salt) => hash(turn * 13 + side, salt);
      if (q(20) < 0.45) continue;
      const kind = BIG_PROPS[(big + Math.floor(hash(seats.length, 7) * BIG_PROPS.length)) % BIG_PROPS.length];
      const k = PROP_SIZES[kind];
      const yaw = f.yaw + (q(21) - 0.5) * 0.8;
      const lx = side * (f.halfW + 1.5 + Math.hypot(k.halfW, k.halfD) + q(22) * 0.8);
      const lz = (q(23) - 0.5) * Math.max(0, f.halfD - k.halfD);
      if (tryPlace(kind, at(f, lx, lz), yaw)) big++;
    }
  return props;
}

/**
 * Construit tous les instruments et les dispose sur scène.
 * @param parts tableau de parties { kind, tracks, notes } (voir groupParts), ou objet
 *   { kind: notes } (une partie par type, forme historique utilisée par les tests)
 * @param controls contrôleurs expressifs par piste : [{ sustain, bends, mod }] (voir midi.js)
 * @param programs programme General MIDI de chaque piste (choix du style des vents)
 * @param options style : 'arms' (bras et mécanismes) ou 'balls' (tout ce qui peut l'être est joué par des billes)
 * @returns { instruments: [{kind, model, tracks, onsets, busy, focus:{center,radius}, front, start, end}], start, end, radius }
 */
export function buildEnsemble(parts, controls, programs, options) {
  return drain(ensembleSteps(parts, controls, programs, options));
}

/** La même construction, par étapes (voir `sliced` dans util.js) : un instrument, une ligne du réseau à la fois. */
export function* ensembleSteps(parts, controls = [], programs = [], { style = 'arms', passes: passOptions = {} } = {}) {
  ({ aisle: AISLE, gap: SEAT_GAP } = SPACING[style === 'balls' ? 'balls' : 'arms']);
  const list = Array.isArray(parts)
    ? parts
    : Object.entries(parts)
        .filter(([, notes]) => notes?.length)
        .map(([kind, notes]) => ({ kind, notes, tracks: tracksOf(notes) }));
  const all = (kind) => list.filter((p) => p.kind === kind).flatMap((p) => p.notes);
  const instruments = [];

  // Billes : l'arc de lames au fond, la tourelle au centre.
  const balls = buildChoreography(all('balls'));
  const R = balls.radius;
  if (balls.balls.length) {
    instruments.push({
      kind: 'balls',
      model: balls,
      tracks: tracksOf(all('balls')),
      onsets: balls.impacts.map((i) => i.time),
      line: lineOf(all('balls')),
      loud: loudnessOf(all('balls'), controls),
      busy: mergeSpans(balls.balls.map((b) => [b.launch - 0.6, b.end])),
      focus: { center: [0, 1.4, -R * 0.7], radius: R * 0.75 },
      front: 0,
      start: balls.start,
      end: balls.duration,
    });
  }

  // Les autres parties : une instance chacune. La batterie est construite à sa place.
  const drumNotes = all('drums');
  yield;
  const others = [];
  // Variante de chaque instance d'un même type : la plus fournie garde le modèle de base, les
  // suivantes ont leur facture et leur circuit de billes (voir les tables *_VARIANTS).
  const variants = {};
  for (const p of list.filter((p) => FACTORIES[p.kind] && p.notes.length).sort((a, b) => b.notes.length - a.notes.length)) {
    {
      const tracks = p.tracks ?? tracksOf(p.notes);
      const main = mainTrack(p.notes);
      const ctx = {
        style,
        variant: (variants[p.kind] = (variants[p.kind] ?? -1) + 1),
        tracks,
        controls,
        program: programs[main] ?? -1,
        controlsFor: (keys) => Object.fromEntries(tracks.map((tr) => [tr, Object.fromEntries(keys.map((k) => [k, controls[tr]?.[k]]))])),
      };
      const made = FACTORIES[p.kind](p.notes, ctx);
      others.push({ kind: p.kind, tracks, mainTrack: main, ...made, width: made.model.width, onsets: made.model.onsets, n: p.notes.length, line: lineOf(p.notes), loud: loudnessOf(p.notes, controls) });
    }
    yield;
  }
  if (drumNotes.length) {
    const drums = { kind: 'drums', notes: drumNotes, width: SEATS.drums.width, n: drumNotes.length, loud: loudnessOf(drumNotes, controls) };
    if (style === 'balls') {
      // Les tuyaux débordent du kit : l'estrade se règle sur leur encombrement réel, et le
      // kit est décalé pour s'y trouver centré.
      const e = buildDrumKit(drumNotes, { player: 'balls' }).extent;
      drums.width = e.maxX - e.minX;
      drums.seat = { width: drums.width, depth: e.maxZ - e.minZ, height: e.top };
      drums.shift = [-(e.minX + e.maxX) / 2, -(e.minZ + e.maxZ) / 2];
    }
    others.unshift(drums);
  }

  // Placement par gradin. Chaque gradin commence juste derrière le précédent (ou derrière
  // la gouttière et les entonnoirs de l'arc de lames pour le premier) ; dans un gradin,
  // ordre de la table SEATS, puis le plus fourni d'abord.
  const seatOf = (it) => ({ ...SEATS[it.kind], ...(it.seat ?? {}) });
  others.forEach((it, k) => (it.index = k));
  for (const it of others) {
    const seat = seatOf(it);
    it.seatW = (seat.width ?? it.width + seat.extraW) + 2 * RISER_PAD;
    it.seatD = seat.depth + 2 * RISER_PAD;
    // Style billes : des coulisses sur l'estrade, devant et derrière l'instrument (servante,
    // fûts, caisses, flight case, bobine). L'estrade s'allonge d'autant devant et derrière
    // (elle reste centrée sur l'instrument).
    if (style === 'balls' && it.kind !== 'drums') {
      // Les claviers sont au sol juste devant la tourelle : rien derrière eux.
      it.deckProps = deckProps(it.index, it.seatW / 2 - RISER_PAD, seat.depth / 2, DECK_APRON, { backside: seat.tier >= 0 });
      it.seatD += 2 * DECK_APRON;
    }
  }
  let outer = R + balls.options.troughGap + 0.9; // bord extérieur des entonnoirs et de leurs pieds
  let pending = [];
  let lastTier = null;
  TIERS.forEach((tier, k) => {
    const items = [...pending, ...others.filter((it) => seatOf(it).tier === k)].sort(
      (a, b) => seatOf(a).tier - seatOf(b).tier || seatOf(a).order - seatOf(b).order || b.n - a.n,
    );
    if (!items.length) return;
    for (const it of items) it.side = seatOf(it).side;
    const r = outer + AISLE + Math.max(...items.map((it) => it.seatD)) / 2;
    const placed = [];
    if (style === 'balls') {
      // Style « billes » : des rangées face au public, plutôt qu'un arc. Chaque estrade est posée
      // « à la main » : un peu avancée ou reculée, tournée de quelques degrés, un peu plus haute
      // ou plus basse que ses voisines (voir handPlaced).
      pending = fillTier(items, 1, ROW_HALF, (it, x) => {
        const j = handPlaced(it.index);
        it.origin = [x, 0, -r + j.dz];
        it.yaw = j.yaw;
        it.riser = tier.steep + j.dh;
        placed.push(it);
      });
      outer = Math.max(outer, r + Math.max(...items.map((it) => it.seatD / 2 + reachOfYaw(it))));
      lastTier = tier;
      return;
    }
    pending = fillTier(items, r, tier.maxA, (it, angle) => {
      const [x, , z] = side(angle, r);
      it.origin = [x, 0, z];
      it.yaw = facing(it.origin, R * 0.8);
      it.riser = tier.riser;
      placed.push(it);
    });
    // Bord extérieur du gradin : coins arrière des estrades compris.
    outer = Math.max(outer, ...placed.map((it) => Math.hypot(r + it.seatD / 2, it.seatW / 2)));
    lastTier = tier;
  });
  // Dernier recours (ensemble démesuré) : derrière le dernier gradin.
  pending.forEach((it, k) => {
    const [x, , z] = side((k % 2 ? 1 : -1) * (0.3 + 0.25 * k), outer + AISLE + it.seatD / 2);
    it.origin = [x, 0, z];
    it.yaw = facing(it.origin, R * 0.8);
    it.riser = (style === 'balls' ? lastTier?.steep : lastTier?.riser) ?? 0;
  });
  // Claviers : rangée au premier plan, devant la tourelle, au sol.
  const front = others.filter((it) => seatOf(it).tier < 0);
  // Débords à gauche et à droite du centre : le meuble, ou les colonnes du réseau s'il y en a.
  const reachOf = (it) => {
    const e = it.model.row?.extent;
    return [Math.max(it.width / 2, e ? -e.minX : 0), Math.max(it.width / 2, e ? e.maxX : 0)];
  };
  const totalFront = front.reduce((a, it) => a + reachOf(it)[0] + reachOf(it)[1] + 0.8, -0.8);
  let x = -totalFront / 2;
  for (const it of front) {
    const [left, right] = reachOf(it);
    // Devant la tourelle, à distance fixe : la place de la tour du réseau, quel que soit le rayon de l'arc.
    // Une estrade plus profonde que celle d'un clavier seul (machines du réseau) recule d'autant,
    // pour que son bord arrière reste à la même distance de la tourelle.
    it.origin = [x + left, 0, Math.max(3.36, R * 0.42) + Math.max(0, it.seatD / 2 - 2.1)];
    // Au sol, sans estrade : seulement tourné de quelques degrés (style billes).
    it.yaw = style === 'balls' ? handPlaced(it.index).yaw * 0.7 : 0;
    it.riser = 0;
    x += left + right + 0.8;
  }

  for (const it of others) {
    const o = it.origin;
    const seat = seatOf(it);
    if (it.kind === 'drums') {
      // La batterie, face au public, au centre de son gradin.
      const [sx, sz] = it.shift ?? [0, 0];
      const kit = buildDrumKit(drumNotes, { center: [o[0] + sx, 0, o[2] + sz], player: style === 'balls' ? 'balls' : 'arms' });
      const times = kit.pieces.flatMap((p) => p.hits.map((h) => h.time)).sort((a, b) => a - b);
      Object.assign(it, {
        model: kit,
        tracks: tracksOf(drumNotes),
        mainTrack: mainTrack(drumNotes),
        onsets: times,
        busy: mergeSpans(times.map((t) => [t - kit.lead - 0.3, t + 1])),
        focusY: 1.0,
        yaw: 0,
        camera: { distScale: 1.25, minHeight: 1.2, allowLow: false },
        start: times[0] - kit.lead,
        end: times[times.length - 1] + 1.5,
      });
    } else {
      it.model.origin = o;
      it.model.yaw = it.yaw;
    }
    instruments.push({
      kind: it.kind,
      model: it.model,
      tracks: it.tracks,
      mainTrack: it.mainTrack,
      onsets: it.onsets,
      line: it.line ?? [],
      loud: it.loud ?? [],
      busy: it.busy,
      riser: it.riser,
      estrade: style === 'balls' ? handPlaced(it.index).estrade : 0,
      deckProps: it.deckProps,
      focus: { center: [o[0], it.riser + it.focusY, o[2]], radius: Math.max(2, it.width * 0.6) },
      footprint: { center: [o[0], o[2]], yaw: it.yaw, halfW: it.seatW / 2, halfD: it.seatD / 2, top: it.riser + seat.height },
      front: it.yaw,
      camera: it.camera,
      start: it.start,
      end: it.end,
    });
  }

  const start = instruments.length ? Math.min(...instruments.map((i) => i.start)) : 0;
  const end = instruments.length ? Math.max(...instruments.map((i) => i.end)) : 0;
  // Rayon de la scène : jusqu'au bord de l'instrument (ou de l'objet) le plus éloigné.
  const radiusOf = (seats) => Math.max(R + 6.2, ...seats.filter(Boolean).map((f) => Math.hypot(...f.center) + Math.max(f.halfW, f.halfD) + 0.8));
  const ensemble = { instruments, start, end, radius: R, stageRadius: radiusOf(instruments.map((i) => i.footprint)), props: [] };
  // Échanges de billes entre instruments voisins (voir passes.js).
  // Réseau de tuyaux qui relie les instruments à la tour (voir trunks.js) ; les passes l'évitent.
  if (style === 'balls') {
    yield;
    ensemble.trunks = yield* planTrunkSteps(ensemble, passOptions.trunkOptions);
    yield;
    // Grandes coulisses au sol (étagères, flight cases, palettes, établis), posées après le réseau,
    // là où ne passe aucun tapis : elles ne lui barrent jamais la route.
    const free = (x, z, r) => !ensemble.trunks.occupied(x, z, r);
    ensemble.props = placeProps(instruments, R + balls.options.troughGap + 1.4, free);
    ensemble.stageRadius = Math.max(ensemble.stageRadius, radiusOf(ensemble.props));
    ensemble.passes = planPasses(ensemble, { ...passOptions, trunks: ensemble.trunks });
    yield;
    // Tirs de la tourelle : ils puisent dans le réservoir d'air de la salle des machines.
    const tower = instruments.find((i) => i.kind === 'balls');
    ensemble.trunks.shotTimes = (tower?.model.balls ?? []).map((b) => b.launch).sort((a, b) => a - b);
    scheduleTrunks(ensemble.trunks);
  }
  return ensemble;
}
