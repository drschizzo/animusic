// Voies aériennes du réseau : module pur (sans Three.js), en coordonnées de la scène.
//
// Le réseau de tapis est tracé au sol, sur une grille (voir trunks.js). Partout où une ligne
// court droit assez longtemps, elle décolle : la bande grimpe en côte raide, un taquet pousse
// chaque bille jusqu'à la crête, et la bille redescend toute seule, par une figure ou une autre
// (`STYLES`, voir figures.js) : montagnes russes, puits, ricochets, lacets, escalier de plots, saut à
// travers des anneaux, looping. Rien ne déborde du couloir de 16 cm de la ligne : deux lignes
// voisines peuvent décoller côte à côte. Elles prennent alors la même figure (position absolue au
// sol) ; d'un faisceau au suivant, c'est toujours la figure la moins vue jusque-là.
//
// La bille roule pour de vrai : vitesse tirée de la hauteur perdue, plaquée en haut des
// loopings, paraboles exactes. L'horaire du réseau ne change pas de forme : l'abscisse d'une
// ligne est du temps (abscisse = durée × vitesse des tapis), voir `warp`.

import { fillet, polyline, stationBall, GRAVITY } from './ballistics.js';
import { roundPath } from './coaster.js';
import { drop, lacets, ricochet, waves } from './figures.js';
import { ballPosition } from './choreography.js';

export const SKYWAY = {
  tiers: [2.1, 1.75, 1.4, 1.1, 0.85], // hauteurs de crête essayées au-dessus de la bande, de la plus haute à la plus basse
  maxRun: 7.5, // (m) longueur au plus d'une figure ; une droite plus longue en porte plusieurs
  minRun: 2.7,
  between: 0.45, // bande à plat entre deux figures
  slope: 0.86, // (rad) pente de la côte
  dive: 1.02, // (rad) pente du plongeon
  crestSpeed: 1.3,
  grip: 0.35, // part de l'énergie de chute gardée en vitesse (comme les parcours, voir ride.js)
  loops: [0.27, 0.5], // rayons, au plus petit et au plus grand
  loopRun: 0.12, // voie droite de part et d'autre d'un looping
  leapAngle: 0.8,
  leapR: 0.42,
  brake: 0.55, // la bille retrouve la vitesse de la bande sur cette longueur
  rail: 0.007,
  beam: 0.04, // axe de la poutre, sous la bille (en plus de son rayon)
  beamR: 0.011,
  hop: 0.2, // hauteur d'un rebond au-dessus de son plot
  stair: 0.27, // chute d'un plot au suivant
  minHop: 1.3,
  step: 0.03,
  braidR: [0.3, 0.22, 0.15], // rayons essayés pour une tresse
  braidPitch: 1.25, // avance d'un tour de tresse
  braidEase: 0.5, // naissance et fin de la tresse
  braids: 9, // tresses au plus
  air: 0.09, // jeu entre une bille de la voie et ce qui vole
};
export const MAST = 0.066; // (m) écart des montants de lacets à l'axe de la voie

export const STYLES = ['waves', 'drop', 'lacets', 'ricochet', 'leap', 'stairs', 'loops'];

