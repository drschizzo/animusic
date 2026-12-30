// Caméra de la machine unique (voir models/tower.js) : une conduite propre à ce mode. Module pur.
//
// D'abord les instruments. Par ordre de priorité : celui qui joue pour la première fois, cadré juste avant sa note ;
// le soliste ; puis la voix qu'on entend le mieux, chacun son tour. Les circuits (le cylindre, les billes qu'il frappe
// — voir models/mint.js —, une bille suivie jusqu'à sa note) et les vues d'ensemble viennent entre deux, jamais
// pendant une entrée, et un plan s'interrompt quand un instrument va entrer.

import { rosePose } from './roseShots.js';
import { queueAt, returnAt } from '../models/tower.js';
import { frameOf } from '../models/passes.js';
import { findSolos } from './director.js';
import { apexCuts, apexOf, insertApex } from './apex.js';
import { listen } from './listen.js';
import { lowerBound, clamp, lerp, smoothstep } from './util.js';
import { arcOf } from './arc.js';
import { planEvent } from './event.js';
import { planStir } from './stir.js';

const LENS = { wide: 34, bay: 30, ride: 34, heart: 32, mint: 38, beat: 30, duo: 36, leap: 46, hops: 34, finale: 40 };
const tan = (fov) => Math.tan((fov * Math.PI) / 360);
// Entre les entrées et les solos : un ou deux instruments, puis autre chose.
const ROUND = ['bay', 'circuit', 'bay', 'wide', 'bay', 'circuit', 'wide', 'circuit'];
const CIRCUITS = ['heart', 'leap', 'duo', 'mint', 'hops', 'ride', 'leap', 'beat', 'duo', 'heart', 'ride', 'mint', 'hops'];
// Avec la rosace (models/rosace.js) : le bras d'où tombent les billes, et le vitrail entier.
const ROSES = ['rose', 'arm'];
const REST = 42; // (s) au plus sans la voir : c'est le morceau qui s'y grave
const WIDES = ['oblique', 'three', 'low'];
// Plan large : le meneur et ses voisins d'étage qui jouent, de biais. La machine entière ne se voit qu'à l'ouverture, une fois au
// début (WIDES), au sommet et à la finale.
const COMPANY = [
  { turn: [0.62, 0.44], slopes: [0.16, 0.04, -0.1] },
  { turn: [0.34, 0.54], slopes: [-0.16, -0.04, 0.1] },
  { turn: [0.86, 0.68], slopes: [0.06, -0.08, 0.2] },
];
// Façons de cadrer un instrument, dans l'ordre où on le retrouve : entier puis approché ; de l'autre côté, d'en dessous, sur
// ce qui joue ; à la frappe même, en longue focale ; en enfilade, le long de la rangée. `turn` : écart à la face (rad), du
// début à la fin du plan. Sans cela, un instrument revenait trois fois dans le même cadre.
const VIEWS = [
  { turn: [0.3, 0.12] },
  { turn: [0.2, 0.42], macro: true, slopes: [0.24, 0.1, -0.1] },
  { turn: [0.52, 0.36], close: true, slopes: [-0.2, -0.08, 0.13, 0] },
  { turn: [0.92, 0.72], close: true, slopes: [0.16, 0.02, 0.3] },
  { turn: [0.86, 1.02], macro: true, slopes: [0.05, 0.2, -0.12] }, // la frappe en enfilade : les billes arrivent vers l'objectif
  { turn: [0.1, 0.26], close: true, plunge: true, slopes: [0.62, 0.5, 0.38] }, // en plongée : on voit d'où tombent les billes
  { turn: [0.46, 0.62], close: true, slopes: [-0.46, -0.34, -0.22] }, // de dessous, l'instrument se dresse
  { turn: [0.14, 0.34], slopes: [0.3, 0.13, 0] },
];
// Première apparition : l'instrument entier, mais pas toujours du même angle (cinq entrées de suite, de face, se confondaient).
const DEBUTS = [
  { turn: [0.3, 0.12] },
  { turn: [0.66, 0.46], slopes: [0.02, 0.13, -0.13] },
  { turn: [0.12, 0.34], slopes: [-0.24, -0.13, 0] },
  { turn: [0.58, 0.4], slopes: [0.34, 0.2, 0.13] },
];
const FULL = 0.5; // part de l'image que la machine occupe au moins dans un plan de circuit ; en dessous, on filme surtout un mur
const MACRO = { fov: 21, half: 1.25, share: 0.6 }; // (share : part des frappes du plan qui doit tomber dans l'image)
const PUSH = 0.6; // part du chemin parcourue vers la zone frappée pendant un portrait
const WANT = { bay: 6, solo: 6.5, debut: 5, ride: 9, heart: 6, mint: 7, beat: 5.5, leap: 6.5, hops: 6, duo: 8, rose: 7, arm: 6.5, wide: 6, oblique: 6.5, three: 6, low: 6 }; // (s) durées visées
const LEAD = 0.9; // (s) avance du plan sur une première note
const LATE = 16; // (s) passé ce délai, une entrée n'en est plus une
const LEAST = 2.2; // (s) plan le plus court

const frames = new WeakMap(); // étage → repère de son instrument

