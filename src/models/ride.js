// Parcours de retour d'une rangée : module pur (sans Three.js).
//
// Au bout du collecteur, la bille contourne l'instrument, est soufflée en haut d'une colonne
// de verre, plonge sur deux rails et traverse toute la largeur de la rangée, derrière elle, en
// enchaînant des figures, avant de descendre au plancher, où le réseau la reprend.
// Figures : 'loop' (looping en tire-bouchon), 'twist' (vrille : tube de verre enroulé autour de
// la voie), 'jump' (tremplin, vol à travers trois cerceaux, réception sur les rails), 'slalom'
// (virages relevés d'un bord à l'autre), 'ricochet' (tremplin, puis des tambours de moins en moins
// haut). Un looping au plus par parcours : c'est un moment, pas un motif.
// Descentes finales : 'helix' (tornade de rails autour d'un mât), 'bowl' (vasque à vortex).
// Le parcours 'bowls' est à part : des vasques en escalier, chacune vidée dans la suivante.
//
// La bille roule vraiment : sur les rails, sa vitesse vient de la hauteur perdue (part `grip`),
// elle reste plaquée en haut des loopings, et chaque saut est la parabole de sa vitesse au
// bout du tremplin. Autant de figures que la largeur le permet.
//
// Repère : q le long de la rangée, du bout du collecteur (0) vers l'autre bout ; y vers le
// haut ; z comme l'instrument.

import { fillet, GRAVITY } from './ballistics.js';
import { roundPath } from './coaster.js';
import { ricochet, slalom } from './figures.js';
import { vortex, vortexLead } from './vortex.js';

export const RIDE = {
  tube: 0.058,
  rail: 0.013,
  beam: 0.055, // axe de la poutre, sous la bille
  beamR: 0.021,
  liftQ: -0.5, // colonne soufflée : au-delà du bout de la rangée
  blow: 2.4, // vitesse dans les tubes soufflés
  crestSpeed: 1.3,
  grip: 0.35, // part de l'énergie de chute gardée en vitesse (roulement, frottement)
  slow: 1.5, // vitesse dans les descentes finales
  loopR: 0.45,
  loopRun: 0.15, // voie droite de part et d'autre : les poutres de deux loopings voisins ne se touchent pas
  loopShift: 0.2, // décalage en travers sur un tour (l'entrée et la sortie se croisent)
  twistR: 0.19,
  twistPitch: 0.42,
  twistTurns: 2.5,
  ramp: 0.62, // pente du tremplin (rad)
  helixR: 0.3,
  helixPitch: 0.28,
  bowlR: 0.33,
  bowlDepth: 0.36,
  hoopR: 0.16,
  step: 0.03,
};

/** Parcours possibles : figures dans l'ordre (reprises tant qu'il reste de la place), puis descente finale. */
export const RIDES = {
  coaster: { items: ['loop', 'slalom', 'jump'], end: 'helix' },
  loops: { items: ['ricochet', 'loop', 'twist', 'slalom'], end: 'bowl' },
  leap: { items: ['jump', 'ricochet', 'slalom'], end: 'bowl' },
  corkscrew: { items: ['twist', 'slalom', 'jump'], end: 'helix' },
  bounce: { items: ['ricochet', 'twist', 'slalom'], end: 'helix' },
  gala: { items: ['loop', 'jump', 'slalom', 'ricochet'], end: 'bowl' },
  bowls: { bowls: true },
};

const TAU = 2 * Math.PI;
const len = (a) => Math.hypot(...a);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const smooth = (f) => f - Math.sin(TAU * f) / TAU;

/**
 * @param S [q, y, z] bout du collecteur (q = 0) ; `span` largeur disponible ; `end` abscisse la
 *   plus lointaine permise ; `z` ligne de la voie ; `lane` hauteur de la voie ; `top` hauteur de
 *   la crête ; `ball` rayon de la bille ; `style` clé de RIDES
 * @returns { points, times, pieces, parts, crest } : tracé, durée de chaque pas, morceaux à
 *   dessiner, pièces, et indice du haut du plongeon
 */
