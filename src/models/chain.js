// Grande réaction en chaîne : module pur (sans Three.js). Repère local : u le long de la machine,
// v en travers, y vers le haut ; `toWorld` pose le tout sur la scène.
//
// Un balancier lâché de haut frappe le premier domino ; ils tombent l'un sur l'autre, de plus en
// plus grands ; le dernier s'abat sur une bascule, qui catapulte une bille à travers un anneau
// jusqu'au gong. La bille retombe dans un entonnoir. Puis tout se réarme : le grand domino se
// redresse et relève les autres en les poussant, un treuil remonte le balancier.
//
// Tout se calcule à rebours : le gong sonne exactement sur un temps fort du morceau, donc le
// balancier part quatre secondes avant. L'état de la machine ne dépend que de t.
//
// Un domino pivote autour de son arête avant. Il ne traverse jamais son voisin : son angle est
// borné par celui du suivant (son coin haut s'appuie sur le dos de celui-ci).

import { fillet, polyline, GRAVITY } from './ballistics.js';
import { vortex } from './vortex.js';
import { floorGrid } from './trunks.js';
import { skyIndex, noGo } from './skyway.js';
import { upperBound } from '../core/util.js';

const RAD = Math.PI / 180;

export const CHAIN = {
  machines: 2, // au plus
  gap: 13, // (s) entre deux départs d'une même machine
  every: 24, // (s) un accent visé par tranche de cette durée
  pivot: [1.45, 1.75], // axe du balancier [u, y]
  rod: 1.5, // de l'axe au centre de la masse
  bob: 0.13,
  cocked: 60 * RAD,
  swing: 2.38, // pulsation (rad/s), à cette amplitude
  first: 0.3, // hauteur du premier domino
  last: 0.85, // et du dernier
  growth: 1.05,
  pitch: 0.3, // jour entre deux dominos, en hauteurs
  wave: 0.075, // (s) d'un domino au suivant, pour le plus petit
  bend: 0.17, // amplitude du serpentin
  plank: 0.5, // demi-longueur de la bascule
  tilt: 20 * RAD,
  strike: 0.09, // (s) course de la bascule
  gong: [2.55, 1.75], // du bout de la bascule au gong, et sa hauteur
  gongR: 0.42,
  apex: 2.3,
  ball: 0.06,
  ringR: 0.24,
  rest: 0.62, // hauteur de l'entonnoir sous le gong
  funnelR: 0.26,
  half: 0.62, // demi-largeur au sol
  margin: 0.25,
};

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (x) => ((x = clamp(x)), x * x * (3 - 2 * x));

