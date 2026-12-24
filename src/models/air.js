// Réseau d'air comprimé : module pur (sans Three.js), en coordonnées de la scène.
//
// Toute bille est tirée par une bouffée d'air. L'air vient des compresseurs des salles des
// machines (entraînés par les machines à vapeur), monte au mur du fond et remplit le
// collecteur, une grosse conduite qui court le long du mur, tout en haut. Trois cuves de zone
// (jardin, centre, cour) sont posées au pied du mur, derrière le bord du plateau, chacune sous
// sa descente du collecteur. De chaque cuve, une conduite file sous le plancher (une rainure
// vitrée, au ras du sol) jusqu'à chaque consommateur de sa zone :
//   instrument joué de près : un bloc de soupapes plaqué contre son estrade ;
//   rang du fond : la rampe d'air de sa batterie ;
//   marimba : le moyeu au centre de la tourelle ;
//   batterie (kit) : un bloc de soupapes contre son estrade.
// Chaque tir consomme de l'air : le manomètre du bloc baisse, une onde part de la cuve et file
// sous le plancher jusqu'au bloc, qu'elle remplit en arrivant ; une autre descend du
// collecteur dans la cuve. Les compresseurs pompent d'autant plus vite que la machine tire
// beaucoup.
//
// Rien ne pend au-dessus de la scène hors les conduites des compresseurs : les cuves sont hors
// du plateau, les conduites au ras du sol ; seuls les blocs de soupapes (contre les estrades)
// sont posés avant le tracé du réseau de tapis, qui les contourne.

import { stationBall } from './ballistics.js';
import { ballPosition } from './choreography.js';
import { lowerBound } from '../core/util.js';

export const AIR_DEFAULTS = {
  wallGap: 1.0, // (m) du bord de la scène au mur du fond (la conque)
  wallInset: 0.45, // (m) le collecteur, ses descentes et les cuves sont à cette distance devant le mur
  headerR: 0.15, // rayon du collecteur
  branchR: 0.075, // rayon d'une descente et des conduites des compresseurs
  zones: [-0.85, 0, 0.85], // (rad) angle des cuves de zone autour du centre, vu de l'avant (0 : au fond)
  tankR: 0.36, // cuve de zone : rayon…
  tankH: 1.7, // … et hauteur
  slotW: 0.07, // largeur de la rainure vitrée d'une conduite sous le plancher
  valveOut: 0.13, // (m) le bloc de soupapes dépasse de la face de l'estrade de tant
  above: 0.5, // (m) le collecteur passe à cette hauteur au-dessus du plus haut obstacle
  clear: 0.22, // (m) marge entre une descente et une trajectoire de bille
  speed: 9, // (m/s) vitesse de l'onde dans les conduites
  draw: 0.12, // baisse de pression d'un tir au bloc de soupapes (part de la pleine pression)
  zoneDraw: 0.03, // … et dans la cuve de zone, partagée
  refill: 3, // (1/s) remontée de la pression une fois l'onde arrivée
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
          if (!stationBall(st, dt, p)) continue;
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

/**
 * Point du bord d'une emprise orientée le plus proche de (x, z) (qui est dehors), et la normale
 * sortante de ce bord : [x, z, nx, nz].
 */
export function nearestOnRect(g, x, z) {
  const c = Math.cos(g.yaw);
  const s = Math.sin(g.yaw);
  const dx = x - g.center[0];
  const dz = z - g.center[1];
  let lx = Math.max(-g.halfW, Math.min(g.halfW, c * dx - s * dz));
  let lz = Math.max(-g.halfD, Math.min(g.halfD, s * dx + c * dz));
  let nx = 0;
  let nz = 0;
  const ox = Math.abs(c * dx - s * dz) - g.halfW;
  const oz = Math.abs(s * dx + c * dz) - g.halfD;
  if (ox > oz) {
    lx = Math.sign(c * dx - s * dz) * g.halfW;
    nx = Math.sign(lx);
  } else {
    lz = Math.sign(s * dx + c * dz) * g.halfD;
    nz = Math.sign(lz);
  }
  return [g.center[0] + c * lx + s * lz, g.center[1] - s * lx + c * lz, c * nx + s * nz, -s * nx + c * nz];
}

/** Point du segment [a, b] le plus proche de p (au sol). */
export function nearestOnSegment(a, b, p) {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
  const L2 = dx * dx + dz * dz || 1;
  const f = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2));
  return [a[0] + dx * f, a[1] + dz * f];
}

const lengthOf = (path) => path.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1], p[2] - path[i - 1][2]) : 0), 0);

/**
 * Pose les cuves de zone et trace les conduites sous le plancher ; les blocs de soupapes (à
 * appeler avant le tracé du réseau de tapis, qui les contournera).
 * @returns { options, zones: [{ tank: [x, z], drop, shots, length }], consumers: [{ …, zone, entry, normal, path, length, block }], header… }
 */
