// Traduit les notes, frappes et contrôleurs du morceau en messages MIDI
// pour le lecteur SoundFont (voir soundfont.js) : un canal MIDI par piste.

export const DRUM_CHANNEL = 9;

/** Canaux mélodiques disponibles : tous sauf ceux de batterie (9, 25, 41…). */
function melodicChannel(k) {
  return k + Math.floor((k + 6) / 15);
}

/** Vélocité 0..1 → 1..127. */
const vel = (v) => Math.max(1, Math.min(127, Math.round((v ?? 0.8) * 127)));

/**
 * @param notes [{track, midi, time, held, velocity, program}] ; held = durée touche enfoncée (s)
 * @param drumHits [{midi, time, velocity}]
 * @param tracks pistes du morceau : [{program, ccs: [{time, number, value}], bends: [{time, value}]}]
 * @param lead décalage (s) ajouté à tous les temps
 * @param balanced mix équilibré : volumes de piste (CC7 / CC11) resserrés, pour qu'aucune
 *   piste animée ne se perde dans le mix. Vélocités et durées restent celles du morceau :
 *   les relever gommait les accents et rendait les notes étouffées legato (attaques floues).
 * @returns { channels: [{channel, program, track}], frames: [{time, msgs}] }
 *   msgs : ['cc', ch, numéro, valeur] | ['bend', ch, 0..16383] | ['off', ch, note] | ['on', ch, note, vélocité, piste?]
 *   Dans une même trame : contrôleurs, puis relâchés, puis attaques.
 */
export function buildSynthEvents(notes, drumHits, tracks, lead = 0, balanced = false) {
  // Volume perçu ≈ (valeur/127)² : 32 (−24 dB) devient 80 (−8 dB), 120 reste ≈ 124.
  const level = (v) => (balanced ? Math.round(64 + v / 2) : v);

  const used = [...new Set(notes.map((n) => n.track))].sort((a, b) => a - b);
  const channelOf = new Map(used.map((t, k) => [t, melodicChannel(k)]));
  const channels = used.map((t) => ({ channel: channelOf.get(t), program: tracks[t]?.program ?? 0, track: t }));

  const raw = []; // [time, rang, msg]
  const RANK = { cc: 0, bend: 0, off: 1, on: 2 };
  const push = (time, msg) => raw.push([time + lead, RANK[msg[0]], msg]);

  for (const n of notes) {
    const ch = channelOf.get(n.track);
    push(n.time, ['on', ch, n.midi, vel(n.velocity)]);
    push(n.time + Math.max(0.02, n.held ?? n.duration), ['off', ch, n.midi]);
  }
  for (const h of drumHits) {
    // Piste d'origine en 5e élément : les percussions partagent un canal, le volume de
    // chaque piste passe par la vélocité de ses frappes (voir SoundFontEngine.scale).
    push(h.time, ['on', DRUM_CHANNEL, h.midi, vel(h.velocity), h.track]);
    push(h.time + 0.2, ['off', DRUM_CHANNEL, h.midi]);
  }
  for (const t of used) {
    const ch = channelOf.get(t);
    for (const e of ccsOf(tracks[t])) {
      const v = e.number === 7 || e.number === 11 ? level(e.value) : e.value;
      push(e.time, ['cc', ch, e.number, v]);
    }
    for (const e of tracks[t]?.bends ?? []) push(e.time, ['bend', ch, bendValue(e.value)]);
  }

  // Volume et expression de la batterie : ses pistes partagent un canal, comme dans le fichier.
  // Avec plusieurs canaux d'origine, celui qui porte le plus de frappes l'emporte.
  const hitsOf = new Map();
  for (const h of drumHits) if (h.track !== undefined) hitsOf.set(h.track, (hitsOf.get(h.track) ?? 0) + 1);
  const drumTrack = [...hitsOf].sort((a, b) => b[1] - a[1])[0]?.[0];
  for (const e of ccsOf(tracks[drumTrack])) {
    if (e.number === 7 || e.number === 11) push(e.time, ['cc', DRUM_CHANNEL, e.number, level(e.value)]);
    else if (e.number === 121) push(e.time, ['cc', DRUM_CHANNEL, 121, e.value]);
  }

  raw.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const frames = [];
  for (const [time, , msg] of raw) {
    const last = frames[frames.length - 1];
    if (last && Math.abs(last.time - time) < 1e-6) last.msgs.push(msg);
    else frames.push({ time, msgs: [msg] });
  }
  return { channels, frames };
}