/** Pièces et horaire de la machine, dans son repère local. L'instant 0 est le coup de gong. */
export function planChain(options = {}) {
  const o = { ...CHAIN, ...options };
  // --- Dominos : un serpentin, chaque arête de pivot à `s` de la précédente ----------------------
  const n = 1 + Math.round(Math.log(o.last / o.first) / Math.log(o.growth));
  const g = (o.last / o.first) ** (1 / (n - 1));
  const sizes = Array.from({ length: n }, (_, i) => {
    const h = o.first * g ** i;
    return { h, w: 0.5 * h, th: 0.07 * h + 0.012 };
  });
  const steps = sizes.map((d, i) => (i ? o.pitch * sizes[i - 1].h + d.th : 0));
  const length = steps.reduce((a, b) => a + b, 0);
  const u0 = o.pivot[0] + o.bob + sizes[0].th + 0.004;
  const dominoes = [];
  let [u, v, run] = [u0, 0, 0];
  sizes.forEach((d, i) => {
    const heading = (x) => Math.atan(((o.bend * 2 * Math.PI) / length) * Math.sin((2 * Math.PI * x) / length));
    if (i) {
      const a = heading(run + steps[i] / 2);
      u += steps[i] * Math.cos(a);
      v += steps[i] * Math.sin(a);
      run += steps[i];
    }
    dominoes.push({ ...d, at: [u, 0, v], yaw: heading(run), step: steps[i] });
  });
  // Jeu vers le suivant, coins compris quand le serpentin tourne.
  dominoes.forEach((d, i) => {
    const next = dominoes[i + 1];
    if (next) d.play = next.step - next.th - (d.w / 2) * Math.abs(Math.sin(next.yaw - d.yaw)) - 0.002;
    d.lag = i ? dominoes[i - 1].lag + o.wave * Math.sqrt(dominoes[i - 1].h / o.first) : 0;
    d.nextTh = next?.th;
    d.nextStep = next?.step;
  });
  const end = dominoes[n - 1];
  // --- Bascule, bille, gong ---------------------------------------------------------------------
  const seesaw = { at: [end.at[0] + 0.62 + o.plank * Math.cos(o.tilt), 0.27, end.at[2]] };
  const cup = (tau) => [seesaw.at[0] + (o.plank - 0.06) * Math.cos(tau) + (0.02 + o.ball) * Math.sin(tau), seesaw.at[1] - (o.plank - 0.06) * Math.sin(tau) + (0.02 + o.ball) * Math.cos(tau), seesaw.at[2]];
  /** Inclinaison de la bascule (+ : le bout côté dominos est en l'air) sous le dernier domino, tombé de φ. */
  const pressed = (phi) => {
    let [lo, hi] = [-o.tilt, o.tilt];
    const over = (tau) => {
      // Coin haut de la planche, du côté des dominos, par rapport à la face du domino.
      const x = seesaw.at[0] - o.plank * Math.cos(tau) + 0.02 * Math.sin(tau) - end.at[0];
      const y = seesaw.at[1] + o.plank * Math.sin(tau) + 0.02 * Math.cos(tau);
      return x * Math.cos(phi) - y * Math.sin(phi) < 0.002; // du mauvais côté de la face
    };
    if (!over(hi)) return hi;
    if (over(lo)) return lo;
    for (let i = 0; i < 30; i++) {
      const m = (lo + hi) / 2;
      if (over(m)) hi = m;
      else lo = m;
    }
    return lo;
  };
  const touch = bisect((phi) => pressed(phi) < o.tilt - 1e-6, 0.3, 1.5);
  const down = bisect((phi) => pressed(phi) <= -o.tilt + 1e-6, touch, 1.56);
  const from = cup(-o.tilt);
  const gongAt = [from[0] + o.gong[0], o.gong[1], from[2]];
  const vy = Math.sqrt(2 * GRAVITY * (o.apex - from[1]));
  // La bille touche le gong à un rayon de son plan ; plus droit que sa trajectoire, il la rabat vers
  // le bas et vers l'avant, dans l'entonnoir, au lieu de la garder sur lui.
  let hit = gongAt;
  let [flight, vx] = [0, 0];
  const tiltG = 0.35;
  for (let k = 0; k < 10; k++) {
    flight = vy / GRAVITY + Math.sqrt((2 * (o.apex - hit[1])) / GRAVITY);
    vx = (hit[0] - from[0]) / flight;
    hit = [gongAt[0] - Math.cos(tiltG) * (o.ball + 0.012), gongAt[1] + Math.sin(tiltG) * (o.ball + 0.012), gongAt[2]];
  }
  const vh = vy - GRAVITY * flight;
  const back = 0.22 * (vx * Math.cos(tiltG) - vh * Math.sin(tiltG)); // rebond amorti, dans l'axe du gong
  const slide = 0.5 * (-vx * Math.sin(tiltG) - vh * Math.cos(tiltG)); // et glissement freiné, le long
  const out = [-Math.cos(tiltG) * back - Math.sin(tiltG) * slide, Math.sin(tiltG) * back - Math.cos(tiltG) * slide];
  const fall = (out[1] + Math.sqrt(out[1] ** 2 + 2 * GRAVITY * (hit[1] - o.rest))) / GRAVITY;
  const b = o.ball;
  const neck = b + 0.014;
  const wide = vortex({ b, rho0: o.funnelR, rho1: 0.01, depth: 0.3, turns: 1 });
  const drop = [hit[0] + out[0] * fall, o.rest, hit[2]];
  const funnel = { at: [drop[0] - 0.02, 0, drop[2]], y: o.rest, profile: wide.profile, lip: wide.lip, neck };
  // --- Horaire, à rebours du coup de gong ---------------------------------------------------------
  const launch = -flight;
  const press = launch - o.strike;
  // Le dernier domino tombe librement jusqu'à la bascule.
  const lagN = o.wave * Math.sqrt(end.h / o.first);
  const alpha = Math.asin(clamp(o.pitch, 0, 1));
  const freeFall = lagN * Math.sqrt(touch / alpha);
  const wave = press - freeFall - end.lag; // instant où le premier domino est frappé
  const quarter = Math.PI / 2 / o.swing;
  const release = wave - quarter;
  const reset = 1.7; // début du réarmement
  const finish = reset + 5.2;
  const total = gongAt[0] + 0.5;

  /** Angles des dominos à l'instant t (0 debout), écrits dans `phi`. */
  const lean = (t, phi) => {
    for (let i = n - 1; i >= 0; i--) {
      const d = dominoes[i];
      const tau = t - wave - d.lag;
      let a = tau <= 0 ? 0 : alpha * (tau / (o.wave * Math.sqrt(d.h / o.first))) ** 2;
      if (i === n - 1) a = tau <= 0 ? 0 : t < press ? Math.min(a, touch) : touch + (down - touch) * clamp((t - press) / o.strike) ** 1.3;
      // Réarmement : le dernier se redresse, les autres suivent, poussés, puis finissent seuls.
      const rise = clamp((t - reset - (n - 1 - i) * 0.07) / 2.2);
      a = Math.min(a, 1.57) * (1 - ease(rise));
      if (i < n - 1) {
        const psi = phi[i + 1];
        a = Math.min(a, psi + Math.asin(clamp((d.play + d.nextTh - (1 - Math.cos(psi)) * d.nextStep - d.nextTh) / d.h, -1, 1)));
      }
      phi[i] = Math.max(0, a);
    }
    return phi;
  };
  /** Angle du balancier (− : du côté armé). */
  const pendulum = (t) => {
    if (t <= release) return -o.cocked;
    if (t <= wave) return -o.cocked * Math.cos(o.swing * (t - release));
    const free = 6 * RAD * Math.sin(o.swing * (t - wave)) * Math.exp(-0.9 * (t - wave));
    const wound = ease((t - reset - 0.3) / 3.4);
    return free * (1 - wound) - o.cocked * wound;
  };
  const tip = (t, phiEnd) => (t < press ? o.tilt : t < reset ? pressed(phiEnd) : -o.tilt + 2 * o.tilt * ease((t - reset - 2.6) / 0.9));
  // Rechargement : un tube la remonte du plancher, à côté de la bascule, puis elle roule au creux.
  const nest = cup(o.tilt);
  const side = nest[2] + 0.36;
  const reload = [...fillet([[nest[0], 0, side], [nest[0], nest[1] + 0.16, side], [nest[0], nest[1] + 0.035, nest[2] + 0.15], nest], 0.09, 0.02)];
  const reloadPath = polyline(reload);
  const ready = finish - 0.3;
  /** Bille à l'instant t : position écrite dans p, vitesse dans v ; faux si elle est sous le plancher. */
  const ball = (t, p, vel, tau) => {
    vel[0] = vel[1] = vel[2] = 0;
    if (t > ready - 0.7 && t < ready) {
      const f = (t - ready + 0.7) / 0.7;
      reloadPath.pointAt(reloadPath.length * f, p);
      return true;
    }
    if (t < launch || t >= ready) {
      const c = cup(tau);
      [p[0], p[1], p[2]] = c;
      return true;
    }
    if (t < 0) {
      const s = t - launch;
      [p[0], p[1], p[2]] = [from[0] + vx * s, from[1] + vy * s - (GRAVITY * s * s) / 2, from[2]];
      [vel[0], vel[1]] = [vx, vy - GRAVITY * s];
      return true;
    }
    if (t < fall) {
      [p[0], p[1], p[2]] = [hit[0] + out[0] * t, hit[1] + out[1] * t - (GRAVITY * t * t) / 2, hit[2]];
      [vel[0], vel[1]] = [out[0], out[1] - GRAVITY * t];
      return true;
    }
    // Entonnoir : au fond, puis dans le tube.
    const s = t - fall;
    [p[0], p[1], p[2]] = [funnel.at[0] + (drop[0] - funnel.at[0]) * Math.max(0, 1 - s / 0.08), drop[1] - 2.6 * s, drop[2]];
    vel[1] = -2.6;
    return p[1] > -b;
  };
  return { options: o, dominoes, seesaw, cup, gong: { at: gongAt, tilt: tiltG, radius: o.gongR }, funnel, reload, crest: vy / GRAVITY, ring: { at: [from[0] + (vx * vy) / GRAVITY, o.apex, from[2]] }, times: { release, wave, press, launch, reset, finish }, lean, pendulum, tip, ball, total, touch, down };
}

