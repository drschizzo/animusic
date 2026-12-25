// Rangée sans machines à elle : dans la machine unique (voir tower.js), l'alimentation et le retour de
// chaque instrument font partie du circuit commun. Module pur (sans Three.js).

import { fillet, polyline, buildStation, maxConcurrent, GRAVITY } from './ballistics.js';

const near = (a, b) => Math.abs(a - b) < 1e-6;

/**
 * Retire l'élévateur, la descente et le parcours de retour d'une rangée, et choisit de quel côté elle est
 * servie. Il reste la rampe, ouverte côté `side` (−1 : x négatifs), et le collecteur, ouvert de l'autre.
 * Modifie la rangée en place.
 */
export function bareRow(row, side) {
  const R = row.options.pipeRadius;
  const [In0, yc, zc] = row.loop[0];
  const Out0 = row.backAt;
  const [, ym, zm] = row.loop[row.loop.length - 1];
  const [In, Out] = [In0, Out0].sort((a, b) => (a - b) * -side);
  const flip = In !== In0;
  const swap = (p) => (!flip ? p : near(p[0], In0) ? [Out0, p[1], p[2]] : near(p[0], Out0) ? [In0, p[1], p[2]] : p);
  row.loop = fillet([[In, yc, zc], [Out, yc, zc], [Out, yc, zm], [Out, ym, zm], [In, ym, zm]], 0.15);
  row.backAt = Out;
  row.dir = Math.sign(Out - In);
  row.posts = [[In, ym - R, zm], [Out, yc - R, zm]];
  row.strut = [[In, yc, zm], [In, yc, zc]];
  if (row.pipes) row.pipes = row.pipes.map((seg) => seg.map(swap));
  if (row.columns) row.columns = row.columns.map((c) => c.map(swap));
  // Bouts du circuit commun : la bille entre par la rampe, ressort du collecteur.
  row.risers = { feed: [[In, ym, zm]], back: [[Out, yc, zc]] };
  row.machines = null;
  row.ports = { feed: [In, ym, zm], back: [Out, yc, zc] };
  const zs = row.stations.flatMap((st) => [st.mouth, st.catch, st.hit, ...(st.kick ? [st.kick.at] : [])]).map((p) => p[2]);
  Object.assign(row.extent, {
    minX: Math.min(In, Out) - R,
    maxX: Math.max(In, Out) + R,
    minZ: Math.min(zm - R, zc - R, ...zs) - 0.12,
    frontZ: Math.max(zm + R, zc + R, ...zs) + 0.12,
    ride: null,
  });
  return row;
}

const unit = (a) => {
  const l = Math.hypot(...a) || 1;
  return a.map((v) => v / l);
};
const same = (a, b) => Math.abs(a[1] - b[1]) < 1e-3 && Math.abs(a[2] - b[2]) < 1e-3;
const GATE = { behind: 0.24, above: 0.17, hide: 0.09, start: 0.35 };

/**
 * Lâcher d'une station : la bille ne monte plus d'une buse, elle tombe d'une trappe. Sur une cible
 * horizontale (touche, coupelle), la parabole d'arrivée ne change pas : on la remonte jusqu'à son sommet, où
 * la bille quitte sa goulotte à l'horizontale. Sur une cible verticale (corde, cloche), on cherche l'arrivée
 * la plus plongeante dont le rebond tombe encore dans le cornet. Null si rien ne convient.
 */
