// Le trieur (machine unique, voir tower.js) : chaque bille que frappe le cylindre (voir mint.js) rejoint l'élévateur
// de son instrument. Elle tombe de l'auge sur une palette qui sort juste pour elle, inclinée comme il faut, et
// rebondit en cloche jusqu'à l'entonnoir de sa couleur ; dessous, elle attend son tour dans la cuve. Module pur.
//
// Chaque vol choisit sa durée et sa profondeur pour ne toucher ni une autre bille ni une palette sortie.

import { lowerBound } from '../core/util.js';

const G = 9.81;
export const SORTER = {
  fall: 1.5, // (m) de l'auge aux palettes : l'élan du rebond
  mouth: 0.34, // bouche des entonnoirs, au-dessus de la cuve
  least: 1.5, // (m) de chute sous les palettes, au moins
  keep: 0.95, // vitesse gardée au rebond, au plus
  early: 0.005, // (s) la palette sort avant la bille…
  late: 0.005, // … et rentre après
  move: 0.012,
  air: 0.004, // jour entre deux billes en vol
  sink: 0.03, // (s) elle disparaît dans l'entonnoir
  depths: [0.05, -0.05, 0], // … où elle tombe devant, derrière ou au milieu
  tries: Array.from({ length: 25 }, (_, i) => 0.65 + i * 0.05).sort((a, b) => Math.abs(a - 1.1) - Math.abs(b - 1.1)), // durées essayées, en parts d'une chute libre : les plus naturelles d'abord
};

