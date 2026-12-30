// La chute : à la toute fin, la rosace s'emballe et rend ses billes à la machine. Chacune est une note du morceau.
//
// C'est une vraie simulation : pesanteur, rebonds, frottement et roulement sur les formes exactes de la machine (ses
// triangles, voir stage/solids.js), chocs des billes entre elles. Elle est calculée d'avance dans un fil à part
// (cascadeWorker.js), pendant que le morceau joue, et enregistrée : on peut sauter dans la finale, la revoir ou l'exporter,
// elle est toujours la même.
//
// Module pur. Le temps y est compté depuis la dernière note.

import { clamp } from '../core/util.js';

export const CASCADE = {
  most: 6000, // billes simulées au plus
  largest: 0.088, // (m) une bille ne grossit pas au-delà
  swell: 0.7, // (s) … et met ce temps à grossir, une fois sortie
  spinAt: 7, // (s) la roue s'emballe…
  spinUp: 2.6, // … jusqu'à sa pleine vitesse
  spin: 1.75, // (rad/s) au bord, 9 à 10 m/s
  brake: 5, // (s) après le dernier départ, elle s'arrête
  from: 8.1, // premier départ
  spread: 4.2, // (s) jusqu'au dernier
  length: 13, // (s) enregistrées depuis le premier départ
  pop: 0.1, // (s) la bille sort de son alvéole
  push: [0.7, 4.2], // (m/s) élan vers la salle : la roue est derrière la machine
  gravity: 9.81,
  bounce: 0.56, // verre sur métal et bois
  among: 0.72, // verre sur verre
  grip: 0.28, // frottement
  roll: 0.6, // (1/s) ce que perd une bille qui roule
  step: 1 / 240,
  rate: 60, // images enregistrées par seconde
  cell: 0.14, // (m) grille des triangles
};

