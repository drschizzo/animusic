// Conduite lumière : module pur. Comme une régie de concert, elle découpe le morceau en
// moments de spectacle, calculés d'avance à partir de sa structure (sections.js) :
//
//  - l'allumage : salle noire, seules les veilleuses de la machine luisent ; les contre-jours
//    claquent (silhouette de la machine), puis les têtes de projecteurs s'ouvrent, puis la
//    face monte, juste avant la première note ;
//  - les montées : avant une section nettement plus intense, la face baisse et les faisceaux
//    se resserrent et s'avivent (la tension monte) ;
//  - les coups de lumière : à l'entrée de cette section, un éclat de toute la salle, puis les
//    faisceaux à pleine puissance qui retombent ;
//  - le sommet (apex.js), une fois par morceau : une longue montée, la salle retient son souffle, puis tout ce qu'on a
//    entendu jusque-là s'allume d'un coup dans la rosace, et chaque note y ajoute la sienne ;
//  - la finale : après la dernière note, un dernier éclat, puis la machine s'éteint (la face,
//    les faisceaux, enfin les contre-jours) jusqu'au noir ;
//  - la rosace (machine unique, models/rosace.js) : la lampe qui la traverse. Première allumée, dans le noir ; retenue
//    dans les passages calmes, elle prend le pas sur le jour à mesure que la musique s'intensifie. À la finale, tout
//    s'éteint sauf elle : le morceau entier, en couleurs, reste seul quelques secondes, puis s'éteint à son tour.
//
// `showAt` donne à chaque instant les niveaux de chaque famille de lumières (0..1, multipliés
// aux réglages de l'éclairage) et l'éclat (surcroît d'exposition).

import { clamp, lerp, smoothstep, lowerBound } from './util.js';
import { APEX, apexOf } from './apex.js';

export const SHOW_DEFAULTS = {
  opening: 4.2, // (s) durée de l'allumage, ajoutée avant le morceau
  standby: 0.7, // (s) salle noire, veilleuses seules
  rimsAt: 0.7, // (s, depuis le début de l'allumage) les contre-jours claquent
  beamsAt: 1.6, // les têtes de projecteurs s'ouvrent…
  baseAt: 2.5, // … puis la face monte…
  baseRise: 1.4, // … en tant de secondes
  build: 3.2, // (s) durée d'une montée avant un coup de lumière
  jump: 0.18, // hausse d'intensité minimale d'une section à la suivante pour un coup de lumière
  minEnergy: 0.5, // intensité minimale de la section qui arrive
  gap: 20, // (s) au moins entre deux coups de lumière
  flash: 0.55, // surcroît d'exposition de l'éclat
  flashDecay: 0.35, // (s) constante de retombée de l'éclat
  surge: 0.9, // surcroît des faisceaux après un coup de lumière…
  surgeDecay: 1.8, // … qui retombe en tant de secondes
  dip: 0.45, // part de la face retirée au plus bas d'une montée
  finale: 4.5, // (s) après la dernière note : l'extinction, jusqu'au noir
  fadeAfter: 0.9, // (s) après la dernière note, la face commence à baisser
  // Finale plus longue ; force dans la section la plus calme, la plus intense ; (s) fondu entre elles ; part de ses rayons dans
  // l'air pendant le jeu. Puis, en secondes après la dernière note : le noir, le morceau rejoué en lumière, son extinction.
  rose: { finale: 12.5, low: 0.18, high: 0.78, glide: 5, air: 0.25, last: 1.7, veil: [0.3, 1.2], open: [1.6, 6.4], close: [8.8, 11.6] },
  // La même, quand les billes de la roue tombent (models/cascade.js) : tout s'éteint sauf elles, juste avant le premier départ.
  fall: { finale: 21, close: [6.3, 9.4], night: [6, 8.2] },
  // Le sommet, en secondes : la montée, le souffle coupé, le temps de tout rallumer, la retombée ; puis la part de jour gardée,
  // la force de la lampe, l'éclat de plus sur l'attaque même, celle de ses rayons, et ce que l'œil voit encore d'une note une fois la roue allumée.
  apex: { build: 5, breath: 0.42, sweep: 0.3, fall: 1.8, base: 0.42, lamp: 1.5, flash: 1.6, air: 0.85, span: 1.1 },
};