function dropOf(st) {
  const [x, y, z] = st.hit;
  const e = st.restitution;
  if (st.cup) {
    // La coupelle retient la bille : son arrivée est libre, une chute courte et presque droite.
    const s = Math.sign(st.vIn[2]) || 1;
    const vIn = [0, -2.9, s * 1.3];
    const T = -vIn[1] / GRAVITY;
    return { vIn, vOut: st.vOut, vCatch: st.vCatch, flightOut: st.flightOut, T, v0: [0, 0, vIn[2]], mouth: [x, y + 0.5 * GRAVITY * T * T, z - vIn[2] * T] };
  }
  if (st.normal[1] > 0.7) {
    const T = -st.vIn[1] / GRAVITY;
    if (T < 0.12 || Math.abs(st.vIn[2]) < 0.3) return null;
    return { vIn: st.vIn, vOut: st.vOut, vCatch: st.vCatch, flightOut: st.flightOut, T, v0: [0, 0, st.vIn[2]], mouth: [x, y + 0.5 * GRAVITY * T * T, z - st.vIn[2] * T] };
  }
  if (Math.abs(st.normal[2]) < 0.9) return null;
  const s = Math.sign(st.normal[2]);
  const drop = y - st.catch[1];
  const reach = (st.catch[2] - z) * s;
  const m = unit(st.vCatch);
  for (let vy = 3.4; vy >= 1; vy -= 0.1) {
    const t = (Math.sqrt(vy * vy + 2 * GRAVITY * drop) - vy) / GRAVITY;
    const vz = reach / t / e;
    if (!(t > 0.03) || vz < 1.2 || vz > 4.2) continue;
    const vCatch = [0, -vy - GRAVITY * t, s * e * vz];
    if (unit(vCatch).reduce((q, v, k) => q + v * m[k], 0) < Math.cos(0.5)) continue;
    const T = vy / GRAVITY;
    return { vIn: [0, -vy, -s * vz], vOut: [0, -vy, s * e * vz], vCatch, flightOut: t, T, v0: [0, 0, -s * vz], mouth: [x, y + 0.5 * GRAVITY * T * T, z + s * vz * T] };
  }
  return null;
}

/**
 * Fait tomber d'en haut les billes d'une rangée déjà dépouillée (voir bareRow) : une goulotte commune court
 * au-dessus des cibles, et chaque cible a sa trappe. Modifie la rangée en place ; faux (rangée intacte) si une
 * station ne s'y prête pas : elle garde alors sa rampe et ses buses.
 */