export function planTowerShots(ensemble) {
  const { tower, instruments, meter = [] } = ensemble;
  for (const b of tower.bays) if (instruments[b.instrument]) frames.set(b, frameOf(instruments[b.instrument]));
  const bars = meter.filter((m) => m.bar).map((m) => m.time);
  const beats = meter.map((m) => m.time);
  const start = Math.min(0, ensemble.start) - 6;
  const { rosace } = ensemble;
  // (La rosace reste allumée seule après la dernière note : voir show.js.)
  const end = rosace ? Math.max(ensemble.end + 1, rosace.last + 13.5) : ensemble.end + 6;
  // Le dernier plan commence avec la dernière note, même si elle résonne longtemps : la lumière, elle, n'attend pas.
  const last = rosace ? Math.min(ensemble.end - 2, rosace.last - 0.8) : ensemble.end - 2;
  const ear = earOf(ensemble);
  const arc = arcOf(ensemble);
  const bayOf = new Map(tower.bays.map((b) => [b.instrument, b]));
  const solos = findSolos(ensemble).filter((s) => bayOf.has(s.k));
  const first = instruments.map((ins) => ins.onsets[0] ?? Infinity);
  // Instruments jamais montrés. (Une première note que personne n'entend n'est pas une entrée.)
  const fresh = new Set(first.map((_, k) => k).filter((k) => bayOf.has(k) && Number.isFinite(first[k]) && ear(k, first[k], first[k] + 4) > 0));
  const shots = [];
  const shown = new Map(); // instrument → fin de son dernier plan
  const rode = new Map();
  const visits = new Map(); // instrument → { n : ses portraits, side : côté du dernier }
  const turn = { round: 0, circuit: 0, wide: 0, solo: 0, rose: 0 };
  let seen = start; // fin du dernier plan qui montrait la rosace de près

  /** Une coupe sur la mesure, ou à défaut sur le temps, aux environs de t + want. */
  const cutAfter = (t, want) => {
    const bar = bars[lowerBound(bars, t + want * 0.8)];
    if (bar <= t + want * 1.45) return bar;
    const beat = beats[lowerBound(beats, t + want)];
    return beat <= t + want * 1.45 ? beat : t + want;
  };
  /** Le prochain événement qui mérite qu'on coupe : une entrée, un solo. */
  const eventAfter = (t) => {
    let next = Infinity;
    for (const k of fresh) if (first[k] - LEAD > t + 0.5) next = Math.min(next, first[k] - LEAD);
    for (const s of solos) if (s.start - 0.4 > t + 0.5) next = Math.min(next, s.start - 0.4);
    return next;
  };
  const plays = (k, a, b) => instruments[k].onsets[lowerBound(instruments[k].onsets, a)] < b;
  /** Fin d'un portrait : l'instrument s'est tu, on coupe peu après sa dernière note au lieu de filmer son silence. */
  const hush = (ks, a, b) => {
    if (b > last - 1) return b;
    const heard = ks.flatMap((k) => instruments[k].onsets.slice(lowerBound(instruments[k].onsets, a), lowerBound(instruments[k].onsets, b)));
    const quiet = Math.max(a, ...heard);
    return b - quiet > 1.6 ? Math.min(b, Math.max(a + LEAST, quiet + 1.1)) : b;
  };
  const kindBack = (n) => instruments[shots.at(-n)?.subject]?.kind;
  /** Ce que la musique a de plein autour de t, de 0 à 1 : le montage respire dans le calme et se resserre au plus fort. */
  const all = instruments.flatMap((ins) => ins.onsets).sort((a, b) => a - b);
  const busy = (t) => lowerBound(all, t + 4) - lowerBound(all, t - 1);
  let peak = 1;
  for (let s = 0; s < last; s += 2) peak = Math.max(peak, busy(s));
  const pace = (t) => lerp(1.22, 0.68, clamp((busy(t) / peak - 0.15) / 0.7, 0, 1)) * lerp(1.12, 0.84, arc(t));
  /** Le plus à entendre sur [a, b), et le moins vu ces derniers temps. */
  const listenTo = (a, b) => {
    let best = null;
    for (const k of bayOf.keys()) {
      const n = ear(k, a, b);
      if (!n || !plays(k, a, a + 1.2)) continue;
      const rest = clamp((a - (shown.get(k) ?? -60)) / 36, 0, 1);
      // (Deux harpes, deux rangées de pavillons à la suite : pour l'œil, c'est deux fois le même plan.)
      const again = kindBack(1) === instruments[k].kind ? 0.25 : kindBack(2) === instruments[k].kind ? 0.4 : kindBack(3) === instruments[k].kind ? 0.65 : 1;
      const score = Math.sqrt(n) * (0.12 + rest) * again;
      if (!best || score > best.score) best = { score, k };
    }
    return best?.k ?? -1;
  };
  const push = (shot, t, next) => {
    const side = shots.length % 2 ? 1 : -1;
    const s = { subject: -1, side, ...shot, start: t, end: next, cut: true };
    if (s.type === 'bay') {
      const been = visits.get(s.subject) ?? { n: 0, side: -side };
      const single = s.bays.length === 1;
      if (single && framed(s, been, t, next)) {
        visits.set(s.subject, { n: been.n + 1, side: s.side });
        return done(s, next);
      }
      if (single) visits.set(s.subject, { n: been.n + 1, side });
      // Serré sur ce qui joue, si rien ne le cache ; sinon l'instrument entier.
      if (s.close) s.close = playedZone(ensemble, s.bays[0], t, next);
      const slopes = s.bays.every((b) => TOPS.has(instruments[b.instrument]?.kind)) ? ABOVE : (s.slopes ?? SLOPES);
      let view = clearView(tower, s.bays, side, s.close, slopes, s.turn);
      if (s.close && view.hidden > 0.2) {
        s.close = null;
        view = clearView(tower, s.bays, side, null, slopes);
      }
      Object.assign(s, view);
      // L'instrument entier d'abord ; puis on s'approche de l'endroit où les billes le frappent, si rien ne le cache.
      if (!s.close && s.bays.length === 1) {
        const near = playedZone(ensemble, s.bays[0], t, next);
        if (near && hiddenPart(tower, s.bays[0], bayEye(bayFrame(s.bays, 16 / 9, near), s.side, s.slope, 1), near) <= 0.1) s.near = near;
      }
    }
    done(s, next);
  };
  const done = (s, next) => {
    for (const k of s.subjects ?? (s.subject >= 0 ? [s.subject] : [])) {
      if (!s.company) shown.set(k, next);
      if (first[k] < next - 0.8) fresh.delete(k);
    }
    shots.push(s);
  };
  /** Un cadre que cet instrument n'a pas encore eu, à partir de sa deuxième apparition ; faux si tous le cachent. */
  const framed = (s, been, a, b) => {
    const [bay] = s.bays;
    const list = been.n ? VIEWS : DEBUTS;
    const from = been.n ? been.n + 3 * s.subject : visits.size; // (chaque instrument commence ailleurs dans la liste : deux voisins ne se ressemblent pas)
    // Après un plan entier, un plan serré, et l'inverse : la coupe change franchement d'échelle.
    const turned = list.map((_, i) => list[(from + i) % list.length]);
    const before = shots.at(-1);
    const tight = (v) => Boolean(v.close || v.macro);
    // (À l'approche du sommet, on ne recule plus.)
    const wanted = arc(a) > 0.72 ? true : !Boolean(before?.close || before?.macro);
    const order = been.n && before ? [...turned].sort((a, b) => (tight(a) === wanted ? 0 : 1) - (tight(b) === wanted ? 0 : 1)) : turned;
    for (let i = 0; i < list.length; i++) {
      const view = order[i];
      const zone = view.macro ? hotZone(ensemble, bay, a, b) : view.close ? playedZone(ensemble, bay, a, b) : null;
      if ((view.close || view.macro) && !zone) continue;
      // (D'en haut, le rail à billes d'une harpe barre ses cordes : la plongée est pour ce qui se frappe par le dessus.)
      if (view.plunge && !PLUNGES.has(instruments[bay.instrument]?.kind)) continue;
      const above = TOPS.has(instruments[bay.instrument]?.kind);
      const slopes = above ? ABOVE : (view.slopes ?? SLOPES);
      const seen = clearView(tower, s.bays, -been.side, zone, slopes, view.turn);
      if (seen.hidden > 0.12) continue;
      Object.assign(s, seen, { close: zone, turn: view.turn, macro: Boolean(view.macro) });
      return true;
    }
    return false;
  };
  const portrait = (ks, extra = {}) => ({ type: 'bay', subject: ks[0], subjects: ks, bays: ks.map((k) => bayOf.get(k)), bay: bayOf.get(ks[0]), ...extra });

  let wideShown = 0;
  const parties = new Map(); // compagnies déjà montrées
  /** Plan large sur [a, b) : ceux qui jouent, voisins, dans un même cadre ; la machine entière si personne ne s'y prête. */
  const largeAt = (a, b) => {
    if (arc(a) < 0.35 && wideShown === 0) return { type: WIDES[turn.wide++ % WIDES.length], n: wideShown++ };
    const playing = [...bayOf.keys()].map((k) => [ear(k, a, b), k]).filter(([e, k]) => e > 0 && plays(k, a, a + 2)).sort((p, q) => q[0] - p[0]);
    const most = arc(a) < 0.6 ? 4 : 3;
    let best = null;
    for (const [e, lead] of playing.slice(0, 3)) {
      const group = [lead];
      for (const near of [2.1, 2.6]) {
        const own = bayFrame([bayOf.get(lead)], 16 / 9).dist;
        const near2 = playing.map(([, k]) => k).filter((k) => !group.includes(k)).sort((p, q) => apart(bayOf.get(p), bayOf.get(lead)) - apart(bayOf.get(q), bayOf.get(lead)));
        for (const k of near2) if (group.length < most && bayFrame(group.concat(k).map((i) => bayOf.get(i)), 16 / 9).dist < near * own) group.push(k);
        if (group.length > 1) break;
      }
      if (group.length < 2) continue;
      const key = [...group].sort((p, q) => p - q).join();
      const score = (e / playing[0][0]) * (0.7 + 0.15 * group.length) * 0.45 ** (parties.get(key) ?? 0) * (shots.at(-1)?.subject === lead ? 0.6 : 1);
      if (!best || score > best.score) best = { score, group, key };
    }
    if (!best) return { type: WIDES[turn.wide++ % WIDES.length] };
    parties.set(best.key, (parties.get(best.key) ?? 0) + 1);
    const view = COMPANY[turn.wide++ % COMPANY.length];
    return portrait(best.group, { company: true, turn: view.turn, slopes: view.slopes });
  };
  /** La fin a la forme de la musique : un ou deux qui finissent, on part du dernier ; elle s'éteint, on va vers la roue ; elle éclate, on recule. */
  const ending = () => {
    const close = [...bayOf.keys()].map((k) => [ear(k, last - 3, last + 1), k]).filter(([e]) => e > 0).sort((p, q) => q[0] - p[0]);
    if (!close.length) return { type: 'finale', side: 1 };
    const all = (a, b) => [...bayOf.keys()].reduce((e, k) => e + ear(k, a, b), 0) / (b - a);
    if (close.filter(([e]) => e > close[0][0] * 0.12).length <= 2) {
      const bay = bayOf.get(close[0][1]);
      const { slope, side, hidden } = clearView(tower, [bay], rosace.side);
      if (hidden < 0.2) return { type: 'finale', side: 1, style: 'last', last: { bay, slope, side } };
    }
    return { type: 'finale', side: 1, style: all(last - 3, last + 1) < 0.7 * all(last - 16, last - 3) ? 'toward' : 'away' };
  };
  // Ouverture : toute la machine, jusqu'à la première note.
  let t = start;
  const opening = Math.min(...[...fresh].map((k) => first[k]), end) - LEAD;
  push({ type: 'wide' }, t, (t = clamp(opening, start + 3, end - 5)));

  while (t < end - 0.01) {
    const event = eventAfter(t);
    const close = (want, least = LEAST) => {
      let next = cutAfter(t, want * pace(t));
      if (event < next + LEAST) next = Math.max(t + least, event);
      return next > last - 1 ? (t < last - LEAST || rosace ? Math.max(last, t + 0.1) : end) : next;
    };
    for (const k of fresh) if (first[k] < t - LATE) fresh.delete(k);
    if (t >= last - 0.01) {
      push(rosace ? ending() : { type: 'wide' }, t, end);
      break;
    }
    const newcomers = [...fresh].filter((k) => first[k] <= t + LEAD + 0.6 && plays(k, t - 0.3, t + LEAD + 2.5)).sort((a, b) => ear(b, t, t + 5) - ear(a, t, t + 5));
    const solo = solos.find((s) => s.start - 0.6 <= t && s.end - 1.5 > t);
    let next;
    if (newcomers.length) {
      // Une entrée ; ceux qui entrent ensemble et voisinent tiennent dans le même cadre.
      const group = [newcomers[0]];
      for (const k of newcomers.slice(1)) if (group.length < 3 && Math.abs(first[k] - first[group[0]]) < 1.5 && fits(group.concat(k).map((i) => bayOf.get(i)))) group.push(k);
      // (Plus il en reste à présenter, plus on va vite.)
      // Une entrée d'un coup ou deux se montre, et on repart : le reste du plan filmerait un instrument muet.
      const { onsets } = instruments[group[0]];
      const slim = lowerBound(onsets, t + 6) - lowerBound(onsets, t - 0.3) < 4;
      next = close(slim ? 2.4 : Math.max(2.6, WANT.debut - 0.7 * (newcomers.length - group.length)), 1.6);
      next = hush(group, t, next);
      push(portrait(group, { debut: true }), t, next);
    } else if (solo) {
      // Le soliste d'un bout à l'autre : entier, puis de près, de l'autre côté ; une respiration de temps en temps.
      next = close(WANT.solo);
      if (next > solo.end - LEAST && next < solo.end + 4) next = Math.min(last, Math.max(t + LEAST, solo.end), Math.max(t + LEAST, event));
      const breath = turn.solo % 5 === 4 && solo.end - next > 5;
      const glance = breath && rosace && t - seen > REST * 0.6;
      push(breath ? (glance ? { type: 'rose' } : largeAt(t, next)) : portrait([solo.k], { solo: true, close: turn.solo % 2 === 1 }), t, next);
      if (glance) [turn.rose, seen] = [turn.rose + 1, next];
      turn.solo++;
    } else {
      let kind = ROUND[turn.round++ % ROUND.length];
      if (kind === 'circuit') kind = CIRCUITS[turn.circuit++ % CIRCUITS.length];
      if (rosace && t - seen > REST) kind = ROSES[turn.rose % ROSES.length];
      let shot = null;
      if (kind !== 'bay') {
        next = close(WANT[kind]);
        // (Trop court pour raconter un circuit : mieux vaut un instrument.)
        shot = next - t < (ROSES.includes(kind) || kind === 'wide' ? 3.4 : 4.5) ? null : kind === 'wide' ? largeAt(t, next) : kind === 'ride' || kind === 'duo' ? ((kind === 'duo' || !shots.some((s) => s.type === 'duo')) && duoShot(tower, t, next, rode, ear)) || rideShot(tower, t, next, rode, ear) : { type: kind };
      }
      if (shot && CIRCUITS.includes(shot.type) && fullness({ tower, instruments, rosace }, { side: shots.length % 2 ? 1 : -1, ...shot, start: t, end: next }) < FULL) shot = null;
      if (!shot) {
        next = close(WANT.bay);
        const k = listenTo(t, next);
        shot = k < 0 ? largeAt(t, next) : portrait([k], { close: shots.at(-1)?.type === 'bay' && !shots.at(-1).close });
      }
      if (shot.type === 'bay') next = hush(shot.subjects, t, next);
      if (ROSES.includes(shot.type)) [turn.rose, seen] = [turn.rose + 1, next];
      push(shot, t, next);
    }
    t = next;
  }
  for (const kind of ROSES) shots.filter((s) => s.type === kind).forEach((s, i) => (s.take = i));
  const at = rosace ? apexOf(ensemble) : null;
  const pick = (a, b, not) => {
    // (À l'oreille, mais aussi à l'œil : juste après le sommet, deux cordes qui sonnent fort laissaient retomber l'image.)
    const busy = (i) => {
      const { row, shots: own } = instruments[i].model;
      const struck = (row?.shots ?? own ?? []).filter((q) => q.time >= a && q.time < b);
      const wide = new Set(struck.map((q) => q.station)).size;
      return ear(i, a, b) * Math.sqrt(wide * struck.length) * (wide < 4 ? 0.1 : 1);
    };
    const k = [...bayOf.keys()].filter((i) => !not.includes(i) && plays(i, a, a + 1)).sort((x, y) => busy(y) - busy(x))[0];
    if (k === undefined) return null;
    push(portrait([k], { close: true }), a, b);
    return shots.pop();
  };
  insertApex(shots, at, { type: 'finale', side: 1 }, apexCuts(ensemble, at), instruments, pick);
  // Le grand événement du lieu : toute la machine, vue d'en bas, le temps qu'il passe ; puis le plan prévu reprend.
  const { frights, beats: accents } = planStir(ensemble, at === null ? [] : [at]);
  const event = planEvent({ shots, start: instruments[0] ? Math.min(...instruments.map((i) => i.onsets[0] ?? Infinity)) : 0, last: Math.max(...instruments.map((i) => i.onsets.at(-1) ?? 0)), apex: at, frights, beats: accents, entrances: instruments.map((i) => ({ time: i.onsets[0], first: true })) });
  if (event) {
    const own = shots[event.index];
    if (own.end - event.end < 2.5) event.end = own.end;
    const wide = { type: 'low', below: true, side: event.side, start: event.start, end: event.end, cut: true };
    shots.splice(event.index, 1, wide, ...(event.end < own.end ? [{ ...own, start: event.end, cut: true }] : []));
  }
  const plan = { shots, solos, options: {}, tower, instruments, rosace, event };
  plan.poseAt = (time, aspect) => towerPose(plan, time, aspect);
  return plan;
}

