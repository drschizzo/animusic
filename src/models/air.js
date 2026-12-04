// Réseau d'air comprimé : module pur (sans Three.js), en coordonnées de la scène.
//
// Toute bille est tirée par une bouffée d'air. L'air vient des compresseurs des salles des
// machines (entraînés par les machines à vapeur), monte au mur du fond et remplit le
// collecteur, une grosse conduite qui court le long du mur, tout en haut. De là, une branche
// par consommateur part du mur, file au-dessus de la scène (plus haut que tout instrument et
// que toute trajectoire de bille), et descend à la verticale jusqu'à sa cuve, posée au sol
// à côté de lui. Une courte conduite relie la cuve au bloc de soupapes du consommateur :
//   instrument joué de près : la rampe de ses buses (par l'estrade) ;
//   rang du fond : sa batterie de tubes ;
//   marimba : la tourelle (la cuve est suspendue au-dessus d'elle) ;
//   batterie (kit) : ses fûts.
// Chaque tir consomme de l'air : le manomètre de la cuve baisse, et une onde part du
// collecteur et descend la branche jusqu'à la cuve, qu'elle remplit en arrivant. Les
// compresseurs pompent d'autant plus vite que la machine tire beaucoup.
//
// Les branches sont parallèles (un peigne, dans l'axe de la scène) ; deux branches qui se
// croiseraient passent à des hauteurs différentes. Les cuves sont posées avant le tracé du
// réseau de tapis, qui les contourne ; leur descente ne frôle aucune trajectoire de bille.

import { floorGrid, TRUNK_DEFAULTS } from './trunks.js';
import { stationBall } from './ballistics.js';
import { ballPosition } from './choreography.js';
import { lowerBound } from '../core/util.js';

export const AIR_DEFAULTS = {
  wallGap: 1.0, // (m) du bord de la scène au mur du fond (la conque)
  wallInset: 0.45, // (m) le collecteur et les montées courent à cette distance devant le mur
  headerR: 0.15, // rayon du collecteur
  branchR: 0.075, // rayon d'une branche et de sa descente
  tankR: 0.24, // cuve : rayon…
  tankH: 0.95, // … et hauteur
  feedY: 0.32, // hauteur de la conduite cuve → consommateur
  above: 0.5, // (m) les branches passent à cette hauteur au-dessus du plus haut obstacle
  levelStep: 0.3, // (m) écart de hauteur entre deux niveaux de branches
  apart: 0.5, // (m) deux branches plus proches (en plan) ne sont pas au même niveau
  clear: 0.22, // (m) marge entre une descente et une trajectoire de bille
  speed: 9, // (m/s) vitesse de l'onde dans les conduites
  draw: 0.12, // baisse de pression d'un tir (part de la pleine pression)
  refill: 3, // (1/s) remontée de la pression une fois l'onde arrivée
  towerTankY: 3.6, // (m) bas de la cuve suspendue au-dessus de la tourelle
  towerFeedY: 1.6, // (m) la conduite descend dans la tourelle jusqu'à cette hauteur
};

/**
 * Consommateurs d'air de l'ensemble, avec les instants de leurs tirs (triés).
 * @returns [{ kind: 'row'|'battery'|'tower'|'kit', instrument, track, rect, shots }]
 */
function consumersOf(ensemble) {
  const out = [];
  ensemble.instruments.forEach((ins, k) => {
    const track = ins.mainTrack ?? ins.tracks?.[0] ?? 0;
    const sorted = (list) => list.filter(Number.isFinite).sort((a, b) => a - b);
    if (ins.kind === 'balls') {
      // Les canons de la tourelle : la conduite d'air se partage entre eux, au centre du plateau.
      const spokes = (ins.model.launchers ?? []).map((l) => [l.pivot[0], l.pivot[2]]);
      if (ins.model.balls?.length) out.push({ kind: 'tower', instrument: k, track, spokes, shots: sorted(ins.model.balls.map((b) => b.launch)) });
      return;
    }
    const g = ins.footprint;
    if (!g) return;
    if (ins.kind === 'drums' && ins.model.player === 'balls') {
      out.push({ kind: 'kit', instrument: k, track, rect: g, shots: sorted(ins.model.shots.map((s) => s.time - s.station.flightIn)) });
      return;
    }
    const row = ins.model.row;
    if (!row) return;
    if (ins.battery !== undefined && ensemble.passes) {
      const b = ensemble.passes.batteries[ins.battery];
      out.push({ kind: 'battery', instrument: k, battery: ins.battery, track, rect: { center: b.center, yaw: b.yaw, halfW: b.halfW, halfD: b.halfD }, shots: [...b.launchTimes] });
      return;
    }
    out.push({ kind: 'row', instrument: k, track, rect: g, shots: sorted(row.shots.map((s) => s.time - s.station.flightIn)) });
  });
  return out;
}