/** Plus petit x de [lo, hi] où f devient vraie. */
function bisect(f, lo, hi) {
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if (f(m)) hi = m;
    else lo = m;
  }
  return hi;
}

/**
 * Temps forts du morceau : les attaques où l'orchestre frappe le plus fort ensemble, une par
 * tranche de `every` secondes, assez loin les unes des autres pour que la machine se réarme.
 */
export function accents(ensemble, before, after, options = {}) {
  const o = { ...CHAIN, ...options };
  const hits = [];
  for (const ins of ensemble.instruments) for (const x of ins.loud ?? []) hits.push([x.time, x.energy ?? 1]);
  hits.sort((p, q) => p[0] - q[0]);
  const list = [];
  for (let i = 0; i < hits.length; ) {
    let [e, j] = [0, i];
    while (j < hits.length && hits[j][0] - hits[i][0] < 0.05) e += hits[j++][1];
    list.push({ time: hits[i][0], energy: e });
    i = j;
  }
  // Un accent se remarque à ce qui le précède : une attaque plus forte que ses voisines.
  const out = [];
  const [t0, t1] = [Math.max(ensemble.start, 0) - before + 0.5, ensemble.end];
  for (let a = t0; a < t1; a += o.every) {
    const lo = Math.max(a, out.length ? out[out.length - 1] + Math.max(o.gap, after - before + 1) : -Infinity);
    let best = null;
    for (const x of list) if (x.time >= lo && x.time < a + o.every && (!best || x.energy > best.energy * 1.02)) best = x;
    if (best) out.push(best.time);
  }
  return out;
}