/** Complète `tower.mint` : births[i].route = { time, vx, vy, vz, span, lane } ; rend { y, floor, z, plates, funnels }, ou null si le cylindre est trop bas. */
export function sorterOf(tower, inst, options = {}) {
  const o = { ...SORTER, ...options };
  const { mint: m, drum: d, vat } = tower;
  const laneOf = new Map();
  for (const l of tower.lanes) for (const track of inst[l.instrument].tracks ?? []) laneOf.set(track, l);
  const top = m.foot[1] + d.y; // la bille quitte le déflecteur
  const y = top - o.fall;
  const floor = vat.top + o.mouth;
  const H = y - floor;
  if (H < o.least || !m.births.length) return null;

  const z = d.z + m.foot[0];
  // Instant où elle touche la palette, et sa vitesse alors.
  const k = m.table.findIndex((p) => p[1] + d.y <= y && p[0] <= m.foot[0] + 1e-6);
  const hit = k * m.dt;
  const speed = (m.table[k - 1][1] - m.table[k][1]) / m.dt;
  const free = Math.sqrt((2 * H) / G);
  const r = m.radius;
  const near = 2 * r + o.air;
  const width = Math.min(0.05, m.step * 0.8);
  const dt = 0.004;
  const { births } = m;
  const prefix = (t) => m.table[Math.min(m.table.length - 1, Math.max(0, Math.round(t / m.dt)))][1] + d.y;
  const longest = free * Math.max(...o.tries);
  const kept = [];
  let missed = 0;
  births.forEach((b, i) => {
    b.route = null;
    const lane = laneOf.get(b.track);
    if (!lane) return void missed++;
    const dx = lane.chain.x - b.x;
    const t0 = b.time + hit;
    // Les autres : déjà en vol, ou encore en chute au-dessus des palettes.
    const flying = [];
    for (let k = kept.length - 1; k >= 0 && kept[k].time > b.time - longest - o.sink; k--) flying.push(kept[k]);
    const falling = [];
    for (let k = i + 1; k < births.length && births[k].time < b.time + longest; k++) falling.push(births[k]);
    const reach = width / 2 + r + 0.004;
    const clear = (vx, vy, vz, T) => {
      const last = T + o.sink;
      const at = (u) => y + vy * u - (G * u * u) / 2;
      // Largeur : x0 + dv·u ; on ne regarde de près que l'intervalle où elle passe sous `gap`.
      const meets = (x0, dv, gap, from, to, test) => {
        let [a, c] = [Math.max(dt, from), Math.min(last, to)];
        if (Math.abs(dv) < 1e-6) {
          if (Math.abs(x0) >= gap) return false;
        } else {
          const [p, q] = [(-gap - x0) / dv, (gap - x0) / dv];
          a = Math.max(a, Math.min(p, q));
          c = Math.min(c, Math.max(p, q));
        }
        if (c < a) return false;
        const n = Math.ceil((c - a) / dt);
        for (let k = 0; k <= n; k++) if (test(n ? a + ((c - a) * k) / n : a)) return true;
        return false;
      };
      const plate = (q, lag) => meets(b.x - q.x, vx, reach, -lag - o.early - o.move, -lag + o.late + o.move, (u) => {
        const py = at(u);
        return py < y + 0.02 && py > y - 0.15;
      });
      const drop = (q, lag) => meets(b.x - q.x, vx, near, -lag - hit, -lag, (u) => Math.hypot(b.x + vx * u - q.x, at(u) - prefix(u + lag + hit), vz * u) < near);
      for (const q of flying) {
        const lag = t0 - q.time - hit; // q touche sa palette à u = −lag
        const f = q.route;
        if (lag < 0 && drop(q, lag)) return false;
        if (plate(q, lag)) return false;
        if (meets(b.x - q.x - f.vx * lag, vx - f.vx, near, -lag, f.span + o.sink - lag, (u) => {
          const w = u + lag;
          return Math.hypot(b.x + vx * u - q.x - f.vx * w, at(u) - (y + f.vy * w - (G * w * w) / 2), vz * u - f.vz * w) < near;
        })) return false;
      }
      for (const q of falling) {
        const lag = t0 - q.time - hit;
        if (plate(q, lag) || drop(q, lag)) return false;
      }
      return true;
    };
    search: for (const depth of o.depths)
      for (const part of o.tries) {
        const T = free * part;
        const [vx, vy, vz] = [dx / T, (G * T) / 2 - H / T, depth / T];
        if (Math.hypot(vx, vy) > o.keep * speed || !clear(vx, vy, vz, T)) continue;
        b.route = { vx, vy, vz, span: T, lane, tilt: Math.atan2(vx, vy + speed) };
        break search;
      }
    if (b.route) kept.push(b);
    else missed++;
  });
  // (Un accord trop serré : la note qui ne trouve pas de vol libre ne frappe pas de bille.)
  births.splice(0, births.length, ...kept);
  // Une palette par hauteur ; un entonnoir par voie.
  const plates = new Map();
  for (const b of births) {
    if (!b.route) continue;
    const key = b.x.toFixed(4);
    if (!plates.has(key)) plates.set(key, { x: b.x, hits: [] });
    plates.get(key).hits.push({ time: b.time + hit, tilt: b.route.tilt, track: b.track });
  }
  const funnels = tower.lanes.map((l) => ({ x: l.chain.x, instrument: l.instrument, lands: births.filter((b) => b.route?.lane === l).map((b) => b.time + hit + b.route.span).sort((p, q) => p - q) }));
  m.hit = hit;
  m.high = y;
  m.longest = Math.max(m.span, hit + longest + o.sink);
  return { options: o, y, floor, z, hit, speed, width, missed, plates: [...plates.values()], funnels };
}

/** Une palette à l'instant t : { out: 0 rentrée … 1 sous la bille, tilt } */
export function plateAt({ options: o }, { hits }, t) {
  const i = Math.min(hits.length - 1, lowerBound(hits, t - o.late - o.move, (h) => h.time));
  const { time, tilt } = hits[i];
  const u = t < time ? (t - time + o.early + o.move) / o.move : (time + o.late + o.move - t) / o.move;
  return { out: Math.max(0, Math.min(1, u)), tilt };
}
