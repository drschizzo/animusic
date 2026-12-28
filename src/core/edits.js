// Retouches de l'utilisateur (mode éditeur) : module pur. Un document de données simples, posé
// par-dessus ce que l'arrangeur déciderait seul, et gardé avec le morceau :
//
//   stage     { seats: { clé: [x, z, lacet, hauteur, demi-largeur, demi-profondeur] }, halls: [[x, z], [x, z]], radius }
//             places des instruments de l'orchestre et des deux salles des machines ;
//   tower     { heart: [clé], left: [[clé]], right: [[clé]] } : étages de la machine unique
//             (colonnes du centre vers le bord, chacune de bas en haut) ;
//   vias      { 'clé/feed' | 'clé/back': [[x, z]] } points de passage d'une ligne du réseau, de la
//             salle des machines vers l'instrument ;
//   figures   { 'clé/feed': style } obstacle des voies aériennes de cette ligne (skyway.js) ;
//   launchers { clé: mécanisme } lanceurs d'un instrument perché (passes.js) ;
//   lanes     { clé: { high, run, via: [[x, y]] } } voie d'un instrument de la machine unique :
//             flèche du grand saut, obstacle de la descente, points de passage dans son puits.
//
// La clé d'un instrument est faite de ses pistes : elle ne change ni quand on le déplace, ni quand
// on lui donne un autre timbre.

import { overlaps } from './stagePlans.js';

export const LAUNCHERS = { sheaf: 'Gerbes', bridge: 'Passerelle', revolver: 'Barillets', ramp: 'Tremplin', relay: 'Relais en vol' };
export const FIGURES = { waves: 'Montagnes russes', drop: 'Puits', lacets: 'Lacets', ricochet: 'Ricochets', leap: 'Saut aux anneaux', stairs: 'Escalier de plots', loops: 'Looping', flat: 'Aucun, au sol' };
export const DESCENTS = { lacets: 'Lacets', ricochets: 'Ricochets', chutes: 'Chutes libres', toboggan: 'Toboggans' };

/** Hauteurs d'estrade (m), et portée du plateau autour du centre. */
export const RISER_MIN = 0.3;
export const RISER_MAX = 5;
export const REACH = 32;
/** Jour minimal (m) entre deux estrades, une fois posées à la main. */
export const GAP = 0.3;

export const emptyEdits = () => ({ stage: null, tower: null, vias: {}, figures: {}, launchers: {}, lanes: {} });

export const isEmpty = (e) => !e || (!e.stage && !e.tower && ['vias', 'figures', 'launchers', 'lanes'].every((k) => !Object.keys(e[k] ?? {}).length));

/** Clé d'un instrument, d'après sa famille et ses pistes. */
export const keyOf = (kind, tracks) => (kind === 'drums' || kind === 'balls' ? kind : [...tracks].sort((a, b) => a - b).join('+'));

const tracksIn = (key) => new Set(String(key).split('+'));

/**
 * Qui hérite de quoi : à chaque instrument présent, l'entrée de la table `kept` (clés d'avant) qui lui revient, la sienne
 * ou celle de l'instrument avec qui il a le plus de pistes en commun (deux parties réunies ou séparées depuis). Une entrée
 * ne va qu'à un seul. @returns Map clé présente → clé d'avant
 */
export function heirs(kept, present) {
  const out = new Map(present.filter((k) => kept.includes(k)).map((k) => [k, k]));
  const pairs = [];
  for (const k of present) if (!out.has(k)) for (const q of kept) if (!present.includes(q)) {
    const mine = tracksIn(k);
    const n = [...tracksIn(q)].filter((t) => mine.has(t)).length;
    if (n) pairs.push({ k, q, n });
  }
  const taken = new Set();
  for (const { k, q } of pairs.sort((a, b) => b.n - a.n)) if (!out.has(k) && !taken.has(q)) out.set(k, q), taken.add(q);
  return out;
}