/** Ce que l'oreille distingue de chaque instrument sur [a, b) (voir listen.js). */
export function earOf(ensemble) {
  const { heard } = listen(ensemble);
  const times = heard.map((l) => l.map((n) => n.time));
  return (k, a, b) => {
    let sum = 0;
    for (let i = lowerBound(times[k], a); i < times[k].length && times[k][i] < b; i++) sum += heard[k][i].heard ** 2;
    return sum;
  };
}

/** Où tombent les billes sur l'instrument pendant le plan : le milieu de ce qui joue. */
function playedZone({ instruments }, bay, a, b) {
  const ins = instruments[bay.instrument];
  const shots = (ins.model.row?.shots ?? ins.model.shots ?? []).filter((q) => q.time >= a && q.time < b && q.station?.hit);
  if (!shots.length) return null;
  const tall = Boolean(ins.model.archets); // (le consort : la bille frappe en bas, l'archet frotte en haut, il faut les deux)
  const f = frameOf(ins);
  const at = shots.map((q) => f.toWorld(q.station.hit));
  const mid = (k) => (Math.min(...at.map((p) => p[k])) + Math.max(...at.map((p) => p[k]))) / 2;
  const half = Math.max(...at.map((p) => Math.abs(p[0] - mid(0)))) + 0.5;
  // Trop étendu pour un plan serré : la caméra suit les notes.
  return { x: mid(0), y: mid(1), half: Math.min(half, 1.6), tall, path: half > 1.6 ? shots.map((q, i) => [q.time, at[i][0]]) : null };
}