const TAU = 2 * Math.PI;
const len = (a) => Math.hypot(...a);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const smooth = (f) => f - Math.sin(TAU * f) / TAU;
const hash = (a, b) => {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * Une figure, dans le repère de la voie : q le long, y (centre de la bille), w en travers.
 * @param style l'un des `STYLES`, ou 'braid' (tresse : `braid` { axis,
 *   position en travers de l'axe commun, R, turns }) ; `h` hauteur de la crête au-dessus
 *   de la bande ; `room` longueur disponible ; `belt` hauteur et vitesse de la bande ; `b` rayon
 * @returns null si elle ne tient pas, ou { length, count, lift, points, times, pieces, hoops, pads, masts }
 *   (`lift` : nombre de points de la côte, encore sur la bande)
 */
export function planFigure({ style, h, room, belt, speed, b, braid = null }, options = {}) {
  const o = { ...SKYWAY, ...options };
  const lane = belt + b;
  const top = lane + h;
  const points = [[0, lane, 0]];
  const times = [0];
  const pieces = [];
  const hoops = [];
  const pads = [];
  const masts = [];
  const last = () => points[points.length - 1];
  const rolling = (p) => Math.sqrt(o.crestSpeed ** 2 + 2 * GRAVITY * o.grip * Math.max(0, top - p[1]));
  const add = (look, pts, v, extra = {}) => {
    const from = points.length - 1;
    const list = pts.slice(1);
    list.forEach((p, i) => {
      times.push(len(sub(p, last())) / (typeof v === 'function' ? v(p, (i + 1) / list.length) : v));
      points.push(p);
    });
    pieces.push({ look, from, to: points.length - 1, ...extra });
  };
  const line = (a, c) => {
    const n = Math.max(1, Math.ceil(len(sub(c, a)) / o.step));
    return Array.from({ length: n + 1 }, (_, i) => a.map((v, k) => v + ((c[k] - v) * i) / n));
  };
  /** Vol libre du dernier point, à la vitesse (vq, vy), pendant T secondes : parabole exacte. */
  const fly = (vq, vy, T) => {
    const P = last();
    const n = Math.max(4, Math.ceil(T / 0.012));
    const from = points.length - 1;
    for (let i = 1; i <= n; i++) {
      const t = (T * i) / n;
      points.push([P[0] + vq * t, P[1] + vy * t - (GRAVITY * t * t) / 2, P[2]]);
      times.push(T / n);
    }
    pieces.push({ look: 'air', from, to: points.length - 1 });
  };

  // --- Côte : la bande elle-même grimpe, à sa vitesse -----------------------------------------
  const q1 = 0.2 + h / Math.tan(o.slope);
  add('belt', fillet([[0, lane, 0], [0.2, lane, 0], [q1, top, 0], [q1 + 0.2, top, 0]], 0.3, 0.025), speed);
  const lift = points.length;
  const T = { last, add, rolling, fly, hoops, pads, masts, b, step: o.step };
  const ledge = () => add('rails', line(last(), [last()[0] + 0.14, top, 0]), o.crestSpeed);
  const settle = (v) => add('rails', line(last(), [last()[0] + o.brake, lane, 0]), (p, f) => v + (speed - v) * f);
  const climb = [0.2, q1];
  let count = 0;

  if (style === 'braid') {
    // --- Tresse : plongeon, puis hélice autour de l'axe commun aux deux voies ---------------------
    const e = last();
    const foot = e[0] + 0.16 + h / Math.tan(o.dive);
    add('rails', roundPath([[e], [[e[0] + 0.16, top, 0], 0.22], [[foot, lane, 0], 0.36], [[foot + 0.24, lane, 0]]], o.step), rolling);
    const { axis, R } = braid;
    const E = o.braidEase;
    const { turns } = braid;
    const L = turns * o.braidPitch + E;
    const q0 = last()[0];
    const s = -Math.sign(axis);
    const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
    // Vitesse angulaire : nulle aux deux bouts, constante au milieu (la somme fait `turns` tours).
    const swept = (q) => (q < E ? (q * q) / (2 * E) : q > L - E ? L - E - (L - q) ** 2 / (2 * E) : q - E / 2);
    const n = Math.ceil((L * 1.7) / o.step);
    const ups = [];
    const pts = Array.from({ length: n + 1 }, (_, i) => {
      const q = (L * i) / n;
      const a = (TAU * swept(q)) / o.braidPitch;
      const k = ease(Math.min(q, L - q) / (0.7 * E));
      const r = Math.abs(axis) + (R - Math.abs(axis)) * k;
      // Les rails sont à l'extérieur : la force centrifuge y plaque la bille.
      const u = [0, 1 - k - k * s * Math.sin(a), -k * s * Math.cos(a)];
      const l = len(u);
      ups.push(u.map((v) => v / l));
      return [q0 + q, lane + k * (R + 0.02) + s * r * Math.sin(a), axis + s * r * Math.cos(a)];
    });
    pts[n][2] = 0;
    add('rails', pts, rolling, { ups, braid: true });
    count = turns;
    const v = rolling(last());
    add('rails', line(last(), [last()[0] + o.brake, lane, 0]), (p, f) => v + (speed - v) * f);
  } else if (style === 'waves') {
    // Une bosse, ou deux si la place le permet.
    const spare = room - o.brake;
    for (const heights of [[0.68 * h, 0.38 * h], [0.68 * h], [0.5 * h]]) {
      const [n, t, k] = [points.length, times.length, pieces.length];
      if (waves(T, { lane, heights }) && last()[0] <= spare) {
        count = heights.length;
        break;
      }
      [points.length, times.length, pieces.length] = [n, t, k];
    }
    if (!count) return null;
    settle(rolling(last()));
  } else if (style === 'drop') {
    if (h < 1) return null; // un puits se voit de loin, ou pas
    ledge();
    count = 1;
    settle(drop(T, { lane, speed: o.crestSpeed }));
  } else if (style === 'ricochet') {
    ledge();
    const q = ricochet(T, { lane, floor: lane + 0.07, speed: o.crestSpeed });
    count = q.count;
    settle(q.speed);
  } else if (style === 'lacets') {
    if (!lacets(T, { lane })) return null;
    count = 2;
    settle(rolling(last()));
  } else if (style === 'stairs') {
    // Escalier de plots : à la crête la bille tombe du bout des rails et rebondit de plot en plot.
    add('rails', line(last(), [last()[0] + 0.14, top, 0]), o.crestSpeed);
    const up = Math.sqrt(2 * GRAVITY * o.hop);
    const catchR = 0.3;
    const land = (y0, y1, vy) => (vy + Math.sqrt(vy * vy + 2 * GRAVITY * (y0 - y1))) / GRAVITY;
    // Premier plot sous la crête, puis marches égales jusqu'à une hauteur de rebond de la voie.
    const n = Math.max(2, Math.round((h - 0.1) / o.stair));
    const drop = (h - 0.02) / n;
    const vq = o.crestSpeed;
    let vy = 0;
    for (let k = 1; k <= n - 1; k++) {
      const y = top - drop * k;
      fly(vq, vy, land(last()[1], y, vy));
      pads.push([last()[0], y - b, 0]);
      vy = up;
      count += 0.5;
    }
    // Dernière chute, reprise tangente par une rampe courbe.
    let a = 1;
    for (let i = 0; i < 20; i++) {
      const y = lane + catchR * (1 - Math.cos(a));
      const T = land(last()[1], y, vy);
      a = Math.atan2(GRAVITY * T - vy, vq);
    }
    const y = lane + catchR * (1 - Math.cos(a));
    const T = land(last()[1], y, vy);
    fly(vq, vy, T);
    const E = last();
    const v = Math.hypot(vq, GRAVITY * T - vy);
    const m = Math.ceil((a * catchR) / o.step);
    const Q = E[0] + catchR * Math.sin(a);
    add('rails', Array.from({ length: m + 1 }, (_, i) => [Q - catchR * Math.sin(a * (1 - i / m)), lane + catchR * (1 - Math.cos(a * (1 - i / m))), 0]), v, { open: true });
    add('rails', line(last(), [last()[0] + o.brake, lane, 0]), (p, f) => v + (speed - v) * f);
  } else {
    // --- Plongeon ---------------------------------------------------------------------------
    const e = last();
    const foot = e[0] + 0.16 + h / Math.tan(o.dive);
    add('rails', roundPath([[e], [[e[0] + 0.16, top, 0], 0.22], [[foot, lane, 0], 0.36], [[foot + 0.24, lane, 0]]], o.step), rolling);
    const space = () => room - o.brake - last()[0];
    const shift = Math.max(0.078, 2 * b + 0.003); // l'entrée et la sortie d'un looping se croisent sans se toucher
    const slide = 0.3;
    /** Glisse d'un bord à l'autre du couloir. */
    const veer = (w) => {
      const s = last();
      const n = Math.ceil(slide / o.step);
      add('rails', Array.from({ length: n + 1 }, (_, i) => [s[0] + (slide * i) / n, lane, s[2] + (w - s[2]) * smooth(i / n)]), rolling);
    };
    const v2 = rolling([0, lane, 0]) ** 2;
    const vj = Math.sqrt(v2 - 2 * GRAVITY * o.grip * o.leapR * (1 - Math.cos(o.leapAngle)));
    const flight = (2 * vj * Math.sin(o.leapAngle)) / GRAVITY;
    const leapW = 2 * o.leapR * Math.sin(o.leapAngle) + vj * Math.cos(o.leapAngle) * flight + 0.12;
    const leap = () => {
      if (space() < leapW) return false;
      if (Math.abs(last()[2]) > 1e-6) {
        if (space() < leapW + slide) return false;
        veer(0);
      }
      const arc = (q0, dir) => {
        const n = Math.ceil((o.leapR * o.leapAngle) / o.step);
        return Array.from({ length: n + 1 }, (_, i) => {
          const a = o.leapAngle * (dir > 0 ? i / n : 1 - i / n);
          return [q0 + dir * o.leapR * Math.sin(a), lane + o.leapR * (1 - Math.cos(a)), 0];
        });
      };
      add('rails', line(last(), [last()[0] + 0.06, lane, 0]), rolling);
      add('rails', arc(last()[0], 1), rolling, { lip: true });
      const P = last();
      fly(vj * Math.cos(o.leapAngle), vj * Math.sin(o.leapAngle), flight);
      for (const f of [0.22, 0.5, 0.78]) {
        const t = flight * f;
        const vy = vj * Math.sin(o.leapAngle) - GRAVITY * t;
        hoops.push({ at: [P[0] + vj * Math.cos(o.leapAngle) * t, P[1] + vj * Math.sin(o.leapAngle) * t - (GRAVITY * t * t) / 2, 0], tilt: Math.atan2(vy, vj * Math.cos(o.leapAngle)) });
      }
      add('rails', arc(last()[0] + o.leapR * Math.sin(o.leapAngle), -1), rolling, { open: true });
      add('rails', line(last(), [last()[0] + 0.06, lane, 0]), rolling);
      count++;
      return true;
    };
    if (style === 'leap') {
      // Un saut, ou deux de suite.
      if (!leap()) return null;
      leap();
    }
    // Loopings : le plus grand que la vitesse permette (plaqué en haut : v² ≥ 1,06 g r), puis de plus en plus petits.
    const most = (1.3 ** 2 + 2 * GRAVITY * o.grip * h) / (GRAVITY * (1.06 + 4 * o.grip));
    let r = Math.min(o.loops[1], most);
    let side = -1;
    for (let k = 0; style === 'loops' && k < 2 && r >= o.loops[0] - 1e-9; k++) {
      const first = Math.abs(last()[2]) < 1e-6;
      const need = 2 * (r + o.loopRun) + slide * (first ? 2 : 1);
      if (space() < need) {
        // Plus petit, s'il tient encore.
        const fit = r - (need - space()) / 2;
        if (fit < o.loops[0]) break;
        r = fit;
      }
      if (first) veer((side * shift) / 2);
      const s = last();
      const q0 = s[0] + r + o.loopRun;
      add('rails', line(s, [q0, lane, s[2]]), rolling);
      const n = Math.ceil((TAU * r) / o.step);
      add(
        'rails',
        Array.from({ length: n + 1 }, (_, i) => [q0 + r * Math.sin((TAU * i) / n), lane + r * (1 - Math.cos((TAU * i) / n)), s[2] - side * shift * smooth(i / n)]),
        rolling,
        { ups: Array.from({ length: n + 1 }, (_, i) => [-Math.sin((TAU * i) / n), Math.cos((TAU * i) / n), 0]) },
      );
      add('rails', line(last(), [q0 + r + o.loopRun, lane, last()[2]]), rolling);
      side = -side;
      r *= 0.84;
      count++;
    }
    if (Math.abs(last()[2]) > 1e-6) veer(0);
    if (style === 'loops' && space() > leapW + 0.1) leap();
    const v = rolling(last());
    add('rails', line(last(), [last()[0] + o.brake, lane, 0]), (p, f) => v + (speed - v) * f);
  }
  const length = last()[0];
  if (length > room + 1e-9 || !count) return null;
  const twist = pieces.find((p) => p.braid);
  // `knot` : début et fin de la tresse, le long de la voie.
  return { style, h, length, count, lift, climb, points, times, pieces, hoops, pads, masts, knot: twist && [points[twist.from][0], points[twist.to][0]] };
}

/** Ce qui occupe l'air au-dessus du plancher : vols, voies, pièces suspendues, par cases de 50 cm. */
export function skyIndex(ensemble) {
  const cell = 0.5;
  const cells = new Map();
  const add = (x, y, z, r) => {
    const key = Math.floor(x / cell) * 4096 + Math.floor(z / cell);
    (cells.get(key) ?? cells.set(key, []).get(key)).push([x, y, z, r]);
  };
  const p = [0, 0, 0];
  for (const c of ensemble.passes?.cannons ?? [])
    for (const st of c.stations) if (st) for (let dt = -st.flightIn; dt < st.flightOut; dt += 0.015) if (stationBall(st, dt, p)) add(p[0], p[1], p[2], st.ballRadius);
  for (const b of ensemble.passes?.batteries ?? []) for (const [x, y, z, r] of b.solids ?? []) add(x, y, z, r);
  const along = (a, b, r) => {
    const n = Math.max(1, Math.ceil(len(sub(b, a)) / 0.12));
    for (let i = 0; i <= n; i++) add(...a.map((v, k) => v + ((b[k] - v) * i) / n), r);
  };
  const tower = ensemble.instruments.find((i) => i.kind === 'balls')?.model;
  if (tower?.balls?.length) {
    const every = Math.max(1, Math.floor(tower.balls.length / 400));
    for (let i = 0; i < tower.balls.length; i += every)
      for (let t = tower.balls[i].launch; t < tower.balls[i].end; t += 0.03) {
        ballPosition(tower, tower.balls[i], t, p);
        add(p[0], p[1], p[2], tower.options.ballRadius);
      }
    for (const path of tower.returns ?? []) {
      for (let i = 1; i < path.points.length; i += 2) add(...path.points[i], i <= path.troughSteps ? 0.24 : 0.14);
      for (const [q, r, h] of [[path.vasque, 0.6, 1.7], [path.mast, 0.06, 4], [path.loader, path.loader.radius + 0.05, 1]]) along([q.x, 0, q.z], [q.x, h, q.z], r);
    }
    for (const path of tower.returns ?? []) {
      along([path.fan.x, 0, path.fan.z], [path.fan.x, 1.7, path.fan.z], 0.22);
      for (const q of path.bents) for (const [x, z] of q.feet) along([x, 0, z], q.top, 0.05);
    }
    for (const bar of tower.bars) along([bar.position[0], 0, bar.position[2]], bar.position, 0.4);
  }
  for (const s of ensemble.trunks.segments) along(s.a, s.b, 0.07);
  for (const l of ensemble.trunks.lines) l.channel?.points.forEach((q, i, all) => along(all[Math.max(0, i - 1)], q, 0.075));
  // Tranchées du plancher : aucun pied dessus.
  for (const d of [...ensemble.trunks.lines.map((l) => l.channel?.ditch), ...(ensemble.trunks.exchanges ?? []).flatMap((x) => [x.before, x.after])]) for (let i = 1; i < (d?.flat.length ?? 0); i++) along([d.flat[i - 1][0], -0.05, d.flat[i - 1][2]], [d.flat[i][0], -0.05, d.flat[i][2]], 0.08);
  for (const x of ensemble.trunks.exchanges ?? []) if (x.leave?.deck) along([x.leave.at[0], 0, x.leave.at[1]], [x.leave.at[0], x.leave.y + 0.06, x.leave.at[1]], 0.08);
  for (const c of ensemble.air?.compressors ?? []) for (let i = 1; i < c.path.length; i++) along(c.path[i - 1], c.path[i], 0.09);
  // Échanges entre instruments (exchange.js) : leurs vols, leurs mortiers et leurs vasques.
  for (const x of ensemble.trunks.exchanges ?? []) {
    if (x.rail) {
      // Voie directe (link.js) : la voie, sa poutre et tout ce qui la porte.
      for (let i = 0; i <= x.fly; i += 2) add(...x.points[i], x.ball + 0.1);
      const { posts, trunks, stands, pads, hangers } = x.rail;
      if (x.lift) along(x.lift.at, [x.lift.at[0], x.lift.top + 0.2, x.lift.at[2]], 0.16);
      for (const h of hangers) along(h.eye, [h.eye[0], h.top, h.eye[2]], 0.03);
      for (const p of posts) along([p[0], 0, p[2]], p, 0.05), add(p[0], 0.03, p[2], 0.12);
      for (const m of trunks) add(m.at[0], 0.03, m.at[2], 0.12);
      for (const m of [...trunks, ...stands]) along(m.at, [m.at[0], m.top, m.at[2]], 0.06);
      for (const p of pads) along([p.at[0], 0, p.at[2]], p.at, 0.08);
      for (const g of x.gates) along([g.foot[0], 0, g.foot[2]], g.foot, 0.05);
      for (const g of x.gates) add(...g.at, g.r + 0.04);
      along(x.bowl, [x.bowl[0], x.lip[1] + 1.5, x.bowl[2]], 0.38);
      continue;
    }
    for (let i = 0; i <= x.fly; i += 2) add(...x.points[i], x.ball + 0.03);
    // (Le mât d'un portique tient le bas de l'anneau, que son inclinaison écarte de l'aplomb du centre.)
    for (const g of x.gates) along([g.foot[0], 0, g.foot[2]], g.foot, 0.1), add(g.foot[0], 0.03, g.foot[2], 0.15);
    for (const g of x.gates) for (let a = 0; a < 6.2; a += 0.4) {
      const l = Math.hypot(g.heading[0], g.heading[2]);
      add(g.at[0] - (g.heading[2] / l) * 0.26 * Math.cos(a), g.at[1] + 0.26 * Math.sin(a), g.at[2] + (g.heading[0] / l) * 0.26 * Math.cos(a), 0.06);
    }
    along(x.mortar, [x.mortar[0], 1, x.mortar[2]], 0.3);
    along(x.bowl, [x.bowl[0], x.lip[1] + 1.5, x.bowl[2]], 0.38);
  }
  // Voisinage d'une case (elle et ses huit voisines) à plat, fait à la première demande : ces tests se comptent par millions.
  const around = new Map();
  const gather = (i0, k0) => {
    const list = [];
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let k = k0 - 1; k <= k0 + 1; k++) for (const p of cells.get(i * 4096 + k) ?? []) list.push(p[0], p[1], p[2], p[3]);
    return Float64Array.from(list);
  };
  return (q, r) => {
    const i0 = Math.floor(q[0] / cell);
    const k0 = Math.floor(q[2] / cell);
    const key = i0 * 4096 + k0;
    let list = around.get(key);
    if (!list) around.set(key, (list = gather(i0, k0)));
    for (let n = 0; n < list.length; n += 4) {
      const dx = list[n] - q[0];
      const dy = list[n + 1] - q[1];
      const dz = list[n + 2] - q[2];
      const s = r + list[n + 3];
      if (dx * dx + dy * dy + dz * dz < s * s) return false;
    }
    return true;
  };
}