/**
 * Points des trajectoires de billes qui passent au large des estrades (lobs des batteries,
 * vols du marimba), rangés par cases de 1 m au sol : une descente ne doit pas les frôler.
 */
function flightIndex(ensemble) {
  const cells = new Map();
  let top = 0;
  const add = (p, r) => {
    top = Math.max(top, p[1] + r);
    const key = Math.floor(p[0]) * 4096 + Math.floor(p[2]);
    (cells.get(key) ?? cells.set(key, []).get(key)).push([p[0], p[1], p[2], r]);
  };
  const p = [0, 0, 0];
  for (const c of ensemble.passes?.cannons ?? [])
    for (const st of c.stations)
      if (st)
        for (let dt = -st.flightIn; dt < st.flightOut; dt += 0.02) {
          stationBall(st, dt, p);
          add(p, st.ballRadius);
        }
  // Pièces suspendues des passerelles (poutre, tiges, colonne) : les descentes les évitent,
  // les branches passent au-dessus.
  for (const b of ensemble.passes?.batteries ?? []) for (const [x, y, z, r] of b.solids ?? []) add([x, y, z], r);
  const tower = ensemble.instruments.find((i) => i.kind === 'balls')?.model;
  if (tower?.balls?.length) {
    // Les vols du marimba se ressemblent tous : un échantillon suffit.
    const every = Math.max(1, Math.floor(tower.balls.length / 400));
    for (let i = 0; i < tower.balls.length; i += every) {
      const ball = tower.balls[i];
      for (let t = ball.launch; t < ball.end; t += 0.03) {
        ballPosition(tower, ball, t, p);
        add(p, tower.options.ballRadius);
      }
    }
  }
  /** Vrai si un cylindre vertical (x, z, rayon r, de y0 à y1) passe au large de toutes les trajectoires. */
  const clearOf = (x, z, r, y0, y1, margin) => {
    for (let i = Math.floor(x - 2); i <= Math.floor(x + 2); i++)
      for (let k = Math.floor(z - 2); k <= Math.floor(z + 2); k++)
        for (const [px, py, pz, pr] of cells.get(i * 4096 + k) ?? []) if (py + pr > y0 && py - pr < y1 && Math.hypot(px - x, pz - z) < r + pr + margin) return false;
    return true;
  };
  return { top, clearOf };
}

/** Passage repère d'une emprise ({ center, yaw }) → scène. */
const atRect = (g, lx, lz) => {
  const c = Math.cos(g.yaw);
  const s = Math.sin(g.yaw);
  return [g.center[0] + c * lx + s * lz, g.center[1] - s * lx + c * lz];
};

/** Point de l'emprise le plus proche de (x, z), un peu à l'intérieur (la conduite y entre). */
function into(g, x, z, depth = 0.25) {
  const c = Math.cos(g.yaw);
  const s = Math.sin(g.yaw);
  const dx = x - g.center[0];
  const dz = z - g.center[1];
  let lx = c * dx - s * dz;
  let lz = s * dx + c * dz;
  // Sur le bord le plus proche, enfoncé de `depth`.
  const ex = g.halfW - Math.abs(lx);
  const ez = g.halfD - Math.abs(lz);
  if (ex < ez) lx = Math.sign(lx) * (g.halfW - depth);
  else lz = Math.sign(lz) * (g.halfD - depth);
  lx = Math.max(-g.halfW + depth, Math.min(g.halfW - depth, lx));
  lz = Math.max(-g.halfD + depth, Math.min(g.halfD - depth, lz));
  return atRect(g, lx, lz);
}

/**
 * Pose les cuves (à appeler avant le tracé du réseau de tapis, qui les contournera) et trace
 * les branches.
 * @returns { options, consumers: [{ …, tank: [x, z] | null, level, y, path, feed }], header, wallR, yTop }
 */