/** Hasard reproductible : 0..1 pour la bille i. */
const chance = (i, k) => {
  const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** Emballement de la roue, `s` secondes après la dernière note : { turn (rad, à ajouter à son angle), speed (rad/s) } ; `way` : sens. */
export function spinAt(s, way, o = CASCADE) {
  const a = clamp(s - o.spinAt, 0, o.spinUp);
  let turn = (o.spin * a * a * a) / (o.spinUp * o.spinUp) - (o.spin * a ** 4) / (2 * o.spinUp ** 3); // intégrale de 3x² − 2x³
  let speed = o.spin * (3 * (a / o.spinUp) ** 2 - 2 * (a / o.spinUp) ** 3);
  const full = s - o.spinAt - o.spinUp;
  if (full > 0) {
    const steady = o.from + o.spread - o.spinAt - o.spinUp;
    turn += o.spin * Math.min(full, steady);
    const b = clamp(full - steady, 0, o.brake);
    turn += o.spin * (b - (b * b) / (2 * o.brake));
    speed = o.spin * (1 - b / o.brake);
  }
  return { turn: way * turn, speed: way * speed };
}

/** Orchestre : où retombe la bille de chaque note, l'instrument qui l'a jouée. Map piste → [{ center, radius }]. */
export function homesOf({ instruments }) {
  const out = new Map();
  for (const { tracks, focus } of instruments) for (const track of tracks ?? []) out.set(track, [...(out.get(track) ?? []), focus]);
  return out;
}

/**
 * Les alvéoles dont la bille tombe vraiment : toutes jusqu'à `max`, puis la même part de chaque piste, étalée sur tout le morceau.
 * Au-delà, l'œil ne compte plus, et le calcul dépasserait la minute.
 */
export function fallingSeats(seats, max = CASCADE.most) {
  const all = seats.map((_, i) => i);
  if (seats.length <= max) return all;
  const total = new Map();
  for (const { track } of seats) total.set(track, (total.get(track) ?? 0) + 1);
  const seen = new Map();
  return all.filter((i) => {
    const { track } = seats[i];
    const [k, of] = [seen.get(track) ?? 0, total.get(track)];
    seen.set(track, k + 1);
    const kept = Math.max(1, Math.floor((of * max) / seats.length));
    return Math.floor(((k + 1) * kept) / of) > Math.floor((k * kept) / of);
  });
}

/** Rayon de la bille j, `age` secondes après son départ : celle qui tombe pour trois grossit d'autant, en vol. */
export function sizeAt({ radius, grown }, j, age, o = CASCADE) {
  const x = clamp((age - o.pop) / o.swell, 0, 1);
  return radius[j] + (grown[j] - radius[j]) * x * x * (3 - 2 * x);
}

/**
 * D'où et quand part chaque bille.
 * @param rosace voir models/rosace.js
 * @param homes (orchestre, homesOf) : la roue est loin derrière le plateau, elle y lance chaque bille en cloche
 * @returns { n, pick : alvéole de chaque bille qui tombe, at : son départ, place, speed (xyz), radius, grown : son rayon, dans la roue puis en vol (sizeAt), out (xyz : normale de la roue),
 *   gone : instant où chaque alvéole se vide, y compris celles dont la bille s'efface dans l'avalanche }
 */
export function cascadeStart(rosace, homes = null, o = CASCADE) {
  const { seats, center, site, side, last, ball, options } = rosace;
  const pick = fallingSeats(seats, o.most);
  const n = pick.length;
  // Le haut de la roue lance les billes vers le milieu de la scène.
  const way = side < 0 ? -1 : 1;
  const [ct, st] = [Math.cos(options.tilt), Math.sin(options.tilt)];
  const [cy, sy] = [Math.cos(site.yaw), Math.sin(site.yaw)];
  /** Du repère de la roue à la scène (sans l'origine). */
  const turned = ([x, y, z]) => {
    const [y1, z1] = [y * ct + z * st, -y * st + z * ct];
    return [cy * x + sy * z1, y1, -sy * x + cy * z1];
  };
  const [at, radius, grown] = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const swollen = Math.cbrt(seats.length / n); // même volume de billes qu'au complet
  const [place, speed] = [new Float32Array(n * 3), new Float32Array(n * 3)];
  const out = turned([0, 0, 1]);
  const angleOf = (i, s) => seats[i].a + rosace.angle(last + s) + spinAt(s, way, o).turn;
  const gone = new Float32Array(seats.length);
  for (let i = 0, j = 0; i < seats.length; i++) {
    const seat = seats[i];
    // Quelques billes d'abord, puis l'avalanche.
    const x = 0.5 * chance(i, 1) + 0.5 * ((i * 0.61803) % 1);
    let s = o.from + (o.spread - 1) * x ** 0.55;
    // Elle se détache en montant ou au sommet, là où elle part vers la machine ; une sur sept, n'importe où.
    if (chance(i, 2) > 0.14)
      for (let k = 0; k < 160; k++, s += 0.02) {
        const a = angleOf(i, s);
        const ahead = Math.cos(a) * way; // > 0 : du côté où elle redescend
        if (Math.sin(a) > 0.1 ? ahead < 0.75 : ahead < -0.8) break;
        if (s > o.from + o.spread) break;
      }
    gone[i] = s;
    if (pick[j] !== i) continue;
    const a = angleOf(i, s);
    const w = spinAt(s, way, o).speed;
    const push = o.push[0] + (o.push[1] - o.push[0]) * chance(i, 3) ** 1.3;
    const p = turned([seat.r * Math.cos(a), seat.r * Math.sin(a), options.face + 0.35 * ball]);
    const v = turned([-seat.r * Math.sin(a) * w, seat.r * Math.cos(a) * w, push]);
    const c = turned([0, 0, 0]);
    const [cx, , cz] = center;
    const world = [site.x + cy * cx + sy * cz + p[0] + c[0], center[1] + p[1], site.z - sy * cx + cy * cz + p[2]];
    const home = homes?.get(seat.track);
    if (home) {
      // Une sur sept s'égare ; les autres retombent sur leur instrument, un peu partout.
      const { center: h, radius: wide } = home[Math.floor(chance(i, 4) * home.length)];
      const stray = chance(i, 5) < 0.14 ? 3 : 1;
      const [turn, off] = [chance(i, 6) * Math.PI * 2, 0.85 * stray * wide * Math.sqrt(chance(i, 7))];
      const goal = [h[0] + Math.cos(turn) * off, h[1], h[2] + Math.sin(turn) * off];
      // (La montée est celle que la roue lui donne ; l'élan vers l'avant, juste ce qu'il faut pour arriver.)
      const rise = Math.max(1.5, v[1] * 0.6 + 4 * chance(i, 8));
      const time = (rise + Math.sqrt(rise * rise + 2 * o.gravity * Math.max(0.5, world[1] - goal[1]))) / o.gravity;
      v[0] = (goal[0] - world[0]) / time;
      v[1] = rise;
      v[2] = (goal[2] - world[2]) / time;
    }
    at[j] = s;
    radius[j] = seat.ball;
    grown[j] = Math.max(seat.ball, Math.min(o.largest, seat.ball * swollen));
    place.set(world, j * 3);
    speed.set(v, j * 3);
    j++;
  }
  return { n, pick, gone, at, place, speed, out, radius, grown, way };
}

/** Grille des triangles : pour chaque case, ceux dont la boîte la touche. */
function gridOf(tris, cell) {
  const [lo, hi] = [[Infinity, 0, Infinity], [-Infinity, -Infinity, -Infinity]];
  const n = tris.length / 9;
  for (let i = 0; i < tris.length; i++) {
    const k = i % 3;
    const v = tris[i];
    if (v < lo[k] && k !== 1) lo[k] = v;
    if (v > hi[k]) hi[k] = v;
  }
  const size = lo.map((v, k) => Math.max(1, Math.floor((hi[k] - v) / cell) + 1));
  const [nx, ny] = size;
  const total = nx * ny * size[2];
  const start = new Uint32Array(total + 1);
  const span = new Int32Array(6);
  const reach = (t) => {
    const j = t * 9;
    for (let k = 0; k < 3; k++) {
      const [a, b, c] = [tris[j + k], tris[j + 3 + k], tris[j + 6 + k]];
      const [low, high] = [Math.min(a, b, c), Math.max(a, b, c)];
      span[k] = Math.max(0, Math.floor((low - lo[k]) / cell));
      span[k + 3] = Math.min(size[k] - 1, Math.floor((high - lo[k]) / cell));
      if (!(low <= high)) return false; // (sommet illisible)
    }
    return true;
  };
  // (Un grand triangle de biais ne passe que par peu des cases de sa boîte : les autres sont écartées à la distance de son plan.)
  const each = (visit) => {
    for (let t = 0; t < n; t++) {
      if (!reach(t)) continue;
      const big = (span[3] - span[0] + 1) * (span[4] - span[1] + 1) * (span[5] - span[2] + 1) > 8;
      let [px, py, pz, pd, slack] = [0, 0, 0, 0, 0];
      if (big) {
        const j = t * 9;
        const [ux, uy, uz] = [tris[j + 3] - tris[j], tris[j + 4] - tris[j + 1], tris[j + 5] - tris[j + 2]];
        const [vx, vy, vz] = [tris[j + 6] - tris[j], tris[j + 7] - tris[j + 1], tris[j + 8] - tris[j + 2]];
        [px, py, pz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
        pd = px * tris[j] + py * tris[j + 1] + pz * tris[j + 2];
        slack = (Math.abs(px) + Math.abs(py) + Math.abs(pz)) * cell * 0.5001;
      }
      for (let z = span[2]; z <= span[5]; z++)
        for (let y = span[1]; y <= span[4]; y++)
          for (let x = span[0]; x <= span[3]; x++) {
            if (big && Math.abs(px * (lo[0] + (x + 0.5) * cell) + py * (lo[1] + (y + 0.5) * cell) + pz * (lo[2] + (z + 0.5) * cell) - pd) > slack) continue;
            visit(x + nx * (y + ny * z), t);
          }
    }
  };
  each((c) => start[c + 1]++);
  for (let i = 0; i < total; i++) start[i + 1] += start[i];
  const list = new Uint32Array(start[total]);
  const fill = start.slice(0, total);
  each((c, t) => (list[fill[c]++] = t));
  return { lo, hi, size, cell, start, list };
}

/** Point du triangle `j` (rang de son premier nombre) le plus proche de (px, py, pz), écrit dans `out`. */
function closest(T, j, px, py, pz, out) {
  const ax = T[j], ay = T[j + 1], az = T[j + 2];
  const abx = T[j + 3] - ax, aby = T[j + 4] - ay, abz = T[j + 5] - az;
  const acx = T[j + 6] - ax, acy = T[j + 7] - ay, acz = T[j + 8] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  let v = 0, w = 0;
  if (!(d1 <= 0 && d2 <= 0)) {
    const bpx = apx - abx, bpy = apy - aby, bpz = apz - abz;
    const d3 = abx * bpx + aby * bpy + abz * bpz;
    const d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) v = 1;
    else {
      const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) v = d1 / (d1 - d3);
      else {
        const cpx = apx - acx, cpy = apy - acy, cpz = apz - acz;
        const d5 = abx * cpx + aby * cpy + abz * cpz;
        const d6 = acx * cpx + acy * cpy + acz * cpz;
        if (d6 >= 0 && d5 <= d6) w = 1;
        else {
          const vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) w = d2 / (d2 - d6);
          else {
            const va = d3 * d6 - d5 * d4;
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
              w = (d4 - d3) / (d4 - d3 + (d5 - d6));
              v = 1 - w;
            } else {
              const s = 1 / (va + vb + vc);
              v = vb * s;
              w = vc * s;
            }
          }
        }
      }
    }
  }
  out[0] = ax + abx * v + acx * w;
  out[1] = ay + aby * v + acy * w;
  out[2] = az + abz * v + acz * w;
}