/** Emprises au sol interdites sur toute la hauteur. */
export function noGo(ensemble) {
  const rects = [
    ...ensemble.instruments.filter((i) => i.kind !== 'balls').map((i) => i.footprint),
    ...(ensemble.props ?? []),
    ...(ensemble.passes?.batteries ?? []).map((b) => ({ center: b.center, yaw: b.yaw, halfW: b.halfW, halfD: b.halfD, pad: 0.2 })),
    ...(ensemble.trunks.engines ?? []).filter((e) => e.box).map((e) => ({ center: [(e.box.x0 + e.box.x1) / 2, (e.box.z0 + e.box.z1) / 2], yaw: 0, halfW: (e.box.x1 - e.box.x0) / 2, halfD: (e.box.z1 - e.box.z0) / 2, pad: 0.15 })),
    ...(ensemble.trunks.engines ?? []).map((e) => ({ center: [(e.xa + e.xb) / 2, e.z], yaw: 0, halfW: (e.xb - e.xa) / 2, halfD: 0.3, pad: 0.1 })),
    ...(ensemble.air?.compressors ?? []).map((c) => ({ center: c.at, yaw: 0, halfW: 0.6, halfD: 0.6 })),
  ].filter(Boolean);
  const boxes = rects.map((g) => ({ x: g.center[0], z: g.center[1], c: Math.cos(g.yaw), s: Math.sin(g.yaw), w: g.halfW + (g.pad ?? 0.07), d: g.halfD + (g.pad ?? 0.07) }));
  const R = ensemble.instruments.find((i) => i.kind === 'balls') ? ensemble.radius : 0;
  return (x, z) => {
    if (R && Math.hypot(x, z) < R + 0.75) return true; // sous les lames et leurs vols : à plat
    for (const g of boxes) {
      const dx = x - g.x;
      const dz = z - g.z;
      if (Math.abs(g.c * dx - g.s * dz) < g.w && Math.abs(g.s * dx + g.c * dz) < g.d) return true;
    }
    return false;
  };
}