export function planRide({ S, end, z, lane, top, ball, style }, options = {}) {
  const o = { ...RIDE, ...options };
  // Les vasques en escalier sont le spectacle à elles seules : plus larges que celle qui finit une voie.
  if (RIDES[style].bowls) [o.bowlR, o.bowlDepth] = [o.bowlR + 0.07, o.bowlDepth + 0.04];
  const b = ball;
  const points = [o.rise ? [o.liftQ, 0, RIDES[style].bowls ? z - o.bowlR : z] : S];
  const times = [0];
  const pieces = [];
  const parts = [];
  const last = () => points[points.length - 1];
  /** Ajoute un morceau : `speed` constante, ou fonction (point, fraction). */
  const add = (look, pts, speed, extra = {}) => {
    const from = points.length - 1;
    const list = len(sub(pts[0], last())) < 1e-6 ? pts.slice(1) : pts;
    list.forEach((p, i) => {
      const v = typeof speed === 'function' ? speed(p, (i + 1) / list.length) : speed;
      times.push(len(sub(p, last())) / v);
      points.push(p);
    });
    pieces.push({ look, points: points.slice(from), ...extra });
  };
  const rolling = (p) => Math.sqrt(o.crestSpeed ** 2 + 2 * GRAVITY * o.grip * Math.max(0, top - p[1]));
  const line = (a, c) => {
    const n = Math.max(1, Math.ceil(len(sub(c, a)) / o.step));
    return Array.from({ length: n + 1 }, (_, i) => a.map((v, k) => v + ((c[k] - v) * i) / n));
  };
  const post = (p, r = 0.017) => {
    parts.push({ type: 'rod', a: [p[0], 0, p[2]], b: p, radius: r });
    parts.push({ type: 'foot', at: [p[0], 0, p[2]] });
  };
  const under = b + o.beam; // axe de la poutre qui porte les rails

  // --- Colonne soufflée -------------------------------------------------------------------
  const Q = o.liftQ;
  const bowls = RIDES[style].bowls;
  const lead = vortexLead(b, o.bowlR);
  const lipZ = bowls ? z - o.bowlR : z; // les vasques sont abordées par leur bord arrière
  const mouth = -0.12;
  // (`rise` : la bille ne vient pas d'un collecteur, elle sort du plancher sous la colonne.)
  add('glass', fillet([...(o.rise ? [[Q, 0, lipZ]] : [S, [Q, S[1], S[2]], [Q, S[1], lipZ]]), [Q, top, lipZ], [mouth, top, lipZ]], 0.13, 0.02), (p) => (p[1] > top - 0.05 ? 1.6 : o.blow));
  const mz = lipZ - o.tube - 0.085;
  parts.push({ type: 'mast', at: [Q, 0, mz], top: top + 0.14, radius: 0.022 });
  for (let y = Math.max(S[1] + 0.3, 0.5); y < top - 0.2; y += 0.45) {
    parts.push({ type: 'collar', at: [Q, y, lipZ], upright: true });
    parts.push({ type: 'rod', a: [Q, y, mz], b: [Q, y, lipZ - o.tube - 0.004], radius: 0.007 });
  }
  if (S[1] > 0.2 && !o.rise) post([Q, S[1] - o.tube - 0.002, lipZ], 0.02);
  if (Math.abs(S[2] - lipZ) > 0.8 && !o.rise) post([Q, S[1] - o.tube - 0.002, (S[2] + lipZ) / 2], 0.012);
  parts.push({ type: 'collar', at: [mouth, top, lipZ] });
  const crest = points.length - 1;

  // --- Vasques en escalier ------------------------------------------------------------------
  if (bowls) {
    const pitch = 2 * o.bowlR + 0.62;
    const reach = end - mouth - 0.3;
    const n = Math.max(1, Math.min(4, 1 + Math.floor((reach - 2 * o.bowlR) / pitch)));
    const drop = o.bowlDepth + 0.38;
    let q = mouth + lead.length + 0.12;
    let y = top - lead.rise - 0.03;
    for (let k = 0; k < n; k++) {
      // Couloir, puis spirale : la bille passe la lèvre et se pose sur la paroi.
      const start = [q - lead.length, y + lead.rise, lipZ];
      const run = k ? roundPath([[last()], [[last()[0] + 0.12, last()[1] - 0.012, z]], [[start[0] - 0.1, start[1] + 0.012, lipZ]], [start]].map(([p, i], j) => (j === 1 || j === 2 ? [p, 0.12] : [p])), o.step) : line(last(), start);
      add('rails', run, 1.5);
      add('rails', Array.from({ length: 7 }, (_, i) => [start[0] + (lead.length * i) / 6, start[1] - lead.rise * (i / 6) ** 2, lipZ]), 1.5, { ties: true });
      const axis = [q, z];
      spiral(axis, y);
      const neck = [axis[0], y - o.bowlDepth - 0.05, z];
      const next = y - drop;
      if (k === n - 1) {
        add('glass', line(last(), neck), o.blow);
        add('glass', line(neck, [axis[0], 0, z]), o.blow);
        break;
      }
      const exit = [axis[0] + 0.2, next + lead.rise + 0.03, z];
      add('glass', fillet([last(), neck, [axis[0], exit[1], z], exit], 0.1, 0.02), 1.8);
      parts.push({ type: 'collar', at: exit });
      q += pitch;
      y = next;
    }
    return finish();
  }

  // --- Plongeon ---------------------------------------------------------------------------
  const { items, end: finale } = RIDES[style];
  const R = finale === 'helix' ? o.helixR : o.bowlR;
  const drop = 0.66 + 0.32 * (top - lane); // jusqu'au bas du plongeon, congé compris
  const tail = finale === 'helix' ? 0.2 : lead.length + 0.25; // voie droite avant la descente finale
  // Rangée étroite : un looping plus petit plutôt que pas de looping.
  const spare = end - R - tail - (mouth + drop);
  o.loopR = Math.max(0.28, Math.min(o.loopR, spare / 2 - o.loopRun - 0.01));
  const widths = { loop: 2 * (o.loopR + o.loopRun), twist: o.twistTurns * o.twistPitch + 0.3, jump: 0 };
  // Saut : montée, vol, réception (symétriques : la bille retombe à la hauteur du départ).
  const rampR = 0.55;
  const rise = rampR * (1 - Math.cos(o.ramp));
  const vj = rolling([0, lane + rise, 0]);
  const flight = (2 * vj * Math.sin(o.ramp)) / GRAVITY;
  const leap = vj * Math.cos(o.ramp) * flight;
  widths.slalom = 2.4 + 0.1;
  // Ricochets : le même tremplin, puis des tambours à la hauteur de la voie. Longueur : à blanc.
  let bounces = 3; // autant qu'il en tient
  const drums = (T) => ricochet(T, { lane, floor: lane + 0.05, speed: vj * Math.cos(o.ramp), up: vj * Math.sin(o.ramp), give: 0.7, least: 0.03, most: bounces });
  for (; bounces > 1; bounces--) {
    const dry = [[0, lane + rise, z]];
    const end = () => dry[dry.length - 1];
    drums({ b, step: o.step, pads: [], last: end, add: (_, pts) => dry.push(pts[pts.length - 1]), fly: (vq, vy, t) => dry.push([end()[0] + vq * t, end()[1] + vy * t - (GRAVITY * t * t) / 2, z]) });
    widths.ricochet = end()[0] + rampR * Math.sin(o.ramp) + 0.18;
    if (widths.ricochet <= spare) break;
  }
  widths.jump = 2 * rampR * Math.sin(o.ramp) + leap + 0.12;
  const room = spare;
  const chosen = [];
  let used = 0;
  // Tour de liste : la première figure qui tient encore ; quand plus rien ne tient, on s'arrête.
  for (let k = 0, miss = 0; miss < items.length; k++) {
    const it = items[k % items.length];
    if (used + widths[it] > room || (it === 'loop' && chosen.includes('loop'))) miss++;
    else {
      chosen.push(it);
      used += widths[it];
      miss = 0;
    }
  }
  const direct = !chosen.length; // rangée trop courte pour une figure : la tornade part de la crête, sur toute la hauteur
  const gap = chosen.length ? Math.min(0.5, (room - used) / (chosen.length + 1)) : 0;
  if (!direct) {
    const foot = [mouth + drop, lane, z];
    add('rails', roundPath([[[mouth, top, z]], [[mouth + 0.28, top, z], 0.3], [[mouth + 0.36 + 0.32 * (top - lane), lane, z], 0.34], [foot]], o.step), rolling);
    // Le premier looping ramène la voie vers l'instrument : la descente finale, derrière elle, y gagne en profondeur d'estrade.
    let side = -(o.inward ?? 1);
    for (const it of chosen) {
      if (gap > 0.02) add('rails', line(last(), [last()[0] + gap, lane, last()[2]]), rolling);
      if (it === 'loop') {
        side = -side;
        loop(side);
      } else if (it === 'twist') twist();
      else if (it === 'slalom') swerve();
      else if (it === 'ricochet') skip();
      else jump();
    }
  }

  // --- Descente finale ----------------------------------------------------------------------
  const zl = last()[2];
  const y0 = last()[1];
  const yEnd = 0.2;
  if (finale === 'helix' || direct) {
    const r = o.helixR;
    add('rails', line(last(), [last()[0] + (direct ? 0.22 : tail), y0, zl]), rolling);
    const c = [last()[0], zl - r];
    const turns = Math.max(1, Math.round((y0 - yEnd) / (direct ? 0.36 : o.helixPitch)));
    const n = Math.ceil((TAU * turns * r) / o.step);
    const v0 = rolling(last());
    // Départ cap +q, au bord avant ; chaque tour la bille recule derrière le mât et revient.
    const at = (f) => [c[0] + r * Math.sin(TAU * turns * f), y0 + (yEnd - y0) * f, c[1] + r * Math.cos(TAU * turns * f)];
    add('rails', Array.from({ length: n + 1 }, (_, i) => at(i / n)), (p, f) => o.slow + (v0 - o.slow) * Math.max(0, 1 - f * turns * 0.8), { helix: true });
    // `arms` : bras du mât aux rails, dans la convention de circuits.js (cos → q, sin → z).
    parts.push({ type: 'mast', at: [c[0], 0, c[1]], top: y0 + 0.16, radius: 0.03, arms: { r, a0: Math.PI / 2, a1: Math.PI / 2 - TAU * turns, y0, y1: yEnd } });
    const out = [last()[0] + 0.14, yEnd, last()[2]];
    add('glass', fillet([last(), out, [out[0], 0, out[2]]], 0.07, 0.02), o.slow);
  } else {
    add('rails', line(last(), [last()[0] + tail - lead.length, y0, zl]), rolling);
    const e = last();
    const v0 = rolling(e);
    add('rails', Array.from({ length: 7 }, (_, i) => [e[0] + (lead.length * i) / 6, e[1] - lead.rise * (i / 6) ** 2, zl]), (p, f) => v0 + (o.slow - v0) * f, { ties: true });
    const axis = [last()[0], zl - o.bowlR];
    spiral(axis, last()[1], -1);
    const neck = [axis[0], last()[1] - 0.05, axis[1]];
    add('glass', line(last(), neck), o.blow);
    add('glass', line(neck, [axis[0], 0, axis[1]]), o.blow);
  }
  return finish();

  /** Spirale dans une vasque d'axe (q, z) ; `sense` 1 : abordée par l'arrière, −1 : par l'avant. */
  function spiral([cq, cz], y, sense = 1) {
    const v = vortex({ b, rho0: o.bowlR, rho1: Math.max(0.004, o.tube - b - 0.004), depth: o.bowlDepth, turns: 2.6 });
    const n = Math.ceil((TAU * 2.6 * o.bowlR) / o.step);
    add(
      'bowl',
      Array.from({ length: n + 1 }, (_, i) => {
        const s = v.at(i / n);
        return [cq + s.rho * Math.sin(s.a), y + s.y, cz - sense * s.rho * Math.cos(s.a)];
      }),
      o.slow,
    );
    parts.push({ type: 'bowl', at: [cq, 0, cz], y, profile: v.profile, lip: v.lip, neck: o.tube, bold: true, legs: [0.5, 2.64, sense > 0 ? 1.57 : -1.57] });
  }

  /** Looping en tire-bouchon : la voie se décale en travers pour ressortir à côté de l'entrée. */
  function loop(s) {
    const r = o.loopR;
    const e = last();
    const q0 = e[0] + r + o.loopRun;
    add('rails', line(e, [q0, lane, e[2]]), rolling);
    const n = Math.ceil((TAU * r) / o.step);
    const pts = Array.from({ length: n + 1 }, (_, i) => {
      const a = (TAU * i) / n;
      return [q0 + r * Math.sin(a), lane + r * (1 - Math.cos(a)), e[2] + s * o.loopShift * smooth(i / n)];
    });
    const ups = pts.map((_, i) => [-Math.sin((TAU * i) / n), Math.cos((TAU * i) / n), 0]);
    add('rails', pts, rolling, { ups });
    // Portique : deux poteaux de part et d'autre, une barre au-dessus, qui tient le haut de la voie.
    const zs = [e[2], e[2] + s * o.loopShift].sort((p, q) => p - q);
    const yb = lane + 2 * r + under + o.beamR + 0.012;
    for (const h of [zs[0] - 0.15, zs[1] + 0.15]) post([q0, yb + 0.02, h], 0.018);
    parts.push({ type: 'rod', a: [q0, yb, zs[0] - 0.15], b: [q0, yb, zs[1] + 0.15], radius: 0.012 });
    add('rails', line(last(), [q0 + r + o.loopRun, lane, last()[2]]), rolling);
  }

  /** Vrille : la bille tourne autour de l'axe de la voie, dans un tube de verre. */
  function twist() {
    const e = last();
    const r = o.twistR;
    const L = o.twistTurns * o.twistPitch;
    const a = [e[0] + 0.12, lane, e[2]];
    add('rails', line(e, a), rolling);
    // Le rayon naît de zéro et y revient : la voie entre et sort dans son axe.
    const n = Math.ceil((L * 3) / o.step);
    const pts = Array.from({ length: n + 1 }, (_, i) => {
      const f = i / n;
      const w = r * Math.min(1, Math.sin(Math.PI * f) * 1.8) ** 2;
      const t = TAU * o.twistTurns * f;
      return [a[0] + (L + 0.06) * f, lane + w * (1 - Math.cos(t)), e[2] + w * Math.sin(t)];
    });
    add('glass', pts, rolling);
    for (const p of [pts[0], pts[pts.length - 1]]) parts.push({ type: 'collar', at: p });
    add('rails', line(last(), [last()[0] + 0.12, lane, e[2]]), rolling);
  }

  /** Slalom relevé : un poteau au creux de chaque virage, sous la poutre penchée. */
  function swerve() {
    add('rails', line(last(), [last()[0] + 0.05, lane, last()[2]]), rolling);
    slalom(track(), { width: 0.16 });
    const { ups, points: pts } = pieces[pieces.length - 1];
    for (const f of [1 / 6, 1 / 2, 5 / 6]) {
      const i = Math.round((pts.length - 1) * f);
      post(pts[i].map((v, k) => v - ups[i][k] * (under + o.beamR * 0.5)), 0.017);
    }
    add('rails', line(last(), [last()[0] + 0.05, lane, last()[2]]), rolling);
  }

  /** Ricochets : du tremplin, la bille rebondit de tambour en tambour. */
  function skip() {
    const e = last();
    add('rails', line(e, [e[0] + 0.06, lane, e[2]]), rolling);
    add('rails', kicker(last()[0], 1, e[2]), rolling, { lipEnd: true });
    const T = track();
    drums(T);
    for (const p of T.pads) {
      parts.push({ type: 'pad', at: p, radius: 0.1 });
      post([p[0], p[1] - 0.05, p[2]], 0.014);
    }
    add('rails', line(last(), [last()[0] + 0.12, lane, e[2]]), rolling);
  }

  /** Rampe du tremplin (dir 1 : elle se lève ; −1 : elle se couche). */
  function kicker(q0, dir, w) {
    const n = Math.ceil((rampR * o.ramp) / o.step);
    return Array.from({ length: n + 1 }, (_, i) => {
      const a = o.ramp * (dir > 0 ? i / n : 1 - i / n);
      return [q0 + dir * rampR * Math.sin(a), lane + rampR * (1 - Math.cos(a)), w];
    });
  }

  /** Le tracé, vu par les obstacles communs (figures.js). */
  function track() {
    const fly = (vq, vy, t) => {
      const P = last();
      const n = Math.max(4, Math.ceil(t / 0.012));
      const from = points.length;
      add('air', Array.from({ length: n + 1 }, (_, i) => [P[0] + (vq * t * i) / n, P[1] + (vy * t * i) / n - (GRAVITY * ((t * i) / n) ** 2) / 2, P[2]]), 1);
      for (let i = from; i < points.length; i++) times[i] = t / n;
    };
    return { last, add, rolling, fly, b, step: o.step, hoops: [], pads: [], masts: [] };
  }

  /** Saut : tremplin, vol libre à travers trois cerceaux, réception tangente sur les rails. */
  function jump() {
    const e = last();
    const arc = (q0, dir) => kicker(q0, dir, e[2]);
    const s = [e[0] + 0.06, lane, e[2]];
    add('rails', line(e, s), rolling);
    add('rails', arc(s[0], 1), rolling, { lipEnd: true });
    const P = last();
    const n = Math.ceil(leap / o.step);
    const fly = Array.from({ length: n + 1 }, (_, i) => {
      const t = (flight * i) / n;
      return [P[0] + vj * Math.cos(o.ramp) * t, P[1] + vj * Math.sin(o.ramp) * t - (GRAVITY * t * t) / 2, e[2]];
    });
    // Durée exacte de la parabole, à pas de temps constant.
    const from = points.length;
    add('air', fly, 1);
    for (let i = from; i < points.length; i++) times[i] = flight / n;
    for (const f of [0.2, 0.5, 0.8]) {
      const t = flight * f;
      const at = [P[0] + leap * f, P[1] + vj * Math.sin(o.ramp) * t - (GRAVITY * t * t) / 2, e[2]];
      const tilt = Math.atan2(vj * Math.sin(o.ramp) - GRAVITY * t, vj * Math.cos(o.ramp));
      parts.push({ type: 'hoop', at, radius: o.hoopR, tilt });
      post([at[0] + o.hoopR * Math.sin(tilt), at[1] - o.hoopR * Math.cos(tilt), e[2]], 0.011);
    }
    const q1 = last()[0] + rampR * Math.sin(o.ramp);
    add('rails', arc(q1, -1), rolling, { lipStart: true });
    add('rails', line(last(), [q1 + 0.06, lane, e[2]]), rolling);
  }

  /** Pieds sous la voie, là où rien ne passe dessous, puis bilan. */
  function finish() {
    let covered = -Infinity;
    for (const piece of pieces) {
      if ((piece.look !== 'rails' && piece.look !== 'glass') || piece.ups || piece.helix) continue;
      piece.points.forEach((p, i) => {
        if (p[1] < 0.3 || p[0] < mouth + 0.05 || p[0] < covered + 0.5) return;
        const a = piece.points[Math.max(0, i - 1)];
        const c = piece.points[Math.min(piece.points.length - 1, i + 1)];
        const [dq, dy] = [c[0] - a[0], c[1] - a[1]];
        if (dq <= 0 || (piece.look === 'glass' && Math.abs(dy) > 0.3 * dq)) return;
        // La poutre est sous la voie, perpendiculairement à sa pente.
        const h = Math.hypot(dq, dy);
        const d = piece.look === 'glass' ? o.tube + 0.002 : under;
        const foot = [p[0] + (dy / h) * d, p[1] - (dq / h) * d, p[2]];
        const free = points.every((s) => Math.hypot(s[0] - foot[0], s[2] - foot[2]) > b + 0.085 || s[1] > foot[1]);
        const clear = parts.every((q) => (q.type !== 'bowl' || Math.hypot(q.at[0] - foot[0], q.at[2] - foot[2]) > q.lip[0] + 0.03) && (q.type !== 'mast' || Math.hypot(q.at[0] - foot[0], q.at[2] - foot[2]) > 0.12));
        if (!free || !clear) return;
        post(foot, 0.017);
        covered = p[0];
      });
    }
    return { points, times, pieces, parts, crest };
  }
}

