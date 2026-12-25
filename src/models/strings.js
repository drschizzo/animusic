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
import { upperBound, smoothstep, lerp, springSum, byPitch, pitchRow, smoothLine, extendLine } from '../core/util.js';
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
 * forme et circuit des billes. `vIn` : arrivée de la bille sur la corde ; `mirror` : colonnes
 * du réseau à droite.
 */
// Arrivée en cloche (`vIn`, `flightIn`) : la palette de renvoi est à ~40 cm sous la frappe et
// ~70 cm devant ; la bille remonte en arc et retombe sur la corde. Tirée presque à plat, de la
// hauteur de la frappe, la palette se trouvait entre la caméra et le point d'impact.
export const STRING_VARIANTS = [
  { form: 'harp', vIn: [0, -1.2, -1.8], flightIn: 0.45 },
  { form: 'fan', ballHeight: 0.5, mirror: true, vIn: [0, -1.4, -1.9], flightIn: 0.45 },
  { form: 'lyre', ballHeight: 0.62, mirror: true, vIn: [0, -1.0, -1.9], flightIn: 0.42 },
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
// Profil des longueurs, de la grave à l'aiguë (exposant) : la console d'une harpe plonge depuis
// la colonne puis s'aplanit ; le joug d'une lyre est bombé, sans pointe au milieu.
const FORM_ARCH = { harp: 0.62, fan: 0.55, lyre: 1.7 };
const FAN_TOP = 0.5; // éventail : resserrement des têtes de cordes vers le milieu
const FAN_BRIDGE = 0.55; // … et hauteur du chevalet sous le point de frappe
// Cordes debout jouées par des billes : la frappe est commune (une rangée de buses), mais
// chaque corde est placée pour être frappée à cette part de sa longueur, comptée du bas
// (une harpe : les pieds des cordes suivent la table d'harmonie, en biais). Pincée trop
// près du chevalet, une corde a l'air frappée par en dessous.
export const STRIKE_AT = 0.4;

/**
 * Cordes debout autour d'une frappe commune `strikeY` : chacune de `s.span` de long, pied à
 * STRIKE_AT de sa longueur sous la frappe. `s.length` : hauteur de sa tête au-dessus du
 * chevalet bas `bottom` (encombrement, comme pour l'éventail).
 */
function uprightStrings(strings, strikeY, bottom) {
  for (const s of strings) {
    s.span = s.length;
    s.ends = [[s.x, strikeY - STRIKE_AT * s.span], [s.x, strikeY + (1 - STRIKE_AT) * s.span]];
    s.length = s.ends[1][1] - bottom;
  }
}

/**
 * @param {Array<{midi,time,duration,velocity,track}>} notes
 * @param {{origin?:number[], yaw?:number}} options
 */
export function buildBassStrings(notes, options = {}) {
  const variant = options.variant ?? 0;
  const o = { ...STRING_DEFAULTS, ...STRING_VARIANTS[variant % STRING_VARIANTS.length], ...options };
  const { sorted, pitches } = byPitch(notes);
  // Gradin d'une machine à étages (voir stringTower.js) : ses colonnes lui sont données.
  const { spacing, slots } = o.slots ? o : pitchRow(pitches, o);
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
  const strings = slots.map((slot) => ({ ...slot, length: lerp(o.lenLow, o.lenHigh, slot.u ** FORM_ARCH[form]), hits: [] }));
  // Les deux bouts de chaque corde (repère local, z = 0) : verticale, ou inclinée pour l'éventail.
  // Billes : la frappe à STRIKE_AT de la plus longue corde (son pied sur le chevalet bas) ;
  // éventail : assez haut au-dessus de son chevalet. Médiators : au rail des chariots.
  const balls = o.player === 'balls';
  const longest = Math.max(...strings.map((s) => s.length));
  const strikeY = !balls ? o.bottom + o.lenHigh * o.ballHeight : form === 'fan' ? Math.max(o.bottom + o.lenHigh * o.ballHeight, o.bottom + FAN_BRIDGE + 0.2) : o.bottom + STRIKE_AT * longest;
  if (form === 'fan') fanStrings(strings, 0, strikeY, o.bottom);
  else if (balls) uprightStrings(strings, strikeY, o.bottom);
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
      s.ends = null;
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
    model.strikeY = strikeY;
    if (o.tier === undefined) model.row = buildBallRow(strings, { y: strikeY, z: 0.022 }, spacing, { drop: 0.5, mirror: o.mirror, recipe: recipeFor(o.kind ?? 'bass', variant), ...(o.vIn ? { vIn: o.vIn } : {}), ...(o.flightIn ? { flightIn: o.flightIn } : {}) });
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

/**
 * Vielle à roue (`options.bowed`, cordes frottées de la machine unique) : derrière chaque corde, une petite roue
 * couchée, enduite de colophane, tourne sans cesse au bout d'un levier. La bille frappe la corde et déclenche le levier : la
 * roue vient contre la corde et la frotte tant que dure la note, comme un archet sans fin, puis s'écarte.
 */
export const WHEEL = {
  above: 0.27, // (m) au-dessus de la frappe commune
  r: 0.115, // rayon de la roue, au plus
  arm: 0.24, // du pivot à son axe
  away: 0.3, // (rad) écart au repos
  lead: 0.05, // (s) le levier part à la frappe : la roue touche la corde presque aussitôt
  spin: 5.5, // (rad/s)
};
/** Appui de la roue sur sa corde à l'instant t, 0..1. */
export function wheelPress(string, t, o = WHEEL) {
  const i = upperBound(string.hits, t + o.lead, (h) => h.time) - 1;
  if (i < 0) return 0;
  const h = string.hits[i];
  const off = h.time + Math.max(0.1, h.duration);
  const before = string.hits[i - 1];
  const held = before && before.time + Math.max(0.1, before.duration) > h.time - 0.12 ? 1 : 0; // (coup d'archet lié)
  return Math.max(held, smoothstep((t - h.time + o.lead) / (o.lead + 0.02))) * (1 - smoothstep((t - off) / 0.1));
}

/** Amplitude de vibration d'une corde à l'instant t. */
export function stringVibration(model, string, t) {
  const o = model.options;
  const i = upperBound(string.hits, t, (h) => h.time) - 1;
  if (i < 0) return { amp: 0, since: Infinity, track: -1 };
  const h = string.hits[i];
  const since = t - h.time;
  if (o.bowed) {
    // Frottée : elle enfle, tient toute la note, et s'éteint quand la roue la quitte.
    const over = Math.max(0, t - h.time - h.duration);
    return { amp: (0.5 + 0.5 * h.velocity) * Math.min(1, 0.45 + since / 0.12) * Math.exp(-over * 6), since, track: h.track };
  }
  let amp = h.velocity * Math.exp(-since * o.damp);
  const off = h.time + h.duration;
  if (t > off) amp *= Math.exp(-(t - off) * o.release);
  return { amp, since, track: h.track };
}

/** Étouffoirs (cordes debout jouées par des billes, voir stringsView.js). */
export const DAMPER = {
  above: 0.3, // (m) au-dessus de la frappe commune : le feutre appuie derrière la corde
  lead: 0.1, // (s) l'étouffoir se lève avant l'arrivée de la bille…
  move: 0.07, // (s) … en ce temps, et retombe de même à la fin de la note
  minUp: 0.12, // (s) levé au moins ce temps après la frappe, même pour une note très brève
};

/**
 * Levée de l'étouffoir d'une corde à l'instant t (0 : contre la corde, 1 : levé) : il se lève
 * juste avant la frappe et retombe à la fin de la note ; entre deux notes qui se suivent de
 * près, il reste levé.
 */
export function damperLift(string, t, o = DAMPER) {
  const hits = string.hits;
  const i = upperBound(hits, t + o.lead, (h) => h.time) - 1;
  if (i < 0) return 0;
  const offOf = (h) => h.time + Math.max(h.duration, o.minUp);
  let off = offOf(hits[i]);
  let prevOff = -Infinity;
  for (let j = i - 1; j >= Math.max(0, i - 8); j--) prevOff = Math.max(prevOff, offOf(hits[j]));
  off = Math.max(off, prevOff);
  const start = hits[i].time - o.lead;
  const up = prevOff + o.move >= start ? 1 : smoothstep((t - start) / o.move);
  return Math.min(up, 1 - smoothstep((t - off) / o.move));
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
  crownHeads(strings, strikeY, bottom);
}

/**
 * Têtes d'un éventail ramenées sur un arc (parabole tournée vers le bas, au plus près des
 * hauteurs voulues) : la couronne est une pièce de bois cintrée d'un seul mouvement. Les
 * longueurs seules la feraient onduler, les cordes les plus inclinées ayant une longueur minimale.
 */
function crownHeads(strings, strikeY, bottom) {
  const n = strings.length;
  if (n < 3) return;
  // Moindres carrés y = a + b·x + c·x², x centré (sommes impaires nulles à l'espacement près).
  const mx = strings.reduce((a, s) => a + s.ends[1][0], 0) / n;
  const P = strings.map((s) => [s.ends[1][0] - mx, s.ends[1][1]]);
  const S = (f) => P.reduce((a, p) => a + f(p), 0);
  const [x2, x4, y0, y1, y2] = [S(([x]) => x * x), S(([x]) => x ** 4), S(([, y]) => y), S(([x, y]) => x * y), S(([x, y]) => x * x * y)];
  const b = y1 / x2;
  let c = (n * y2 - x2 * y0) / (n * x4 - x2 * x2);
  // Toujours bombée : sans courbure propre, une flèche d'un huitième de la largeur de la couronne.
  const half = Math.max(...P.map(([x]) => Math.abs(x)));
  c = Math.min(c, -0.25 / half);
  const a = (y0 - c * x2) / n;
  const depth = strikeY - strings[0].ends[0][1]; // pied sous la frappe, côté grave
  const byNote = [...strings].sort((p, q) => p.midi - q.midi);
  const place = (rise) => {
    for (const [i, s] of byNote.entries()) {
      const by = strikeY - depth + (rise * i) / (n - 1);
      const tx = s.ends[1][0];
      const x = tx - mx;
      const y = Math.max(strikeY + 0.3, a + b * x + c * x * x);
      // Le pied glisse sur le chevalet : la corde passe toujours par son point de frappe.
      s.ends = [[s.x + ((s.x - tx) * (strikeY - by)) / (y - strikeY), by], [tx, y]];
      s.length = y - bottom;
    }
  };
  const real = (s) => Math.hypot(s.ends[1][0] - s.ends[0][0], s.ends[1][1] - s.ends[0][1]);
  const ordered = () => byNote.every((s, i) => !i || real(byNote[i - 1]) > real(s));
  // Une corde plus grave reste plus longue : le chevalet monte vers l'aigu autant qu'il le faut.
  for (let rise = 0; rise <= depth - 0.16; rise += 0.02) {
    place(rise);
    if (ordered()) break;
  }
}

/**
 * Consoles d'une harpe (points [x, y], déjà lissés) et ses montants { x, top } : une console
 * par section, d'un montant à l'autre, qui passe `above` au-dessus de la tête de chaque corde
 * et file droit jusqu'au montant ; chaque montant dépasse la plus haute de ses consoles.
 */
export function harpFrame(model, { above = 0.05, side = 0.3 } = {}) {
  const { strings, sections } = model;
  const bottom = model.options.bottom;
  const [x0, x1] = [strings[0].x - side, strings[strings.length - 1].x + side];
  const cuts = (sections ?? []).slice(1).map((sec, i) => (sections[i].x1 + sec.x0) / 2);
  const xs = [x0, ...cuts, x1];
  const necks = xs.slice(1).map((xb, i) => {
    const xa = xs[i];
    const own = strings.filter((s) => s.x > xa && s.x < xb);
    const heads = own.map((s) => (s.fan ? [s.ends[1][0], s.ends[1][1] + above] : [s.x, bottom + s.length + above])).sort((p, q) => p[0] - q[0]);
    // Éventail : les têtes s'arrêtent loin des montants, la console y descend en pente douce.
    return smoothLine(extendLine(heads, xa, xb, own[0].fan ? 0.45 : 0.7));
  });
  const posts = xs.map((x, i) => {
    const ends = [necks[i - 1]?.at(-1)[1], necks[i]?.[0][1]].filter((y) => y !== undefined);
    return { x, top: Math.max(...ends) };
  });
  return { necks, posts };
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
  // Frappe commune : à STRIKE_AT de la plus longue corde debout (son pied sur le chevalet bas).
  const upright = segments.filter((seg, i) => orient[i] === 'upright').map((seg) => SEGMENTS[seg.family].lenLow);
  const strikeY = Math.max(bottom + shortest * 0.62, bottom + STRIKE_AT * Math.max(0, ...upright), orient.includes('fan') ? bottom + FAN_BRIDGE + 0.2 : 0, orient.includes('flat') ? bottom + FLAT.span - FLAT.above + 0.2 : 0);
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
        s.length = Math.max(lerp(P.lenLow, P.lenHigh, slot.u ** FORM_ARCH.harp), 0.5 / (1 - STRIKE_AT));
        uprightStrings([s], strikeY, bottom);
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
    options: o,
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
    strikeY,
  };
  model.row = buildBallRow(strings, { y: strikeY, z: 0.022 }, minSpacing, { drop: 0.5, mirror: o.mirror, recipe: recipeFor(o.kind ?? 'plucked', variant), ...(o.vIn ? { vIn: o.vIn } : {}), ...(o.flightIn ? { flightIn: o.flightIn } : {}) });
  // Une corde couchée hors de portée des buses (voir offHeight) : sa section se redresse.
  const missed = new Set(model.row.stations.filter((st) => st.target.flat && Math.abs(st.hit[1] - st.target.hitY) > 1e-6).map((st) => st.target.segment));
  if (missed.size) return buildStringMix(segments, { ...options, orient: orient.map((v, i) => (missed.has(i) ? (SEGMENTS[segments[i].family].bell ? 'hang' : 'upright') : v)) });
  return model;
}