/** Places actuelles d'un ensemble en orchestre : le point de départ des retouches. */
export function captureStage(ensemble) {
  const seats = {};
  for (const i of ensemble.instruments) if (i.footprint) seats[i.key] = [i.footprint.center[0], i.footprint.center[1], i.footprint.yaw, i.riser, i.footprint.halfW, i.footprint.halfD];
  const { rosace } = ensemble;
  return { seats, halls: (ensemble.halls ?? []).map((h) => [...h.center]), radius: ensemble.stageRadius, ...(rosace && { rose: [rosace.aside, rosace.R, rosace.center[1]] }) };
}

/** Étages actuels d'une machine unique. */
export function captureTower(ensemble) {
  const key = (b) => ensemble.instruments[b.instrument].key;
  const rows = (c) => [...c.bays].sort((a, b) => a.level - b.level).map(key);
  const { columns } = ensemble.tower;
  const side = (s) => columns.filter((c) => c.side === s && c.ring >= 0).sort((a, b) => a.ring - b.ring).map(rows);
  return { heart: columns.filter((c) => c.ring < 0).flatMap(rows), left: side(-1), right: side(1) };
}

/** Emprises au sol d'un ensemble, aux places `stage` : [{ key, center, yaw, halfW, halfD }]. */
export function footprintsAt(ensemble, stage) {
  const list = ensemble.instruments
    .filter((i) => i.footprint)
    .map((i) => {
      const s = stage?.seats[i.key];
      const f = i.footprint;
      return { key: i.key, center: s ? [s[0], s[1]] : [...f.center], yaw: s ? s[2] : f.yaw, halfW: f.halfW, halfD: f.halfD };
    });
  const halls = (ensemble.halls ?? []).map((h, k) => ({ key: `hall${k}`, hall: k, center: stage?.halls?.[k] ? [...stage.halls[k]] : [...h.center], yaw: h.yaw, halfW: h.halfW, halfD: h.halfD }));
  return [...list, ...halls];
}

/** Clés des emprises que touche `rect`, parmi `others`. */
export const clashes = (rect, others, gap = GAP * 0.5) => others.filter((q) => q.key !== rect.key && overlaps(rect, q, gap)).map((q) => q.key);

/**
 * Place libre la plus proche de (x, z) pour une emprise, en tournant autour ; null si le plateau est plein.
 * @param yawAt(x, z) lacet à chaque place (par défaut : celui de l'emprise)
 */
export function freeSpot(rect, others, { gap = GAP, reach = REACH, yawAt = () => rect.yaw } = {}) {
  const [x0, z0] = rect.center;
  for (let r = 0; r < 2 * reach; r += 0.4) {
    const n = r ? Math.ceil((2 * Math.PI * r) / 0.6) : 1;
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      const [x, z] = [x0 + r * Math.sin(a), z0 + r * Math.cos(a)];
      if (Math.hypot(x, z) + Math.hypot(rect.halfW, rect.halfD) > reach) continue;
      const at = { ...rect, center: [x, z], yaw: yawAt(x, z) };
      if (!clashes(at, others, gap).length) return at;
    }
  }
  return null;
}

/**
 * Aimante une place : lacet par crans de 15°, bords alignés sur ceux d'un voisin tourné pareil.
 * @returns { center, yaw, guides: [[[x, z], [x, z]]] } les alignements trouvés, à dessiner
 */
