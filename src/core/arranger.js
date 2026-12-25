// Arrangeur : choisit l'instrument virtuel de chaque piste, puis construit et
// dispose tous les instruments de la scène (module pur).
//
// Principe : une partie musicale = un instrument visible, dont le mécanisme correspond
// au timbre (on frappe une marimba, on pince une guitare, on frotte un violon, on souffle
// dans un cor). Deux pistes ne partagent un instrument que si elles sont le même
// instrument (pistes doublées) ou si la scène serait trop chargée.

import { placeOnTower, planTower } from '../models/tower.js';
import { buildChoreography } from '../models/choreography.js';
import { buildDrumKit } from '../models/drums.js';
import { planPassSteps } from '../models/passes.js';
import { planTrunkSteps, scheduleTrunks, bankSize } from '../models/trunks.js';
import { planExchangeSteps } from '../models/exchange.js';
import { planChainSteps } from '../models/chain.js';
import { raiseSkywaySteps } from '../models/skyway.js';
import { planAir, addCompressors } from '../models/air.js';
import { buildBassStrings, buildStringMix, harpFrame, STRING_FORMS } from '../models/strings.js';
import { buildPipes, pipeCrest, PIPE_BASE } from '../models/pipes.js';
import { buildBells } from '../models/bells.js';
import { buildLaserHarp, buildDoubleLaser } from '../models/laser.js';
import { buildGlassHarmonica } from '../models/glass.js';
import { buildChoir, vowelOf } from '../models/choir.js';
import { buildTesla } from '../models/tesla.js';
import { buildSteelpans } from '../models/steelpan.js';
import { buildKalimba } from '../models/kalimba.js';
import { buildMarimba } from '../models/marimba.js';
import { planStage, overlaps } from './stagePlans.js';
import { buildFoley, effectOf } from '../models/foley.js';
import { buildKeyboard, KEY_FORMS } from '../models/keys.js';
import { buildBowed } from '../models/bowed.js';
import { buildWindTower } from '../models/windTower.js';
import { buildStringTower } from '../models/stringTower.js';
import { doubledGroups } from './doublings.js';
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
  if (p <= 15) return p === 12 || p === 13 || p === 15 ? 'marimba' : 'bells'; // marimba, xylophone, tympanon | célesta, glockenspiel, vibraphone, cloches
  if (p <= 23) return 'pads'; // orgues, accordéons
  if (p <= 31) return 'plucked'; // guitares
  if (p <= 39) return 'bass';
  if (p <= 44) return 'bowed'; // violon, alto, violoncelle, contrebasse, trémolo
  if (p <= 46) return 'plucked'; // pizzicato, harpe
  if (p === 47) return 'marimba'; // timbales
  if (p <= 51) return 'bowed'; // ensembles de cordes (tranché par la polyphonie)
  if (p <= 54) return 'choir'; // chœurs, voix : des bouches qui s'ouvrent
  if (p === 55) return 'pads'; // coup d'orchestre
  if (p <= 79) return 'winds'; // cuivres, anches, flûtes
  if (p <= 87) return 'laser'; // leads de synthé : un son électronique, un rayon
  if (p <= 95) return 'glass'; // nappes de synthé : un verre qui chante, tenu
  if (p <= 103) return p === 98 ? 'bells' : 'tesla'; // effets : des arcs qui chantent (le cristal au carillon)
  if (p <= 107) return 'plucked'; // sitar, banjo, shamisen, koto
  if (p === 108) return 'kalimba'; // des lames d'acier pincées
  if (p === 110) return 'bowed'; // violon folk
  if (p <= 111) return 'winds'; // cornemuse, shehnai
  if (p === 112) return 'bells';
  if (p <= 118) return 'steelpan'; // agogo, steel drums, woodblock, taiko, toms : des bosses d'acier frappées
  if (p === 119) return 'marimba'; // cymbale inversée
  return 'foley'; // bruitages : les machines d'un bruiteur de théâtre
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
  if (lowLine && !HELD.has(family) && !['steelpan', 'kalimba', 'foley'].includes(family)) return 'bass';
  if (family) return family;
  // Programme inconnu : d'après les notes.
  if (held) return 'pads';
  return 'marimba';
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
  return roles;
}