/** Droites d'une ligne, au sol, hors des machines de ses bouts, des coudes et des ponts : [s0, s1]. */
function runsOf(line, o) {
  const path = line.maze;
  const L = path.length;
  const [a, b] = line.kind === 'feed' ? [1.45, L - o.gateSetback - o.speed * o.slack - 0.35] : [0.35, L - 0.45];
  const cuts = [...line.bends.map((q) => [q.s - 0.2, q.s + 0.2])];
  let up = -1;
  for (let s = 0; s <= L; s += 0.04) {
    const high = path.pointAt(s)[1] > o.beltY + 0.001;
    if (high && up < 0) up = s;
    if (!high && up >= 0) cuts.push([up - 0.15, s + 0.15]), (up = -1);
  }
  const out = [];
  let s = a;
  for (const [c0, c1] of [...cuts.sort((x, y) => x[0] - y[0]), [b, b]]) {
    if (Math.min(c0, b) - s > 0) out.push([s, Math.min(c0, b)]);
    s = Math.max(s, c1);
  }
  return out;
}

/** Les mêmes points, avec de quoi ne jamais laisser plus de `step` m entre deux. */
function filled(points, step = 0.08) {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / step);
    for (let k = 1; k < n; k++) out.push(a.map((v, c) => v + ((b[c] - v) * k) / n));
    out.push(b);
  }
  return out;
}