/** Pose un tracé (abscisse q) dans le repère de l'instrument : origine `x0`, sens `side` (±1). */
export function placeRide({ points, pieces, parts, times = null, crest = null }, x0, side) {
  const toX = (p) => [x0 + side * p[0], p[1], p[2]];
  const conv = (part) => {
    const out = { ...part, side };
    for (const k of ['at', 'center', 'a', 'b']) if (part[k]) out[k] = toX(part[k]);
    if (part.min) {
      const [a, b] = [toX(part.min), toX(part.max)];
      out.min = [Math.min(a[0], b[0]), a[1], a[2]];
      out.max = [Math.max(a[0], b[0]), b[1], b[2]];
    }
    return out;
  };
  const out = parts.map(conv);
  return {
    points: points.map(toX),
    times, // durée de chaque pas (null : vitesse constante, voir trunks.js)
    crest,
    pieces: pieces.map((p) => ({ ...p, side, points: p.points.map(toX), ups: p.ups?.map(([u, y, z]) => [side * u, y, z]) })),
    parts: out,
    reservoir: out.find((p) => p.type === 'reservoir') ?? null,
  };
}

/** Emprise d'un parcours (repère de l'instrument), pièces comprises. */
function zoneOf(ride, pad = 0.2) {
  const zone = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity, top: 0 };
  const grow = ([x, y, z], r = pad) => {
    zone.x0 = Math.min(zone.x0, x - r);
    zone.x1 = Math.max(zone.x1, x + r);
    zone.z0 = Math.min(zone.z0, z - r);
    zone.z1 = Math.max(zone.z1, z + r);
    zone.top = Math.max(zone.top, y + r);
  };
  for (const p of ride.points) grow(p);
  for (const p of ride.parts) for (const q of [p.a, p.b]) if (q) grow(q, 0.05);
  return zone;
}