export function planAir(ensemble, options = {}) {
  const o = { ...AIR_DEFAULTS, ...options };
  const wallR = ensemble.stageRadius + o.wallGap;
  const inner = wallR - o.wallInset;
  const consumers = consumersOf(ensemble);
  const flights = flightIndex(ensemble);
  const tops = ensemble.instruments.map((i) => Math.max(i.footprint?.top ?? 0, i.footprint?.ride?.top ?? 0));
  const yTop = Math.max(flights.top, ...tops) + o.above;
  const headerY = yTop + 0.3;
  // Cuves de zone : au pied du mur, sous le collecteur ; décalées si une trajectoire frôle leur descente.
  const zones = o.zones.map((a0) => {
    let a = a0;
    for (const d of [0, 0.06, -0.06, 0.12, -0.12, 0.18, -0.18, 0.24, -0.24, 0.3, -0.3]) {
      const x = inner * Math.sin(a0 + d);
      const z = -inner * Math.cos(a0 + d);
      if (flights.clearOf(x, z, o.tankR, 0, headerY, o.clear)) {
        a = a0 + d;
        break;
      }
    }
    const tank = [inner * Math.sin(a), -inner * Math.cos(a)];
    const drop = [[tank[0], headerY, tank[1]], [tank[0], o.tankH + 0.12, tank[1]]];
    return { angle: a, tank, drop, length: lengthOf(drop), shots: [], draw: o.zoneDraw, consumers: [] };
  });
  for (const c of consumers) {
    // Zone : la cuve la plus proche en angle (le marimba, au centre : la cuve du fond).
    const at = c.kind === 'tower' ? [0, 0] : c.rect.center;
    const a = c.kind === 'tower' ? 0 : Math.atan2(at[0], -at[1]);
    c.zone = zones.reduce((best, z, k) => (Math.abs(z.angle - a) < Math.abs(zones[best].angle - a) ? k : best), 0);
    const zone = zones[c.zone];
    const [tx, tz] = zone.tank;
    if (c.kind === 'tower') {
      c.entry = [0, 0];
      c.normal = [tx, tz].map((v) => v / Math.hypot(tx, tz));
    } else if (c.kind === 'battery') {
      // Le point de la rampe d'air de la batterie le plus proche de la cuve.
      const M = ensemble.passes.batteries[c.battery].manifold ?? [c.rect.center];
      let best = M[0];
      for (let i = 1; i < M.length; i++) {
        const q = nearestOnSegment(M[i - 1], M[i], zone.tank);
        if (Math.hypot(q[0] - tx, q[1] - tz) < Math.hypot(best[0] - tx, best[1] - tz)) best = q;
      }
      c.entry = best;
      const d = Math.hypot(tx - best[0], tz - best[1]) || 1;
      c.normal = [(tx - best[0]) / d, (tz - best[1]) / d];
    } else {
      // Bloc de soupapes contre la face de l'estrade tournée vers la cuve.
      const [ex, ez, nx, nz] = nearestOnRect(c.rect, tx, tz);
      c.entry = [ex, ez];
      c.normal = [nx, nz];
      const out = o.valveOut + 0.05;
      c.block = { center: [ex + (nx * out) / 2, ez + (nz * out) / 2], yaw: Math.atan2(-nz, nx), halfW: out / 2 + 0.04, halfD: 0.2 };
    }
    // Conduite sous le plancher : de la cuve au pied du bloc (ou au raccord de la rampe, au moyeu).
    const foot = c.kind === 'row' || c.kind === 'kit' ? [c.entry[0] + c.normal[0] * o.valveOut, c.entry[1] + c.normal[1] * o.valveOut] : c.entry;
    c.path = [[tx, 0, tz], [foot[0], 0, foot[1]]];
    c.length = lengthOf(c.path);
    zone.consumers.push(c);
    zone.shots.push(...c.shots);
  }
  for (const z of zones) z.shots.sort((a, b) => a - b);
  const xs = zones.map((z) => z.tank[0]);
  return { options: o, zones, consumers, wallR, inner, yTop, headerY, span: [Math.min(...xs), Math.max(...xs)], compressors: [] };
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
  const flights = ensemble && flightIndex(ensemble);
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
    // Plan de scène : les machines sont devant, face au public ; leur compresseur va au bord du
    // plateau, sur le côté, d'où sa montée jusqu'aux cintres ne barre pas les vues d'ensemble.
    if (ensemble?.halls)
      for (const a of [1.45, 1.6, 1.3, 1.15, 1.0, 1.75, 0.85, 0.7]) for (const r of [1, 1.6, 2.4]) spots.push([side * Math.sin(a) * (ensemble.stageRadius - r), -Math.cos(a) * (ensemble.stageRadius - r)]);
    for (let d = 0.7; d <= 2.5; d += 0.3) spots.push([out + side * d, zc], [xc, b.z1 + d], [xc, b.z0 - d], [out + side * d, b.z1 + d * 0.5], [back - side * d, zc]);
    // Son tuyau monte droit au collecteur : à l'écart des lobs, si possible.
    const spot = spots.find(([x, z]) => clearOf(x, z, 0.6) && flights?.clearOf(x + side * 0.36, z, air.options.branchR * 1.3, 0, air.headerY, air.options.clear)) ?? spots.find(([x, z]) => clearOf(x, z, 0.6));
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
 * Pression au bloc d'un consommateur (ou dans une cuve de zone) à l'instant t (1 = pleine) :
 * chaque tir en prend `draw` ; l'onde de remplissage part au tir et, arrivée, la pression
 * remonte. Les tirs des 3 dernières secondes comptent.
 */
export function tankPressure(c, t, o = AIR_DEFAULTS) {
  const arrive = (c.length ?? 0) / o.speed;
  let p = 1;
  for (let i = lowerBound(c.shots, t - 3 - arrive); i < c.shots.length && c.shots[i] <= t; i++) {
    const dt = t - c.shots[i];
    p -= (c.draw ?? o.draw) * (dt < arrive ? 1 : Math.exp(-(dt - arrive) * o.refill));
  }
  return Math.max(0.15, p);
}

/**
 * Ondes en route dans la conduite d'un consommateur (ou la descente d'une cuve de zone) à
 * l'instant t : emit(f) avec f la part du trajet parcourue (0 au départ, 1 à l'arrivée).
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