/**
 * La chute entière.
 * @param job { tris : solides (9 nombres par triangle), start : cascadeStart, bounds : [x0, x1, z0, z1] murs de la salle }
 * @param progress(0..1) appelé de temps en temps
 * @returns { from, rate, frames, n, origin, scale, track : Uint16 (images × billes × 3), glow : Uint8 (images × billes), hits : [temps, x, y, z, force, bille]… }
 */
export function simulateCascade(job, options = {}, progress = () => {}) {
  const steps = cascadeSteps(job, options);
  for (;;) {
    const { value, done } = steps.next();
    if (done) return progress(1), value;
    progress(value);
  }
}

/** Le même calcul, pas à pas : rend la part faite (0..1) toutes les quelques millisecondes, puis la chute. */
export function* cascadeSteps({ tris, start, bounds, round = 0 }, options = {}) {
  const o = { ...CASCADE, ...options };
  const { n, at, place, speed, out, radius, grown } = start;
  const girth = Float32Array.from(radius); // à l'instant du calcul
  const grid = gridOf(tris, o.cell);
  const { lo, size, cell, start: first, list } = grid;
  const [nx, ny, nz] = size;
  const P = Float64Array.from(place);
  const V = Float64Array.from(speed);
  const W = new Float64Array(n * 3); // rotation (rad/s)
  const state = new Uint8Array(n); // 0 : dans son alvéole, 1 : en l'air ou roule, 2 : au repos
  const calm = new Float32Array(n);
  const heat = new Float32Array(n); // éclat du dernier choc
  const frames = Math.ceil(o.length * o.rate) + 1;
  const [bx0, bx1, bz0, bz1] = bounds;
  const origin = [bx0 - 0.5, -0.5, bz0 - 0.5];
  const scale = [(bx1 - bx0 + 1) / 65535, (Math.max(grid.hi[1], ...[0, 1, 2].map((k) => (k === 1 ? 24 : 0))) + 6) / 65535, (bz1 - bz0 + 1) / 65535];
  const track = new Uint16Array(frames * n * 3);
  const glow = new Uint8Array(frames * n);
  const hits = [];
  const q = [0, 0, 0];
  const seen = new Uint32Array(tris.length / 9);
  let call = 0;
  let touched = false;
  let now = 0;

  /** Choc contre une surface fixe, de normale (x, y, z), enfoncé de `deep`. */
  const strike = (i, r, x, y, z, deep) => {
    const a = i * 3;
    P[a] += x * deep;
    P[a + 1] += y * deep;
    P[a + 2] += z * deep;
    touched = true;
    const vn = V[a] * x + V[a + 1] * y + V[a + 2] * z;
    if (vn >= 0) return;
    const e = vn < -0.35 ? o.bounce : 0;
    const jn = -(1 + e) * vn;
    V[a] += x * jn;
    V[a + 1] += y * jn;
    V[a + 2] += z * jn;
    // Glissement au point de contact : le frottement le réduit et fait tourner la bille.
    const vt = V[a] * x + V[a + 1] * y + V[a + 2] * z;
    const sx = V[a] - vt * x - r * (W[a + 1] * z - W[a + 2] * y);
    const sy = V[a + 1] - vt * y - r * (W[a + 2] * x - W[a] * z);
    const sz = V[a + 2] - vt * z - r * (W[a] * y - W[a + 1] * x);
    const slip = Math.sqrt(sx * sx + sy * sy + sz * sz);
    if (slip > 1e-6) {
      const j = Math.min(o.grip * jn, (slip * 2) / 7) / slip;
      V[a] -= sx * j;
      V[a + 1] -= sy * j;
      V[a + 2] -= sz * j;
      const k = (5 / (2 * r)) * j;
      W[a] += (y * sz - z * sy) * k;
      W[a + 1] += (z * sx - x * sz) * k;
      W[a + 2] += (x * sy - y * sx) * k;
    }
    if (vn < -0.6) {
      heat[i] = Math.max(heat[i], Math.min(1, -vn / 7));
      hits.push(now, P[a], P[a + 1], P[a + 2], -vn, i);
    }
  };

  /** Repousse la bille hors de la machine ; plusieurs fois dans un coin. */
  const settle = (i, r) => {
    const a = i * 3;
    for (let pass = 0; pass < 6; pass++) {
      const [x, y, z] = [P[a], P[a + 1], P[a + 2]];
      let [best, qx, qy, qz] = [r * r, 0, 0, 0];
      if (y < r) {
        strike(i, r, 0, 1, 0, r - y);
        continue;
      }
      if (++call === 0xffffffff) seen.fill((call = 0));
      const x0 = Math.max(0, Math.floor((x - r - lo[0]) / cell)), x1 = Math.min(nx - 1, Math.floor((x + r - lo[0]) / cell));
      const y0 = Math.max(0, Math.floor((y - r - lo[1]) / cell)), y1 = Math.min(ny - 1, Math.floor((y + r - lo[1]) / cell));
      const z0 = Math.max(0, Math.floor((z - r - lo[2]) / cell)), z1 = Math.min(nz - 1, Math.floor((z + r - lo[2]) / cell));
      for (let cz = z0; cz <= z1; cz++)
        for (let cy = y0; cy <= y1; cy++)
          for (let cx = x0; cx <= x1; cx++) {
            const c = cx + nx * (cy + ny * cz);
            for (let k = first[c], end = first[c + 1]; k < end; k++) {
              const t = list[k];
              if (seen[t] === call) continue;
              seen[t] = call;
              const j = t * 9;
              // Rejet rapide : hors de la boîte du triangle.
              const [ax, bx, dx] = [tris[j], tris[j + 3], tris[j + 6]];
              if ((ax > x + r && bx > x + r && dx > x + r) || (ax < x - r && bx < x - r && dx < x - r)) continue;
              const [ay, by, dy] = [tris[j + 1], tris[j + 4], tris[j + 7]];
              if ((ay > y + r && by > y + r && dy > y + r) || (ay < y - r && by < y - r && dy < y - r)) continue;
              const [az, bz, dz] = [tris[j + 2], tris[j + 5], tris[j + 8]];
              if ((az > z + r && bz > z + r && dz > z + r) || (az < z - r && bz < z - r && dz < z - r)) continue;
              closest(tris, j, x, y, z, q);
              const d = (x - q[0]) ** 2 + (y - q[1]) ** 2 + (z - q[2]) ** 2;
              if (d < best) [best, qx, qy, qz] = [d, q[0], q[1], q[2]];
            }
          }
      if (best >= r * r - 1e-9) return;
      const d = Math.sqrt(best);
      if (d < 1e-6) return;
      strike(i, r, (x - qx) / d, (y - qy) / d, (z - qz) / d, r - d + 1e-5);
    }
  };

  // Billes entre elles : une table de cases, refaite à chaque pas.
  const wide = 2.02 * grown.reduce((m, r) => Math.max(m, r), 0);
  const TABLE = 1 << 15;
  const heads = new Int32Array(TABLE);
  const next = new Int32Array(n);
  const slot = (x, y, z) => ((Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0) & (TABLE - 1);
  const collide = (i, j) => {
    const [a, b] = [i * 3, j * 3];
    const [dx, dy, dz] = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
    const near = girth[i] + girth[j];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= near * near || d2 < 1e-12) return;
    const d = Math.sqrt(d2);
    const [x, y, z] = [dx / d, dy / d, dz / d];
    const [ma, mb] = [girth[i] ** 3, girth[j] ** 3];
    // Dans son alvéole, ou au repos et à peine frôlée, elle ne bouge pas : poussée sans être réveillée, plus rien ne la
    // retenait et elle entrait dans la machine.
    const calmly = V[a] * x + V[a + 1] * y + V[a + 2] * z < 0.05;
    const held = state[j] === 0 || (state[j] === 2 && calmly);
    if (state[j] === 2 && !calmly) state[j] = 1;
    const share = held ? 1 : mb / (ma + mb);
    const push = near - d;
    for (const [k, s, m] of [[a, -1, share], [b, 1, held ? 0 : 1 - share]]) {
      P[k] += x * push * s * m;
      P[k + 1] += y * push * s * m;
      P[k + 2] += z * push * s * m;
    }
    const vn = (held ? 0 : V[b] * x + V[b + 1] * y + V[b + 2] * z) - (V[a] * x + V[a + 1] * y + V[a + 2] * z);
    if (vn >= 0) return;
    const jn = -(1 + (vn < -0.3 ? o.among : 0)) * vn;
    for (const [k, s, m] of [[a, -1, share], [b, 1, held ? 0 : 1 - share]]) {
      V[k] += x * jn * s * m;
      V[k + 1] += y * jn * s * m;
      V[k + 2] += z * jn * s * m;
    }
    if (vn < -0.8) {
      heat[i] = Math.max(heat[i], Math.min(1, -vn / 9));
      hits.push(now, P[a], P[a + 1], P[a + 2], -vn, i);
    }
  };

  const h = o.step;
  const per = Math.round(1 / (o.rate * h));
  const release = o.from;
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < n; i++) {
      const [a, b] = [i * 3, (f * n + i) * 3];
      for (let k = 0; k < 3; k++) track[b + k] = clamp(Math.round((P[a + k] - origin[k]) / scale[k]), 0, 65535);
      glow[f * n + i] = Math.round(255 * heat[i]);
    }
    for (let s = 0; s < per; s++) {
      yield (f + s / per) / frames;
      now = release + (f + s / per) / o.rate;
      heads.fill(-1);
      for (let i = 0; i < n; i++) {
        if (!state[i]) {
          if (now < at[i]) continue;
          // Elle sort droit de son alvéole, puis elle est libre.
          const x = now - at[i];
          const a = i * 3;
          if (x < o.pop) {
            for (let k = 0; k < 3; k++) P[a + k] += (V[a + k] + (out[k] * radius[i]) / o.pop) * h;
            continue;
          }
          state[i] = 1;
        }
        girth[i] = sizeAt(start, i, now - at[i], o);
        const a = i * 3;
        const c = slot(Math.floor(P[a] / wide), Math.floor(P[a + 1] / wide), Math.floor(P[a + 2] / wide));
        next[i] = heads[c];
        heads[c] = i;
      }
      for (let i = 0; i < n; i++) {
        if (state[i] !== 1) continue;
        const a = i * 3;
        const [cx, cy, cz] = [Math.floor(P[a] / wide), Math.floor(P[a + 1] / wide), Math.floor(P[a + 2] / wide)];
        for (let x = cx - 1; x <= cx + 1; x++)
          for (let y = cy - 1; y <= cy + 1; y++)
            for (let z = cz - 1; z <= cz + 1; z++) for (let j = heads[slot(x, y, z)]; j >= 0; j = next[j]) if (j !== i && (state[j] !== 1 || j > i)) collide(i, j);
      }
      for (let i = 0; i < n; i++) {
        heat[i] *= 1 - 5 * h;
        if (state[i] !== 1) continue;
        const a = i * 3;
        const r = girth[i];
        V[a + 1] -= o.gravity * h;
        const v = Math.sqrt(V[a] ** 2 + V[a + 1] ** 2 + V[a + 2] ** 2);
        // Jamais plus d'un demi-rayon à la fois : elle ne saute par-dessus aucune tôle, aucune corde.
        const parts = Math.max(1, Math.ceil((v * h) / (0.5 * r)));
        touched = false;
        for (let k = 0; k < parts; k++) {
          for (let c = 0; c < 3; c++) P[a + c] += (V[a + c] * h) / parts;
          settle(i, r);
        }
        // Murs de la salle ; `round` : le sien est un cylindre.
        if (round) {
          const far = Math.hypot(P[a], P[a + 2]);
          if (far > round - r) strike(i, r, -P[a] / far, 0, -P[a + 2] / far, far - round + r);
        }
        if (P[a] < bx0 + r) strike(i, r, 1, 0, 0, bx0 + r - P[a]);
        if (P[a] > bx1 - r) strike(i, r, -1, 0, 0, P[a] - bx1 + r);
        if (P[a + 2] < bz0 + r) strike(i, r, 0, 0, 1, bz0 + r - P[a + 2]);
        if (P[a + 2] > bz1 - r) strike(i, r, 0, 0, -1, P[a + 2] - bz1 + r);
        if (touched) {
          const k = 1 - o.roll * h;
          for (let c = 0; c < 3; c++) {
            V[a + c] *= k;
            W[a + c] *= k;
          }
          calm[i] = v < 0.05 ? calm[i] + h : 0;
          if (calm[i] > 0.4) {
            state[i] = 2;
            V[a] = V[a + 1] = V[a + 2] = W[a] = W[a + 1] = W[a + 2] = 0;
            calm[i] = 0;
          }
        }
      }
    }
  }
  return { from: release, rate: o.rate, frames, n, origin, scale, track, glow, hits: Float32Array.from(hits) };
}