/** Très gros plan : la fenêtre où tombent le plus de billes, si elle porte l'essentiel des notes ; sinon null. */
function hotZone({ instruments }, bay, a, b) {
  const ins = instruments[bay.instrument];
  if (ins.model.archets || ins.kind === 'drums') return null;
  const f = frameOf(ins);
  const at = (ins.model.row?.shots ?? ins.model.shots ?? []).filter((q) => q.time >= a && q.time < b && q.station?.hit).map((q) => f.toWorld(q.station.hit));
  let best = [];
  for (const p of at) {
    const inside = at.filter((q) => q[0] >= p[0] && q[0] <= p[0] + 2 * (MACRO.half - 0.3));
    if (inside.length > best.length) best = inside;
  }
  if (best.length < 3 || best.length < MACRO.share * at.length) return null;
  const mid = (k) => (Math.min(...best.map((p) => p[k])) + Math.max(...best.map((p) => p[k]))) / 2;
  return { x: mid(0), y: mid(1), half: Math.min(MACRO.half, Math.max(...best.map((p) => Math.abs(p[0] - mid(0)))) + 0.5), tall: false, path: null };
}

/** Le même cadre à l'instant t : il glisse avec les notes, lissées sur quelques secondes. */
function zoneAt(close, t) {
  if (!close?.path) return close;
  let [sum, x] = [0.02, 0.02 * close.x];
  for (const [time, at] of close.path) {
    const d = (time - t) / 2.6;
    if (Math.abs(d) >= 1) continue;
    const w = (1 - d * d) ** 2;
    sum += w;
    x += w * at;
  }
  return { ...close, x: x / sum };
}

/** Des étages voisins qui tiennent ensemble dans un cadre sans y devenir trop petits. */
const fits = (bays) => bayFrame(bays, 16 / 9).dist < 1.75 * Math.min(...bays.map((b) => bayFrame([b], 16 / 9).dist));

// Hauteurs de caméra possibles pour un étage (pente de la visée) : un peu au-dessus, à niveau, d'en dessous.
const SLOPES = [0.13, 0, -0.13, -0.26];
// Un clavier, des lames : la bille tombe sur le dessus, il faut le voir.
const ABOVE = [0.42, 0.3, 0.2, 0.13, 0, -0.13];
const TOPS = new Set(['keys', 'marimba']);
const PLUNGES = new Set(['winds', 'keys', 'marimba', 'drums']);

