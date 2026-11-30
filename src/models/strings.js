// Basse à cordes pincées : module pur (sans Three.js).
//
// Une corde verticale par hauteur jouée. Des chariots coulissent sur un rail
// devant les cordes ; chacun porte un médiator qui se place devant la corde
// suivante puis la traverse pile à l'instant de la note (aller, puis retour au
// coup suivant). La corde vibre ensuite, amortie après la fin de la note.
//
// Coordonnées locales : x le long du rail, y vers le haut, z vers le centre de
// la scène (côté médiator). Le placement dans la scène est donné par origin + yaw.

import { recipeFor } from './circuits.js';
import { upperBound, smoothstep, lerp, springSum, byPitch, pitchRow } from '../core/util.js';
import { buildBallRow } from './ballRow.js';

export const STRING_DEFAULTS = {
  spacing: 0.32,
  maxWidth: 5,
  lenLow: 3.0, // longueur de la corde la plus grave
  lenHigh: 1.6,
  bottom: 0.45, // hauteur du chevalet bas
  pickY: 0.95, // hauteur du rail des chariots
  pickOffset: 0.14, // distance de repos du médiator au plan des cordes
  pluckTime: 0.06, // demi-durée du geste de pincement
  carriers: 2,
  minGap: 0.12, // délai minimal entre deux pincements d'un même chariot
  damp: 1.6, // amortissement pendant la note
  release: 8, // amortissement après la fin de la note
  player: 'picks', // 'picks' = médiators sur chariots, 'balls' = billes (voir ballRow.js)
  ballHeight: 0.72, // hauteur de frappe des billes, en fraction de la corde la plus courte
};

/**
 * Variantes d'une instance à l'autre (voir l'arrangeur) : facture du châssis (stringsView.js),
 * profil des cordes et circuit des billes. `arch` : exposant du profil des longueurs (1 =
 * poutre haute droite, < 1 = poutre cintrée) ; `vIn` : arrivée de la bille sur la corde ;
 * `mirror` : colonnes du réseau à droite.
 */
export const STRING_VARIANTS = [
  { form: 'harp' },
  { form: 'fan', arch: 0.55, ballHeight: 0.5, mirror: true, vIn: [0, -2.3, -2.7] },
  { form: 'lyre', arch: 1.6, ballHeight: 0.62, mirror: true, vIn: [0, -1.1, -3.4] },
];

/**
 * Formes de l'instrument joué par des billes (la frappe, de face et à la même hauteur pour
 * toutes les cordes, ne change pas) :
 *   harp : cordes verticales, de la plus longue (grave) à la plus courte, sous une poutre ;
 *   fan  : éventail : les cordes partent d'un chevalet juste sous le point de frappe et
 *          convergent vers le haut, où une couronne les tient ;
 *   lyre : la corde la plus grave au milieu, les aiguës de part et d'autre : un arc, entre
 *          deux bras recourbés.
 */
export const STRING_FORMS = ['harp', 'fan', 'lyre'];
const FAN_TOP = 0.5; // éventail : resserrement des têtes de cordes vers le milieu
const FAN_BRIDGE = 0.18; // … et hauteur du chevalet sous le point de frappe

/**
 * @param {Array<{midi,time,duration,velocity,track}>} notes
 * @param {{origin?:number[], yaw?:number}} options
 */