/** Pour le contrôle (tools/cascade.mjs) : distance d'un point à la machine, au plus `r`. */
export function sphereTest(tris, cell = CASCADE.cell) {
  const { lo, size, start, list } = gridOf(tris, cell);
  const q = [0, 0, 0];
  return (x, y, z, r) => {
    let best = Math.min(r, Math.abs(y));
    const span = [x, y, z].map((v, k) => [Math.max(0, Math.floor((v - r - lo[k]) / cell)), Math.min(size[k] - 1, Math.floor((v + r - lo[k]) / cell))]);
    for (let c = span[2][0]; c <= span[2][1]; c++)
      for (let b = span[1][0]; b <= span[1][1]; b++)
        for (let a = span[0][0]; a <= span[0][1]; a++) {
          const at = a + size[0] * (b + size[1] * c);
          for (let k = start[at]; k < start[at + 1]; k++) {
            closest(tris, list[k] * 9, x, y, z, q);
            const d = Math.hypot(x - q[0], y - q[1], z - q[2]);
            if (d < best) best = d; // (un triangle sans surface ne donne aucune distance)
          }
        }
    return best;
  };
}

/**
 * Ce que la machine arrête de lumière, case par case : surface de ses pièces, vue sous un angle moyen, par mètre traversé.
 * @param volume { min : coin, cell : côté (m), size : [x, y, z] cases }
 */