/** Cadre d'un étage (ou de plusieurs voisins) : la visée et le recul qui le font tenir dans l'image ; `close` : de plus près. */
function bayFrame(bays, aspect, close = null, macro = false) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const bay of bays) {
    const d = bay.deck;
    // (Le plancher d'un étage part du mur ; l'instrument, lui, est tout devant.)
    const [z0, z1] = bay.boxes ? [Math.min(...bay.boxes.map((b) => b[0])), Math.max(...bay.boxes.map((b) => b[1]))] : [d.z0, d.z1];
    // (La batterie : ses fûts, tout devant, pas le grand huit qui la surplombe.)
    const h = d.kit ? Math.min(bay.height, 2.7) : Math.max(2.4, bay.height - 0.3);
    const inset = d.kit ? 0.7 : 0;
    [d.x0 + inset, bay.y, d.kit ? Math.max(z0, z1 - 2.6) : z0].forEach((v, k) => (lo[k] = Math.min(lo[k], v)));
    [d.x1 - inset, bay.y + h, z1].forEach((v, k) => (hi[k] = Math.max(hi[k], v)));
  }
  const h = hi[1] - lo[1];
  const deep = (hi[2] - lo[2]) / 2;
  const target = [(lo[0] + hi[0]) / 2, lo[1] + h * 0.47, (lo[2] + hi[2]) / 2];
  const dist = (Math.max((hi[0] - lo[0]) / 2 / aspect, h / 2) / tan(LENS.bay)) * 1.08;
  // (Un instrument étroit et haut, une seule corde de basse : on s'en approche, sans quoi il se perd dans le mur.)
  const narrow = bays.length === 1 && !bays[0].deck.kit && hi[0] - lo[0] < 0.6 * h * aspect ? 0.8 : 1;
  if (!close) return { target, dist: dist * narrow + deep };
  // (Assez de recul pour voir d'où vient la bille, et toutes les notes jouées.)
  if (macro) {
    const far = Math.max(close.half / aspect, 0.62) / tan(MACRO.fov) * 1.12;
    return { target: [close.x, lerp(target[1], close.y, 0.8), target[2]], dist: far + deep };
  }
  const near = clamp(close.half / aspect / tan(LENS.bay), dist * (close.tall ? 0.84 : 0.55), dist * 0.9);
  const k = 1 - near / dist;
  return { target: [lerp(target[0], close.x, Math.min(1, k * 2.6)), lerp(target[1], close.y, close.tall ? 0 : Math.min(1, k * 1.6)), target[2]], dist: near + deep };
}

function bayEye({ target, dist }, side, slope, u, turn = VIEWS[0].turn) {
  const a = side * lerp(turn[0], turn[1], u);
  return [target[0] + Math.sin(a) * dist, Math.max(0.7, target[1] + dist * slope), target[2] + Math.cos(a) * dist];
}

/** Écart entre deux étages, de centre à centre (m). */
const apart = (p, q) => Math.hypot((p.x0 + p.x1 - q.x0 - q.x1) / 2, p.y + p.height / 2 - q.y - q.height / 2);

/** Le côté et la hauteur d'où les voisins, qui avancent parfois au-dessus d'un étage, le cachent le moins. */
export function clearView(tower, bays, side, close = null, slopes = SLOPES, turn = VIEWS[0].turn) {
  const frame = bayFrame(bays, 16 / 9, close);
  let best = null;
  for (const [i, slope] of slopes.entries())
    for (const way of [side, -side]) {
      const eyes = [0, 1].map((u) => bayEye(frame, way, slope, u, turn));
      const hidden = bays.reduce((sum, bay) => sum + eyes.reduce((q, eye) => q + hiddenPart(tower, bay, eye, close) + 0.8 * barred(tower, bay, eye, close), 0) / 2, 0) / bays.length;
      const cost = hidden + i * 0.05 + (way === side ? 0 : 0.02);
      if (!best || cost < best.cost) best = { cost, hidden, side: way, slope };
    }
  return { side: best.side, slope: best.slope, hidden: best.hidden };
}

/** Part de la zone de frappe (du contact à la course de la bille au-dessus) que barre la poutre à billes de l'instrument lui-même. */
function barred(tower, bay, eye, close) {
  const row = tower.lanes?.find((l) => l.instrument === bay.instrument)?.row;
  if (!row?.ramps?.length || !frames.has(bay)) return 0;
  const { toWorld } = frames.get(bay);
  const beams = row.ramps.map(([y, z]) => toWorld([0, y, z]));
  const hits = row.stations.filter((s) => s.shots.length).map((s) => toWorld(s.hit)).filter((p) => !close || Math.abs(p[0] - close.x) <= close.half);
  let count = 0;
  for (const p of hits)
    for (const up of [0, 0.25, 0.5])
      for (const [, y, z] of beams) {
        const u = (z - p[2]) / (eye[2] - p[2]);
        if (u <= 0 || u >= 1) continue;
        if (Math.abs(lerp(p[1] + up, eye[1], u) - y) < 0.11) {
          count++;
          break;
        }
      }
  return hits.length ? count / (3 * hits.length) : 0;
}

/** Part d'un étage cachée par ses voisins, vue de `eye` (0 : tout se voit). */
function hiddenPart(tower, bay, eye, close = null) {
  const solids = tower.bays.filter((b) => b !== bay && b.boxes).flatMap((b) => b.boxes.map(([z0, z1, top]) => [[b.x0, b.y, z0], [b.x1, top, z1]]));
  let { x0, x1, z0, z1 } = bay.deck;
  if (close) [x0, x1] = [Math.max(x0, close.x - close.half), Math.min(x1, close.x + close.half)];
  const front = (y) => (bay.boxes ? Math.max(...bay.boxes.filter((b) => b[2] >= y).map((b) => b[1])) : (z0 + z1) / 2);
  const [n, m] = [6, 5];
  let count = 0;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m; j++) {
      const y = bay.y + bay.height * lerp(0.1, 0.85, j / (m - 1));
      const q = [lerp(x0, x1, (i + 0.5) / n), y, front(y)];
      if (solids.some(([lo, hi]) => crosses(eye, q, lo, hi))) count++;
    }
  return count / (n * m);
}

/** Vrai si le segment [a, b] traverse la boîte [lo, hi]. */
function crosses(a, b, lo, hi) {
  let [s0, s1] = [0, 1];
  for (let k = 0; k < 3; k++) {
    const d = b[k] - a[k];
    if (Math.abs(d) < 1e-9) {
      if (a[k] < lo[k] || a[k] > hi[k]) return false;
      continue;
    }
    const [p0, p1] = [(lo[k] - a[k]) / d, (hi[k] - a[k]) / d];
    s0 = Math.max(s0, Math.min(p0, p1));
    s1 = Math.min(s1, Math.max(p0, p1));
  }
  return s0 < s1;
}

