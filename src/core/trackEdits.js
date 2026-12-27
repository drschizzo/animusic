// Retouches des pistes (mode éditeur) : module pur. Chaque fonction rend une nouvelle liste de pistes
// et ne touche pas à l'ancienne (l'historique garde les états successifs). Une piste supprimée reste à
// son rang, marquée `gone` : les rangs servent de clés partout (couleurs, places, voies).
//
//   from   rang de la piste d'origine dont elle vient (contrôleurs, notes non retouchées), ou null
//   apart  la piste garde un instrument à elle ; plusieurs pistes de même `apart` le partagent

const byTime = (a, b) => a.time - b.time || a.midi - b.midi;

/** Pistes d'un morceau tout juste ouvert, prêtes à être retouchées. */
export const withOrigin = (tracks) => tracks.map((t, i) => (t.from === undefined ? { ...t, from: i } : t));

export const changeTrack = (tracks, i, change) => tracks.map((t, k) => (k === i ? { ...t, ...change } : t));

/** Remplace les notes d'une piste (remises dans l'ordre). */
export const setNotes = (tracks, i, notes) => changeTrack(tracks, i, { notes: [...notes].sort(byTime) });

export const removeTracks = (tracks, list) => tracks.map((t, k) => (list.includes(k) ? { ...t, gone: true, role: 'off' } : t));

/** Donne un instrument à elles à ces pistes. */
export const giveInstrument = (tracks, list, role) => {
  const apart = ownId(tracks, list);
  return tracks.map((t, k) => (list.includes(k) ? { ...t, role, apart, mix: undefined } : t));
};

/** Nom d'instrument qu'aucune autre piste ne porte. */
function ownId(tracks, list) {
  const taken = new Set(tracks.filter((t, k) => !list.includes(k)).map((t) => t.apart));
  let id = String(Math.min(...list));
  while (taken.has(id)) id += "'";
  return id;
}

/**
 * Fige les instruments en scène, [{ kind, tracks, mixed, voices }] : retoucher une piste ne doit pas regrouper les autres
 * autrement. (Une machine qui mêle deux familles garde son mélange ; celles à étages se reforment d'elles-mêmes.)
 */
export function pinTracks(tracks, instruments) {
  let out = tracks;
  for (const ins of instruments) {
    if (ins.kind === 'drums' || ins.kind === 'balls' || ins.voices) continue;
    const list = ins.tracks.filter((i) => out[i] && !out[i].apart && !out[i].mix && !out[i].gone);
    if (!list.length) continue;
    if (!ins.mixed) out = giveInstrument(out, list, ins.kind);
    else if (list.length > 1) out = out.map((t, k) => (list.includes(k) ? { ...t, mix: String(list[0]) } : t));
  }
  return out;
}

const controlsOf = ({ sustain, mod, bends, ccs }) => ({ sustain, mod, bends, ccs });

/** Ajoute une piste, avec son propre instrument. @returns { tracks, index } */
export function addTrack(tracks, { name = 'Nouvelle piste', role = 'marimba', program = 12, percussion = false, notes = [], from = null, ...rest } = {}) {
  const index = tracks.length;
  return { index, tracks: [...tracks, { name, percussion, program, notes: [...notes].sort(byTime), sustain: [], mod: [], bends: [], ccs: [], ...rest, from, role, apart: String(index), mix: undefined }] };
}

/** Double des pistes : le même jeu, sur un instrument de plus. @returns { tracks, added: [rangs] } */
export function duplicateTracks(tracks, list, change = {}) {
  let out = tracks;
  const added = [];
  for (const i of list) {
    const t = tracks[i];
    const r = addTrack(out, { ...t, ...controlsOf(t), name: `${t.name} (double)`, from: t.from ?? null, ...change });
    out = r.tracks;
    added.push(r.index);
  }
  if (added.length > 1) out = giveInstrument(out, added, out[added[0]].role);
  return { tracks: out, added };
}