export function thickness(tris, { min, cell, size }) {
  const out = new Float32Array(size[0] * size[1] * size[2]);
  for (let j = 0; j < tris.length; j += 9) {
    const [ux, uy, uz] = [tris[j + 3] - tris[j], tris[j + 4] - tris[j + 1], tris[j + 5] - tris[j + 2]];
    const [vx, vy, vz] = [tris[j + 6] - tris[j], tris[j + 7] - tris[j + 1], tris[j + 8] - tris[j + 2]];
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    if (!(area > 0)) continue;
    // Un grand triangle est semé de points, un par quart de case.
    const m = Math.min(200, Math.ceil(Math.sqrt((area * 4) / (cell * cell))));
    for (let a = 0; a < m; a++)
      for (let b = 0; b < m; b++) {
        let [s, t] = [(a + 0.5) / m, (b + 0.5) / m];
        if (s + t > 1) [s, t] = [1 - s, 1 - t];
        const x = Math.floor((tris[j] + ux * s + vx * t - min[0]) / cell);
        const y = Math.floor((tris[j + 1] + uy * s + vy * t - min[1]) / cell);
        const z = Math.floor((tris[j + 2] + uz * s + vz * t - min[2]) / cell);
        if (x < 0 || y < 0 || z < 0 || x >= size[0] || y >= size[1] || z >= size[2]) continue;
        out[x + size[0] * (y + size[1] * z)] += area / (m * m);
      }
  }
  // (Un volume fermé montre en moyenne le quart de sa surface.)
  const k = 1 / (4 * cell ** 3);
  for (let i = 0; i < out.length; i++) out[i] *= k;
  return out;
}