/** Temps forts : grosse caisse et caisse claire s'il y a une batterie, sinon toutes les attaques. */
export function strongBeats(ensemble) {
  const kit = ensemble.instruments.find((i) => i.kind === 'drums')?.model;
  const times = kit
    ? kit.pieces.filter((p) => p.name === 'kick' || p.name === 'snare' || p.name === 'crash').flatMap((p) => p.hits.filter((h) => h.velocity >= 0.6).map((h) => h.time))
    : [];
  const all = times.length ? times : ensemble.instruments.flatMap((i) => i.onsets);
  return [...new Set(all)].sort((a, b) => a - b);
}

/** Instant où commence l'allumage (début de la lecture), pour un ensemble donné. */
export function openingStart(ensemble, options = {}) {
  const o = { ...SHOW_DEFAULTS, ...options };
  return Math.min(ensemble.start, 0) - 0.5 - o.opening;
}

/** Préroll (s) à laisser au lecteur avant l'instant 0 du morceau : billes en vol et allumage. */
export function showLead(ensemble, options = {}) {
  return -openingStart(ensemble, options);
}

/**
 * Conduite du morceau.
 * @param ensemble résultat de buildEnsemble (onsets de chaque instrument)
 * @param song résultat de analyzeSong (sections et leur intensité)
 * @returns { start, firstNote, lastNote, end, drops: [instant], options }
 */
export function planShow(ensemble, song, options = {}) {
  const o = { ...SHOW_DEFAULTS, ...options };
  const onsets = ensemble.instruments.flatMap((i) => (i.onsets.length ? [i.onsets[0], i.onsets[i.onsets.length - 1]] : []));
  const firstNote = onsets.length ? Math.min(...onsets) : 0;
  const lastNote = onsets.length ? Math.max(...onsets) : ensemble.end;
  const drops = [];
  const secs = song?.sections ?? [];
  const beats = strongBeats(ensemble);
  for (let k = 1; k < secs.length; k++) {
    // Une section nettement plus intense que la plus calme des deux qui la précèdent (une
    // reprise après un pont se fait souvent en deux temps).
    const b = secs[k];
    const calm = Math.min(...secs.slice(Math.max(0, k - 2), k).map((x) => x.energy));
    if (b.energy - calm < o.jump || b.energy < o.minEnergy) continue;
    // L'éclat tombe sur le temps fort le plus proche du début de la section (les sections sont
    // découpées sur une grille d'une demi-seconde).
    const i = lowerBound(beats, b.start);
    const near = [beats[i - 1], beats[i]].filter((x) => x !== undefined && Math.abs(x - b.start) < 0.8).sort((x, y) => Math.abs(x - b.start) - Math.abs(y - b.start));
    if (!near.length) continue;
    const d = near[0];
    if (d - firstNote < o.build + 2 || lastNote - d < 6) continue;
    if (drops.length && d - drops[drops.length - 1] < o.gap) continue;
    drops.push(d);
  }
  // Le sommet a son propre éclat : aucun autre coup de lumière ne le précède ni ne le suit de près.
  const apex = song ? apexOf(ensemble) : null;
  if (apex !== null) {
    drops.splice(0, drops.length, ...drops.filter((d) => Math.abs(d - apex) > o.gap * 0.7), apex);
    drops.sort((a, b) => a - b);
  }
  if (ensemble.rosace) o.finale = Math.max(o.finale, o.rose.finale);
  const [least, most] = [Math.min(...secs.map((x) => x.energy)), Math.max(...secs.map((x) => x.energy))];
  const rose = ensemble.rosace ? secs.map((x) => ({ start: x.start, level: lerp(o.rose.low, o.rose.high, most - least > 0.05 ? (x.energy - least) / (most - least) : 0.6) })) : null;
  return { start: openingStart(ensemble, o), firstNote, lastNote, end: lastNote + o.finale, drops, apex, rose, options: o };
}