/** Une bille qu'on entendra jouer un peu avant la fin du plan : elle descend déjà vers son instrument quand il s'ouvre. */
function rideShot(tower, a, b, rode, ear) {
  let best = null;
  for (const lane of tower.lanes) {
    if (lane.kit) continue;
    const top = lane.feed.clock[lane.feed.pieces[0].points.length + lane.feed.pieces[1].points.length - 2];
    for (const q of lane.feeding.slice(lowerBound(lane.feeding, a, (v) => v.time))) {
      if (q.duo) continue;
      if (q.strike > b - 1) break;
      const crest = q.time - lane.feed.span + top;
      if (crest > a + 1.5 || crest < a - lane.feed.span * 0.6) continue;
      const miss = Math.abs(q.strike - b + 2) + (q.strike - q.time) * 0.5 - Math.min(40, a - (rode.get(lane) ?? -60)) * 0.1 - 3 * Math.min(1, ear(lane.instrument, q.strike - 0.02, q.strike + 0.02));
      if (!best || miss < best.miss) best = { miss, lane, ball: q };
    }
  }
  if (!best) return null;
  rode.set(best.lane, b);
  return { type: 'ride', lane: best.lane, ball: best.ball, subject: best.lane.instrument };
}

/** Une bille qui joue deux instruments (voir duo.js) : le plan s'ouvre avant qu'elle quitte le premier
 *  et se ferme après sa note chez le second. (De l'une à l'autre note, il faut 5 à 9 s : trop pour un plan.) */
function duoShot(tower, a, b, rode, ear) {
  let best = null;
  for (const { from, to } of tower.duos ?? [])
    for (const q of to.feeding) {
      if (!q.duo) continue;
      const leaves = q.time - q.duo.path.span;
      if (leaves < a + 0.3 || q.strike > b - 0.45) continue;
      const heard = (l, s) => Math.min(1, ear(l.instrument, s - 0.02, s + 0.02));
      const score = 3 * heard(to, q.strike) + Math.min(40, a - (rode.get(to) ?? -60)) * 0.05 - Math.abs((leaves + q.strike) / 2 - (a + b) / 2) * 0.4;
      if (!best || score > best.score) best = { score, from, to, ball: q };
    }
  if (!best) return null;
  rode.set(best.to, b);
  return { type: 'duo', tower, from: best.from, lane: best.to, ball: best.ball, subject: best.to.instrument, subjects: [best.from.instrument, best.to.instrument] };
}

/** La bille d'un duo : dans le collecteur du premier instrument, le tube, puis la goulotte du second. */
function duoAt({ tower, from, lane, ball }, t, out) {
  const { path, from: one } = ball.duo;
  if (t < ball.time - path.span) one.run.pointAt(returnAt(one, t, from.run), out);
  else if (t < ball.time) path.at(clamp(path.span - (ball.time - t), 0, path.span), out, v);
  else ball.run.pointAt(queueAt(ball, t, lane.run, lane.ballRadius), out);
  return out;
}

const p = [0, 0, 0];
const v = [0, 0, 0];
function ballAt({ lane, ball }, t, out) {
  const { feed } = lane;
  if (t <= ball.time) feed.at(clamp(feed.span - (ball.time - t), 0, feed.span), p, v);
  else ball.run.pointAt(queueAt(ball, t, lane.run, lane.ballRadius), p);
  for (let k = 0; k < 3; k++) out[k] = p[k];
  return out;
}