/** Intervalles d'activité d'une partie (notes avec durée), élargis de `before` / `after`. */
const spansOf = (notes, before, after) => mergeSpans(notes.map((n) => [n.time - before, n.time + n.duration + after]));
const tracksOf = (notes) => [...new Set((notes ?? []).map((n) => n.track))];
const lastEnd = (notes) => Math.max(...notes.map((n) => n.time + n.duration));
/** Ligne musicale d'une partie (pour le réalisateur) : notes triées, hauteur et force. */
const lineOf = (notes) => notes.map((n) => ({ time: n.time, midi: n.midi, velocity: n.velocity, duration: n.duration, track: n.track })).sort((a, b) => a.time - b.time);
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
      return { time: n.time, end: n.time + Math.max(0.15, n.duration ?? 0), energy: gain * gain, midi: n.midi };
    })
    .sort((a, b) => a.time - b.time);
}
/** Piste qui joue le plus de notes d'une partie : sa couleur identifie l'instrument. */
const mainTrack = (notes) => {
  const count = new Map();
  for (const n of notes) count.set(n.track, (count.get(n.track) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1;
};

/** Voix tenues : au-delà du nombre de parties, elles peuvent se rejoindre (voir groupParts) ; une ligne grave n'en fait pas une basse. */
const HELD = new Set(['pads', 'glass', 'choir', 'tesla']);

/**
 * Regroupe les pistes en parties : une partie par piste, sauf la batterie (un seul kit)
 * et les billes (un seul arc de lames, chaque piste y garde sa couleur). Les pistes
 * doublées (même rôle, même programme) partagent leur instrument. Au-delà de
 * `maxParts`, les plus petites parties rejoignent la plus grosse de même type (ou, pour une
 * voix tenue, une autre voix tenue). 16, comme les canaux d'un fichier MIDI : chaque famille
 * General MIDI d'un morceau a sa machine (les gradins en tiennent 16 sans en reporter derrière).
 * @param tracks pistes avec `role`, `program`, `notes`
 * @returns [{ kind, tracks: [indices], notes: [{…, track}] }]
 */
export function groupParts(tracks, { maxParts = 16 } = {}) {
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
  // Faute de partie de même type, une voix tenue (harmonica, chœur, bobines) rejoint une autre voix
  // tenue : l'orgue, ou à défaut la plus fournie ; elle en prend l'instrument.
  const kin = (p, q) => q !== p && (q.kind === p.kind || (HELD.has(p.kind) && HELD.has(q.kind)));
  while (parts.length > maxParts) {
    const mergeable = parts.filter((p) => parts.some((q) => kin(p, q)));
    if (!mergeable.length) break;
    const small = mergeable.sort((a, b) => a.notes.length - b.notes.length)[0];
    const rank = (q) => (q.kind === small.kind ? 2 : q.kind === 'pads' ? 1 : 0);
    const into = parts.filter((q) => kin(small, q)).sort((a, b) => rank(b) - rank(a) || b.notes.length - a.notes.length)[0];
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

/** Hauteur réelle des pièces du haut : consoles d'une harpe et leurs fleurons, corniche des tuyaux. */
const topOf = (model, kind) => {
  if (model.strings && model.options.bottom !== undefined) {
    if (model.form === 'fan') return Math.max(...model.strings.map((s) => (s.ends?.[1][1] ?? 0) + 0.27));
    // (Entre deux montants, la console peut monter plus haut qu'eux ; 0,1 : sa demi-épaisseur et ses filets.)
    const { necks, posts } = harpFrame(model);
    return Math.max(...posts.map((p) => p.top + 0.35), ...necks.flat().map(([, y]) => y + 0.1));
  }
  if (kind === 'pads') return Math.max(...pipeCrest(model, model.pipes.map((p) => p.height + PIPE_BASE)).map(([, y]) => y)) + 0.05;
  return 0;
};

/** Haut du parcours de billes d'un instrument, au-dessus de son estrade. */
const rideTopOf = (it) => it.rideTop ?? it.model?.row?.extent.ride.top ?? it.model?.ride?.zone.top ?? 0;

/** Emprise (scène) du parcours de retour, derrière l'instrument : plus haut que lui, bien plus étroit que l'estrade. */
const rideZone = (it) => {
  const z = it.model?.row?.extent.ride ?? it.model?.ride?.zone;
  if (!z) return null;
  const [c, s] = [Math.cos(it.yaw), Math.sin(it.yaw)];
  const o = it.model.origin ?? [0, 0, 0]; // (la batterie est construite dans le repère de la scène)
  const [x, d] = [(z.x0 + z.x1) / 2, (z.z0 + z.z1) / 2];
  return { center: [o[0] + c * x + s * d, o[2] - s * x + c * d], yaw: it.yaw, halfW: (z.x1 - z.x0) / 2, halfD: (z.z1 - z.z0) / 2, top: it.riser + z.top };
};

/**
 * Place d'un instrument joué par une rangée de billes : l'estrade doit couvrir la rampe
 * des buses, en avant de l'instrument (l'estrade est centrée, d'où le facteur 2).
 */
const rowSeat = (model, kind) =>
  model.row
    ? {
        seat: {
          depth: Math.max(SEATS[kind].depth, 2 * (Math.max(model.row.extent.maxZ, model.row.extent.machineZ ?? 0) + 0.3)),
          height: Math.max(SEATS[kind].height, model.row.extent.top + 0.1, topOf(model, kind)),
          // Les colonnes du réseau sont plantées au bout de la rangée, à gauche ou à droite (l'estrade est centrée, d'où le facteur 2).
          width: Math.max(model.width + (SEATS[kind].extraW ?? 0), 2 * (Math.max(-model.row.extent.minX, model.row.extent.maxX) + 0.15)),
        },
      }
    : { seat: { height: Math.max(SEATS[kind].height, topOf(model, kind)) } };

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

/**
 * Instrument mêlé (harpe-carillon, vents mêlés) : seulement s'il a un sens musical. La partie
 * doit réunir deux pistes de timbres différents (programmes General MIDI distincts), l'une
 * dans le grave, l'autre dans l'aigu : chaque élément de la rangée a alors son propre son. On
 * cherche la hauteur de coupure qui sépare le mieux les deux pistes (chaque hauteur comptée
 * pour la piste qui la joue le plus) ; null si elles s'entremêlent.
 * @returns { cut } : les hauteurs ≥ cut sont jouées par le second élément
 */
export function trackSplit(notes, programs = []) {
  const byPitch = new Map();
  for (const n of notes) {
    const m = byPitch.get(n.midi) ?? new Map();
    m.set(n.track, (m.get(n.track) ?? 0) + 1);
    byPitch.set(n.midi, m);
  }
  const pitches = [...byPitch.keys()].sort((a, b) => a - b);
  const owner = pitches.map((p) => [...byPitch.get(p)].sort((a, b) => b[1] - a[1])[0][0]);
  if (new Set(owner).size < 2 || pitches.length < 6) return null;
  let best = null;
  for (let k = 3; k <= pitches.length - 3; k++) {
    const count = (list) => list.reduce((m, t) => m.set(t, (m.get(t) ?? 0) + 1), new Map());
    const top = (m) => [...m].sort((a, b) => b[1] - a[1])[0];
    const [A, a] = top(count(owner.slice(0, k)));
    const [B, b] = top(count(owner.slice(k)));
    if (A === B) continue;
    const pa = programs[A] ?? -1;
    const pb = programs[B] ?? -1;
    if (pa === pb) continue; // même son des deux côtés
    const agree = (a + b) / pitches.length;
    if (agree >= 0.85 && (!best || agree > best.agree)) best = { agree, cut: pitches[k] };
  }
  return best && { cut: best.cut };
}

/** Machine fusionnée (voir buildStringMix) : plusieurs parties frappées sur une même rangée. */
const fused = (kind) => (notes, ctx) => {
  const model = buildStringMix(ctx.segments, { variant: ctx.variant, kind, layout: ctx.layout });
  model.style = ctx.segments.some((s) => s.family === 'plucked') ? 'plucked' : undefined;
  const bells = ctx.segments.some((s) => s.family === 'bells');
  return { model, focusY: 1.5, ...rowSeat(model, kind), ...timing(model, notes, { lead: 0.3, after: bells ? 3 : 1 }) };
};

const FACTORIES = {
  bass: (notes, ctx) => {
    if (ctx.voices) return stringTower(notes, ctx);
    if (ctx.segments) return fused('bass')(notes, ctx);
    const model = buildBassStrings(notes, { variant: ctx.variant, form: STRING_FORMS[ctx.form % STRING_FORMS.length], hybrid: ctx.hybrid, player: playedBy(ctx, 'picks') });
    return { model, focusY: 1.6, ...rowSeat(model, 'bass'), ...timing(model, notes, { lead: 0.3, after: 1 }) };
  },
  plucked: (notes, ctx) => {
    if (ctx.voices) return stringTower(notes, ctx);
    if (ctx.segments) return fused('plucked')(notes, ctx);
    // Guitare, shamisen, harpe : cordes plus courtes, autant de médiators que d'accords serrés.
    const carriers = clamp(Math.ceil(trackStats(notes).polyphony) + 1, 2, 4);
    const model = buildBassStrings(notes, { lenLow: 2.1, lenHigh: 0.9, spacing: 0.24, maxWidth: 4.2, bottom: 0.55, pickY: 0.9, carriers, kind: 'plucked', variant: ctx.variant, form: STRING_FORMS[ctx.form % STRING_FORMS.length], hybrid: ctx.hybrid, player: playedBy(ctx, 'picks') });
    model.style = 'plucked';
    return { model, focusY: 1.3, ...rowSeat(model, 'plucked'), ...timing(model, notes, { lead: 0.3, after: 1 }) };
  },
  pads: (notes, ctx) => {
    const model = buildPipes(notes, { player: playedBy(ctx, 'valves') });
    return { model, focusY: 1.6, ...rowSeat(model, 'pads'), ...sustained(model, notes) };
  },
  glass: (notes, ctx) => {
    const model = buildGlassHarmonica(notes, { player: playedBy(ctx, 'fingers') });
    return { model, focusY: 1.0, ...rowSeat(model, 'glass'), camera: { distScale: 1.3, minHeight: 0.9, allowLow: false }, ...sustained(model, notes) };
  },
  choir: (notes, ctx) => {
    const model = buildChoir(notes, { variant: ctx.variant, vowel: vowelOf(ctx.program), controls: ctx.controlsFor(['mod']), player: playedBy(ctx, 'valves') });
    return { model, focusY: 1.5, ...rowSeat(model, 'choir'), camera: { distScale: 1.35, minHeight: 0.9, allowLow: false }, ...sustained(model, notes) };
  },
  tesla: (notes, ctx) => {
    const model = buildTesla(notes, { variant: ctx.variant, player: playedBy(ctx, 'switches') });
    return { model, focusY: 1.4, ...rowSeat(model, 'tesla'), camera: { distScale: 1.4, minHeight: 0.9, allowLow: false }, ...sustained(model, notes) };
  },
  steelpan: (notes, ctx) => {
    const model = buildSteelpans(notes, { variant: ctx.variant, player: playedBy(ctx, 'mallets') });
    return {
      model,
      ...rowSeat(model, 'steelpan'),
      focusY: 1.9,
      camera: { distScale: 1.4, minHeight: 0.8, allowLow: false },
      ...timing(model, notes, { lead: 0.4, startLead: model.options.strikeTime * 2, after: 1.5 }),
    };
  },
  kalimba: (notes, ctx) => {
    const model = buildKalimba(notes, { variant: ctx.variant, player: playedBy(ctx, 'mallets') });
    return {
      model,
      ...rowSeat(model, 'kalimba'),
      focusY: 2.0,
      camera: { distScale: 1.4, minHeight: 0.8, allowLow: false },
      ...timing(model, notes, { lead: 0.4, startLead: model.options.strikeTime * 2, after: 1.5 }),
    };
  },
  marimba: (notes, ctx) => {
    const model = buildMarimba(notes, { variant: ctx.variant, player: playedBy(ctx, 'mallets') });
    return {
      model,
      ...rowSeat(model, 'marimba'),
      focusY: 1.1,
      camera: { distScale: 1.25, minHeight: 1.5, allowLow: false },
      ...timing(model, notes, { lead: 0.4, startLead: model.options.strikeTime * 2, after: 1.5 }),
    };
  },
  foley: (notes, ctx) => {
    const model = buildFoley(notes, { variant: ctx.variant, effect: effectOf(ctx.program), player: playedBy(ctx, 'valves') });
    return { model, focusY: 0.9, ...rowSeat(model, 'foley'), camera: { distScale: 1.3, minHeight: 0.9, allowLow: false }, ...sustained(model, notes) };
  },
  bells: (notes, ctx) => {
    if (ctx.segments) return fused('plucked')(notes, ctx);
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
    if (ctx.presentation === 'machine' && ctx.style === 'balls') {
      // Machine unique : toute en façades ; une vielle à roue, pas un manège d'archets.
      const model = buildBassStrings(notes, { bowed: true, lenLow: 2.5, lenHigh: 1.2, spacing: 0.27, maxWidth: 4.4, bottom: 0.75, kind: 'plucked', variant: ctx.variant, form: ctx.variant % 2 ? 'harp' : 'lyre', player: 'balls' });
      model.style = 'bowed';
      const seat = rowSeat(model, 'plucked').seat;
      // (Les bras de lyre s'ouvrent plus haut que leurs montants.)
      return { model, focusY: 1.5, seat: { ...seat, height: seat.height + 0.4 }, ...timing(model, notes, { lead: 0.3, after: 1 }) };
    }
    const model = buildBowed(notes, { player: playedBy(ctx, 'arms'), controls: ctx.controlsFor(['mod']) });
    const o = model.options;
    return {
      model,
      // Les archets tournent autour des cordes : aussi profond que large.
      seat: { depth: Math.max(SEATS.bowed.depth, model.width) },
      focusY: 1.7,
      camera: { distScale: 1.4, minHeight: 0.8, allowLow: false },
      busy: spansOf(notes, o.approach + 0.4, o.release + 0.5),
      start: model.onsets[0] - 1,
      end: lastEnd(notes) + 1,
    };
  },
  laser: (notes, ctx) => {
    if (ctx.voices) {
      const model = buildDoubleLaser(ctx.voices, { controls: ctx.controlsFor(['bends', 'mod']) });
      return { ...towerLook(model, 'laser', {}, { aim: 0.5, air: 1.2 }), camera: { distScale: 1.5, minHeight: 0.6, allowLow: false }, ...sustained(model, notes) };
    }
    const model = buildLaserHarp(notes, { controls: ctx.controlsFor(['bends', 'mod']), player: playedBy(ctx, 'iris') });
    return { model, ...rowSeat(model, 'laser'), focusY: 1.9, camera: { distScale: 1.5, minHeight: 0.6, allowLow: false }, ...sustained(model, notes) };
  },
  winds: (notes, ctx) => {
    if (ctx.voices) {
      // Vents qui se doublent : une tour au gradin haut, à côté de la batterie, au-dessus de tous.
      const model = buildWindTower(ctx.voices.map((v) => ({ ...v, style: windStyle(v.program) })), { controls: ctx.controlsFor(['mod']) });
      return { ...towerLook(model, 'winds', { tier: 1, order: 0.5 }), camera: { distScale: 1.5, minHeight: 0.7, allowLow: false, noBack: true }, ...sustained(model, notes) };
    }
    const model = buildWinds(notes, { variant: ctx.variant, style: windStyle(ctx.program), hybrid: ctx.hybrid, controls: ctx.controlsFor(['mod']), player: playedBy(ctx, 'valves') });
    return { model, ...rowSeat(model, 'winds'), focusY: 1.2, camera: { distScale: 1.4, minHeight: 0.7, allowLow: false }, ...sustained(model, notes) };
  },
  keys: (notes, ctx) => {
    const sustain = mergeEvents(ctx.tracks.map((tr) => ctx.controls[tr]?.sustain));
    const model = buildKeyboard(notes, ctx.style === 'balls' ? { sustain, variant: ctx.variant, form: KEY_FORMS[ctx.form % KEY_FORMS.length], player: 'balls', press: 0.04 } : { sustain, variant: ctx.variant });
    return {
      model,
      ...rowSeat(model, 'keys'),
      focusY: 1.1,
      // Caisse pleine : vu de dos, un panneau de bois remplit le cadre (noBack).
      camera: { distScale: 1.2, minHeight: 2.2, allowLow: false, noBack: true },
      ...timing(model, notes, { lead: 0.4, startLead: model.options.strikeTime * 2, after: 1 }),
    };
  },
};

const side = (angle, r) => [Math.sin(angle) * r, 0, -Math.cos(angle) * r];
/** Orientation (yaw) pour que l'instrument fasse face au point (0, 0, z) : le « public ». */
const facing = ([x, , z], audienceZ) => Math.atan2(-x, audienceZ - z);

const FUSIBLE = new Set(['bass', 'plucked', 'bells']);

/**
 * Fusionne deux parties frappées en une machine (modifie `list` en place) : les deux plus
 * fournies, de familles différentes si possible, si elles tiennent ensemble sur une rangée
 * raisonnable (56 hauteurs au plus, chaque section dans sa largeur). Une fois sur trois environ, la paire reste séparée.
 */
function fuseParts(list) {
  const cand = list.filter((p) => FUSIBLE.has(p.kind) && p.notes.length && !p.segments && !p.voices).sort((a, b) => b.notes.length - a.notes.length);
  if (cand.length < 2) return;
  const pitches = (p) => new Set(p.notes.map((n) => n.midi)).size;
  // Toutes les paires, les plus fournies d'abord, de familles différentes avant les autres.
  const pairs = [];
  for (let i = 0; i < cand.length; i++) for (let j = i + 1; j < cand.length; j++) pairs.push([cand[i], cand[j]]);
  pairs.sort(([a1, b1], [a2, b2]) => (a1.kind === b1.kind) - (a2.kind === b2.kind));
  const pair = pairs.find(([p, q]) => pitches(p) + pitches(q) <= 56); // chaque section reste dans sa largeur (voir SEGMENTS)
  if (!pair) return;
  const [a, b] = pair;
  const seed = a.notes.length * 31 + b.notes.length * 17 + a.notes.slice(0, 16).reduce((s, n) => s + n.midi, 0);
  if (hash(seed, 9) < 0.34) return;
  const mean = (p) => p.notes.reduce((s, n) => s + n.midi, 0) / p.notes.length;
  const [low, high] = mean(a) <= mean(b) ? [a, b] : [b, a];
  // La machine prend le genre de sa partie grave (sa place sur scène, ses machines).
  const merged = {
    kind: low.kind === 'bells' ? 'plucked' : low.kind,
    notes: [...low.notes, ...high.notes],
    tracks: [...new Set([...(low.tracks ?? tracksOf(low.notes)), ...(high.tracks ?? tracksOf(high.notes))])],
    segments: [
      { family: low.kind, notes: low.notes },
      { family: high.kind, notes: high.notes },
    ],
    layout: hash(seed, 11), // disposition des sections (voir buildStringMix)
  };
  list.splice(list.indexOf(a), 1);
  list.splice(list.indexOf(b), 1);
  list.push(merged);
}

/**
 * Familles dont les instruments se réunissent quand ils jouent la même ligne (voir doublings.js) :
 * vents en tour, cordes en gradins, harpes laser à deux rangs. `split` : une partie qui réunit
 * plusieurs pistes peut céder celle qui double une autre partie.
 */
const STACKS = [
  { kinds: ['winds'], tiers: 4 },
  { kinds: ['bass', 'plucked'], tiers: 3, split: true },
  { kinds: ['laser'], tiers: 2 },
];

/** Réunit les parties qui se doublent (modifie `list` en place) : deux machines au plus par famille. */
function stackParts(list, programs) {
  const count = (g) => g.reduce((n, { part }) => n + part.notes.length, 0);
  for (const { kinds, tiers, split } of STACKS) {
    const own = list.filter((p) => kinds.includes(p.kind));
    const units = own.flatMap((p) => {
      const tracks = tracksOf(p.notes);
      if (!split || tracks.length < 2) return [{ ...p, tracks: p.tracks ?? tracks, from: p }];
      return tracks.map((tr) => ({ kind: p.kind, tracks: [tr], notes: p.notes.filter((n) => n.track === tr), from: p }));
    });
    const groups = doubledGroups(units, () => true, { tiers })
      // Deux pistes d'un même instrument qui se doublent restent un seul instrument.
      .filter((g) => new Set(g.map(({ part }) => part.from)).size === g.length)
      .sort((a, b) => count(b) - count(a))
      .slice(0, 2);
    const gone = new Set(groups.flat().map(({ part }) => part));
    for (const p of own) {
      const mine = units.filter((u) => u.from === p);
      const rest = mine.filter((u) => !gone.has(u));
      if (rest.length === mine.length) continue;
      const i = list.indexOf(p);
      if (!rest.length) list.splice(i, 1);
      else list[i] = { ...p, notes: rest.flatMap((u) => u.notes).sort((a, b) => a.time - b.time), tracks: rest.flatMap((u) => u.tracks) };
    }
    for (const group of groups)
      list.push({
        // Une corde pincée porte la mélodie : la machine en prend le rôle.
        kind: group.some(({ part }) => part.kind === 'plucked') ? 'plucked' : group[0].part.kind,
        notes: group.flatMap(({ part }) => part.notes),
        tracks: group.flatMap(({ part }) => part.tracks),
        voices: group.map(({ part, gap }) => ({ notes: part.notes, gap, kind: part.kind, program: programs[mainTrack(part.notes)] ?? -1 })),
      });
  }
}

/** Ce qu'une machine à étages demande au placement et au réalisateur : on la montre en entier. */
// (`aim` : centre du cadre, en part de la hauteur ; `air` : hauteur montrée. Une machine profonde
// demande plus de champ : son devant, plus près de la caméra, sort sinon par le bas.)
const towerLook = (model, kind, seat, { aim = 0.48, air = 1 } = {}) => {
  const { seat: size } = rowSeat(model, kind);
  return { model, seat: { ...size, height: Math.max(size.height, model.height + 0.1), ...seat }, focusY: model.height * aim, focusR: model.height * 0.5, tall: model.height * air };
};
const stringTower = (notes, ctx) => {
  const model = buildStringTower(ctx.voices);
  return { ...towerLook(model, 'bass', { tier: 1, order: 0.6 }, { aim: 0.42, air: 1.2 }), camera: { distScale: 1.4, minHeight: 0.7, allowLow: false }, ...timing(model, notes, { lead: 0.3, after: 1 }) };
};

/**
 * Places d'orchestre. La scène est un amphithéâtre de gradins derrière l'arc de lames,
 * tourné vers le public : chaque gradin est plus haut que le précédent, si bien que
 * chaque instrument se voit par-dessus ceux de devant.
 *   gradin 0 : les voix mélodiques basses (vents, cordes pincées, harpe laser, cordes frottées),
 *              la plus basse au centre pour dégager la vue sur la rythmique ;
 *   gradin 1 : la section rythmique au centre, batterie puis basse à côté ;
 *   gradin 2 : les instruments hauts du fond (orgue, carillon).
 * Harmonica de verre, chœur, bobines Tesla et cabinet de bruitage ont leur rangée de coupelles derrière eux : au gradin du fond,
 * une batterie ne pourrait pas les jouer de loin (ses lobs arrivent par l'avant) et le tapis
 * qui les servirait traverserait leur estrade. Ils passent donc avant les autres voix du
 * premier gradin ; s'il déborde, ce sont celles à coupelles devant qui vont au fond.
 * `side` : côté préféré (−1 jardin, à gauche vu du public ; +1 cour), comme dans un
 * orchestre où les violons sont à gauche. `height` et `depth` : encombrement approché
 * (vérifié par tools/collide.mjs), utile au réalisateur pour ne jamais traverser un instrument.
 */
export const SEATS = {
  winds: { tier: 0, order: 0, height: 1.9, depth: 2.5, extraW: 0.1 },
  plucked: { tier: 0, order: 1, side: 1, height: 3.0, depth: 2.0, extraW: 0.6 },
  laser: { tier: 0, order: 2, height: 4.0, depth: 3.4, extraW: 1.3 },
  bowed: { tier: 0, order: 3, side: -1, height: 4.0, depth: 3.8, extraW: 0 },
  glass: { tier: 0, order: 0.5, height: 1.5, depth: 1.3, extraW: 0.2 },
  drums: { tier: 1, order: 0, height: 2.9, depth: 4.4, width: 6.2 },
  bass: { tier: 1, order: 1, height: 3.8, depth: 2.0, extraW: 0.6 },
  pads: { tier: 2, order: 0, height: 3.9, depth: 1.0, extraW: 0.1 },
  bells: { tier: 2, order: 1, height: 4.2, depth: 2.4, extraW: 1.3 },
  choir: { tier: 0, order: 0.7, height: 2.3, depth: 1.5, extraW: 0.2 },
  tesla: { tier: 0, order: 0.8, height: 2.3, depth: 1.2, extraW: 0.3 },
  foley: { tier: 0, order: 0.9, height: 1.3, depth: 1.2, extraW: 0.3 },
  steelpan: { tier: 2, order: 3, height: 2.9, depth: 1.4, extraW: 0.3 },
  kalimba: { tier: 2, order: 4, height: 2.6, depth: 1.2, extraW: 0.3 },
  marimba: { tier: 0, order: 0.6, height: 2.4, depth: 1.9, extraW: 0.4 },
  keys: { tier: -1, order: 0, height: 2.4, depth: 2.1, extraW: 0.5 },
};

let RISER_PAD = 0.35; // débord de l'estrade autour de l'instrument (voir SPACING)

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
// voisines. Style « billes » : à peine plus que ce qu'il faut au réseau de tuyaux qui y court ;
// la machine se lit d'un seul bloc, pas comme des îlots séparés par du plancher.
const SPACING = { arms: { aisle: 0.7, gap: 0.8, pad: 0.35 }, balls: { aisle: 0.45, gap: 0.3, pad: 0.3 } };
// Gradins superposés (style « billes ») : part de la profondeur du gradin de devant que
// surplombe un gradin du fond, et garde entre le haut de ses instruments et le plateau.
const OVERLAP = 0.45;
const HIGH_SEAT = 1.2; // (m) estrade à partir de laquelle un instrument est joué de loin
const DECK_CLEAR = 0.6; // de quoi faire passer sous le plateau les tubes des monte-billes (voir trunks.js)
// Couronne entre l'arc de lames et le premier gradin : un passage pour les tapis du réseau, et
// la place des batteries de tubes et des cuves d'air (voir passes.js, air.js).
const FIELD_RING = 1.5;
let AISLE = SPACING.arms.aisle;
let SEAT_GAP = SPACING.arms.gap;

/**
 * Hauteur d'estrade de chaque gradin, demi-ouverture maximale. Style « billes » : des gradins
 * nettement plus hauts (`steep`), pour que l'ensemble se lise comme une seule machine en
 * terrasses, chaque rangée dépassant franchement de celle de devant, plutôt que comme des
 * îlots posés sur un plancher. Les gradins y forment un fer à cheval autour du marimba (voir
 * fillHorseshoe) ; `wingTo` : jusqu'où ses ailes s'avancent vers le public (z du bord avant).
 * Les salles des machines du réseau sont posées devant les ailes du premier gradin.
 */
export const TIERS = [
  { riser: 0.45, steep: 0.45, maxA: (95 * Math.PI) / 180, wingTo: 0.6 },
  { riser: 1.35, steep: 1.4, maxA: (80 * Math.PI) / 180, wingTo: 2.5 },
  { riser: 2.25, steep: 2.3, maxA: (70 * Math.PI) / 180, wingTo: 3.5 },
  { riser: 3.1, steep: 3.2, maxA: (62 * Math.PI) / 180, wingTo: 4.5 },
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

/**
 * Fer à cheval (style « billes ») : un gradin en U autour du marimba, à angles droits pour que
 * le réseau de tuyaux, tracé sur une grille, y trouve des allées droites. Le fond du U fait
 * face au public ; ses deux ailes se font face, de part et d'autre de l'arc de lames.
 *   fond : du milieu vers les côtés (côté préféré s'il y a la place, sinon en alternance),
 *          jusqu'au coin du U ;
 *   ailes : ce qui ne tient plus au fond, de l'arrière vers l'avant, jusqu'à `wingTo`.
 * @param inner distance du centre au bord intérieur du gradin (fond et ailes)
 * @param place (it, { origin, yaw }) pose l'instrument
 * @returns ceux qui n'ont pas trouvé de place
 */
function fillHorseshoe(items, inner, wingTo, place) {
  const left = [];
  let lo = 0;
  let hi = 0;
  let first = true;
  // Ailes : prochaine place libre (z du bord arrière), à gauche et à droite.
  const wing = { [-1]: -inner + SEAT_GAP, [1]: -inner + SEAT_GAP };
  // Le fond s'arrête à l'aplomb du bord intérieur des ailes : le coin du U reste libre, le
  // réseau y passe pour gagner l'arrière du gradin.
  const corner = inner;
  const atBack = (it, x) => place(it, { origin: [x, 0, -(inner + it.seatD / 2)], yaw: 0 });
  const onWing = (it, sideOf) => {
    const z = wing[sideOf];
    if (z + it.seatW > wingTo || it.kind === 'drums') return false;
    // Face au centre : l'aile gauche regarde vers +x (lacet +π/2), l'aile droite vers −x.
    place(it, { origin: [sideOf * (inner + it.seatD / 2), 0, z + it.seatW / 2], yaw: (-sideOf * Math.PI) / 2 });
    wing[sideOf] = z + it.seatW + SEAT_GAP;
    return true;
  };
  for (const it of items) {
    const w = it.seatW + SEAT_GAP;
    if (first) {
      if (it.seatW / 2 > corner + it.seatD) {
        left.push(it);
        continue;
      }
      atBack(it, 0);
      lo = -w / 2;
      hi = w / 2;
      first = false;
      continue;
    }
    const canR = hi + it.seatW <= corner;
    const canL = lo - it.seatW >= -corner;
    const pref = it.side ?? 0;
    const right = pref > 0 ? canR : pref < 0 ? !canL && canR : canR && (!canL || hi <= -lo);
    if (right) {
      atBack(it, hi + it.seatW / 2);
      hi += w;
    } else if (canL) {
      atBack(it, lo - it.seatW / 2);
      lo -= w;
    } else {
      // Le fond est plein : une aile, la moins chargée d'abord (ou celle du côté préféré).
      const sides = pref ? [pref, -pref] : wing[1] <= wing[-1] ? [1, -1] : [-1, 1];
      if (!sides.some((sd) => onWing(it, sd))) left.push(it);
    }
  }
  return left;
}

/**
 * Graine d'un morceau (0..1) : son plan de scène, toujours le même pour les mêmes notes.
 */
const songSeed = (others, salt) => {
  let h = 2166136261;
  for (const it of others) for (const v of [it.n, Math.round((it.onsets?.[0] ?? 0) * 100), it.kind.length]) h = Math.imul(h ^ v, 16777619) >>> 0;
  return hash(h % 100003, salt);
};

/** Place d'une salle des machines du réseau (voir placeBanks, trunks.js) : la moitié des lignes, et sa machine. */
const hallSize = (others) => {
  const lines = others.reduce((n, it) => n + (it.model?.row ? 2 : 1), 0);
  return bankSize(Math.ceil(lines / 2) + 1);
};

/**
 * Sans grande tourelle : un plan de scène propre au morceau (voir stagePlans.js). Personne n'a de
 * place réservée. Modifie `others` en place.
 * @returns { plan, halls } nom du plan, et emprises des salles des machines
 */
function placeByPlan(others, { style, plan, hall, seatOf }) {
  const items = others.map((it) => ({ it, kind: it.kind, seatW: it.seatW, seatD: it.seatD, tier: seatOf(it).tier, height: seatOf(it).height, n: it.n }));
  const staged = planStage(items, { seed: songSeed(others, 5), mirror: songSeed(others, 7) < 0.5, plan, hall });
  for (const p of staged.seats) {
    const { it } = p.it;
    const j = handPlaced(it.index);
    it.origin = [p.x, 0, p.z];
    // La batterie regarde toujours le public (son kit est construit dans le repère de la scène).
    it.yaw = it.kind === 'drums' ? 0 : p.yaw + j.yaw * 0.5;
    it.riser = Math.max(0.3, p.y + j.dh);
    // En hauteur : joué de loin par des lanceurs plantés devant lui (voir passes.js), et servi par l'arrière.
    if (it.riser > HIGH_SEAT) it.footSide = -1;
  }
  return { plan: staged.plan, halls: staged.halls };
}

/**
 * Autour de la grande tourelle (rôle « balls », choisi à la main) : des gradins derrière son arc
 * de lames, les claviers devant elle. Modifie `others` en place.
 */
function placeAround(others, { R, balls, style, seatOf }) {
  let outer = R + balls.options.troughGap + 0.9; // bord extérieur des entonnoirs et de leurs pieds
  let pending = [];
  let lastTier = null;
  let behind = false; // un gradin occupé est déjà posé devant
  let ahead = null; // ce gradin : sa profondeur et le haut de ses instruments (gradins superposés)
  TIERS.forEach((tier, k) => {
    // Style « billes » : deux niveaux seulement, le premier rang et le gradin haut qui le
    // surplombe (un troisième, perché sur celui-ci, ferait une tour) ; on n'en ouvre un autre
    // que si le gradin haut déborde.
    const tierOf = (it) => (style === 'balls' ? Math.min(1, seatOf(it).tier) : seatOf(it).tier);
    const items = [...pending, ...others.filter((it) => tierOf(it) === k)].sort(
      // La batterie d'abord : elle prend le milieu de son gradin, même si un instrument du
      // gradin de devant, faute de place, a été reporté dans le sien.
      (a, b) => (b.kind === 'drums') - (a.kind === 'drums') || seatOf(a).tier - seatOf(b).tier || seatOf(a).order - seatOf(b).order || b.n - a.n,
    );
    if (!items.length) return;
    for (const it of items) it.side = seatOf(it).side;
    // Style « billes » : le premier gradin laisse devant lui la couronne du champ de lanceurs.
    const aisle = style === 'balls' && k === 0 ? FIELD_RING : AISLE;
    const r = outer + aisle + Math.max(...items.map((it) => it.seatD)) / 2;
    const placed = [];
    if (style === 'balls') {
      // Style « billes » : un fer à cheval serré autour du marimba (voir fillHorseshoe), chaque
      // gradin plus haut que le précédent. Chaque estrade est posée « à la main » : un peu
      // avancée ou reculée, tournée de quelques degrés, un peu plus haute ou plus basse que ses
      // voisines (voir handPlaced). La batterie reste face au public.
      // Gradins superposés : derrière un gradin occupé, l'estrade avance de OVERLAP fois la
      // profondeur de celui-ci, son plateau passe en porte-à-faux au-dessus de l'arrière des
      // instruments de devant (assez haut pour les surplomber tous) ; seule sa partie arrière,
      // massive, repose au sol, une allée derrière le gradin de devant.
      const overhang = ahead ? OVERLAP * ahead.depth : 0;
      const inner = outer + aisle - overhang;
      const depth = Math.max(...items.map((it) => it.seatD));
      // Le plateau ne passe qu'au-dessus de l'arrière des instruments de devant, là où il n'y a
      // que le plancher de leur estrade (`bodyBack` : profondeur occupée derrière leur axe) :
      // l'estrade recule s'il le faut. Il peut alors descendre aux deux tiers de ces instruments
      // (assez haut pour que les lobs des batteries passent encore par-dessus le premier rang),
      // au lieu de passer par-dessus le plus haut du gradin.
      const rect = (it) => ({ center: [it.origin[0], it.origin[2]], yaw: it.yaw, halfW: it.seatW / 2, halfD: it.seatD / 2 });
      const reach = (it, f) => {
        // Avancée maximale de l'estrade `it` dans celle de `f`, comptée dans l'axe de `f` (z local).
        const c = Math.cos(it.yaw), s = Math.sin(it.yaw), cf = Math.cos(f.yaw), sf = Math.sin(f.yaw);
        let best = -Infinity;
        for (let a = -1; a <= 1; a += 0.1)
          for (let b = -1; b <= 1; b += 0.1) {
            const lx = a * it.seatW / 2, lz = b * it.seatD / 2;
            const x = it.origin[0] + c * lx + s * lz - f.origin[0];
            const z = it.origin[2] - s * lx + c * lz - f.origin[2];
            const fx = cf * x - sf * z, fz = sf * x + cf * z;
            if (Math.abs(fx) <= f.seatW / 2 && Math.abs(fz) <= f.seatD / 2) best = Math.max(best, fz);
          }
        return best;
      };
      const deckOver = (it) => {
        let under = [];
        for (let tries = 0; tries < 4; tries++) {
          under = ahead ? ahead.items.filter((f) => overlaps(rect(it), rect(f), -0.05)) : [];
          const push = Math.max(0, ...under.map((f) => reach(it, f) + f.bodyBack + 0.1));
          if (push <= 0.01 || push > 2) break;
          it.origin = [it.origin[0] - Math.sin(it.yaw) * push, 0, it.origin[2] - Math.cos(it.yaw) * push];
          it.pushed = (it.pushed ?? 0) + push;
        }
        if (!under.length) return tier.steep;
        const clear = under.every((f) => reach(it, f) <= -f.bodyBack + 0.02);
        return Math.max(...under.map((f) => f.riser + (clear ? 0.7 : 1) * (clear ? seatOf(f).height : Math.max(seatOf(f).height, rideTopOf(f))))) + (clear ? 0 : DECK_CLEAR);
      };
      pending = fillHorseshoe(items, inner, tier.wingTo, (it, { origin, yaw }) => {
        const j = handPlaced(it.index);
        // Le décalage « à la main » se fait dans l'axe de l'estrade (vers le fond ou vers l'extérieur) ;
        // pas vers l'avant pour une estrade en porte-à-faux (elle surplombe déjà le gradin de devant).
        const dz = overhang ? Math.abs(j.dz) : j.dz;
        it.origin = [origin[0] - Math.sin(yaw) * dz, 0, origin[2] - Math.cos(yaw) * dz];
        it.yaw = it.kind === 'drums' ? 0 : yaw + (overhang ? 0 : j.yaw);
        it.riser = overhang ? Math.max(tier.steep, deckOver(it)) + Math.abs(j.dh) : tier.steep + j.dh;
        if (overhang) it.overhang = overhang;
        // Derrière un gradin occupé, le réseau arrive par l'arrière de l'estrade (voir trunks.js),
        // et l'instrument est joué de loin, par-dessus ce gradin (voir passes.js).
        if (behind) it.footSide = -1;
        it.bodyBack = it.model && !it.model.ride ? Math.max(1.1, 0.05 - (it.model.row?.extent.backZ ?? -1.1)) : it.seatD / 2; // batterie : pleine
        placed.push(it);
      });
      outer = inner + depth + Math.max(0, ...items.map((it) => reachOfYaw(it) + (it.pushed ?? 0)));
      if (placed.length) {
        behind = true;
        ahead = { depth, items: placed };
      }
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
    it.overflow = true; // hors des gradins : signalé aux outils de contrôle
  });
  // Claviers : rangée au premier plan, devant la tourelle, au sol.
  const front = others.filter((it) => seatOf(it).tier < 0);
  // Débords à gauche et à droite du centre : le meuble, ou les colonnes du réseau s'il y en a.
  const reachOf = (it) => {
    const e = it.model.row?.extent;
    const w = Math.max(it.width / 2, style === 'balls' ? it.seatW / 2 : 0); // style billes : le socle
    return [Math.max(w, e ? -e.minX : 0), Math.max(w, e ? e.maxX : 0)];
  };
  const frontGap = style === 'balls' ? 0.6 : 0.8;
  const totalFront = front.reduce((a, it) => a + reachOf(it)[0] + reachOf(it)[1] + frontGap, -frontGap);
  let x = -totalFront / 2;
  for (const it of front) {
    const [left, right] = reachOf(it);
    // Devant la tourelle, à distance fixe : la place de la tour du réseau, quel que soit le rayon de l'arc.
    // Une estrade plus profonde que celle d'un clavier seul (machines du réseau) recule d'autant,
    // pour que son bord arrière reste à la même distance de la tourelle.
    // Style « billes » : les machines du réseau débordent à l'arrière du clavier, 1,2 m de plus
    // les tient à distance de la tourelle.
    it.origin = [x + left, 0, Math.max(3.36, R * 0.42) + Math.max(0, it.seatD / 2 - 2.1) + (style === 'balls' ? 1.2 : 0)];
    // Au sol, sans estrade : seulement tourné de quelques degrés (style billes).
    it.yaw = style === 'balls' ? handPlaced(it.index).yaw * 0.7 : 0;
    // Style « billes » : un socle bas, où entre la conduite d'air de la rampe (voir air.js).
    it.riser = style === 'balls' ? 0.3 : 0;
    x += left + right + frontGap;
  }
}

/**
 * Construit tous les instruments et les dispose sur scène.
 * @param parts tableau de parties { kind, tracks, notes } (voir groupParts), ou objet
 *   { kind: notes } (une partie par type, forme historique utilisée par les tests)
 * @param controls contrôleurs expressifs par piste : [{ sustain, bends, mod }] (voir midi.js)
 * @param programs programme General MIDI de chaque piste (choix du style des vents)
 * @param options style : 'arms' (bras et mécanismes) ou 'balls' (tout ce qui peut l'être est joué par des billes)
 *   ; plan : plan de scène imposé (voir stagePlans.js), sinon tiré d'après le morceau
 * @returns { instruments: [{kind, model, tracks, onsets, busy, focus:{center,radius}, front, start, end}], start, end, radius }
 */
export function buildEnsemble(parts, controls, programs, options) {
  return drain(ensembleSteps(parts, controls, programs, options));
}

/** La même construction, par étapes (voir `sliced` dans util.js) : un instrument, une ligne du réseau à la fois. */
export function* ensembleSteps(parts, controls = [], programs = [], { style = 'arms', plan = null, bench = false, presentation = 'orchestra', meter = [], passes: passOptions = {} } = {}) {
  ({ aisle: AISLE, gap: SEAT_GAP, pad: RISER_PAD } = SPACING[style === 'balls' ? 'balls' : 'arms']);
  // Une copie : la fusion des instruments mêlés ne touche pas aux parties de l'appelant (le son).
  const list = Array.isArray(parts)
    ? [...parts]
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
  // Instruments mêlés (style « billes ») : deux parties frappées (basse, cordes pincées,
  // cloches) peuvent fusionner en une seule machine, une rangée commune à deux sections (voir
  // buildStringMix). Tiré d'après le morceau : chaque musique a sa scène.
  if (style === 'balls') {
    stackParts(list, programs);
    fuseParts(list);
  }
  const variants = {};
  const family = (kind) => (kind === 'bass' || kind === 'plucked' ? 'strings' : kind);
  for (const p of list.filter((p) => FACTORIES[p.kind] && p.notes.length).sort((a, b) => b.notes.length - a.notes.length)) {
    {
      const tracks = p.tracks ?? tracksOf(p.notes);
      const main = mainTrack(p.notes);
      const ctx = {
        style,
        presentation,
        variant: (variants[p.kind] = (variants[p.kind] ?? -1) + 1),
        // Basses et cordes pincées sont un même instrument (cordes frappées) : leurs formes
        // (harpe, éventail, lyre) se succèdent d'un instrument à l'autre, tous types confondus.
        form: (variants[`form:${family(p.kind)}`] = (variants[`form:${family(p.kind)}`] ?? -1) + 1),
        // Instrument mêlé (deux familles sur une même rangée, voir strings.js, winds.js) :
        // seulement quand la partie réunit deux pistes de timbres différents, séparées en hauteur.
        segments: p.segments,
        voices: p.voices,
        layout: p.layout,
        hybrid: style === 'balls' && !p.segments ? trackSplit(p.notes, programs) : null,
        tracks,
        controls,
        program: programs[main] ?? -1,
        controlsFor: (keys) => Object.fromEntries(tracks.map((tr) => [tr, Object.fromEntries(keys.map((k) => [k, controls[tr]?.[k]]))])),
      };
      const made = FACTORIES[p.kind](p.notes, ctx);
      others.push({ kind: p.kind, voices: p.voices?.map((v) => v.notes.map((n) => n.time).sort((a, b) => a - b)), tracks, mainTrack: main, ...made, width: made.model.width, onsets: made.model.onsets, n: p.notes.length, line: lineOf(p.notes), loud: loudnessOf(p.notes, controls) });
    }
    yield;
  }
  if (drumNotes.length) {
    const drums = { kind: 'drums', notes: drumNotes, width: SEATS.drums.width, n: drumNotes.length, loud: loudnessOf(drumNotes, controls) };
    if (style === 'balls') {
      // Les tuyaux débordent du kit : l'estrade se règle sur leur encombrement réel, et le
      // kit est décalé pour s'y trouver centré.
      const plan = buildDrumKit(drumNotes, { player: 'balls' });
      const e = plan.extent;
      drums.rideTop = plan.ride.zone.top;
      drums.width = e.maxX - e.minX;
      drums.seat = { width: drums.width, depth: e.maxZ - e.minZ + 0.12, height: e.top };
      drums.shift = [-(e.minX + e.maxX) / 2, -(e.minZ + e.maxZ) / 2];
    }
    others.unshift(drums);
  }

  // Encombrement de chaque estrade, puis placement.
  const seatOf = (it) => ({ ...SEATS[it.kind], ...(it.seat ?? {}) });
  others.forEach((it, k) => (it.index = k));
  for (const it of others) {
    const seat = seatOf(it);
    // (Avec les bras, l'estrade d'un petit clavier déborde de quelques centimètres sa largeur.)
    it.seatW = (seat.width ?? it.width + seat.extraW) + 2 * RISER_PAD + (it.kind === 'keys' && RISER_PAD === SPACING.arms.pad ? 0.1 : 0);
    it.seatD = seat.depth + 2 * RISER_PAD;
  }
  const hall = style === 'balls' ? hallSize(others) : null;
  let stagePlan = null;
  let facade = null;
  if (balls.balls.length) placeAround(others, { R, balls, style, seatOf });
  else if (others.length) {
    // Machine unique (voir tower.js) : tous sur un même bâti, si le morceau s'y prête ; sinon, l'orchestre.
    if (style === 'balls' && presentation === 'machine') facade = placeOnTower(others, seatOf);
    if (!facade) stagePlan = placeByPlan(others, { style, plan, hall, seatOf });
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
      ...(it.voices ? { voices: it.voices } : {}), // attaques de chaque voix d'une machine à étages
      onsets: it.onsets,
      line: it.line ?? [],
      loud: it.loud ?? [],
      busy: it.busy,
      riser: it.riser,
      // Haute, une estrade pleine ferait un gros cube : une charpente ajourée.
      estrade: stagePlan && it.riser > 1.6 ? 1 : style === 'balls' ? handPlaced(it.index).estrade : 0,
      focus: { center: [o[0], it.riser + it.focusY, o[2]], radius: Math.max(2, it.width * 0.6, it.focusR ?? 0), ...(it.tall ? { tall: it.tall } : {}) },
      footprint: { center: [o[0], o[2]], yaw: it.yaw, halfW: it.seatW / 2, halfD: it.seatD / 2, top: it.riser + seat.height, ride: rideZone(it) },
      footSide: it.footSide,
      overhang: it.overhang,
      overflow: it.overflow,
      front: it.yaw,
      camera: it.camera,
      start: it.start,
      end: it.end,
    });
  }

  const start = instruments.length ? Math.min(...instruments.map((i) => i.start)) : 0;
  const end = instruments.length ? Math.max(...instruments.map((i) => i.end)) : 0;
  // Rayon de la scène : jusqu'au bord de l'instrument (ou de l'objet) le plus éloigné.
  // Style « billes » : le réseau fait le tour du dernier gradin pour servir par l'arrière ce
  // qui n'est pas joué par une batterie ; juste la place de quelques tapis derrière lui.
  const margin = style === 'balls' ? 1.2 : 0.8;
  // Avec un plan de scène : jusqu'au coin le plus éloigné, la scène est centrée sur l'ensemble.
  const cornerOf = (f) => Math.max(...[-1, 1].flatMap((a) => [-1, 1].map((b) => Math.hypot(f.center[0] + Math.cos(f.yaw) * a * f.halfW + Math.sin(f.yaw) * b * f.halfD, f.center[1] - Math.sin(f.yaw) * a * f.halfW + Math.cos(f.yaw) * b * f.halfD))));
  const radiusOf = (seats) =>
    stagePlan
      ? Math.max(10, ...[...seats, ...stagePlan.halls].map((f) => cornerOf(f) + margin))
      : Math.max(R + 6.2, ...seats.filter(Boolean).map((f) => Math.hypot(...f.center) + Math.max(f.halfW, f.halfD) + margin));
  const ensemble = { instruments, start, end, radius: R, stageRadius: radiusOf(instruments.map((i) => i.footprint)), props: [], ...(stagePlan ?? {}) };
  ensemble.meter = meter; // grille des temps du fichier (voir listen.js)
  if (facade) {
    ensemble.tower = planTower(ensemble, facade);
    ensemble.stageRadius = Math.max(10, ensemble.tower.half + 1.5);
    return ensemble;
  }
  // Batteries de tubes qui jouent les rangs du fond (voir passes.js), puis le réseau de tapis
  // qui relie les salles des machines aux instruments et aux batteries (voir trunks.js).
  if (style === 'balls' && !bench) {
    yield;
    ensemble.passes = yield* planPassSteps(ensemble, passOptions);
    yield;
    // Réseau d'air (voir air.js) : les cuves d'abord, au sol ; le réseau de tapis les contourne.
    ensemble.air = planAir(ensemble);
    yield;
    ensemble.trunks = yield* planTrunkSteps(ensemble, passOptions.trunkOptions);
    addCompressors(ensemble.air, ensemble.trunks, ensemble);
    yield;
    // Billes échangées en vol d'un instrument à l'autre (voir exchange.js).
    yield* planExchangeSteps(ensemble, passOptions.exchangeOptions);
    yield;
    // Là où une ligne court droit, elle décolle (voir skyway.js).
    yield* raiseSkywaySteps(ensemble, passOptions.skyOptions);
    yield;
    // Dans la place qui reste : dominos, bascule et gong, réglés sur les temps forts (voir chain.js).
    yield* planChainSteps(ensemble, passOptions.chainOptions);
    ensemble.trunks.chains = ensemble.chains;
    yield;
    // Tirs de la tourelle : ils puisent dans le réservoir d'air de la salle des machines.
    const tower = instruments.find((i) => i.kind === 'balls');
    ensemble.trunks.shotTimes = (tower?.model.balls ?? []).map((b) => b.launch).sort((a, b) => a - b);
    scheduleTrunks(ensemble.trunks);
  }
  return ensemble;
}