/**
 * Fait décoller les droites du réseau. À appeler une fois tout le reste posé (passes, air,
 * compresseurs) et avant scheduleTrunks. Chaque ligne y gagne `figures` ; son `maze` devient un
 * tracé dont l'abscisse est du temps.
 */
export function* raiseSkywaySteps(ensemble, options = {}) {
  const o = { ...SKYWAY, ...options };
  const tr = ensemble.trunks;
  const to = tr.options;
  const clearAt = skyIndex(ensemble);
  const closed = noGo(ensemble);
  yield;
  const half = (b) => (b + o.rail + 0.002) * Math.SQRT1_2 + o.rail; // demi-largeur de la voie
  // Tapis des autres lignes, par cases : la voie ne mord pas sur leur couloir.
  const belts = new Map();
  const near = (map, x, z) => {
    const out = [];
    const [i0, k0] = [Math.floor(x / 0.5), Math.floor(z / 0.5)];
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let k = k0 - 1; k <= k0 + 1; k++) out.push(...(map.get(i * 4096 + k) ?? []));
    return out;
  };
  // Les tapis ne bougent plus une fois rangés : leur voisinage se garde.
  const beside = new Map();
  const beltsNear = (x, z) => {
    const key = Math.floor(x / 0.5) * 4096 + Math.floor(z / 0.5);
    return beside.get(key) ?? beside.set(key, near(belts, x, z)).get(key);
  };
  // Tous les points passent ? On retente d'abord celui qui a fait échouer l'essai d'avant : le même
  // obstacle recale presque toujours l'essai suivant.
  let culprit = 0;
  const allFit = (n, test) => {
    if (culprit < n && !test(culprit)) return false;
    for (let i = 0; i < n; i++) if (!test(i)) return (culprit = i), false;
    return true;
  };
  const put = (map, x, z, v) => {
    const key = Math.floor(x / 0.5) * 4096 + Math.floor(z / 0.5);
    (map.get(key) ?? map.set(key, []).get(key)).push(v);
  };
  for (const line of tr.lines) {
    for (let s = 0; s <= line.maze.length; s += 0.04) {
      const p = line.maze.pointAt(s);
      // (Calibreuse et cabine de peinture débordent de la bande, au départ d'une alimentation.)
      put(belts, p[0], p[2], { line, s, p, r: line.kind === 'feed' && s < 1.5 ? 0.3 : line.kind === 'back' && s > line.maze.length - 0.5 ? 0.24 : to.radius + 0.002 });
    }
    // Capots des deux bouts : plus larges que la bande, ils la dépassent de 10 cm.
    for (const [s, k] of [[0, -1], [line.maze.length, 1]]) {
      const [p, d] = [line.maze.pointAt(s), line.maze.tangentAt(s)];
      for (const x of [-0.06, 0, 0.05, 0.1]) put(belts, p[0] + d[0] * k * x, p[2] + d[2] * k * x, { line, s, p: [p[0] + d[0] * k * x, p[1], p[2] + d[2] * k * x], r: 0.085 });
    }
    for (const q of line.bends) put(belts, q.at[0], q.at[2], { line, s: q.s, p: q.at, box: 0.086 });
  }
  const sky = new Map(); // voies déjà posées
  let built = 0;
  // Figure de chaque endroit du sol : la moins vue jusque-là. Un faisceau garde la sienne.
  const seen = new Map(STYLES.map((q) => [q, 0]));
  const chosen = new Map();
  const stylesAt = (key, salt) => {
    if (!chosen.has(key)) chosen.set(key, STYLES.map((q, i) => [q, seen.get(q) + 0.9 * hash(salt, i)]).sort((p, q) => p[1] - q[1]).map(([q]) => q));
    return chosen.get(key);
  };
  const claimed = new Map(tr.lines.map((l) => [l, []])); // tresses de chaque ligne
  yield* braids();
  yield;
  for (const [index, line] of tr.lines.entries()) {
    const b = line.ballRadius;
    const w = half(b);
    const figures = claimed.get(line);
    const asked = askedOf(line); // obstacle choisi à la main (voir edits.js)
    for (const [r0, r1] of asked === 'flat' ? [] : openRuns(line)) {
      if (r1 - r0 < o.minRun) continue;
      const A = line.maze.pointAt(r0);
      const d = line.maze.tangentAt((r0 + r1) / 2);
      const across = [-d[2], 0, d[0]];
      const hoopR = Math.min(0.071, b + 0.026) + 0.006; // anneaux des sauts (voir skywayView.js), plus larges que la voie
      const hoopsAt = (f, s0) => f.hoops.map((q) => place(s0, q.at));
      // Montants des lacets : au bord du couloir, là où un looping voisin se décale.
      const mastsAt = (f, s0) => f.masts.flatMap((m) => Array.from({ length: Math.ceil(Math.max(...m.ties) / 0.1) }, (_, i) => place(s0, [m.q, 0.1 * (i + 0.5), m.side * MAST])));
      const place = (s0, p) => [A[0] + d[0] * (s0 - r0 + p[0]) + across[0] * p[2], p[1], A[2] + d[2] * (s0 - r0 + p[0]) + across[2] * p[2]];
      const lateral = Math.round((A[0] * across[0] + A[2] * across[2]) / (6 * to.cell));
      const abs0 = A[0] * d[0] + A[2] * d[2]; // position absolue le long de la direction
      let s = r0;
      while (r1 - s >= o.minRun) {
        // Départ calé sur un repère absolu du sol : les lignes d'un faisceau décollent ensemble.
        const grid = 0.64;
        const start = s + (Math.ceil((abs0 + s - r0) / grid - 1e-6) * grid - (abs0 + s - r0));
        const spot = Math.round((abs0 + start - r0) / 3);
        const usual = stylesAt(`${across.map(Math.round)},${lateral},${spot}`, lateral * 7.3 + spot);
        const styles = asked ? [asked, ...usual.filter((q) => q !== asked)] : usual;
        const found = figureAt(start, Math.min(o.maxRun, r1 - start), styles);
        if (!found) {
          s = start + grid / 2;
          continue;
        }
        seen.set(found.style, seen.get(found.style) + 1);
        figures.push({ ...found, s0: start, s1: start + found.length });
        for (const p of found.world) put(sky, p[0], p[2], { p, r: w });
        for (const p of hoopsAt(found, start)) put(sky, p[0], p[2], { p, r: hoopR });
        for (const p of mastsAt(found, start)) put(sky, p[0], p[2], { p, r: 0.0065 });
        s = start + found.length + o.between;
        built++;
      }
      function figureAt(s0, room, styles) {
        if (room < o.minRun) return null;
        for (const style of styles)
          for (const h of o.tiers) {
            const f = planFigure({ style, h, room, belt: to.beltY, speed: to.speed, b }, o);
            if (!f) continue;
            // (Une remontée droite n'a que ses deux bouts pour sommets : on vérifie aussi entre eux.)
            const dense = filled(f.points);
            if (allFit(dense.length, (i) => fits(place(s0, dense[i]), s0, s0 + f.length, i % 4 === 0)) && hoopsAt(f, s0).every((p) => apart(p, hoopR)) && mastsAt(f, s0).every((p) => apart(p, 0.0065))) return { ...f, world: f.points.map((p) => place(s0, p)), dir: d, across, ups: null };
          }
        return null;
      }
      function fits(p, a, z, posts) {
        if (closed(p[0], p[2]) || !clearAt(p, b + o.air)) return false;
        // Ses poteaux aussi doivent trouver la place libre.
        if (posts) for (let y = p[1] - 0.25; y > -0.23; y -= 0.25) if (!clearAt([p[0], Math.max(0.02, y), p[2]], 0.09)) return false;
        for (const q of beltsNear(p[0], p[2])) {
          if (q.line === line && q.s > a - 0.3 && q.s < z + 0.3) continue; // (elle peut repasser près d'elle-même)
          const [dx, dz] = [Math.abs(p[0] - q.p[0]), Math.abs(p[2] - q.p[2])];
          if (q.box ? p[1] < 0.6 && dx < q.box + w && dz < q.box + w : Math.hypot(dx, dz) < w + q.r) return false;
        }
        // Voies voisines : côte à côte (chacune dans son couloir), ou loin l'une de l'autre.
        return apart(p, w);
      }
      /** Au large des voies déjà posées : un point de voie ou d'anneau p, de demi-largeur r. */
      function apart(p, r) {
        for (const q of near(sky, p[0], p[2])) {
          const [dx, dy, dz] = [p[0] - q.p[0], p[1] - q.p[1], p[2] - q.p[2]];
          if (Math.abs(dx * across[0] + dz * across[2]) < r + q.r + 0.002 && Math.hypot(dx, dy, dz) < 0.2) return false;
          // Une voie plus haute ne plante pas ses poteaux dans une voie qui passe dessous, ni l'inverse.
          if (Math.hypot(dx, dz) < Math.max(r, q.r) + 0.02) return false;
        }
        return true;
      }
    }
    figures.sort((p, q) => p.s0 - q.s0);
    line.figures = figures;
    if (figures.length) warp(line, to.speed);
    if (index % 4 === 3) yield;
  }
  tr.figures = built;
  return tr;

  /** Obstacle que l'utilisateur a choisi pour cette ligne (l'un des `STYLES`, ou 'flat' : aucun). */
  function askedOf(line) {
    return ensemble.edits?.figures?.[`${ensemble.instruments[line.instrument].key}/${line.kind}`] ?? null;
  }

  /** Droites d'une ligne, moins ses tresses. */
  function openRuns(line) {
    let runs = runsOf(line, to);
    for (const f of claimed.get(line)) runs = runs.flatMap(([a, b]) => (f.s1 < a || f.s0 > b ? [[a, b]] : [[a, f.s0 - o.between], [f.s1 + o.between, b]].filter(([p, q]) => q > p)));
    return runs;
  }

  /** Tresses : deux lignes voisines, dans le même sens, s'enroulent l'une autour de l'autre. */
  function* braids() {
    let n = 0;
    const runs = tr.lines.filter((line) => !askedOf(line)).flatMap((line) => runsOf(line, to).filter(([a, b]) => b - a > 4).map(([a, b]) => {
      const d = line.maze.tangentAt((a + b) / 2);
      const A = line.maze.pointAt(a);
      return { line, a, b, d, A, across: [-d[2], 0, d[0]], q: A[0] * d[0] + A[2] * d[2], w: -A[0] * d[2] + A[2] * d[0] };
    }));
    const pairs = [];
    for (let i = 0; i < runs.length; i++)
      for (let j = i + 1; j < runs.length; j++) {
        const [r, s] = [runs[i], runs[j]];
        const same = r.d[0] * s.d[0] + r.d[2] * s.d[2]; // 1 : même sens, −1 : sens contraires
        if (r.line === s.line || Math.abs(same) < 0.999) continue;
        const w = same * s.w; // position en travers, dans le repère de r
        const gap = Math.abs(r.w - w);
        if (gap < 0.1 || gap > 0.5) continue;
        const [s0, s1] = same > 0 ? [s.q, s.q + s.b - s.a] : [-s.q - (s.b - s.a), -s.q];
        const over = Math.min(r.q + r.b - r.a, s1) - Math.max(r.q, s0);
        // De préférence deux instruments différents : deux couleurs qui s'enroulent.
        if (over > 2.9) pairs.push({ r, s, w, same: Math.sign(same), s0, s1, score: over - 6 * gap + (r.line.instrument !== s.line.instrument ? 3 : 0) });
      }
    pairs.sort((p, q) => q.score - p.score);
    for (const pair of pairs) {
      if (n >= o.braids) break;
      const { r, s, w, same, s0, s1 } = pair;
      if (claimed.get(r.line).length || claimed.get(s.line).length) continue;
      const axis = (r.w + w) / 2;
      const [r0, r1] = [r.q, r.q + r.b - r.a];
      const plan = (x, h, R, turns, mine) => planFigure({ style: 'braid', h, room: 99, belt: to.beltY, speed: to.speed, b: x.line.ballRadius, braid: { axis: mine, R, turns } }, o);
      let found = null;
      search: for (const turns of [4, 3, 2, 1])
        for (const h of [1.75, 1.4, 1.1, 0.85])
          for (const R of o.braidR) {
            const figs = [plan(r, h, R, turns, axis - r.w), plan(s, h, R, turns, same * axis - s.w)];
            // Les deux tresses coïncident : même départ dans le même sens, bout à bout sinon.
            const [D, L] = [figs[0].knot[0], figs[0].knot[1] - figs[0].knot[0]];
            const lo = Math.max(r0 + D, same > 0 ? s0 + D : s0 + o.brake);
            const hi = Math.min(r1 - o.brake, same > 0 ? s1 - o.brake : s1 - D) - L;
            for (let z = lo; z <= hi; z += 0.5) {
              const both = figs.map((f, k) => {
                const x = k ? s : r;
                const start = !k || same > 0 ? z - D : -(z + L + D);
                const at = (p) => [x.A[0] + x.d[0] * (start - x.q + p[0]) + x.across[0] * p[2], p[1], x.A[2] + x.d[2] * (start - x.q + p[0]) + x.across[2] * p[2]];
                return { ...f, x, start, at };
              });
              const n0 = both[0].points.length;
              const one = (i) => (i < n0 ? braidFits(both[0].at(both[0].points[i]), both[0], i, both) : braidFits(both[1].at(both[1].points[i - n0]), both[1], i - n0, both));
              if (!allFit(n0 + both[1].points.length, one)) continue;
              for (const f of both) f.world = f.points.map(f.at);
              found = both;
              break search;
            }
          }
      if (!found) continue;
      for (const f of found) {
        const a = f.x.a + f.start - f.x.q;
        claimed.get(f.x.line).push({ ...f, at: undefined, x: null, dir: f.x.d, across: f.x.across, s0: a, s1: a + f.length });
        for (const p of f.world) put(sky, p[0], p[2], { p, r: f.x.line.ballRadius + 0.052 });
        built++;
      }
      n++;
      yield;
    }
  }

  function braidFits(p, f, i, both) {
    const b = f.x.line.ballRadius;
    if (i % 4 === 0) for (let y = p[1] - 0.25; y > -0.23; y -= 0.25) if (!clearAt([p[0], Math.max(0.02, y), p[2]], 0.09)) return false;
    if (closed(p[0], p[2]) || !clearAt(p, b + o.air)) return false;
    const twisted = f.pieces.some((q) => q.braid && i > q.from && i < q.to);
    const reach = twisted ? b + 0.054 : half(b);
    for (const q of beltsNear(p[0], p[2])) {
      const dx = Math.abs(p[0] - q.p[0]);
      const dz = Math.abs(p[2] - q.p[2]);
      if (q.box ? p[1] >= 0.6 || dx >= q.box + reach || dz >= q.box + reach : dx * dx + dz * dz >= (reach + q.r) ** 2) continue;
      // Dans la tresse, les voies passent par-dessus les tapis voisins.
      if (twisted && p[1] > (q.r > 0.1 ? 0.95 : 0.36)) continue;
      const mine = both.find((g) => g.x.line === q.line);
      const s0 = mine && mine.x.a + mine.start - mine.x.q;
      if (mine && q.s > s0 - 0.3 && q.s < s0 + mine.length + 0.3) continue;
      return false;
    }
    return near(sky, p[0], p[2]).every((q) => (p[0] - q.p[0]) ** 2 + (p[1] - q.p[1]) ** 2 + (p[2] - q.p[2]) ** 2 > 0.22 ** 2);
  }
}