/** Rampe 0 → 1 en `d` secondes à partir de `t0`, adoucie. */
const ramp = (t, t0, d) => smoothstep(clamp((t - t0) / Math.max(1e-3, d), 0, 1));

const roseOf = ({ options: o, fall }) => (fall ? { ...o.rose, close: o.fall.close } : o.rose);

/** La chute des billes aura lieu, ou non : elle change la fin. */
export function setFall(plan, on) {
  plan.fall = on;
  plan.end = plan.lastNote + (on ? plan.options.fall.finale : plan.options.finale);
}

/** Lampe de la rosace, 0..1 ; davantage quand elle reste seule. */
function roseAt(plan, t, tension, surge) {
  if (!plan.rose) return 0;
  const { rimsAt, baseAt, baseRise } = plan.options;
  const r = roseOf(plan);
  let level = plan.rose[0]?.level ?? 0.5;
  for (const x of plan.rose.slice(1)) level = lerp(level, x.level, ramp(t, x.start - 0.5, r.glide));
  level = Math.min(1, level * (1 - 0.3 * tension) + 0.3 * surge);
  // Au lever, elle est seule dans le noir ; le jour qui monte la ramène à son niveau.
  level = lerp(0.95 * ramp(t, plan.start + rimsAt, 0.7), level, ramp(t, plan.start + baseAt, baseRise + 0.8));
  const L = plan.lastNote;
  if (t > L) level = lerp(level, r.last, ramp(t, L, 1.6)) * (1 - ramp(t, L + r.close[1] + 1, 0.9));
  return level;
}

/** Présence du sommet, 0..1 : il éclate sur l'attaque, tient le temps de son plan, puis rend la salle au jour. */
function apexAt(plan, t) {
  // (Pleine sur l'image même de la coupe : commencée avec elle, la lumière arrivait un quart de seconde après l'accent.)
  if (plan.apex === null || t < plan.apex - 0.08) return 0;
  return ramp(t, plan.apex - 0.08, 0.07) * (1 - ramp(t, plan.apex + APEX.shot - 0.4, plan.options.apex.fall));
}

/**
 * Le morceau rejoué en lumière, une fois joué : l'obturateur de la lampe se ferme, puis découvre les billes dans l'ordre où
 * elles sont tombées, puis les recouvre dans le même ordre. { veil : il agit, 0..1 ; open, close : chemin parcouru, 0..1 }.
 */
function replayAt(plan, t, out) {
  const { veil, open, close } = roseOf(plan);
  const [s, on] = [t - plan.lastNote, Boolean(plan.rose)];
  const way = ([a, b]) => clamp((s - a) / (b - a), 0, 1);
  out.veil = on ? smoothstep(way(veil)) : 0;
  out.span = null;
  if (plan.apex !== null && t < plan.lastNote) {
    // Au sommet, le même obturateur : il découvre en un souffle tout ce qui est tombé depuis le début, puis suit la musique.
    const { sweep, fall, span } = plan.options.apex;
    const since = t - plan.apex + 0.25;
    out.veil = Math.max(out.veil, apexAt(plan, t));
    const x = smoothstep(clamp(since / sweep, 0, 1));
    out.open = null;
    out.now = lerp(plan.firstNote - 1, t, x);
    out.span = since > 0 && since < APEX.shot + fall ? lerp(6, span, x) : null;
    out.close = 0;
    if (out.veil > 0) return out;
  }
  out.now = null;
  const x = way(open);
  out.open = lerp(x, smoothstep(x), 0.5);
  out.close = on ? way(close) : 0;
  return out;
}

/**
 * Niveaux à l'instant t : { base (face, lumière principale, ambiance), rims (contre-jours),
 * beams (têtes et poursuites), house (conque et fond), flash (surcroît d'exposition),
 * tension (0..1, montée en cours), surge (surcroît des faisceaux), dawn (0..1, le lever : le fond éclairé avant la machine), rose (lampe de la rosace, 0..1, davantage à la finale), air (part de ses rayons), replay (voir replayAt) }.
 */