export function gateRow(row) {
  const sts = row.stations;
  const above = (st) => st.feed.points[0][1] > st.hit[1] + 0.25; // déjà servie d'en haut (touches)
  const drops = sts.map((st) => (above(st) && !st.kick ? 'kept' : dropOf(st)));
  if (drops.some((d) => !d)) return false;
  // Une goulotte par rang : au-dessus de sa trappe la plus haute, derrière les bouches.
  const rank = (st) => st.tier ?? 0;
  const tops = new Map();
  sts.forEach((st, i) => {
    const d = drops[i];
    if (d === 'kept') return;
    const back = -Math.sign(d.v0[2]);
    const c = tops.get(rank(st)) ?? { y: -Infinity, z: back > 0 ? -Infinity : Infinity, back };
    c.y = Math.max(c.y, d.mouth[1] + GATE.above);
    c.z = back > 0 ? Math.max(c.z, d.mouth[2] + GATE.behind) : Math.min(c.z, d.mouth[2] - GATE.behind);
    tops.set(rank(st), c);
  });
  const drains = [];
  const ramps = [];
  const known = (list, p) => list.find((q) => same(q, p)) ?? (list.push(p), p);
  sts.forEach((st, i) => {
    const d = drops[i];
    if (d !== 'kept') {
      const c = tops.get(rank(st));
      const M = d.mouth;
      const feed = fillet([[M[0], c.y, c.z], [M[0], M[1] + 0.03, c.z - c.back * 0.02], [M[0], M[1], M[2] + c.back * 0.09], M], 0.06, 0.015);
      const speed = Math.abs(d.v0[2]);
      const strike = { hit: st.hit, normal: st.normal, vIn: d.vIn, v0: d.v0, mouth: M, vOut: d.vOut, catch: st.catch, vCatch: d.vCatch, flightIn: d.T, flightOut: d.flightOut, restitution: st.restitution };
      const path = polyline(feed);
      const made = buildStation(strike, { ballRadius: st.ballRadius, feed, drain: st.drain.points, hide: GATE.hide, hideOut: st.hideOut, feedSpeeds: path.cum.map((s) => speed * (GATE.start + (1 - GATE.start) * (s / path.length))) });
      // Une bille trop proche de la précédente la toucherait dans la chute : sa note se joue sans elle.
      let last = -Infinity;
      if (st.cup) {
        // La coupelle éjecte sa bille assez tôt pour que la suivante, qui tombe, ne la rencontre pas.
        const need = made.minGap + 0.02;
        const out = [];
        for (const h of st.shots) {
          const prev = out[out.length - 1];
          if (prev && h.time - prev.time < need + 0.05) continue;
          if (prev) prev.hold = Math.min(prev.hold, h.time - prev.time - need);
          out.push(h);
        }
        st.shots = out;
      } else {
        const need = made.minGap;
        st.shots = st.shots.filter((h) => h.time - last >= need && ((last = h.time), true));
        st.minGap = need;
      }
      const { vIn, v0, mouth, vOut, vCatch, flightIn, flightOut, feed: f, drain, speedIn, speedOut, hideIn, hideOut, before, after } = made;
      Object.assign(st, { vIn, v0, mouth, vOut, vCatch, flightIn, flightOut, feed: f, drain, speedIn, speedOut, hideIn, hideOut, before, after, kick: undefined });
    }
    // Rendue par son cornet, une bille peut devoir attendre une place dans le collecteur : elle le fait assez haut
    // pour laisser passer les autres, puis y descend à leur allure.
    st.hideOut = Math.min(st.hideOut, Math.max(0.02, st.drain.length - 3.4 * st.ballRadius - 0.05));
    st.after = st.flightOut + st.hideOut / st.speedOut;
    known(ramps, st.feed.points[0]);
    known(drains, st.drain.points[st.drain.points.length - 1]);
  });
  const kept = new Set(sts.flatMap((st) => st.shots.map((h) => `${row.stations.indexOf(st)} ${h.time}`)));
  const holds = new Map(sts.flatMap((st, i) => st.shots.map((h) => [`${i} ${h.time}`, h.hold])));
  row.shots = row.shots.filter((h) => kept.has(`${h.index} ${h.time}`)).map((h) => (h.hold === undefined ? h : { ...h, hold: holds.get(`${h.index} ${h.time}`) }));
  row.maxBalls = maxConcurrent(row.shots);
  row.before = Math.max(...sts.map((st) => st.before));
  row.after = Math.max(...sts.map((st) => st.after)) + Math.max(0, ...row.shots.map((s) => s.hold ?? 0));
  const In = row.ports.feed[0];
  const Out = row.ports.back[0];
  const top = ramps.reduce((a, b) => (b[1] > a[1] ? b : a));
  const [, yc, zc] = row.ports.back;
  const R = row.options.pipeRadius;
  Object.assign(row, {
    gated: true,
    remote: true, // la vue de la rangée ne dessine que les cornets et le collecteur
    loop: [[In, yc, zc], [Out, yc, zc]],
    pipes: drains.filter((d) => !near(d[1], yc) || !near(d[2], zc)).flatMap((d) => [[[In, d[1], d[2]], [Out, d[1], d[2]]], [[Out, d[1], d[2]], [Out, yc, zc]]]),
    posts: [[In, yc, zc], [Out, yc, zc]],
    strut: null,
    ramps: [top, ...ramps.filter((r) => r !== top)].map(([, y, z]) => [y, z]),
  });
  row.ports.feed = [In, top[1], top[2]];
  const zs = sts.flatMap((st) => [st.mouth[2], st.catch[2], st.hit[2]]);
  Object.assign(row.extent, {
    maxZ: Math.max(...drains.map((d) => Math.abs(d[2]))) + R,
    minZ: Math.min(...zs, ...ramps.map((r) => r[2])) - 0.12,
    frontZ: Math.max(...zs, ...ramps.map((r) => r[2])) + 0.12,
    gateTop: top[1] + 0.12,
  });
  return true;
}
