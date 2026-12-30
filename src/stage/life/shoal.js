// Les anthias : quelques petits groupes qui passent et repassent près de la machine. Un poisson ne flotte pas, il avance, toujours
// dans l'axe de son corps : deux ou trois coups de queue, puis il plane, le corps droit, et ralentit jusqu'aux suivants. Il vire en
// se courbant. À l'accent il se plie en C, file droit devant lui, puis regagne le groupe à la nage.

import * as THREE from 'three';
import { clamp, smoothstep } from '../../core/util.js';
import { dice } from '../places/kit.js';
import { Herd } from './herd.js';
import { fishGeometry, fishSkin, swim } from './fish.js';

const GROUPS = 5;
const EACH = 5;
const LENGTH = 0.17; // (m) du museau au pédoncule
const CRUISE = 0.27; // (m/s) allure du groupe
const TAU = Math.PI * 2;
const way = new THREE.Vector3();
const wrap = (a) => a - TAU * Math.round(a / TAU);

/** Le circuit d'un groupe : deux longueurs reliées par deux virages, qui montent et descendent doucement. `s` en mètres. */
function along({ c, yaw, long, r, rise, wave, round }, s, side, up, out) {
  const lap = 2 * long + TAU * r;
  let x = ((s % lap) + lap) % lap;
  const full = (x / lap) * TAU;
  let u, v, nu, nv; // place, et normale vers le dehors du circuit
  if (x < long) [u, v, nu, nv] = [x - long / 2, r, 0, 1];
  else if ((x -= long) < Math.PI * r) {
    const a = x / r;
    [nu, nv] = [Math.sin(a), Math.cos(a)];
    [u, v] = [long / 2 + r * nu, r * nv];
  } else if ((x -= Math.PI * r) < long) [u, v, nu, nv] = [long / 2 - x, -r, 0, -1];
  else {
    const a = (x - long) / r;
    [nu, nv] = [-Math.sin(a), -Math.cos(a)];
    [u, v] = [-long / 2 + r * nu, r * nv];
  }
  u = (u + nu * side) * round;
  v += nv * side;
  const [sn, cs] = [Math.sin(yaw), Math.cos(yaw)];
  out[0] = c[0] + cs * u + sn * v;
  out[1] = c[1] + up + rise * Math.sin(full + wave) + rise * 0.4 * Math.sin(2 * full + wave * 3);
  out[2] = c[2] - sn * u + cs * v;
  return out;
}

export class Shoal {
  constructor() {
    this.herd = new Herd(GROUPS * EACH, swim);
    this.herd.part(fishGeometry(), fishSkin(this.herd), { name: 'anthias' });
  }

  settle({ air, faces, film, half, crest, front, plan, ensemble }) {
    const d = dice(23);
    Object.assign(this, { plan, air });
    const seats = ensemble.instruments.filter((i) => i.footprint);
    const hides = (p) => faces.some(([x0, y0, x1, y1]) => p[0] > x0 && p[0] < x1 && p[1] > y0 + 0.1 && p[1] < y1);
    // Des circuits dans l'eau libre ; de préférence là où ils ne passent devant aucun instrument.
    const routes = [];
    const p = [0, 0, 0];
    for (let tries = 0; tries < 2600; tries++) {
      const r = d.range(0.34, 0.5);
      const route = { r, long: d.range(0.9, 3), rise: d.range(0.06, 0.2), wave: d.range(0, TAU), round: d.sign(), yaw: 0 };
      if (film) route.c = [d.range(-0.95, 0.95) * half, d.range(1.7, crest * 0.66), front + r + d.range(0.4, 0.9)];
      else {
        const { footprint: f, riser = 0 } = seats[Math.floor(d.next() * seats.length)];
        const [u, v] = [d.range(-0.8, 0.8) * f.halfW, f.halfD + r + d.range(-0.1, 0.7)];
        const [s, c] = [Math.sin(f.yaw), Math.cos(f.yaw)];
        Object.assign(route, { yaw: f.yaw, c: [f.center[0] + c * u + s * v, riser + d.range(0.3, 2.2), f.center[1] - s * u + c * v] });
      }
      const lap = 2 * route.long + TAU * r;
      let hidden = 0;
      let open = true;
      const n = Math.ceil(lap / 0.25);
      for (let i = 0; open && i < n; i++) {
        along(route, (i / n) * lap, 0, 0, p);
        open = air.clear(...p, 0.32);
        if (hides(p)) hidden++;
      }
      if (open) routes.push(Object.assign(route, { lap, cost: hidden / n + d.range(0, 0.12) - route.long * 0.04 }));
    }
    const kept = [];
    for (const gap of [4.5, 3, 2])
      for (const q of routes.sort((a, b) => a.cost - b.cost)) {
        if (kept.length < GROUPS && q.cost < 0.45 && kept.every((k) => Math.hypot(k.c[0] - q.c[0], k.c[1] - q.c[1], k.c[2] - q.c[2]) > gap + (k.long + q.long) / 4)) kept.push(q);
      }
    this.fish = kept.flatMap((route, g) => {
      const start = d.range(0, route.lap);
      const pace = CRUISE * d.range(0.88, 1.12);
      return Array.from({ length: EACH }, (_, i) => ({
        route,
        start,
        cruise: pace,
        back: i * 0.27 + d.range(-0.05, 0.05), // (à la file, en quinconce)
        side: (i % 2 ? 0.1 : -0.08) + d.range(-0.03, 0.03),
        up: 0.12 * Math.sin(i * 2.4 + g) + d.range(-0.03, 0.03),
        beat: d.range(1.15, 1.9), // (s) d'une relance à la suivante
        lag: 0.02 + 0.035 * i + d.range(0, 0.04),
        size: LENGTH * d.range(0.84, 1.14),
        r: Array.from({ length: 8 }, () => d.next()),
        phase: d.range(0, TAU),
        yaw: null,
        bend: 0,
        beating: 0,
        pace: 8,
      }));
    });
    for (let i = this.fish.length; i < GROUPS * EACH; i++) this.herd.now[i * 4].set(0, -50, 0, 0);
  }