/**
 * Grand huit de la batterie : les billes de tous ses éléments, avant de passer sous l'estrade
 * jusqu'à leurs tuyaux, dévalent une voie au-dessus et derrière le kit.
 * @param extent encombrement du kit (voir drums.js), autour de son centre
 */
export function planKitRide(extent, center, ball) {
  const mid = center[0] + (extent.minX + extent.maxX) / 2;
  const W = Math.max(3.6, extent.maxX - extent.minX - 0.5);
  const z = center[2] + extent.minZ - 0.3;
  const trip = planRide({ S: [0, 0, z], end: W, z, lane: 2.35, top: 4.3, ball, style: 'gala' }, { rise: true, loopR: 0.52, bowlR: 0.34, liftQ: -0.45 });
  const ride = placeRide(trip, mid + (W - 0.45) / 2, -1);
  return { ...ride, ball, zone: zoneOf(ride) };
}

export const CROWN = {
  top: 3.9, // crête, au-dessus des plus longues cordes
  low: 0.35,
  plunge: 1.55, // chute du premier demi-tour
  loops: [-0.85, 0.85], // (rad) azimut des deux loopings, de part et d'autre du public
  start: 2.35, // (rad) azimut de la colonne soufflée, dans un coin arrière de l'estrade
  turns: 2.25,
  loopR: 0.4,
  loopShift: 0.17,
  posts: [0, 1.75, 2.75, 3.6, 4.55],
};