function frameShot(plan, shot, t, aspect) {
  const { tower } = plan;
  const u = smoothstep(clamp((t - shot.start) / (shot.end - shot.start), 0, 1));
  if (shot.type === 'bay') {
    const frame = bayFrame(shot.bays, aspect, zoneAt(shot.close, t), shot.macro);
    if (shot.near) {
      const near = bayFrame(shot.bays, aspect, zoneAt(shot.near, t));
      const k = PUSH * smoothstep(clamp((t - shot.start) / Math.min(4, shot.end - shot.start), 0, 1));
      frame.dist = lerp(frame.dist, near.dist, k);
      for (let i = 0; i < 3; i++) frame.target[i] = lerp(frame.target[i], near.target[i], k);
    }
    return { position: bayEye(frame, shot.side, shot.slope, u, shot.turn), target: frame.target, aperture: 0.6, fov: shot.macro ? MACRO.fov : LENS.bay };
  }
  if (shot.type === 'ride') {
    // Visée lissée : elle descend avec la bille, qui va et vient dans le cadre.
    const target = [0, 0, 0];
    const q = [0, 0, 0];
    const n = 25;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      const w = (1 - x * x) ** 2;
      ballAt(shot, t + x * 1.1, q);
      for (let k = 0; k < 3; k++) target[k] += q[k] * w;
      sum += w;
    }
    for (let k = 0; k < 3; k++) target[k] /= sum;
    // Arrivée à sa goulotte, la bille n'est plus seule en cause : le cadre s'ouvre sur l'instrument qu'elle va jouer.
    const bay = tower.bays.find((b) => b.instrument === shot.subject);
    const frame = bayFrame([bay], aspect);
    const open = smoothstep(clamp((t - shot.ball.time + 3.4) / 3, 0, 1)) * 0.85;
    for (let k = 0; k < 3; k++) target[k] = lerp(target[k], frame.target[k], open);
    const dist = lerp(4.6, Math.max(5.6, frame.dist), open);
    return { position: [target[0] + shot.side * 1.1, target[1] + 0.7, Math.max(target[2], 0) + dist], target, aperture: 0.4, fov: LENS.ride };
  }
  if (shot.type === 'duo') {
    const target = [0, 0, 0];
    const q = [0, 0, 0];
    let sum = 0;
    for (let i = 0; i < 25; i++) {
      const x = (i / 24) * 2 - 1;
      const w = (1 - x * x) ** 2;
      duoAt(shot, t + x * 1.2, q);
      for (let k = 0; k < 3; k++) target[k] += q[k] * w;
      sum += w;
    }
    for (let k = 0; k < 3; k++) target[k] /= sum;
    const dist = 5.4;
    // (Vue du côté libre : vers le bord de la machine.)
    return { position: [target[0] + shot.from.side * lerp(1.6, 0.8, u), target[1] + 0.5, Math.max(target[2], 0) + dist], target, aperture: 0.5, fov: LENS.duo };
  }
  if (shot.type === 'heart') {
    // Le cœur, presque de face : les notes descendent le long du cylindre et s'allument sur la ligne de lecture.
    const d = tower.drum;
    const a = shot.side * lerp(0.3, 0.1, u);
    const target = [0, d.y + 0.3, d.z];
    const dist = lerp(7.4, 6.5, u);
    const position = [Math.sin(a) * dist, d.y + 1.2, d.z + Math.cos(a) * dist];
    // Net sur la ligne de lecture, pas sur l'axe, un rayon plus loin.
    const line = [0, d.y + d.r * Math.cos(d.read), d.z + d.r * Math.sin(d.read)];
    return { position, target, focus: Math.hypot(...position.map((c, k) => c - line[k])), aperture: 0.2, fov: LENS.heart };
  }
  if (shot.type === 'mint') {
    // La frappe : la ligne de lecture d'abord, puis la caméra descend avec les billes, de l'auge à la cuve et aux godets.
    const d = tower.drum;
    // (Avec le trieur : jusqu'aux palettes et aux arcs qui en partent.)
    const s = tower.sorter;
    const down = s ? d.y - 0.45 - lerp(s.y, s.floor, 0.35) : Math.min(1.5, (d.y - d.r - tower.vat.top) * 0.4);
    const target = [0, d.y - 0.45 - down * u, lerp(d.z, tower.zl, u * 0.5)];
    const a = shot.side * lerp(0.62, 0.42, u);
    const dist = lerp(5.6, 6.2, u);
    const position = [Math.sin(a) * dist, Math.max(0.8, target[1] + lerp(0.5, 0.1, u)), target[2] + Math.cos(a) * dist];
    return { position, target, focus: dist - lerp(d.r, 0, u), aperture: 0.2, fov: LENS.mint };
  }
  if (shot.type === 'leap' || shot.type === 'hops') {
    // Les grands vols : au sommet, la fontaine de billes d'une aile, vue d'un peu dessous ; au pied, les rebonds, à leur hauteur.
    const top = shot.type === 'leap';
    // La voie la plus fournie pendant le plan : au sommet, ses billes arrivent sur nous ; au pied, un travelling le long des enclumes.
    const lane = (shot.lane ??= busiest(tower, top, shot.start, shot.end));
    if (lane && top) {
      // Près de l'entonnoir d'arrivée, face au lanceur : les billes montent au loin et viennent tomber sous l'objectif.
      const arcs = lane.feed.pieces.filter((p) => p.look === 'air').map((p) => [p.points[0], p.points.at(-1), Math.max(...p.points.map((q) => q[1]))]);
      const [a, b, high] = arcs.reduce((m, q) => (Math.abs(q[1][0] - q[0][0]) > Math.abs(m[1][0] - m[0][0]) ? q : m));
      const s = Math.sign(b[0] - a[0]);
      const L = Math.abs(b[0] - a[0]);
      return {
        position: [b[0] + s * lerp(0.9, 0.2, u), b[1] - 0.25, b[2] + lerp(0.42, 0.36, u) * L + 0.8],
        target: [lerp(b[0], a[0], 0.4), lerp(b[1], high, 0.42), lerp(b[2], a[2], 0.4)],
        aperture: 0.25,
        fov: LENS.leap,
      };
    }
    if (lane) {
      const path = lane.back;
      const xs = path.pieces.filter((p) => p.look === 'air' && Math.abs(p.points[0][0] - p.points.at(-1)[0]) > 0.4).flatMap((p) => p.points);
      const [a, b] = [Math.min(...xs.map((p) => p[0])), Math.max(...xs.map((p) => p[0]))];
      const [low, high] = [Math.min(...xs.map((p) => p[1])), Math.max(...xs.map((p) => p[1]))];
      const wide = Math.max(1.5, Math.min(2.3, (b - a) / 2 + 0.4));
      const pan = Math.max(0, (b - a) / 2 + 0.4 - wide) * lane.side;
      const x = (a + b) / 2 + lerp(pan, -pan, u);
      const target = [x, 0.78, 0.1];
      const dist = Math.max(wide / aspect, (high - low) / 2 + 0.6) / tan(LENS[shot.type]);
      const turn = lane.side * lerp(0.55, 0.25, u);
      return { position: [target[0] + Math.sin(turn) * dist, 1.05, target[2] + Math.cos(turn) * dist], target, aperture: 0.3, fov: LENS[shot.type] };
    }
    return frameShot(plan, { ...shot, type: 'three' }, t, aspect);
  }
  if (shot.type === 'beat') {
    // L'échappement, d'un peu dessous : le balancier bat, la roue avance d'un cran à chaque temps.
    const { wheel, balance, options } = tower.crown;
    const target = [(wheel[0] - options.r + balance[0] + options.balance) / 2, wheel[1] - lerp(0.05, 0.35, u), wheel[2]];
    const a = shot.side * lerp(0.42, 0.16, u);
    const dist = lerp(5.2, 6.4, u) * Math.max(1, 1.6 / aspect);
    return { position: [target[0] + Math.sin(a) * dist, target[1] - 0.7, target[2] + Math.cos(a) * dist], target, aperture: 0.25, fov: LENS.beat };
  }
  // (Par-dessus le linteau.)
  if (ROSES.includes(shot.type)) return rosePose(plan.rosace, shot.type, u, aspect, { least: tower.summit + 2.6, take: shot.take });
  const half = tower.half + 0.4;
  const high = Math.max(tower.summit, plan.rosace ? plan.rosace.center[1] + plan.rosace.R : 0) + 0.2;
  if (shot.type === 'finale') {
    // La dernière note, puis la nuit. De près d'abord : la lampe rejoue le morceau, bille après bille. Puis la caméra recule
    // et s'élève, et découvre le sol où il se projette en couleurs.
    const { center: c, R, side } = plan.rosace;
    const dist = (Math.max((half * 0.86) / aspect, high / 2) / tan(LENS.finale)) * 1.02 + 1.4;
    // (Au sommet du morceau, deux plans au lieu d'un recul, et tous deux avancent : la musique monte, le sujet ne s'éloigne pas.)
    const w = shot.part ? Number(shot.part === 'far') : shot.at !== undefined ? smoothstep(clamp((t - shot.at - 1.2) / 4.6, 0, 1)) : smoothstep(clamp((t - plan.rosace.last - 2.4) / 6.2, 0, 1));
    const near = ((R + 0.9) / tan(LENS.finale)) * 1.12 * Math.max(1, 1.2 / aspect) * (shot.part ? lerp(1, 0.86, u) : 1);
    // (Du côté de la roue : de l'autre, le portique du cylindre, qui est devant elle, la barrait.)
    const from = [c[0] + side * near * 0.42, c[1] + 0.4, c[2] + near * 0.92];
    // Une fois tout découvert, elle revient vers la machine, tant que la lumière y est : la fin se joue de près, pas au loin.
    // (Au sommet, elle est bien plus près : la roue touche le haut de l'image, les étages d'en bas y descendent jusqu'au bord.)
    const back = shot.part ? lerp(0.82, 0.74, u) : shot.at !== undefined ? 0.97 : 0.95 - 0.13 * smoothstep(clamp((t - plan.rosace.last - 7.6) / 5, 0, 1));
    const [eye, aim] = [[side * half * 0.62 * back, (shot.part ? 5 : 8.2) * back, dist * back], [c[0] * (shot.part ? 0.42 : 0.3), high * (shot.part ? 0.47 : 0.42), 1]];
    if (plan.rosace.fall && shot.part === undefined && shot.at === undefined) {
      // Les billes tombent : la caméra descend avec elles, de la roue jusqu'au sol où elles roulent vers elle.
      const s = t - plan.rosace.last;
      const near = smoothstep(clamp((s - 8.4) / 4.2, 0, 1));
      const low = smoothstep(clamp((s - 9.4) / 7, 0, 1));
      for (let k = 0; k < 3; k++) eye[k] = lerp(eye[k], [side * half * 0.36, lerp(7.4, 1.7, low), dist * lerp(0.8, 0.7, low)][k], near);
      for (let k = 0; k < 3; k++) aim[k] = lerp(aim[k], [c[0] * lerp(0.35, 0.1, low), high * lerp(0.47, 0.27, low), 1][k], near);
    }
    if (shot.style === 'last') {
      // Le dernier à jouer garde l'image jusqu'à sa note ; puis la caméra le quitte et découvre la roue qui l'a écrit.
      const frame = bayFrame([shot.last.bay], aspect);
      const start = bayEye(frame, shot.last.side, shot.last.slope, 0.5);
      return { position: start.map((v, k) => lerp(v, eye[k], w)), target: frame.target.map((v, k) => lerp(v, aim[k], w)), aperture: lerp(0.4, 0.1, w), fov: LENS.finale, rose: true };
    }
    if (shot.style === 'toward') {
      // La musique s'éteint : on va vers la roue, seule lampe encore allumée.
      const x = 1 - 0.9 * w * (plan.rosace.fall ? 1 - smoothstep(clamp((t - plan.rosace.last - 7.4) / 2.6, 0, 1)) : 1);
      return { position: from.map((v, k) => lerp(v, eye[k], x)), target: c.map((v, k) => lerp(v - (k === 1 ? R * 0.1 : 0), aim[k], x)), aperture: 0.1, fov: LENS.finale, rose: true };
    }
    return { position: from.map((v, k) => lerp(v, eye[k], w)), target: c.map((v, k) => lerp(v - (k === 1 ? R * 0.1 : 0), aim[k], w)), aperture: 0.1, fov: LENS.finale, rose: true };
  }
  const fit = Math.max(half / aspect, high / 2) / tan(LENS.wide) + 5;
  if (shot.type === 'oblique') {
    // De biais, à hauteur d'homme et tout près : la machine déborde du cadre. C'est le plan d'un cadreur sur place, pas celui
    // d'un catalogue. Diaphragme fermé : à cette distance un flou marqué ferait de la machine une maquette de table.
    const a = shot.side * lerp(0.56, 0.44, u);
    const dist = fit * lerp(0.68, 0.64, u);
    return { position: [Math.sin(a) * dist, 1.9, Math.cos(a) * dist], target: [shot.side, high * 0.413, 0], focus: dist, aperture: 0.14, fov: LENS.wide };
  }
  if (shot.type === 'three' || shot.type === 'low') {
    const low = shot.type === 'low';
    const a = shot.side * lerp(low ? 0.5 : 0.62, low ? 0.34 : 0.42, u);
    const dist = fit * (low ? 0.62 : 0.8);
    const target = [shot.side * half * (low ? 0.15 : 0.1), high * (low ? 0.52 : 0.46), 0];
    return { position: [Math.sin(a) * dist, low ? 1.5 : high * 0.62, Math.cos(a) * dist], target, aperture: 0.14, fov: LENS.wide };
  }
  // D'ensemble : de trois quarts, en glissant vers la face, et la machine entière. Vue pile de face, elle s'aplatit :
  // de biais, les étages se décalent, l'ombre file derrière elle. Le recul est celui qui loge le coin le plus proche.
  const a = shot.side * lerp(0.4, 0.2, u);
  const across = (half * Math.cos(a)) / (tan(LENS.wide) * aspect) + half * Math.sin(Math.abs(a));
  const dist = Math.max(across, high / 2 / tan(LENS.wide)) + 2.4;
  // (À hauteur d'homme et reculé : le sol entre la machine et la caméra donne l'échelle.)
  return { position: [Math.sin(a) * dist, high * 0.36, Math.cos(a) * dist], target: [0, high * 0.45, 0], aperture: 0.14, fov: LENS.wide };
}