  /** Où en est-il de sa relance ? 0..1 ; les relances ne sont pas régulières. */
  stride(f, clock) {
    return clock / f.beat + 0.22 * Math.sin(clock * 0.53 + f.r[0] * TAU) + 0.13 * Math.sin(clock * 0.91 + f.r[1] * TAU) + f.r[2] * 7;
  }

  /** Sa place sur le circuit : il gagne du terrain à chaque relance, puis en perd en planant. */
  cruise(f, clock, out) {
    const x = this.stride(f, clock);
    const k = x - Math.floor(x);
    // (Écart à l'allure moyenne : une somme de sinus, continue d'une relance à l'autre.)
    const gain = (0.105 * Math.sin(TAU * (k - 0.1)) + 0.026 * Math.sin(2 * TAU * (k - 0.13)) + 0.0818) * f.cruise * f.beat;
    const { r } = f;
    return along(f.route, f.start - f.back + clock * f.cruise + gain, f.side + 0.035 * Math.sin(clock * 0.37 + r[3] * TAU), f.up + 0.04 * Math.sin(clock * 0.29 + r[4] * TAU), out);
  }

  /** Part de la fuite, `s` secondes après l'accent : partie d'un trait, retour à la nage. */
  gone(f, s) {
    if (s <= 0 || s > 9) return 0;
    return (1 - Math.exp(-s / 0.17)) * (1 - smoothstep(clamp((s - 0.6) / (4.2 + 2 * f.r[7]), 0, 1)));
  }

  spot(f, t, clock, out) {
    this.cruise(f, clock, out);
    const e = f.escape;
    if (e) {
      const g = this.gone(f, t - e.time - f.lag);
      for (let k = 0; k < 3; k++) out[k] += e.to[k] * g;
    }
    return out;
  }

  /** L'accent : devant lui, à droite ou à gauche, vers de l'eau libre jusqu'à son retour. */
  startle(f, fright, t, clock) {
    const [p, q] = [[0, 0, 0], [0, 0, 0]];
    const at = clock - (t - fright.time);
    this.cruise(f, at, p);
    this.cruise(f, at + 0.1, q);
    const head = Math.atan2(q[0] - p[0], q[2] - p[2]);
    const first = f.r[5] < 0.5 ? -1 : 1;
    f.escape = { time: fright.time, turn: first, to: [0, 0, 0] };
    for (let k = 0; k < 10; k++) {
      const turn = (k % 2 ? -first : first) * (0.35 + 0.16 * k + 0.3 * f.r[6]);
      const far = (0.75 + 0.75 * f.r[4]) * (0.6 + 0.4 * fright.force) * (1 - 0.05 * k);
      const to = [Math.sin(head + turn) * far, (f.r[3] - 0.4) * 0.45, Math.cos(head + turn) * far];
      let open = true;
      for (let s = 0.1; open && s < 6.5; s += s < 0.7 ? 0.12 : 0.6) {
        this.cruise(f, at + s, p);
        const g = this.gone(f, s);
        open = this.air.clear(p[0] + to[0] * g, p[1] + to[1] * g, p[2] + to[2] * g, 0.2);
      }
      if (open) return void Object.assign(f.escape, { to, turn: Math.sign(turn) });
    }
  }