export function planAir(ensemble, options = {}) {
  const o = { ...AIR_DEFAULTS, ...options };
  const wallR = ensemble.stageRadius + o.wallGap;
  const consumers = consumersOf(ensemble);
  const flights = flightIndex(ensemble);
  const tops = ensemble.instruments.map((i) => i.footprint?.top ?? 0);
  const yTop = Math.max(flights.top, ...tops, o.towerTankY + o.tankH) + o.above;
  const grid = floorGrid(ensemble, TRUNK_DEFAULTS);
  const tanks = [];
  const free = (x, z) => {
    const r = o.tankR + 0.18;
    const [ci, cj] = grid.toCell(x, z);
    const n = Math.ceil(r / grid.cell);
    for (let i = ci - n; i <= ci + n; i++)
      for (let j = cj - n; j <= cj + n; j++) {
        if (Math.hypot(i * grid.cell - x, j * grid.cell - z) > r) continue;
        if (!grid.inside(i, j) || grid.blocked[grid.index(i, j)]) return false;
      }
    if (tanks.some(([tx, tz]) => Math.hypot(tx - x, tz - z) < 2 * o.tankR + 0.45)) return false;
    // Devant le mur, avec la place de sa branche.
    return Math.hypot(x, z) < wallR - 1.2;
  };
  const dropClear = (x, z) => flights.clearOf(x, z, Math.max(o.tankR, o.branchR), 0, yTop + 4, o.clear);
  // Poutres des passerelles, échantillonnées tous les 30 cm : leurs suspentes montent au gril (voir
  // passesView), à 45 cm au moins des conduites. Une branche (en plan : de x, au mur, à la cuve) ne
  // longe pas une poutre au point de ne plus laisser de place à ses suspentes.
  const beams = (ensemble.passes?.batteries ?? []).flatMap((b) => {
    if (!b.bridge) return [];
    const [[ax, az], [bx, bz]] = b.bridge.ends;
    const n = Math.max(2, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.3));
    return [Array.from({ length: n + 1 }, (_, i) => [ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n])];
  });
  // Emprises au sol (estrades, batteries) : la conduite d'une cuve à son consommateur, au ras du
  // sol, n'en traverse aucune autre que la sienne.
  const rects = [...ensemble.instruments.map((i) => i.footprint), ...(ensemble.passes?.batteries ?? [])].filter((g) => g?.center);
  const inRect = (g, x, z, m) => {
    const c = Math.cos(g.yaw);
    const s = Math.sin(g.yaw);
    const dx = x - g.center[0];
    const dz = z - g.center[1];
    return Math.abs(c * dx - s * dz) < g.halfW + m && Math.abs(s * dx + c * dz) < g.halfD + m;
  };
  const feedClear = (g, x, z, depth) => {
    const [ex, ez] = into(g, x, z, depth);
    const n = Math.max(2, Math.ceil(Math.hypot(ex - x, ez - z) / 0.1));
    const own = (r) => r === g || (r.center[0] === g.center[0] && r.center[1] === g.center[1]);
    for (let i = 0; i <= n; i++) {
      const [px, pz] = [x + ((ex - x) * i) / n, z + ((ez - z) * i) / n];
      if (rects.some((r) => !own(r) && inRect(r, px, pz, 0.05))) return false;
    }
    return true;
  };
  const hangersFit = (x, z) => {
    const inner = wallR - o.wallInset;
    const z0 = -Math.sqrt(Math.max(1, inner * inner - x * x));
    const near = ([px, pz]) => Math.abs(px - x) < 0.5 && pz > Math.min(z0, z) - 0.5 && pz < Math.max(z0, z) + 0.5;
    return beams.every((pts) => pts.filter((q) => !near(q)).length >= pts.length / 2);
  };

  for (const c of consumers) {
    if (c.kind === 'tower') {
      // Suspendue au-dessus de la tourelle, assez haut pour que les billes du marimba passent dessous.
      let y = o.towerTankY;
      while (y < yTop - o.tankH - 0.3 && !flights.clearOf(0, 0, o.tankR, y - 0.05, y + o.tankH + 0.05, o.clear)) y += 0.2;
      if (!flights.clearOf(0, 0, o.branchR, o.towerFeedY, y, o.clear)) continue;
      c.tank = [0, 0];
      c.tankY = y;
      c.feed = [[0, y, 0], [0, o.towerFeedY, 0]];
      continue;
    }
    const g = c.rect;
    const d = o.tankR + 0.32;
    let spots;
    if (c.kind === 'battery') {
      // Au bout de la ligne des tubes (d'un côté ou de l'autre), ou un peu en retrait (passerelle : près de sa colonne).
      spots = [];
      for (let k = 0; k < 6; k++) for (const sx of [1, -1]) for (const lz of [0, -0.4, 0.4]) spots.push([sx * (g.halfW + d + k * 0.3), lz]);
      // Sinon devant la ligne, côté marimba : les lobs partent tous de l'autre côté.
      for (const lz of [g.halfD + d, g.halfD + d + 0.3, g.halfD + d + 0.6]) for (let lx = -g.halfW; lx <= g.halfW; lx += 0.5) spots.push([lx, lz]);
    } else {
      // Autour de l'estrade : derrière d'abord (le moins vu), puis les côtés, puis devant.
      const W = g.halfW + d;
      const D = g.halfD + d;
      spots = [[0, -D], [-W * 0.6, -D], [W * 0.6, -D], [-W, -D * 0.5], [W, -D * 0.5], [-W, 0], [W, 0], [-W, D * 0.5], [W, D * 0.5], [-W * 0.6, D], [W * 0.6, D], [0, D]];
    }
    // En dernier recours, de plus en plus loin tout autour : jusqu'à 6 m du bord pour une estrade
    // cernée par ses voisines et par un gradin perché derrière elle.
    for (let ring = 0.6; ring <= 6; ring += 0.3)
      for (let a = 0; a < 16; a++) {
        const t = (a / 16) * Math.PI * 2;
        spots.push([Math.cos(t) * (g.halfW + d + ring), Math.sin(t) * (g.halfD + d + ring)]);
      }
    c.tank = null;
    for (const [lx, lz] of spots) {
      const [x, z] = atRect(g, lx, lz);
      if (free(x, z) && dropClear(x, z) && hangersFit(x, z) && feedClear(g, x, z, c.kind === 'battery' ? 0.1 : 0.25)) {
        c.tank = [x, z];
        break;
      }
    }
    if (!c.tank) continue;
    tanks.push(c.tank);
    c.tankY = 0;
    // Conduite cuve → consommateur, à hauteur de soupapes : jusque dans l'estrade (ou la trappe de la batterie).
    const [ex, ez] = into(g, c.tank[0], c.tank[1], c.kind === 'battery' ? 0.1 : 0.25);
    c.feed = [[c.tank[0], o.feedY, c.tank[1]], [ex, o.feedY, ez]];
    // Emprise au sol de la cuve et de sa conduite : le réseau de tapis la contourne.
    const L = Math.hypot(ex - c.tank[0], ez - c.tank[1]);
    c.block = { center: [(ex + c.tank[0]) / 2, (ez + c.tank[1]) / 2], yaw: Math.atan2(-(ez - c.tank[1]), ex - c.tank[0]), halfW: L / 2 + o.tankR, halfD: o.tankR + 0.04 };
  }

  // Branches : un peigne parallèle à l'axe de la scène, du mur du fond jusqu'au-dessus de la cuve.
  const served = consumers.filter((c) => c.tank);
  const inner = wallR - o.wallInset;
  for (const c of served) c.wallZ = -Math.sqrt(Math.max(1, inner * inner - c.tank[0] * c.tank[0]));
  // Niveaux : deux branches voisines en plan, dont les tronçons se chevauchent, passent l'une au-dessus de l'autre.
  const byLength = [...served].sort((a, b) => b.tank[1] - b.wallZ - (a.tank[1] - a.wallZ));
  for (const c of byLength) {
    let level = 0;
    const clash = (other) => other.level === level && Math.abs(other.tank[0] - c.tank[0]) < o.apart;
    while (served.some((other) => other !== c && other.level !== undefined && clash(other))) level++;
    c.level = level;
  }
  const levels = Math.max(0, ...served.map((c) => c.level)) + 1;
  const headerY = yTop + levels * o.levelStep + 0.3;
  for (const c of served) {
    c.y = yTop + c.level * o.levelStep;
    const [x, z] = c.tank;
    const top = c.kind === 'tower' ? c.tankY + o.tankH : o.tankH;
    // De la prise sur le collecteur, en descendant le long du mur, puis au-dessus de la scène, puis à la verticale.
    c.path = [
      [x, headerY, c.wallZ],
      [x, c.y, c.wallZ],
      [x, c.y, z],
      [x, top, z],
    ];
    c.length = c.path.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - c.path[i - 1][0], p[1] - c.path[i - 1][1], p[2] - c.path[i - 1][2]) : 0), 0);
  }
  const xs = served.map((c) => c.tank[0]);
  return { options: o, consumers, wallR, inner, yTop, headerY, span: xs.length ? [Math.min(...xs), Math.max(...xs)] : [0, 0], compressors: [] };
}