export function snap(rect, others, { reach = 0.35 } = {}) {
  const step = Math.PI / 12;
  const near = Math.round(rect.yaw / step) * step;
  const yaw = Math.abs(near - rect.yaw) < 0.06 ? near : rect.yaw;
  let [x, z] = rect.center;
  const guides = [];
  const [ux, uz] = [[Math.cos(yaw), -Math.sin(yaw)], [Math.sin(yaw), Math.cos(yaw)]];
  const along = (p, u) => p[0] * u[0] + p[1] * u[1];
  // Un axe à la fois : le long de la rangée (milieux, bords), puis en profondeur (milieux, fronts).
  for (const [u, half] of [[ux, 'halfW'], [uz, 'halfD']]) {
    let best = null;
    for (const q of others) {
      if (q.key === rect.key || Math.abs(Math.sin(q.yaw - yaw)) > 0.02 || Math.hypot(q.center[0] - x, q.center[1] - z) > 14) continue;
      const d = along(q.center, u) - along([x, z], u);
      for (const [mine, theirs] of [[0, 0], [1, 1], [-1, -1]]) {
        const e = d + theirs * q[half] - mine * rect[half];
        if (Math.abs(e) < reach && (!best || Math.abs(e) < Math.abs(best.e))) best = { e, q, side: mine * rect[half] };
      }
    }
    if (!best) continue;
    x += u[0] * best.e;
    z += u[1] * best.e;
    const line = along([x, z], u) + best.side;
    const v = u === ux ? uz : ux;
    const ends = [along([x, z], v), along(best.q.center, v)].sort((a, b) => a - b);
    guides.push([ends[0] - 2, ends[1] + 2].map((w) => [u[0] * line + v[0] * w, u[1] * line + v[1] * w]));
  }
  return { center: [x, z], yaw, guides };
}

/** Déplace un instrument de la machine unique vers la place d'un autre, qui prend la sienne. */
export function swapBays(tower, a, b) {
  const swap = (k) => (k === a ? b : k === b ? a : k);
  return { heart: tower.heart.map(swap), left: tower.left.map((c) => c.map(swap)), right: tower.right.map((c) => c.map(swap)) };
}

/** Retire un instrument de sa place et le glisse au-dessus (ou au-dessous) d'un autre. */
export function moveBay(tower, key, target, above = true) {
  const place = (list) => list.filter((k) => k !== key).flatMap((k) => (k === target ? (above ? [k, key] : [key, k]) : [k]));
  const sides = (cols) => cols.map(place).filter((c) => c.length);
  return { heart: place(tower.heart), left: sides(tower.left), right: sides(tower.right) };
}

/** Ouvre une colonne au bord de la machine pour cet instrument (`side` : −1 à gauche, 1 à droite). */
export function openColumn(tower, key, side) {
  const without = moveBay(tower, key, null);
  return side < 0 ? { ...without, left: [...without.left, [key]] } : { ...without, right: [...without.right, [key]] };
}

/** Le document sans ce qui concerne un instrument. */
export function forget(edits, key) {
  const drop = (table) => Object.fromEntries(Object.entries(table ?? {}).filter(([k]) => k !== key && k.split('/')[0] !== key));
  const out = { ...edits, vias: drop(edits.vias), figures: drop(edits.figures), launchers: drop(edits.launchers), lanes: drop(edits.lanes) };
  if (edits.stage) out.stage = { ...edits.stage, seats: drop(edits.stage.seats) };
  if (edits.tower) out.tower = moveBay(edits.tower, key, null);
  return out;
}

/**
 * Historique : états successifs, partagés par leurs parties inchangées (rien n'y est modifié sur place).
 * Deux retouches de même `tag` à moins de `merge` ms n'en font qu'une (un curseur qu'on fait glisser).
 */
export class History {
  constructor(state, { most = 100, merge = 700 } = {}) {
    Object.assign(this, { past: [], state, future: [], most, merge, tag: null, at: 0 });
  }

  push(state, { tag = null, now = Date.now() } = {}) {
    if (!(tag && tag === this.tag && now - this.at < this.merge)) this.past.push(this.state);
    if (this.past.length > this.most) this.past.shift();
    [this.state, this.future, this.tag, this.at] = [state, [], tag, now];
  }

  undo() {
    if (!this.past.length) return null;
    this.future.push(this.state);
    this.tag = null;
    return (this.state = this.past.pop());
  }

  redo() {
    if (!this.future.length) return null;
    this.past.push(this.state);
    this.tag = null;
    return (this.state = this.future.pop());
  }
}