/**
 * Fait entrer un instrument `role`. Il joue les pistes `list` (aucune : une piste vide, à écrire) ; `both` : ceux qui les
 * jouaient continuent, sinon il les leur reprend. `program` : son propre son, ou null pour garder celui des pistes.
 * @returns { tracks, index } index : une piste du nouvel instrument
 */
export function castInstrument(tracks, { role, list = [], both = true, program = null, name = 'Nouvelle piste' }) {
  const percussion = role === 'drums';
  const sound = program === null || percussion ? {} : { program, percussion: false };
  if (!list.length) return addTrack(tracks, { name, role, percussion, ...(program === null ? {} : { program }) });
  if (both) {
    const { tracks: out, added } = duplicateTracks(tracks, list, { role, ...sound });
    return { tracks: out, index: added[0] };
  }
  const out = giveInstrument(tracks, list, role);
  return { tracks: list.reduce((all, i) => changeTrack(all, i, sound), out), index: list[0] };
}

/** Confie les notes choisies par `take(note)` à une piste neuve. @returns { tracks, index } ou null si l'une des deux serait vide */
export function extractNotes(tracks, i, take, change = {}) {
  const t = tracks[i];
  const out = t.notes.filter(take);
  if (!out.length || out.length === t.notes.length) return null;
  const rest = setNotes(tracks, i, t.notes.filter((n) => !take(n)));
  return addTrack(rest, { ...t, ...controlsOf(t), notes: out, name: `${t.name} (extrait)`, from: t.from ?? null, ...change });
}

/** Hauteur qui partage une piste en deux moitiés (les notes à partir d'elle sont « aiguës »). */
export function middlePitch(notes) {
  const p = notes.map((n) => n.midi).sort((a, b) => a - b);
  let m = p[Math.floor(p.length / 2)] ?? 60;
  if (m === p[0]) m = p.find((q) => q > m) ?? m;
  return m;
}

/** Transpose, sans sortir du clavier : les notes qui en sortiraient changent d'octave. */
export function transposeNotes(notes, step) {
  const fit = (m) => {
    while (m > 108) m -= 12;
    while (m < 21) m += 12;
    return m;
  };
  return notes.map((n) => ({ ...n, midi: fit(n.midi + step) }));
}

/** Garde les notes d'un passage [t0, t1[ : ailleurs, la piste se tait. */
export const cutTo = (notes, t0, t1) => notes.filter((n) => n.time >= t0 && n.time < t1);

/** Deux listes de pistes demandent-elles la même scène ? (Le nom et le volume n'y changent rien.) */
export function sameStage(a, b) {
  if (a === b) return true;
  return a.length === b.length && a.every((t, i) => t === b[i] || ['notes', 'role', 'program', 'apart', 'mix', 'gone', 'percussion'].every((k) => t[k] === b[i][k]));
}

// ---- Sauvegarde ----

const round = (v, k) => Math.round(v * k) / k;

/** Retouches des pistes, sans répéter ce que contient déjà le fichier d'origine. */
export function packTracks(tracks, original) {
  return tracks.map((t, i) => {
    const o = original[t.from] ?? null;
    const out = { from: t.from ?? null };
    for (const k of ['name', 'role', 'program', 'percussion', 'gain', 'apart', 'mix', 'gone']) if (t[k] !== undefined && (i >= original.length || t[k] !== o?.[k])) out[k] = t[k];
    if (t.notes !== o?.notes) out.notes = t.notes.map((n) => [n.midi, round(n.time, 1e4), round(n.duration, 1e4), round(n.velocity, 1e3)]);
    return out;
  });
}

/** L'inverse de packTracks. Rend `original` si la sauvegarde ne lui correspond pas. */
export function unpackTracks(packed, original) {
  if (!Array.isArray(packed) || packed.length < original.length) return original;
  return packed.map(({ notes, from, ...change }) => {
    const o = original[from] ?? { name: 'Piste', percussion: false, program: 0, notes: [], sustain: [], mod: [], bends: [], ccs: [] };
    return { ...o, ...change, from, notes: notes ? notes.map(([midi, time, duration, velocity]) => ({ midi, time, duration, velocity })) : o.notes };
  });
}