/**
 * Compresseurs : un par salle des machines (après le tracé du réseau, qui les place), posé
 * à côté de la machine à vapeur, sa montée jusqu'au collecteur le long du mur.
 */
export function addCompressors(air, trunks, ensemble = null) {
  // Emplacement libre : ni tapis, ni estrade, ni batterie, ni cuve, sur le plateau.
  const rects = [
    ...(ensemble?.instruments ?? []).map((i) => i.footprint).filter(Boolean),
    ...(ensemble?.passes?.batteries ?? []).map((b) => ({ center: b.center, yaw: b.yaw, halfW: b.halfW, halfD: b.halfD })),
    ...air.consumers.filter((c) => c.block).map((c) => c.block),
  ];
  const clearOf = (x, z, r) =>
    !trunks.occupied(x, z, r) &&
    Math.hypot(x, z) < (ensemble?.stageRadius ?? Infinity) - r &&
    rects.every((g) => {
      const [dx, dz] = [x - g.center[0], z - g.center[1]];
      const [c, s] = [Math.cos(g.yaw), Math.sin(g.yaw)];
      return Math.abs(c * dx - s * dz) > g.halfW + r || Math.abs(s * dx + c * dz) > g.halfD + r;
    });
  for (const e of trunks?.engines ?? []) {
    const b = e.box;
    if (!b) continue;
    // Contre la machine, du côté de la coulisse (vers l'extérieur de la scène) de préférence.
    const side = Math.sign((b.x0 + b.x1) / 2) || 1;
    const xc = (b.x0 + b.x1) / 2;
    const zc = (b.z0 + b.z1) / 2;
    const out = side > 0 ? b.x1 : b.x0;
    const back = side > 0 ? b.x0 : b.x1;
    const spots = [];
    for (let d = 0.7; d <= 2.5; d += 0.3) spots.push([out + side * d, zc], [xc, b.z1 + d], [xc, b.z0 - d], [out + side * d, b.z1 + d * 0.5], [back - side * d, zc]);
    const spot = spots.find(([x, z]) => clearOf(x, z, 0.6));
    if (!spot) continue;
    const [x, z] = spot;
    // Sortie d'air sur le flanc de la culasse (le piston occupe l'axe), du côté opposé au volant.
    const ox = x + side * 0.36;
    const wallZ = -Math.sqrt(Math.max(1, air.inner * air.inner - ox * ox));
    air.compressors.push({ at: [x, z], side, path: [[ox, 1.12, z], [ox, air.headerY, z], [ox, air.headerY, wallZ]] });
    air.span = [Math.min(air.span[0], ox), Math.max(air.span[1], ox)];
  }
  return air;
}

