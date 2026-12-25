// La commande (machine unique, voir tower.js) : une tringle par instrument, du cylindre à ses trappes. Quand une
// note passe sous la barre du peigne, un peu avant la ligne de lecture, la touche de son instrument bascule et tire
// sa tringle ; l'impulsion court de proche en proche et atteint l'instrument à l'instant où sa trappe s'ouvre. La
// bille tombe, frappe, et la note arrive alors sous le doigt du cylindre : on l'entend. Module pur.

import { polyline } from './ballistics.js';
import { lowerBound } from '../core/util.js';

export const COMMAND = {
  radius: 0.005, // tringle
  ahead: 0.3, // (rad) de la barre du peigne à la ligne de lecture (voir combAt)
  least: 0.14, // (s) course la plus brève d'une impulsion
  layer: -0.205, // plan des tringles, derrière les montants…
  step: 0.0115, // … un chacune : elles s'y croisent sans se toucher
  bead: 0.42, // écart entre deux olives
};

/** @returns [{ instrument, points, path, key: [x, y, z], times: [[départ, arrivée]…], beads }] */
export function commandOf(tower, inst, clear, options = {}) {
  const o = { ...COMMAND, ...options };
  const { drum: d, options: T } = tower;
  const omega = (2 * Math.PI) / d.turn;
  const out = [];
  for (const side of [-1, 1]) {
    const lanes = tower.lanes.filter((l) => l.side === side && !l.kit);
    lanes.forEach((lane, i) => {
      const bay = tower.bays.find((b) => b.instrument === lane.instrument);
      const { row } = inst[lane.instrument].model;
      const x0 = side * (d.half + 0.155 + o.step * i);
      const y0 = d.y + 0.2 + 0.036 * i;
      const z0 = d.z + ((y0 - d.y) / (d.r + 0.15) / Math.cos(d.read - o.ahead)) * (d.r + 0.15) * Math.sin(d.read - o.ahead);
      const zw = T.wall + o.layer - o.step * i;
      const start = [[x0, y0, z0], [x0, y0, zw]];
      if (!clear(start, o.radius)) return;
      // Arrivée : le dos de sa goulotte, là où ni une voie ni un voisin ne passe.
      const [ry, rz] = row?.ramps?.[0] ?? [bay.height * 0.45, Math.min(...bay.boxes.map((b) => b[0])) - bay.z + 0.05];
      const zEnd = Math.min(bay.z + rz - 0.14, Math.min(...bay.boxes.map((b) => b[0])) - 0.02);
      let found = null;
      const mid = (bay.x0 + bay.x1) / 2;
      for (const dy of [-0.05, 0.04, -0.16, 0.14, -0.28, 0.26])
        for (let k = 0; k <= 24 && !found; k++) {
          const x = mid + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.08;
          if (x < bay.x0 + 0.1 || x > bay.x1 - 0.1) continue;
          const y = bay.y + ry + dy;
          const last = [[x, y, zw], [x, y, zEnd]];
          if (!clear(last, o.radius + 0.012, { bay })) continue;
          for (const via of [[x0, y], [x, y0]]) {
            const middle = [[x0, y0, zw], [...via, zw], [x, y, zw]];
            if (clear(middle, o.radius)) {
              found = [...start, [...via, zw], ...last].filter((p, n, all) => !n || Math.hypot(...p.map((v, c) => v - all[n - 1][c])) > 1e-4);
              break;
            }
          }
        }
      if (!found) return;
      clear.add(found, -0.002); // (deux tringles peuvent se frôler)
      const path = polyline(found);
      const times = lane.feeding
        .map((b) => {
          const end = b.fired ?? b.strike - 0.05;
          return [Math.min(b.strike - o.ahead / omega, end - o.least), end];
        })
        .sort((a, b) => a[0] - b[0]);
      const n = Math.max(2, Math.floor(path.length / o.bead));
      out.push({ instrument: lane.instrument, side, points: found, path, key: found[0], times, longest: Math.max(0, ...times.map(([a, b]) => b - a)), beads: Array.from({ length: n }, (_, k) => ((k + 0.5) * path.length) / n) });
    });
  }
  return out;
}

/** Force de l'impulsion au point s de la tringle, 0..1 : une bosse qui court du cylindre à l'instrument. */
export function pullAt({ times, path, longest }, s, t) {
  let most = 0;
  for (let i = lowerBound(times, t - longest - 0.2, (q) => q[0]); i < times.length && times[i][0] <= t + 0.05; i++) {
    const [a, b] = times[i];
    const lag = t - (a + ((b - a) * s) / path.length); // (s) depuis son passage ici
    most = Math.max(most, lag < 0 ? Math.max(0, 1 + lag / 0.03) : Math.exp(-lag / 0.07));
  }
  return most;
}