/**
 * Remplace les droites par leurs figures. L'abscisse du nouveau tracé est du temps : une bille y
 * avance à la vitesse des tapis, donc tout l'horaire du réseau (files, portes, avances) reste
 * valable ; sur les voies, un mètre d'abscisse vaut plus ou moins d'un mètre de rail.
 */
function warp(line, speed) {
  const old = line.maze;
  const b = line.ballRadius;
  const points = [];
  const cum = [];
  const push = (p, ds) => {
    points.push(p);
    cum.push(cum.length ? cum[cum.length - 1] + ds : 0);
  };
  const flat = (s0, s1) => {
    const list = [old.pointAt(s0), ...old.points.filter((_, i) => old.cum[i] > s0 + 1e-6 && old.cum[i] < s1 - 1e-6), old.pointAt(s1)];
    for (const p of list) {
      const d = points.length ? len(sub(p, points[points.length - 1])) : 0;
      if (points.length && d < 1e-6) continue;
      push(p, d);
    }
  };
  let s = 0;
  for (const f of line.figures) {
    flat(s, f.s0);
    f.from = points.length - 1; // indice du premier point de la figure (sur la bande)
    f.world.forEach((p, i) => i && push([p[0], p[1] - b, p[2]], f.times[i] * speed));
    f.to = points.length - 1;
    s = f.s1;
  }
  flat(s, old.length);
  line.maze = polyline(points, cum);
  for (const f of line.figures) {
    // Abscisses : pied de la côte, crête (la bille quitte la bande), retour sur la bande.
    f.u0 = cum[f.from];
    f.uTop = cum[f.from + f.lift - 1];
    // Dessus de la bande dans la côte : à un rayon sous la bille, d'équerre à la pente.
    f.bed = f.world.slice(0, f.lift).map((p, i) => {
      const [a, c] = [f.world[Math.max(0, i - 1)], f.world[Math.min(f.lift - 1, i + 1)]];
      const [run, rise] = [Math.hypot(c[0] - a[0], c[2] - a[2]), c[1] - a[1]];
      const l = Math.hypot(run, rise);
      return [p[0] + (f.dir[0] * rise * b) / l, p[1] - (run * b) / l, p[2] + (f.dir[2] * rise * b) / l];
    });
    f.u1 = cum[f.to];
  }
  for (const q of line.bends) {
    let best = 0;
    let d = Infinity;
    points.forEach((p, i) => {
      const e = Math.hypot(p[0] - q.at[0], p[2] - q.at[2]);
      if (e < d) [d, best] = [e, i];
    });
    q.s = cum[best];
  }
}