/**
 * Couronne des cordes frottées : un grand huit enroulé autour de la cage. La bille est soufflée
 * dans un coin arrière, plonge d'un demi-tour, boucle deux loopings face au public puis descend
 * en spirale ; elle passe sous l'estrade à l'instant où l'archet attaque (voir trunks.js).
 * @param inner rayon le plus faible permis à la voie
 */
export function planCrown({ inner, ball }, options = {}) {
  const o = { ...RIDE, ...CROWN, ...options };
  const points = [];
  const times = [];
  const pieces = [];
  const parts = [];
  const last = () => points[points.length - 1];
  const add = (look, pts, speed, extra = {}) => {
    const from = Math.max(0, points.length - 1);
    pts.forEach((p) => {
      const d = points.length ? len(sub(p, last())) : 0;
      if (points.length && d < 1e-6) return;
      times.push(points.length ? d / (typeof speed === 'function' ? speed(p) : speed) : 0);
      points.push(p);
    });
    pieces.push({ look, points: points.slice(from), ...extra });
  };
  const rolling = (p) => Math.sqrt(o.crestSpeed ** 2 + 2 * GRAVITY * o.grip * Math.max(0, o.top - p[1]));
  // Azimut a : (sin a, cos a) ; la voie tourne dans le sens des a croissants.
  const at = (a, r, y) => [r * Math.sin(a), y, r * Math.cos(a)];
  const tangent = (a) => [Math.cos(a), 0, -Math.sin(a)];
  const r0 = inner + o.loops.length * o.loopShift;
  const a0 = o.start;
  const a1 = a0 + TAU * o.turns;
  // Hauteur : plongeon d'un demi-tour, puis pente douce et régulière.
  const knee = a0 + Math.PI * 0.95;
  const yKnee = o.top - o.plunge;
  const gentle = (u) => u - 0.08 * (1 - Math.exp(-u / 0.08)); // départ à plat, puis pente constante
  const height = (a) => (a < knee ? o.top - o.plunge * smooth((a - a0) / (knee - a0)) : yKnee - ((yKnee - o.low) * gentle((a - knee) / (a1 - knee))) / gentle(1));

  // Colonne soufflée, sur la tangente du départ : la bille en sort dans l'axe de la voie.
  const t0 = tangent(a0);
  const start = at(a0, r0, o.top);
  const foot = [start[0] - 0.5 * t0[0], 0, start[2] - 0.5 * t0[2]];
  const mouth = [start[0] - 0.1 * t0[0], o.top, start[2] - 0.1 * t0[2]];
  add('glass', fillet([foot, [foot[0], o.top, foot[2]], mouth], 0.13, 0.02), (p) => (p[1] > o.top - 0.05 ? 1.6 : o.blow));
  const crest = points.length - 1;
  const out = [Math.sin(a0), Math.cos(a0)];
  const mast = [foot[0] + out[0] * (o.tube + 0.085), foot[2] + out[1] * (o.tube + 0.085)];
  parts.push({ type: 'mast', at: [mast[0], 0, mast[1]], top: o.top + 0.14, radius: 0.022, side: 1 });
  for (let y = 0.5; y < o.top - 0.2; y += 0.45) {
    parts.push({ type: 'collar', at: [foot[0], y, foot[2]], upright: true });
    parts.push({ type: 'rod', a: [mast[0], y, mast[1]], b: [foot[0] + out[0] * (o.tube + 0.004), y, foot[2] + out[1] * (o.tube + 0.004)], radius: 0.007 });
  }

  // Voie : arcs de spirale, coupés par les loopings ; chacun rapproche la voie de la cage.
  const spots = o.loops.map((l) => {
    let a = l;
    while (a < knee - 0.3) a += TAU;
    return a;
  }).sort((p, q) => p - q);
  let r = r0;
  let a = a0;
  const arc = (to, first = false) => {
    const n = Math.ceil(((to - a) * r) / o.step);
    const from = a;
    const pts = Array.from({ length: n + 1 }, (_, i) => at(from + ((to - from) * i) / n, r, height(from + ((to - from) * i) / n)));
    add('rails', first ? [mouth, ...pts] : pts, rolling, { crown: true });
    a = to;
  };
  spots.forEach((spot, k) => {
    arc(spot, k === 0);
    const base = last();
    const t = tangent(spot);
    const e = [Math.sin(spot), 0, Math.cos(spot)];
    const n = Math.ceil((TAU * o.loopR) / o.step);
    const f = (i) => (TAU * i) / n;
    const pts = Array.from({ length: n + 1 }, (_, i) => {
      const s = o.loopR * Math.sin(f(i));
      const w = -o.loopShift * smooth(i / n);
      return [base[0] + t[0] * s + e[0] * w, base[1] + o.loopR * (1 - Math.cos(f(i))), base[2] + t[2] * s + e[2] * w];
    });
    add('rails', pts, rolling, { ups: pts.map((_, i) => [-Math.sin(f(i)) * t[0], Math.cos(f(i)), -Math.sin(f(i)) * t[2]]) });
    r -= o.loopShift;
    // Portique : un poteau dehors, qui revient tenir le haut de la boucle.
    const yb = base[1] + 2 * o.loopR + ball + o.beam + o.beamR + 0.012;
    const px = r0 + 0.17;
    const p = at(spot, px, 0);
    parts.push({ type: 'rod', a: p, b: [p[0], yb + 0.02, p[2]], radius: 0.018 }, { type: 'foot', at: p });
    parts.push({ type: 'rod', a: [p[0], yb, p[2]], b: at(spot, r, yb), radius: 0.012 });
  });
  arc(a1);
  const end = last();
  const t1 = tangent(a1);
  add('glass', fillet([end, [end[0] + 0.14 * t1[0], end[1], end[2] + 0.14 * t1[2]], [end[0] + 0.14 * t1[0], 0, end[2] + 0.14 * t1[2]]], 0.07, 0.02), rolling);

  // Poteaux hors de la voie : une console sous la poutre à chaque passage.
  const under = ball + o.beam;
  for (const az of o.posts) {
    const p = at(az, r0 + 0.17, 0);
    let high = 0;
    for (const piece of pieces)
      if (piece.crown)
        for (let i = 1; i < piece.points.length; i++) {
          const [q, w] = [piece.points[i - 1], piece.points[i]];
          const d = (v) => Math.atan2(Math.sin(Math.atan2(v[0], v[2]) - az), Math.cos(Math.atan2(v[0], v[2]) - az));
          if (!(d(q) < 0 && d(w) >= 0) || d(w) - d(q) > 1) continue;
          const y = w[1] - under;
          if (y < 0.15) continue;
          high = Math.max(high, y);
          parts.push({ type: 'rod', a: [p[0], y, p[2]], b: [w[0], y, w[2]], radius: 0.013 });
        }
    if (high) parts.push({ type: 'rod', a: p, b: [p[0], high + 0.03, p[2]], radius: 0.018 }, { type: 'foot', at: p });
  }
  const ride = { points, times, crest, pieces, parts, ball, reach: r0 + 0.26, round: true };
  return { ...ride, zone: zoneOf(ride, 0.2) };
}