export function buildBassStrings(notes, options = {}) {
  const variant = options.variant ?? 0;
  const o = { ...STRING_DEFAULTS, ...STRING_VARIANTS[variant % STRING_VARIANTS.length], ...options };
  const { sorted, pitches } = byPitch(notes);
  const { spacing, slots } = pitchRow(pitches, o);
  const n = slots.length;
  // Éventail et lyre n'ont de sens qu'avec assez de cordes (une couronne demande trois têtes).
  let form = o.player === 'balls' ? (o.form ?? 'harp') : 'harp';
  if (form !== 'harp' && slots.length < 3) form = 'harp';
  // Lyre : la plus grave au milieu, puis alternativement à gauche et à droite.
  if (form === 'lyre') {
    const xs = slots.map((sl) => sl.x).sort((a, b) => a - b);
    const mid = Math.floor((xs.length - 1) / 2);
    slots.forEach((sl, r) => (sl.x = xs[mid + (r % 2 ? -(r + 1) / 2 : r / 2)] ?? sl.x));
    slots.sort((a, b) => a.x - b.x);
  }
  const strings = slots.map((slot) => ({ ...slot, length: lerp(o.lenLow, o.lenHigh, slot.u ** (o.arch ?? 1)), hits: [] }));
  // Les deux bouts de chaque corde (repère local, z = 0) : verticale, ou inclinée pour l'éventail.
  const strikeY = o.bottom + o.lenHigh * o.ballHeight;
  if (form === 'fan') fanStrings(strings, 0, strikeY, o.bottom);
  else for (const s of strings) s.ends = [[s.x, o.bottom], [s.x, o.bottom + s.length]];
  // Harpe-carillon (instrument mêlé, voir trackSplit dans l'arrangeur) : les hauteurs de la
  // seconde piste (l'aiguë) sont des cloches tubulaires suspendues au joug, frappées par les
  // mêmes billes au même endroit (leur face avant est dans le plan des cordes). La coupure suit
  // les hauteurs, pas la place dans la rangée (la lyre range les cordes en alternance). Pas
  // pour l'éventail : ses cordes sont inclinées.
  const cut = o.hybrid?.cut;
  if (cut !== undefined && form !== 'fan') {
    const high = strings.filter((s) => s.midi >= cut).sort((a, b) => a.midi - b.midi);
    const r = Math.min(0.05, (pitchRow(pitches, o).spacing ?? o.spacing) * 0.28);
    high.forEach((s, i) => {
      const u = high.length > 1 ? i / (high.length - 1) : 0;
      const len = Math.max(0.3, Math.min(lerp(0.9, 0.55, u), (strikeY - o.bottom - 0.12) / 0.7));
      const top = strikeY + 0.3 * len;
      s.type = 'bell';
      s.bell = { radius: r, top, bottom: top - len, z: 0.022 - r, hang: o.bottom + s.length };
    });
  }
  const byMidi = new Map(strings.map((s) => [s.midi, s]));

  const carriers = Array.from({ length: Math.min(o.carriers, n) }, (_, i) => ({ index: i, shots: [], last: -Infinity }));
  for (const note of sorted) {
    const s = byMidi.get(note.midi);
    let best = null;
    let bestScore = Infinity;
    for (const c of carriers) {
      const lastX = c.shots.length ? c.shots[c.shots.length - 1].x : s.x;
      const free = c.last <= note.time - o.minGap;
      const score = free ? Math.abs(lastX - s.x) : 1000 + c.last;
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    // Le médiator alterne aller / retour à chaque pincement.
    const dir = best.shots.length % 2 === 0 ? 1 : -1;
    best.shots.push({ time: note.time, x: s.x, dir });
    best.last = note.time;
    s.hits.push({ time: note.time, duration: note.duration, velocity: note.velocity, track: note.track });
  }

  // Coups de ressort du chariot : il se balance en s'arrêtant devant une corde
  // (dans le sens du déplacement), et le médiator encaisse chaque pincement.
  for (const c of carriers) {
    c.stops = [];
    c.shots.forEach((shot, i) => {
      const prev = c.shots[i - 1];
      if (!prev) return;
      const dx = shot.x - prev.x;
      if (Math.abs(dx) < 1e-6) return;
      const w = Math.min(o.pluckTime, (shot.time - prev.time) * 0.3);
      c.stops.push({ time: shot.time - w, velocity: Math.sign(dx) * Math.min(1, Math.abs(dx) / 0.6) * 0.22 });
    });
    c.plucks = c.shots.map((s) => ({ time: s.time, velocity: s.dir * 0.12 }));
  }

  const width = n * spacing + 0.6;
  const model = {
    options: o,
    variant,
    form,
    origin: o.origin ?? [0, 0, 0],
    yaw: o.yaw ?? 0,
    spacing,
    width,
    strings,
    carriers,
    onsets: sorted.map((n) => n.time),
  };
  // Billes : pas de chariots ; chaque corde est frappée de face, toutes à la même hauteur.
  if (o.player === 'balls') {
    model.carriers = [];
    model.row = buildBallRow(strings, { y: o.bottom + o.lenHigh * o.ballHeight, z: 0.022 }, spacing, { drop: 0.5, mirror: o.mirror, recipe: recipeFor(o.kind ?? 'bass', variant), ...(o.vIn ? { vIn: o.vIn } : {}) });
  }
  return model;
}

/** Position du chariot (x) et du médiator (z) à l'instant t. */
export function carrierPose(model, carrier, t) {
  const o = model.options;
  const shots = carrier.shots;
  const i = upperBound(shots, t, (s) => s.time) - 1;
  const prev = shots[i];
  const next = shots[i + 1];
  const a = o.pickOffset;
  const gap = prev && next ? next.time - prev.time : Infinity;
  const w = Math.min(o.pluckTime, gap * 0.3);
  const sweep = (shot) => -shot.dir * a * Math.sin((Math.PI / 2) * ((t - shot.time) / w));

  let x;
  if (!prev) x = next ? next.x : 0;
  else if (!next) x = prev.x;
  else {
    const moveStart = prev.time + Math.min(0.08, gap * 0.3);
    const moveEnd = next.time - w;
    x = lerp(prev.x, next.x, smoothstep((t - moveStart) / Math.max(1e-6, moveEnd - moveStart)));
  }

  let z;
  if (next && t >= next.time - w) z = sweep(next);
  else if (prev && t <= prev.time + w) z = sweep(prev);
  else if (prev) z = -prev.dir * a;
  else z = next ? next.dir * a : a;
  const sway = springSum(carrier.stops, t, { omega: 16, zeta: 0.18 });
  const tilt = springSum(carrier.plucks, t, { omega: 26, zeta: 0.25 });
  return { x, z, sway, tilt };
}

/** Amplitude de vibration d'une corde à l'instant t. */
export function stringVibration(model, string, t) {
  const o = model.options;
  const i = upperBound(string.hits, t, (h) => h.time) - 1;
  if (i < 0) return { amp: 0, since: Infinity, track: -1 };
  const h = string.hits[i];
  const since = t - h.time;
  let amp = h.velocity * Math.exp(-since * o.damp);
  const off = h.time + h.duration;
  if (t > off) amp *= Math.exp(-(t - off) * o.release);
  return { amp, since, track: h.track };
}

/**
 * Cordes en éventail : chacune part du chevalet (juste sous la frappe), passe par son point
 * de frappe et monte vers la couronne, resserrée autour de `cx`. Une corde inclinée est plus
 * longue que sa hauteur : la hauteur de chaque tête est réglée pour que la longueur *réelle*
 * suive la note (la plus grave la plus longue), quitte à allonger un peu les plus graves.
 */
function fanStrings(strings, cx, strikeY, bottom) {
  const b = FAN_BRIDGE;
  const real = (dx, h) => ((h + b) * Math.hypot(h, dx)) / h; // longueur pour une tête à h au-dessus de la frappe
  let prev = 0;
  for (const s of [...strings].sort((p, q) => q.midi - p.midi)) {
    const tx = cx + (s.x - cx) * FAN_TOP;
    const dx = tx - s.x;
    // Plus courte longueur possible (tête trop basse : la corde se couche), puis la hauteur voulue.
    let hMin = 0.3;
    for (let h = 0.3; h < 4; h += 0.01) if (real(dx, h) < real(dx, hMin)) hMin = h;
    const by = strikeY - b;
    const L = Math.max(s.length - (by - bottom), real(dx, hMin), prev + 0.03); // longueur voulue depuis le chevalet
    let [lo, hi] = [hMin, 8];
    for (let k = 0; k < 50; k++) {
      const h = (lo + hi) / 2;
      if (real(dx, h) < L) lo = h;
      else hi = h;
    }
    const h = (lo + hi) / 2;
    s.ends = [[s.x - (dx * b) / h, by], [tx, strikeY + h]];
    s.length = strikeY + h - bottom; // hauteur de la tête au-dessus du chevalet bas (encombrement)
    prev = L;
  }
}

/** Gabarits des sections d'une machine fusionnée (voir buildStringMix). */
const SEGMENTS = {
  bass: { lenLow: 3.0, lenHigh: 1.6, spacing: 0.32, maxWidth: 4.4 },
  plucked: { lenLow: 2.1, lenHigh: 0.9, spacing: 0.24, maxWidth: 3.6 },
  bells: { lenLow: 1.1, lenHigh: 0.5, spacing: 0.3, maxWidth: 3.6, bell: true },
};
const SEGMENT_GAP = 0.55; // (m) entre deux sections : la place d'un montant
// Section couchée : cordes horizontales empilées, frappées chacune à sa hauteur (voir offHeight
// dans ballRow.js) ; la plus haute un peu au-dessus de la frappe commune, la plus basse en dessous.
const FLAT = { above: 0.42, span: 0.78, maxStep: 0.11, minStep: 0.072 };

/**
 * Machine fusionnée (instruments mêlés) : deux parties (ou plus) de familles frappées —
 * basse, cordes pincées, cloches — jouées par une même rangée de billes. Chaque partie a sa
 * section, de gauche à droite (la plus grave d'abord) : grosses cordes, cordes fines ou
 * cloches suspendues, toutes frappées de face à la même hauteur, sous un même joug. Mêmes
 * buses, même collecteur, mêmes machines, même estrade ; chaque note garde la couleur de sa piste.
 * @param segments [{ family: 'bass'|'plucked'|'bells', notes }]
 */
export function buildStringMix(segments, options = {}) {
  const variant = options.variant ?? 0;
  const o = { ...STRING_DEFAULTS, ...STRING_VARIANTS[variant % STRING_VARIANTS.length], ...options, player: 'balls', form: 'harp' };
  const bottom = o.bottom;
  const shortest = Math.min(...segments.filter((s) => !SEGMENTS[s.family].bell).map((s) => SEGMENTS[s.family].lenHigh), 1.6);
  // Orientation des sections : une seule sort de l'ordinaire, tirée d'après le morceau
  // (`layout`) parmi celles qui le peuvent ; les autres restent debout (cordes) ou pendues
  // (cloches). Cordes : couchées (horizontales, empilées en triangle) ou en éventail ;
  // cloches : couchées, empilées de même. Une section ne se couche qu'avec peu de notes
  // (elles s'empilent sur moins d'un mètre).
  const layout = o.layout ?? 0;
  const special = [];
  segments.forEach((seg, i) => {
    const n = new Set(seg.notes.map((x) => x.midi)).size;
    const bell = SEGMENTS[seg.family].bell;
    if (n >= 3 && FLAT.span / (n - 1) >= FLAT.minStep) special.push([i, 'flat']);
    if (!bell && n >= 3) special.push([i, 'fan']);
  });
  const [pick, how] = special.length ? special[Math.floor(layout * special.length) % special.length] : [-1, null];
  const orient = options.orient ?? segments.map((seg, i) => (i === pick ? how : SEGMENTS[seg.family].bell ? 'hang' : 'upright'));
  // Une section couchée descend sous la frappe commune : on la remonte pour que sa corde la plus
  // basse reste au-dessus du chevalet.
  const strikeY = Math.max(bottom + shortest * 0.62, orient.includes('flat') ? bottom + FLAT.span - FLAT.above + 0.2 : 0);
  const strings = [];
  const sections = [];
  let x = 0;
  let minSpacing = Infinity;
  for (const [si, seg] of segments.entries()) {
    const P = SEGMENTS[seg.family];
    const { sorted, pitches } = byPitch(seg.notes);
    const { spacing, slots } = pitchRow(pitches, P);
    minSpacing = Math.min(minSpacing, spacing);
    const offset = x - slots[0].x;
    const first = strings.length;
    const flat = orient[si] === 'flat';
    const step = flat ? Math.min(FLAT.maxStep, FLAT.span / (slots.length - 1)) : 0;
    const flatTop = strikeY + FLAT.above;
    // Bout droit des cordes couchées : le montant qui suit (entre deux sections) ou le bout du châssis.
    const xEnd = slots[slots.length - 1].x + offset + (si < segments.length - 1 ? SEGMENT_GAP / 2 : 0.3);
    for (const [k, slot] of slots.entries()) {
      const s = { ...slot, x: slot.x + offset, segment: si, family: seg.family, hits: [] };
      if (flat) {
        // La plus grave en bas et la plus longue ; la bille la frappe près de son bout gauche.
        const y = flatTop - (slots.length - 1 - k) * step;
        s.hitY = y;
        s.flat = true;
        s.ends = [[s.x - 0.1, y], [xEnd, y]];
        s.length = flatTop + 0.12 - bottom; // le joug passe au-dessus de la pile
        if (P.bell) {
          // Cloche couchée : un tube doré horizontal, sa face avant dans le plan de frappe ;
          // assez fin pour laisser passer la bille de la cloche du dessus.
          const r = Math.min(0.032, (step - 0.014) / 2, spacing * 0.28);
          s.ends = [[s.x - 0.08, y], [xEnd - 0.04, y]];
          s.type = 'bell';
          s.bell = { flat: true, radius: r, y, x0: s.ends[0][0], x1: s.ends[1][0], z: 0.022 - r };
        }
      } else if (P.bell) {
        const len = Math.max(0.3, Math.min(lerp(P.lenLow, P.lenHigh, slot.u), (strikeY - bottom - 0.12) / 0.7));
        const r = Math.min(0.05, spacing * 0.28);
        const top = strikeY + 0.3 * len;
        s.type = 'bell';
        s.bell = { radius: r, top, bottom: top - len, z: 0.022 - r, hang: top + 0.35 };
        s.length = s.bell.hang - bottom;
      } else {
        s.length = Math.max(lerp(P.lenLow, P.lenHigh, slot.u), strikeY - bottom + 0.3);
        s.ends = [[s.x, bottom], [s.x, bottom + s.length]];
      }
      strings.push(s);
    }
    // Éventail : les cordes de la section convergent vers une couronne au-dessus de son milieu.
    if (orient[si] === 'fan') {
      const own = strings.slice(first);
      for (const s of own) s.fan = true;
      fanStrings(own, (own[0].x + own[own.length - 1].x) / 2, strikeY, bottom);
    }
    const byMidi = new Map(strings.slice(first).map((s) => [s.midi, s]));
    for (const note of sorted) byMidi.get(note.midi).hits.push({ time: note.time, duration: note.duration, velocity: note.velocity, track: note.track });
    sections.push({ family: seg.family, orient: orient[si], x0: strings[first].x, x1: strings[strings.length - 1].x, ...(flat ? { xEnd, top: flatTop } : {}) });
    x = strings[strings.length - 1].x + SEGMENT_GAP;
  }
  // Centrée sur l'origine.
  const mid = (strings[0].x + strings[strings.length - 1].x) / 2;
  for (const s of strings) {
    s.x -= mid;
    if (s.ends) s.ends = s.ends.map(([ex, ey]) => [ex - mid, ey]);
  }
  for (const sec of sections) {
    sec.x0 -= mid;
    sec.x1 -= mid;
    if (sec.xEnd !== undefined) sec.xEnd -= mid;
  }
  for (const s of strings) if (s.bell?.flat) [s.bell.x0, s.bell.x1] = [s.ends[0][0], s.ends[1][0]];
  const notes = segments.flatMap((s) => s.notes).sort((a, b) => a.time - b.time);
  const model = {
    options: { ...o, arch: 0.999 }, // joug cintré, qui suit le haut de chaque section
    variant,
    form: 'harp',
    mixed: true,
    sections,
    origin: o.origin ?? [0, 0, 0],
    yaw: o.yaw ?? 0,
    spacing: minSpacing,
    width: strings[strings.length - 1].x - strings[0].x + 0.9,
    strings,
    carriers: [],
    onsets: notes.map((n) => n.time),
  };
  model.row = buildBallRow(strings, { y: strikeY, z: 0.022 }, minSpacing, { drop: 0.5, mirror: o.mirror, recipe: recipeFor(o.kind ?? 'plucked', variant), ...(o.vIn ? { vIn: o.vIn } : {}) });
  // Une corde couchée hors de portée des buses (voir offHeight) : sa section se redresse.
  const missed = new Set(model.row.stations.filter((st) => st.target.flat && Math.abs(st.hit[1] - st.target.hitY) > 1e-6).map((st) => st.target.segment));
  if (missed.size) return buildStringMix(segments, { ...options, orient: orient.map((v, i) => (missed.has(i) ? (SEGMENTS[segments[i].family].bell ? 'hang' : 'upright') : v)) });
  return model;
}