/** Contrôleurs bruts de la piste ; à défaut (morceau de démo), pédale et modulation. */
function ccsOf(track) {
  if (!track) return [];
  if (track.ccs) return track.ccs;
  return [
    ...(track.sustain ?? []).map((e) => ({ time: e.time, number: 64, value: e.on ? 127 : 0 })),
    ...(track.mod ?? []).map((e) => ({ time: e.time, number: 1, value: Math.round(e.value * 127) })),
  ];
}

/** Pitch bend −1..1 → 0..16383 (8192 = centre). */
export function bendValue(v) {
  return Math.max(0, Math.min(16383, Math.round(8192 + v * (v < 0 ? 8192 : 8191))));
}

/** Valeurs de départ (General MIDI) : volume, expression, modulation, pédale. */
const CC_DEFAULTS = [[7, 100], [11, 127], [1, 0], [64, 0]];

/**
 * État des contrôleurs juste avant l'instant t (même échelle que frames) :
 * à renvoyer au synthé après un saut, pour que volume, pédale, bend… soient justes.
 * Un réglage qui n'apparaît que plus loin dans le morceau reprend sa valeur de départ :
 * sinon, un retour en arrière gardait le volume de l'endroit quitté.
 */
export function controllerStateAt(frames, t) {
  const state = new Map(); // 'cc:ch:n' | 'bend:ch' → message
  for (const f of frames) {
    for (const [type, ch, number] of f.msgs) {
      if (type === 'bend') state.set(`bend:${ch}`, ['bend', ch, 8192]);
      const start = type === 'cc' && CC_DEFAULTS.find(([n]) => n === number);
      if (start) state.set(`cc:${ch}:${number}`, ['cc', ch, ...start]);
    }
  }
  for (const f of frames) {
    if (f.time >= t) break;
    for (const m of f.msgs) {
      if (m[0] === 'cc') {
        // Remise à zéro des contrôleurs : elle efface l'expression, la modulation et la pédale.
        if (m[2] === 121) for (const [n, v] of CC_DEFAULTS) if (n !== 7 && state.has(`cc:${m[1]}:${n}`)) state.set(`cc:${m[1]}:${n}`, ['cc', m[1], n, v]);
        if (m[2] !== 121) state.set(`cc:${m[1]}:${m[2]}`, m);
      }
      else if (m[0] === 'bend') state.set(`bend:${m[1]}`, m);
    }
  }
  return [...state.values()];
}

/**
 * Notes dont la touche est encore enfoncée à l'instant t (même échelle que frames), et
 * pour au moins `minLeft` secondes : leur attaque est passée, mais l'instrument les montre
 * jouées. Après un saut ou une reprise, on les relance (« chase ») pour que le son tenu
 * corresponde à l'image au lieu d'attendre la note suivante.
 * @returns messages ['on', ch, note, vélocité]
 */
export function notesSoundingAt(frames, t, minLeft = 0.2) {
  const held = new Map(); // 'ch:note' → message d'attaque
  let i = 0;
  for (; i < frames.length && frames[i].time < t; i++) {
    for (const m of frames[i].msgs) {
      if (m[0] === 'on') held.set(`${m[1]}:${m[2]}`, m);
      else if (m[0] === 'off') held.delete(`${m[1]}:${m[2]}`);
    }
  }
  // Relâchés trop proches : une attaque si brève ne serait qu'un claquement.
  for (; i < frames.length && frames[i].time < t + minLeft && held.size; i++) {
    for (const m of frames[i].msgs) if (m[0] === 'off') held.delete(`${m[1]}:${m[2]}`);
  }
  return [...held.values()];
}