export function showAt(plan, t, out = {}) {
  const o = plan.options;
  const s = plan.start;
  // Allumage, en paliers.
  let base = ramp(t, s + o.baseAt, o.baseRise);
  let rims = t >= s + o.rimsAt ? 1 - 0.35 * Math.exp(-(t - s - o.rimsAt) / 0.12) * Math.cos((t - s - o.rimsAt) * 40) : 0; // claque, avec un petit scintillement de lampe qui chauffe
  let beams = ramp(t, s + o.beamsAt, 0.5);
  let house = ramp(t, s + o.rimsAt, o.baseAt + o.baseRise - o.rimsAt);
  let flash = 0;
  let tension = 0;
  let surge = 0;
  // Montées et coups de lumière.
  for (const d of plan.drops) {
    if (t > d - o.build && t < d) tension = Math.max(tension, ramp(t, d - o.build, o.build));
    if (t >= d && t < d + 6) {
      flash = Math.max(flash, o.flash * Math.exp(-(t - d) / o.flashDecay));
      surge = Math.max(surge, o.surge * Math.exp(-(t - d) / o.surgeDecay));
    }
  }
  base *= 1 - o.dip * tension * tension;
  beams *= 1 + 0.6 * tension + surge;
  let rose = roseAt(plan, t, tension, surge);
  // Le sommet : la montée se prolonge, tout se coupe une fraction de seconde, et la rosace prend la salle.
  const summit = apexAt(plan, t);
  if (plan.apex !== null) {
    const { build, breath, base: day, lamp, flash } = o.apex;
    const nearing = t < plan.apex ? ramp(t, plan.apex - build, build) : 0;
    tension = Math.max(tension, nearing);
    const hush = t < plan.apex ? ramp(t, plan.apex - breath, breath * 0.5) : 0;
    base *= (1 - 0.35 * nearing) * (1 - 0.85 * hush) * (1 - (1 - day) * summit);
    beams *= (1 - 0.9 * hush) * (1 - 0.8 * summit); // (blancs, les faisceaux de la salle couvraient ceux du vitrail)
    house *= (1 - 0.8 * hush) * (1 - 0.8 * summit);
    rims *= 1 - 0.5 * hush;
    rose = lerp(rose * (1 - 0.9 * hush), lamp + flash * Math.exp(-2.2 * Math.max(0, t - plan.apex)), summit);
  }
  // Finale : un dernier éclat sur la dernière note, puis l'extinction.
  const L = plan.lastNote;
  if (t >= L) {
    flash = Math.max(flash, 0.7 * o.flash * Math.exp(-(t - L) / o.flashDecay));
    // (Avec la rosace, le plateau s'éteint au même pas ; elle seule reste.)
    const f = (t - L - o.fadeAfter) / ((plan.rose ? SHOW_DEFAULTS.finale : o.finale) - o.fadeAfter);
    base *= 1 - ramp(f, 0, 0.55);
    beams *= 1 - ramp(f, 0.1, 0.55);
    house *= 1 - ramp(f, 0.2, 0.6);
    rims *= 1 - ramp(f, 0.45, 0.55);
  }
  out.base = clamp(base, 0, 1);
  out.rims = clamp(rims, 0, 1.2);
  out.beams = Math.max(0, beams);
  out.house = clamp(house, 0, 1);
  out.flash = flash;
  out.tension = tension;
  out.surge = surge;
  out.rose = rose;
  out.dawn = ramp(t, s + o.standby, 1.6) * (1 - ramp(t, s + o.baseAt, o.baseRise)); // le lever : le lieu s'éclaire derrière la machine, encore éteinte
  // (Pendant le jeu, ses rayons restent discrets : ils voileraient la machine, et le final n'aurait plus rien à montrer.)
  const { rose: r, baseAt, baseRise } = o;
  out.air = t > L ? lerp(r.air, 1, ramp(t, L, 1.6)) : lerp(1, r.air, ramp(t, s + baseAt, baseRise + 0.8));
  out.air = lerp(out.air, o.apex.air, summit);
  out.night = plan.fall ? ramp(t, L + o.fall.night[0], o.fall.night[1] - o.fall.night[0]) : 0;
  replayAt(plan, t, (out.replay ??= {}));
  return out;
}