/**
 * Pression dans la cuve d'un consommateur à l'instant t (1 = pleine) : chaque tir en prend
 * `draw` ; l'onde de remplissage part du collecteur au tir et, arrivée à la cuve, la
 * pression remonte. Les tirs des 3 dernières secondes comptent.
 */
export function tankPressure(c, t, o = AIR_DEFAULTS) {
  const arrive = (c.length ?? 0) / o.speed;
  let p = 1;
  for (let i = lowerBound(c.shots, t - 3 - arrive); i < c.shots.length && c.shots[i] <= t; i++) {
    const dt = t - c.shots[i];
    p -= o.draw * (dt < arrive ? 1 : Math.exp(-(dt - arrive) * o.refill));
  }
  return Math.max(0.15, p);
}

/**
 * Ondes en route dans la branche d'un consommateur à l'instant t : emit(f) avec f la part du
 * trajet parcourue (0 au collecteur, 1 à la cuve).
 */
export function airWaves(c, t, o = AIR_DEFAULTS, emit) {
  const arrive = (c.length ?? 0) / o.speed;
  if (!arrive) return;
  for (let i = lowerBound(c.shots, t - arrive); i < c.shots.length && c.shots[i] <= t; i++) emit((t - c.shots[i]) / arrive);
}

/** Cadence des compresseurs à l'instant t (tirs par seconde de toute la machine, lissés sur 2 s). */
export function compressorRate(air, t) {
  let n = 0;
  for (const c of air.consumers) n += lowerBound(c.shots, t) - lowerBound(c.shots, t - 2);
  return n / 2;
}

/** Point à la part f d'une polyligne. */
export function along(path, f, out = [0, 0, 0]) {
  let total = 0;
  for (let i = 1; i < path.length; i++) total += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1], path[i][2] - path[i - 1][2]);
  let d = f * total;
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (d <= L || i === path.length - 1) {
      const k = L ? Math.min(1, d / L) : 0;
      out[0] = a[0] + (b[0] - a[0]) * k;
      out[1] = a[1] + (b[1] - a[1]) * k;
      out[2] = a[2] + (b[2] - a[2]) * k;
      return out;
    }
    d -= L;
  }
  return out;
}