  update(t, clock, dt) {
    const [p, q, o] = [(this._p ??= [0, 0, 0]), (this._q ??= [0, 0, 0]), (this._o ??= [0, 0, 0])];
    const last = this.plan.frights.findLast((f) => f.time <= t);
    this.fish.forEach((f, i) => {
      if (!last || t - last.time > 9) f.escape = null;
      else if (f.escape?.time !== last.time) this.startle(f, last, t, clock);
      this.spot(f, t, clock, p);
      this.spot(f, t + 0.04, clock + 0.04, q);
      this.spot(f, t - 0.04, clock - 0.04, o);
      const v = [0, 1, 2].map((k) => (q[k] - o[k]) / 0.08);
      const speed = Math.hypot(...v);
      const s = f.escape ? t - f.escape.time - f.lag : 9;
      const bolt = s > 0 && s < 0.9 ? 1 - smoothstep(s / 0.9) : 0;
      // Son nez montre où il va, toujours.
      const want = Math.atan2(v[0], v[2]);
      const before = (f.yaw ??= want);
      f.yaw += wrap(want - f.yaw) * (dt ? 1 - Math.exp(-dt * (7 + 22 * bolt)) : 1);
      const rate = dt ? wrap(f.yaw - before) / dt : 0;
      // Il pousse (coups de queue), puis plane, le corps presque droit.
      const x = this.stride(f, clock);
      const k = x - Math.floor(x);
      const push = smoothstep(clamp(k / 0.1, 0, 1)) * (1 - smoothstep(clamp((k - 0.34) / 0.22, 0, 1)));
      const haste = clamp((speed - 0.42) / 0.9, 0, 1.4); // (il rentre ou il fuit : il nage sans planer)
      // (Au bout de la queue, l'écart vaut 1,4 longueur par unité : 15 à 20 % du corps en route, le double en fuite.)
      const work = Math.max(0.022 + 0.12 * push, Math.min(0.3, 0.15 * smoothstep(clamp(haste * 3, 0, 1)) + 0.12 * haste));
      f.beating += (work - f.beating) * (dt ? 1 - Math.exp(-dt * 11) : 1);
      const pace = 5 + 12 * push + 24 * haste;
      f.pace += (pace - f.pace) * (dt ? 1 - Math.exp(-dt * 9) : 1);
      f.phase = (f.phase + Math.min(f.pace, 40) * dt) % (TAU * 200);
      // Il vire en se courbant ; surpris, il se plie en C du côté où il part.
      const jolt = s > -0.03 && s < 0.26 ? Math.sin(clamp((s + 0.03) / 0.29, 0, 1) * Math.PI) ** 2 * f.escape.turn : 0;
      const bend = clamp(-rate * 0.12, -0.24, 0.24) - jolt * 0.75;
      f.bend += (bend - f.bend) * (dt ? 1 - Math.exp(-dt * (jolt ? 40 : 9)) : 1);
      const pitch = clamp(Math.atan2(v[1], 0.1 + Math.hypot(v[0], v[2])), -0.5, 0.5);
      way.set(Math.sin(f.yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(f.yaw) * Math.cos(pitch));
      this.herd.place(i, ...p, f.size, way, clamp(rate * 0.13, -0.4, 0.4));
      // Pectorales : plaquées quand il pousse, ouvertes pour planer et pour virer.
      const brake = clamp(1 - f.beating * 6.5, 0, 1);
      f.fin = (f.fin ?? 0.5) + (0.16 + 0.5 * brake + 0.3 * clamp(Math.abs(rate) * 0.5, 0, 1) - (f.fin ?? 0.5)) * (dt ? 1 - Math.exp(-dt * 7) : 1);
      this.herd.a(i).set(f.beating, f.phase, f.bend, f.fin + 0.1 * brake * Math.sin(clock * 7 + f.r[7] * TAU));
      this.herd.b(i).set(clamp(0.25 + 0.6 * brake + 0.4 * Math.abs(jolt), 0, 1), 0.5 + 0.5 * Math.sin(clock * 5 + f.r[0] * TAU), f.r[1], f.r[2]);
    });
  }
}