/** Installe les machines là où le plancher est libre, au premier plan d'abord. Remplit `ensemble.chains`. */
export function* planChainSteps(ensemble, options = {}) {
  const o = { ...CHAIN, ...options };
  ensemble.chains = [];
  const tr = ensemble.trunks;
  if (!tr || !o.machines) return;
  const plan = planChain(o);
  const hits = accents(ensemble, plan.times.release, plan.times.finish, o);
  if (!hits.length) return;
  const grid = floorGrid(ensemble, tr.options);
  const clearAt = skyIndex(ensemble);
  const closed = noGo(ensemble);
  const belts = new Set();
  const key = (x, z) => Math.round(x / 0.2) * 1000 + Math.round(z / 0.2);
  for (const l of tr.lines) for (let s = 0; s <= l.maze.length; s += 0.08) {
    const p = l.maze.pointAt(s);
    for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) belts.add(key(p[0] + i * 0.15, p[2] + k * 0.15));
  }
  yield;
  const free = new Map();
  const inside = (m, x, z) => {
    const [dx, dz, c, s] = [x - m.center[0], z - m.center[1], Math.cos(m.yaw), Math.sin(m.yaw)];
    return Math.abs(c * dx - s * dz) < m.halfW + 0.4 && Math.abs(s * dx + c * dz) < m.halfD + 0.4;
  };
  const isFree = (x, z) => {
    // Une machine déjà posée garde son emprise.
    if (ensemble.chains.some((m) => inside(m, x, z))) return false;
    const id = key(x, z);
    if (free.has(id)) return free.get(id);
    const [ci, cj] = grid.toCell(x, z);
    let ok = Math.hypot(x, z) < ensemble.stageRadius - 0.6 && !belts.has(id) && !closed(x, z) && !(grid.inside(ci, cj) && grid.blocked[grid.index(ci, cj)]);
    for (let y = 0.15; ok && y < 2.7; y += 0.3) ok = clearAt([x, y, z], 0.18);
    free.set(id, ok);
    return ok;
  };
  const R = ensemble.radius;
  const spots = [];
  for (let z = -4; z <= R + 9; z += 0.5)
    for (let x = -18; x <= 18; x += 0.5)
      // Près de l'axe et du marimba : au premier plan des vues d'ensemble.
      for (const turn of [0, 1]) spots.push({ x, z, turn, cost: Math.hypot(x * 0.8, (z - R - 3.2) * 1.2) + turn * 2.5 });
  spots.sort((p, q) => p.cost - q.cost);
  let tries = 0;
  for (const q of spots) {
    if (ensemble.chains.length >= o.machines) break;
    if (++tries % 200 === 0) yield;
    // La machine court vers l'axe de la scène, ou vers le public.
    const yaw = q.turn ? -Math.PI / 2 : q.x > 0 ? Math.PI : 0;
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    const mid = plan.total / 2;
    const toWorld = ([u, y, v]) => [q.x + c * (u - mid) + s * v, y, q.z - s * (u - mid) + c * v];
    let ok = true;
    for (let u = -o.margin; ok && u <= plan.total + o.margin; u += 0.2) for (let v = -o.half; ok && v <= o.half; v += 0.2) ok = isFree(...[0, 2].map((k) => toWorld([u, 0, v])[k]));
    if (!ok || ensemble.chains.some((m) => Math.hypot(m.center[0] - q.x, m.center[1] - q.z) < 7)) continue;
    const k = ensemble.chains.length;
    ensemble.chains.push({ ...plan, center: [q.x, q.z], yaw, halfW: mid + o.margin, halfD: o.half, toWorld, times: plan.times, offset: k });
  }
  // Les machines se relaient : une sur deux à chaque accent.
  ensemble.chains.forEach((m, k, all) => (m.hits = hits.filter((_, i) => i % all.length === k)));
  ensemble.chains = ensemble.chains.filter((m) => m.hits.length);
}

/** Instant local d'une machine à l'instant t : temps relatif au coup de gong en cours. */
export function chainClock(m, t) {
  const i = Math.max(0, Math.min(m.hits.length - 1, upperBound(m.hits, t - m.times.finish)));
  return t - m.hits[i];
}