/** La voie qui jette le plus de billes en l'air sur [a, b) : au sommet à l'aller, au socle au retour. */
function busiest(tower, top, a, b) {
  let best = null;
  for (const l of tower.lanes) {
    const path = top ? l.feed : l.back;
    if (l.kit || !path.pieces.some((p) => p.look === 'air' && Math.abs(p.points[0][0] - p.points.at(-1)[0]) > 0.4)) continue;
    const list = top ? l.feeding : l.returning;
    // (À l'aller, `time` est l'arrivée ; au retour, le départ : les rebonds sont vers la fin du trajet.)
    const [from, to] = top ? [a + path.span * 0.4, b + path.span * 0.4] : [a - path.span * 0.75, b - path.span * 0.75];
    const n = lowerBound(list, to, (q) => q.time) - lowerBound(list, from, (q) => q.time);
    if (!best || n > best.n) best = { n, l };
  }
  return best?.l ?? null;
}

/** Part de l'image occupée par la machine ou la rosace, au pire moment du plan (une grille de rayons). */
function fullness(plan, shot) {
  const { tower, rosace } = plan;
  const solids = tower.bays.map((b) => [[b.x0, b.y, b.deck.z0], [b.x1, b.y + b.height, b.deck.z1]]);
  const { drum } = tower;
  solids.push([[-drum.half, drum.y - drum.r, drum.z - drum.r], [drum.half, drum.y + drum.r, drum.z + drum.r]]);
  if (rosace) solids.push([rosace.center.map((c, k) => c - (k === 2 ? 0.1 : rosace.R * 0.88)), rosace.center.map((c, k) => c + (k === 2 ? 0.1 : rosace.R * 0.88))]);
  let least = 1;
  for (const u of [0.1, 0.5, 0.9]) {
    const { position: eye, target, fov } = frameShot(plan, shot, lerp(shot.start, shot.end, u), 16 / 9);
    const f = target.map((c, k) => c - eye[k]);
    const len = Math.hypot(...f) || 1;
    for (let k = 0; k < 3; k++) f[k] /= len;
    const flat = Math.hypot(f[0], f[2]) || 1;
    const right = [-f[2] / flat, 0, f[0] / flat];
    const up = [-right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1]];
    const h = tan(fov);
    let n = 0;
    for (let i = 0; i < 9; i++)
      for (let j = 0; j < 5; j++) {
        const [x, y] = [((i + 0.5) / 4.5 - 1) * h * (16 / 9), ((j + 0.5) / 2.5 - 1) * h];
        const far = eye.map((e, k) => e + 40 * (f[k] + right[k] * x + up[k] * y));
        if (solids.some(([lo, hi]) => crosses(eye, far, lo, hi))) n++;
      }
    least = Math.min(least, n / 45);
  }
  return least;
}

function towerPose(plan, t, aspect) {
  const { shots } = plan;
  const shot = shots.find((s) => t < s.end) ?? shots[shots.length - 1];
  const pose = frameShot(plan, shot, t, aspect);
  const focus = pose.focus ?? Math.hypot(...pose.position.map((c, k) => c - pose.target[k]));
  return { ...pose, focus, below: Boolean(shot.below), featured: shot.subjects ?? (shot.subject >= 0 ? [shot.subject] : []) };
}
