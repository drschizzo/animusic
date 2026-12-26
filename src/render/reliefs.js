// Matières cuites en vraie grandeur : chaque carte décrit une surface réelle (vert-de-gris, balanes,
// papier à la cuve, pluie, pierre taillée…) par sa hauteur, d'où l'on tire une fois pour toutes la
// pente et l'occlusion des creux. Un matériau les lit telles quelles (skins.js, places/kit.js) :
// un gros plan y trouve du relief net, un plan large n'y scintille pas.
//
// Une matière = { relief, tint, metres, steep, grit } :
//   relief : r, g : pente (0,5 = plat, ±steep) ; b : occlusion (1 : dégagé) ; a : hauteur 0..1
//   tint   : r, g, b : trois masques propres à la matière ; a : hauteur
// `metres` : côté couvert ; `grit` : rugosité que la pente ajoute quand elle est trop fine pour l'écran.

import { Fn, Loop, abs, atan, cos, dFdx, dFdy, dot, float, floor, fract, length, max, min, mix, normalWorldGeometry, positionWorld, select, sin, smoothstep, step, texture, vec2, vec4 } from 'three/tsl';
import { bake, cellHash, fbm, seeds, wrap } from './bakery.js';

const TAU = 6.2831853;
const made = new Map();

/** `make(at)` → vec4(hauteur 0..1, trois masques) ; `amp` : hauteur en mètres ; `steep` : pente la plus forte notée. */
function matter(name, { metres, amp, steep = 1, size = 2048, grit = 0.15 }, make) {
  if (made.has(name)) return made.get(name);
  const raw = bake(`${name}:brut`, size, size, make, { half: true, passing: true });
  const px = 1 / size;
  const relief = bake(`${name}:relief`, size, size, (at) => {
    const h = (x, y) => texture(raw, at.add(vec2(x * px, y * px))).level(0).r;
    const here = h(0, 0).toVar();
    const per = (amp * size) / metres / 2;
    // (Sobel : la pente d'un pixel seul serait du bruit.)
    const sx = h(1, 0).sub(h(-1, 0)).mul(0.5).add(h(1, 1).sub(h(-1, 1)).add(h(1, -1).sub(h(-1, -1))).mul(0.25)).mul(per);
    const sy = h(0, 1).sub(h(0, -1)).mul(0.5).add(h(1, 1).sub(h(1, -1)).add(h(-1, 1).sub(h(-1, -1))).mul(0.25)).mul(per);
    let shut = float(0);
    for (const [ring, n, share] of [[2.5, 6, 0.3], [7, 8, 0.4], [19, 8, 0.3]])
      for (let k = 0; k < n; k++) {
        const a = ((k + ring * 0.13) / n) * TAU;
        const rise = h(Math.round(Math.cos(a) * ring), Math.round(Math.sin(a) * ring)).sub(here).mul((amp * size) / metres / ring);
        shut = shut.add(rise.max(0).atan().div(TAU / 4).mul(share / n));
      }
    return vec4(vec2(sx, sy).div(steep).mul(0.5).add(0.5).clamp(0, 1), shut.mul(1.9).oneMinus().clamp(0, 1), here.clamp(0, 1));
  });
  const tint = bake(`${name}:teinte`, size, size, (at) => {
    const t = texture(raw, at).level(0);
    return vec4(t.gba.clamp(0, 1), t.r.clamp(0, 1));
  });
  raw.free();
  const m = { name, relief, tint, metres, steep, grit };
  made.set(name, m);
  return m;
}

/** Germe le plus proche d'un semis n × n : [écart x, écart y] en cases, deux tirages. */
const nearest = Fn(([at, n, seed]) => {
  const p = at.mul(n).toVar();
  const best = vec4(9, 9, 0, 0).toVar();
  const far = float(99).toVar();
  Loop({ start: -1, end: 2, type: 'int' }, { start: -1, end: 2, type: 'int' }, ({ i, j }) => {
    const cell = floor(p).add(vec2(float(i), float(j))).toVar();
    const c = vec2(wrap(cell.x, n), wrap(cell.y, n)).toVar();
    const d = p.sub(cell.add(vec2(cellHash(c.x, c.y, seed), cellHash(c.x, c.y, seed.add(1))).mul(0.84).add(0.08))).toVar();
    const q = dot(d, d).toVar();
    const closer = q.lessThan(far);
    best.assign(select(closer, vec4(d, cellHash(c.x, c.y, seed.add(2)), cellHash(c.x, c.y, seed.add(3))), best));
    far.assign(min(far, q));
  });
  return best;
});
const near = (at, n, seed) => nearest(at, float(n), float(seed)).toVar();
const cells = (at, n, seed) => seeds(at, float(n), float(seed)).toVar();
const warp = (at, n, seed, k) => at.add(vec2(fbm(at, n, n, seed, 3), fbm(at, n, n, seed + 50, 3)).sub(0.5).mul(k));
/** Crêtes fines d'un bruit : fissures, veines, filets. */
const crease = (v, w) => smoothstep(w, 0, v.sub(0.5).abs());

/** Fibres : traits courbes jetés au hasard, `grids` = [cases, tirage, demi-largeur, longueur]. */
function strands(at, grids) {
  const out = float(0).toVar();
  for (const [n, seed, thin, long] of grids)
    Loop({ start: -1, end: 2, type: 'int' }, { start: -1, end: 2, type: 'int' }, ({ i, j }) => {
      const cell = floor(at.mul(n)).add(vec2(float(i), float(j))).toVar();
      const c = vec2(wrap(cell.x, float(n)), wrap(cell.y, float(n))).toVar();
      const r = (k) => cellHash(c.x, c.y, float(seed + k));
      const a = r(3).mul(TAU).toVar();
      const dir = vec2(cos(a), sin(a)).toVar();
      const d = at.sub(cell.add(vec2(r(1), r(2))).div(n)).mul(n).toVar();
      const s = dot(d, dir).toVar();
      const bow = s.mul(s).mul(r(5).sub(0.5).mul(1.8)).add(sin(s.mul(7).add(a)).mul(0.03));
      const side = abs(d.x.mul(dir.y).sub(d.y.mul(dir.x)).add(bow));
      const taper = s.abs().div(r(4).mul(long * 0.6).add(long * 0.4)).oneMinus().clamp(0, 1);
      out.assign(max(out, smoothstep(thin * n, 0, side).mul(smoothstep(0, 0.25, taper)).mul(r(6).mul(0.6).add(0.4))));
    });
  return out;
}

// ---- Abysses ----

/** Croûte de sels de cuivre ou de fer : écailles superposées, nodules, piqûres. Masques : poudre claire, bord d'écaille, grain. */
export const crust = () =>
  matter('croute', { metres: 0.9, amp: 0.0032, steep: 1.2 }, (at) => {
    const w = warp(at, 5, 3, 0.09).toVar();
    const body = fbm(w, 6, 6, 11, 6, 0.55).toVar();
    // Écailles : quatre niveaux, à bords francs et rongés.
    const steps = body.mul(9).add(fbm(at, 60, 60, 19, 2).sub(0.5).mul(0.7)).toVar();
    const flake = floor(steps).add(smoothstep(0.05, 0.3, fract(steps))).div(9).toVar();
    const lip = smoothstep(0.32, 0.06, fract(steps));
    const buds = float(0).toVar();
    for (const [n, seed, odds] of [[46, 5, 0.5], [96, 31, 0.45], [170, 67, 0.4]]) {
      const c = cells(w, n, seed);
      const R = c.z.mul(0.25).add(0.2);
      buds.assign(max(buds, smoothstep(1, 0, c.x.div(R)).sqrt().mul(step(odds, c.z)).mul(12 / n + 0.1)));
    }
    const pit = cells(at, 74, 91);
    const holes = smoothstep(0.24, 0.1, pit.x).mul(step(0.62, pit.z));
    const grain = fbm(at, 210, 210, 71, 3, 0.65).toVar();
    const powder = smoothstep(0.35, 0.7, fbm(w, 13, 13, 41, 5, 0.6)).toVar();
    const h = flake.mul(0.62).add(buds.mul(0.6)).add(grain.sub(0.5).mul(0.16)).sub(holes.mul(0.24)).add(0.06);
    return vec4(h, powder.mul(0.75).add(buds.mul(0.6)).add(grain.sub(0.5).mul(0.5)), lip.mul(0.8).add(holes.mul(0.6)), grain);
  });

/** Balanes à plaques cannelées, avec leur opercule, et vers tubicoles. Masques : clarté, présence, cannelure. */
export const cirripeds = () =>
  matter('balanes', { metres: 0.6, amp: 0.011, steep: 2.2 }, (at) => {
    const body = float(0).toVar();
    const tone = float(0).toVar();
    const rib = float(0).toVar();
    const height = float(0).toVar();
    for (const [n, seed, odds] of [[11, 3, 0.42], [19, 29, 0.4], [34, 61, 0.4]]) {
      const c = near(at, n, seed);
      const a = atan(c.y, c.x).toVar();
      const R = c.z.mul(0.2).add(0.25).mul(sin(a.mul(3).add(c.w.mul(TAU))).mul(0.07).add(1)).toVar();
      const u = length(c.xy).div(R).toVar();
      const inside = smoothstep(1, 0.93, u).mul(step(odds, c.w)).toVar();
      // Six plaques, des côtes sur chacune, un cratère en losange fermé par deux valves.
      const plate = abs(sin(a.mul(3).add(c.w.mul(9)))).pow(0.35);
      const ribs = sin(a.mul(26)).mul(0.5).add(0.5);
      const mouth = smoothstep(0.42, 0.34, u);
      const valve = smoothstep(0.3, 0.05, u).mul(smoothstep(0, 0.07, abs(dot(c.xy.div(R), vec2(cos(c.w.mul(TAU)), sin(c.w.mul(TAU)))))).mul(0.6).add(0.4));
      const wall = smoothstep(1, 0.36, u).pow(0.8).mul(plate.mul(0.16).add(0.84)).add(ribs.mul(0.05));
      const cone = mix(wall, float(0.42).add(valve.mul(0.3)), mouth).mul(11 / n);
      const on = inside.mul(body.oneMinus()).toVar();
      const grime = smoothstep(0.75, 1, u);
      tone.assign(mix(tone, mix(plate.mul(0.3).add(ribs.mul(0.12)).add(0.5).sub(grime.mul(0.28)), float(0.12).add(valve.mul(0.3)), mouth).mul(c.z.mul(0.3).add(0.8)), on));
      rib.assign(mix(rib, ribs.mul(mouth.oneMinus()), on));
      height.assign(mix(height, cone.mul(0.85), on));
      body.assign(max(body, inside));
    }
    // Tubes calcaires des vers, qui serpentent entre les balanes.
    const path = fbm(warp(at, 7, 81, 0.05), 5, 5, 97, 2).toVar();
    const worm = crease(path, 0.02).mul(smoothstep(0.5, 0.62, fbm(at, 6, 6, 113, 2))).mul(body.oneMinus()).toVar();
    const grit = fbm(at, 120, 120, 7, 3, 0.6).sub(0.5);
    return vec4(height.add(worm.sqrt().mul(0.22)).add(grit.mul(0.06)).add(0.03), tone.add(worm.mul(0.62)).add(grit.mul(0.35)), max(body, smoothstep(0.1, 0.5, worm)), rib);
  });

/** Nacre : lignes de croissance serrées ou lâches, fines piqûres. Masques : épaisseur de la couche, ligne, voile. */
export const lamellae = () =>
  matter('nacre', { metres: 0.8, amp: 0.0009, steep: 0.35, grit: 0.05 }, (at) => {
    const w = warp(at, 3, 7, 0.16).toVar();
    const flow = fbm(w, 2, 3, 23, 4, 0.45).toVar();
    const line = (k, seed) => {
      const v = flow.mul(k).add(fbm(at, 9, 9, seed, 2).sub(0.5).mul(0.9)).toVar();
      return smoothstep(0, 0.8, fract(v)).mul(smoothstep(1, 0.86, fract(v)));
    };
    const [wide, thin] = [line(24, 5).toVar(), line(92, 9).toVar()];
    const veil = fbm(at, 7, 7, 61, 5, 0.6);
    return vec4(wide.mul(0.55).add(thin.mul(0.28)).add(veil.mul(0.12)), flow, wide.oneMinus().mul(0.7).add(thin.oneMinus().mul(0.3)), veil);
  });

/** Sable : grains, éclats de coquilles, brins. Masques : ton du grain, éclat, débris sombres. */
export const grains = () =>
  matter('sable', { metres: 1.6, amp: 0.006, steep: 0.9 }, (at) => {
    const swell = fbm(at, 5, 5, 3, 5, 0.55).toVar();
    const grit = cells(at, 260, 11);
    const c = near(warp(at, 40, 71, 0.004), 30, 41);
    const a = c.w.mul(TAU);
    const q = vec2(c.x.mul(cos(a)).add(c.y.mul(sin(a))), c.y.mul(cos(a)).sub(c.x.mul(sin(a)))).toVar();
    const shard = smoothstep(0.3, 0.24, length(q.mul(vec2(1, c.z.mul(1.6).add(1.2))))).mul(step(0.8, c.z)).toVar();
    const twig = strands(at, [[9, 21, 0.0011, 0.6], [17, 57, 0.0007, 0.5]]).toVar();
    const h = swell.mul(0.5).add(grit.x.oneMinus().mul(0.13)).add(shard.mul(q.x.mul(0.5).add(0.32))).add(twig.mul(0.16));
    return vec4(h, grit.z.mul(0.6).add(fbm(at, 22, 22, 83, 4).mul(0.45)), shard.mul(c.w.mul(0.5).add(0.5)), twig);
  });

// ---- Papier ----

/** Papier à la cuve : dents du feutre, fibres couchées, nuage de la pâte. Masques : nuage, fibres claires, éclats teintés. */
export const pulp = () =>
  matter('papier', { metres: 0.62, amp: 0.0011, steep: 0.55, grit: 0.02 }, (at) => {
    const cloud = fbm(at, 9, 9, 3, 6, 0.6).toVar();
    // Grain du feutre : creux arrondis, serrés, un peu réguliers.
    const tooth = cells(warp(at, 30, 13, 0.012), 88, 17);
    const felt = smoothstep(0.1, 0.75, tooth.x).toVar();
    const light = strands(at, [[13, 5, 0.0009, 0.62], [22, 37, 0.0006, 0.6], [31, 71, 0.00045, 0.55]]).toVar();
    const deep = strands(at, [[17, 105, 0.0006, 0.5], [29, 141, 0.0004, 0.5]]);
    const tooth2 = fbm(at, 150, 150, 29, 3, 0.65).toVar();
    const h = felt.mul(0.3).add(light.mul(0.34)).add(tooth2.sub(0.5).mul(0.34)).add(cloud.mul(0.3)).sub(deep.mul(0.1));
    return vec4(h, cloud.add(tooth2.sub(0.5).mul(0.35)), light, deep);
  });

// ---- Néon ----

/** Pluie sur une surface lisse : gouttes bombées, étirées, et leurs coulures. Masques : eau, coulure, traces de doigts. */
export const rain = () =>
  matter('pluie', { metres: 0.7, amp: 0.0034, steep: 1.6, grit: 0.05 }, (at) => {
    const water = float(0).toVar();
    const h = float(0).toVar();
    const w = warp(at, 26, 3, 0.012).toVar();
    for (const [n, seed, odds] of [[13, 7, 0.62], [26, 33, 0.5], [54, 59, 0.42], [110, 87, 0.4]]) {
      const c = near(w, n, seed);
      const R = c.z.mul(0.22).add(0.13);
      // (Plus lourde en bas : la goutte pend.)
      const u = length(vec2(c.x, c.y.mul(select(c.y.greaterThan(0), float(0.72), float(1.05))))).div(R).toVar();
      const on = step(odds, c.w);
      // Un ménisque : raide au bord, presque plat dessus.
      const drop = u.mul(u).oneMinus().max(0).sqrt().mul(on).mul(R).mul(13 / n).mul(2.3);
      h.assign(max(h, drop));
      water.assign(max(water, smoothstep(1, 0.9, u).mul(on)));
    }
    const lane = near(vec2(at.x.add(fbm(at, 3, 9, 121, 3).sub(0.5).mul(0.05)), float(0.5)), 17, 131);
    const run = smoothstep(0.1, 0.05, lane.x.abs()).mul(step(0.6, lane.z)).mul(smoothstep(0.42, 0.6, fbm(at, 17, 2, 143, 2))).toVar();
    const smear = fbm(warp(at, 4, 163, 0.1), 5, 14, 151, 5, 0.6);
    return vec4(max(h, run.mul(0.16)), water, run, smear);
  });

/** Bitume : granulats noyés dans le liant, fissures. Masques : ton du caillou, liant, fissure. */
export const asphalt = () =>
  matter('bitume', { metres: 1.5, amp: 0.006, steep: 1.1 }, (at) => {
    const a = cells(at, 74, 3);
    const b = cells(at, 150, 37);
    const stone = smoothstep(0.04, 0.24, a.y.sub(a.x)).mul(step(0.3, a.z)).toVar();
    const chip = smoothstep(0.05, 0.24, b.y.sub(b.x)).mul(0.5).toVar();
    const broad = fbm(at, 4, 4, 17, 5).toVar();
    const crack = crease(fbm(warp(at, 9, 61, 0.05), 3, 3, 71, 4), 0.009).mul(smoothstep(0.48, 0.6, fbm(at, 3, 3, 93, 2))).toVar();
    const h = max(stone.mul(a.z.mul(0.35).add(0.35)), chip.mul(0.5)).add(broad.mul(0.3)).sub(crack.mul(0.5)).add(0.05);
    return vec4(h, mix(b.z.mul(0.5), a.z, stone), max(stone, chip).oneMinus(), crack);
  });

// ---- Temple ----

/** Calcaire dressé à la gradine : coups d'outil, pores, éclats, lits de coquilles. Masques : ton, crasse des creux, lit. */
export const ashlar = () =>
  matter('calcaire', { metres: 2.2, amp: 0.0075, steep: 1.2 }, (at) => {
    const broad = fbm(at, 3, 3, 3, 6, 0.55).toVar();
    // Coups de gradine : par plages, chacune sa direction.
    const patch = near(warp(at, 6, 23, 0.06), 7, 29);
    const a = patch.z.sub(0.5).mul(1.5).add(0.8);
    const t = at.mul(150).toVar();
    const along = t.x.mul(cos(a)).add(t.y.mul(sin(a)));
    const across = t.y.mul(cos(a)).sub(t.x.mul(sin(a)));
    const jitter = fbm(at, 30, 30, 43, 3).sub(0.5).mul(5);
    const tool = sin(across.mul(1.5).add(jitter)).mul(0.5).add(0.5).mul(smoothstep(0.15, 0.6, sin(along.mul(0.22).add(jitter)).mul(0.5).add(0.5)));
    const worn = smoothstep(0.42, 0.66, fbm(at, 8, 8, 47, 4)).toVar();
    const pores = float(0).toVar();
    for (const [n, seed, odds] of [[40, 5, 0.75], [95, 35, 0.62], [180, 65, 0.6]]) {
      const c = cells(warp(at, 40, 77, 0.006), n, seed);
      pores.assign(max(pores, smoothstep(c.z.mul(0.3).add(0.06), 0.05, c.x).mul(step(odds, c.z))));
    }
    // Éclats : le bord d'une plaque partie, franc d'un côté.
    const chip = fbm(warp(at, 14, 87, 0.03), 7, 7, 91, 5, 0.6).toVar();
    const lost = smoothstep(0.6, 0.625, chip).toVar();
    const bed = fbm(at.add(vec2(0, broad.mul(0.05))), 2, 26, 101, 4, 0.6).toVar();
    const grit = fbm(at, 260, 260, 111, 2, 0.6).toVar();
    const h = broad.mul(0.36).add(tool.mul(worn.oneMinus()).mul(lost.oneMinus()).mul(0.13)).sub(pores.mul(0.26)).sub(lost.mul(chip.mul(0.7).sub(0.2))).add(grit.sub(0.5).mul(0.12)).add(bed.mul(0.1)).add(0.25);
    return vec4(h, bed.mul(0.45).add(broad.mul(0.35)).add(grit.mul(0.2)).add(lost.mul(0.14)), pores.max(smoothstep(0.03, 0, chip.sub(0.6).abs()).mul(0.8)), broad);
  });

/** Mousse : coussins bombés, faits de brins serrés. Masques : pointe des brins, coussin, brindilles. */
export const moss = () =>
  matter('mousse', { metres: 0.7, amp: 0.02, steep: 2 }, (at) => {
    const w = warp(at, 12, 3, 0.04).toVar();
    const big = cells(w, 9, 7);
    const mid = cells(w, 21, 27);
    const cushion = smoothstep(1, 0, big.x).sqrt().mul(0.5).add(smoothstep(0.95, 0, mid.x).sqrt().mul(0.3)).toVar();
    const a = cells(warp(at, 60, 41, 0.012), 118, 47);
    const b = cells(at, 210, 77);
    const tip = smoothstep(0.65, 0, a.x).mul(0.7).add(smoothstep(0.7, 0, b.x).mul(0.4)).toVar();
    return vec4(cushion.mul(0.72).add(tip.mul(0.24)), tip.mul(a.z.mul(0.5).add(0.6)), cushion, strands(at, [[15, 95, 0.0011, 0.45]]));
  });

/** Métal battu : chaque coup de marteau laisse sa facette creuse. Masques : poli de la facette, arête, ton. */
export const planished = () =>
  matter('martele', { metres: 0.55, amp: 0.0013, steep: 0.5, grit: 0.06 }, (at) => {
    const w = warp(at, 7, 3, 0.03).toVar();
    const a = cells(w, 17, 7);
    const b = cells(w, 27, 31);
    const edge = smoothstep(0.16, 0, a.y.sub(a.x)).toVar();
    const fine = fbm(at, 90, 90, 41, 3).toVar();
    const h = a.x.mul(a.x).mul(0.75).add(b.x.mul(b.x).mul(0.18)).add(a.z.mul(0.08)).add(fine.sub(0.5).mul(0.05));
    return vec4(h, a.z, edge, fbm(at, 5, 5, 61, 5, 0.6));
  });

/** Pierre dure sciée et polie : veines ramifiées, nuages, cristaux. Masques : veine, nuage, cristal. */
export const veined = () =>
  matter('veines', { metres: 1.7, amp: 0.0006, steep: 0.2, grit: 0.02 }, (at) => {
    const w = warp(warp(at, 3, 3, 0.2), 9, 23, 0.05).toVar();
    const v = (n, seed, thick) => crease(fbm(w, n, n, seed, 5, 0.5), thick);
    const vein = max(v(2, 31, 0.012), max(v(4, 47, 0.008).mul(0.75), v(9, 59, 0.012).mul(0.4))).toVar();
    const cloud = fbm(w, 5, 5, 71, 6, 0.58).toVar();
    const c = cells(at, 90, 83);
    return vec4(float(0.6).sub(vein.mul(0.4)).add(cloud.mul(0.1)), vein, smoothstep(0.25, 0.75, cloud), smoothstep(0.5, 0.1, c.x).mul(c.z.pow(3)));
  });

/** Tesselles taillées à la main, chacune un peu de biais, dans leur mortier. Masques : ton, joint, second tirage. */
export const tesserae = () =>
  matter('tesselles', { metres: 0.6, amp: 0.0022, steep: 0.9, grit: 0.05 }, (at) => {
    const bend = warp(at, 4, 3, 0.035).toVar();
    const c = cells(bend, 24, 11);
    const n = near(bend, 24, 11); // (même semis, même tirage de position : l'écart au centre donne le biais)
    const joint = smoothstep(0.13, 0.05, c.y.sub(c.x)).toVar();
    const tilt = n.x.mul(n.z.sub(0.5)).add(n.y.mul(n.w.sub(0.5))).mul(0.7);
    const grit = fbm(at, 160, 160, 41, 3, 0.6);
    return vec4(mix(float(0.72).add(tilt).add(n.z.mul(0.1)), grit.mul(0.3), joint), n.z, joint, n.w);
  });

/** Écorce : plaques étirées, crevasses profondes. Masques : ton, crevasse, lichen. */
export const bark = () =>
  matter('ecorce', { metres: 2, amp: 0.034, steep: 2.4 }, (at) => {
    const w = warp(at, 5, 3, 0.06).toVar();
    const ridge = (nx, ny, seed) => abs(fbm(w, nx, ny, seed, 5, 0.55).sub(0.5)).mul(2);
    const deep = smoothstep(0, 0.22, ridge(13, 3, 11)).toVar();
    const thin = smoothstep(0, 0.3, ridge(34, 9, 31)).toVar();
    const grit = fbm(at, 120, 60, 51, 4, 0.6).toVar();
    const plate = fbm(w, 12, 5, 61, 4).toVar();
    return vec4(deep.mul(0.6).add(thin.mul(0.2)).add(grit.mul(0.14)), plate.mul(0.6).add(grit.mul(0.4)), deep.mul(thin.mul(0.4).add(0.6)).oneMinus(), smoothstep(0.55, 0.68, fbm(at, 8, 8, 81, 5, 0.6)));
  });

/** Litière : feuilles mortes en couches sur la terre, chacune sa nervure. Masques : ton, feuille, teinte. */
export const litter = () =>
  matter('litiere', { metres: 1.8, amp: 0.022, steep: 1.8 }, (at) => {
    const soil = fbm(at, 14, 14, 3, 6, 0.62).toVar();
    const h = soil.mul(0.35).toVar();
    const tone = soil.mul(0.35).toVar();
    const leaf = float(0).toVar();
    const hue = float(0).toVar();
    for (const [n, seed, lift] of [[17, 5, 0.18], [14, 25, 0.3], [11, 45, 0.42], [9, 65, 0.54]]) {
      const c = near(at, n, seed);
      const a = c.w.mul(TAU);
      const q = vec2(c.x.mul(cos(a)).add(c.y.mul(sin(a))), c.y.mul(cos(a)).sub(c.x.mul(sin(a)))).toVar();
      const L = c.z.mul(0.16).add(0.32);
      const u = q.x.div(L).toVar();
      const wide = u.mul(u).oneMinus().max(0).mul(u.mul(0.35).add(1)).mul(L.mul(0.42)).toVar();
      const on = smoothstep(0, 0.02, wide.sub(q.y.abs())).mul(step(0.35, c.w)).toVar();
      const rib = smoothstep(0.02, 0.004, q.y.abs()).max(smoothstep(0.16, 0.05, abs(fract(u.mul(5).sub(q.y.abs().mul(9))).sub(0.5))).mul(0.35)).toVar();
      const curl = q.y.div(wide.max(0.01)).pow(2).mul(0.16).add(u.mul(c.z.sub(0.5)).mul(0.2));
      h.assign(mix(h, float(lift).add(curl).add(rib.mul(0.05)), on));
      tone.assign(mix(tone, c.z.mul(0.55).add(0.3).add(rib.mul(0.2)).sub(soil.sub(0.5).mul(0.3)), on));
      hue.assign(mix(hue, fract(c.z.mul(7.3)), on));
      leaf.assign(max(leaf, on));
    }
    return vec4(h, tone, leaf, hue);
  });

/**
 * Planche de glyphes : 8 × 8 cases gravées, bords usés, fond piqué. Masques : creux, reste de
 * pigment, soleil. La pente vaut pour une case de 1 m : elle ne dépend pas de la taille gravée.
 */
export const carvings = () =>
  matter('glyphes', { metres: 8, amp: 0.05, steep: 2, grit: 0.05 }, (at) => {
    const g = at.mul(8).add(vec2(fbm(at, 40, 40, 3, 3), fbm(at, 40, 40, 13, 3)).sub(0.5).mul(0.05)).toVar();
    const cell = floor(at.mul(8)).toVar();
    const r = (k) => cellHash(cell.x, cell.y, float(k));
    const flip = vec2(step(0.5, r(3)), step(0.5, r(7))).mul(2).sub(1);
    const f = g.sub(cell).sub(0.5).mul(flip).toVar();
    // Gorge arrondie autour de d = 0, de demi-largeur w.
    const cut = (d, w) => d.div(w).pow(2).oneMinus().max(0).sqrt();
    const box = max(f.x.abs(), f.y.abs()).toVar();
    const quarter = select(f.y.abs().greaterThan(f.x.abs()), select(f.y.greaterThan(0), float(0.25), float(0.75)), select(f.x.greaterThan(0), float(0), float(0.5)));
    const within = smoothstep(0.405, 0.395, box);
    const spiral = cut(fract(box.mul(6).add(quarter)).sub(0.5), 0.27).mul(within);
    const R = length(f).toVar();
    const ang = atan(f.y, f.x).toVar();
    const rays = smoothstep(-0.15, 0.25, sin(ang.mul(12))).mul(smoothstep(0.24, 0.27, R)).mul(smoothstep(0.41, 0.37, R));
    const eye = cut(vec2(f.x.abs().sub(0.07), f.y.sub(0.04)).length().sub(0.026), 0.016);
    const mouth = cut(length(vec2(f.x, f.y.add(0.045).mul(1.5))).sub(0.06), 0.018).mul(step(f.y, -0.045));
    const sun = max(cut(R.sub(0.2), 0.026), max(rays, max(eye, mouth))).toVar();
    const nested = cut(fract(box.mul(7)).sub(0.5), 0.27).mul(within);
    const stairs = step(floor(f.x.add(0.4).mul(6)).div(6).sub(0.3), f.y).mul(smoothstep(0.385, 0.375, box)).mul(cut(fract(f.y.mul(6)).sub(0.5), 0.42));
    // Serpent à plumes : une onde qui traverse la case, écailles de part et d'autre.
    const wave = f.y.sub(sin(f.x.mul(10)).mul(0.16)).toVar();
    const snake = max(cut(wave, 0.035), max(cut(wave.abs().sub(0.1), 0.02), cut(fract(f.x.mul(11)).sub(0.5), 0.2).mul(smoothstep(0.045, 0.06, wave.abs())).mul(smoothstep(0.1, 0.085, wave.abs())))).mul(within);
    const h = r(1);
    const mark = select(h.lessThan(0.26), spiral, select(h.lessThan(0.46), sun, select(h.lessThan(0.64), nested, select(h.lessThan(0.82), snake, stairs))));
    const frame = cut(box.sub(0.455), 0.016);
    const wear_ = smoothstep(0.62, 0.36, fbm(at, 21, 21, 23, 5, 0.6)).mul(0.75).add(0.25);
    const groove = max(mark, frame).mul(wear_).toVar();
    const pock = fbm(at, 150, 150, 43, 4, 0.6).toVar();
    return vec4(float(0.8).sub(groove.mul(0.62)).add(pock.sub(0.5).mul(0.12)), groove, smoothstep(0.45, 0.6, fbm(at, 30, 30, 63, 5, 0.6)), step(0.26, h).mul(step(h, 0.46)));
  });

/** Lecture d'une matière au point `q` (m), `gx`, `gy` : écarts de q d'un pixel au suivant. */
export function lay(set, q, gx, gy, { scale = 1, turn = false, shift = 0 } = {}) {
  const spin = (v) => (turn ? vec2(v.x.mul(0.799).sub(v.y.mul(0.602)), v.x.mul(0.602).add(v.y.mul(0.799))) : v);
  const size = set.metres * scale;
  const [at, dx, dy] = [spin(q).div(size).add(shift), spin(gx).toVar(), spin(gy).toVar()];
  const r = texture(set.relief, at).grad(dx.div(size), dy.div(size)).toVar();
  const t = texture(set.tint, at).grad(dx.div(size), dy.div(size)).toVar();
  const slope = r.rg.sub(0.5).mul(2 * set.steep);
  // Relief plus fin que le pixel : il ne se voit plus, mais il disperse encore le reflet.
  const lost = smoothstep(2, 24, max(length(dx), length(dy)).mul(2048 / size)).mul(set.grit);
  return { dh: vec2(dot(slope, dx), dot(slope, dy)).toVar(), ao: r.b, h: r.a, a: t.r, b: t.g, c: t.b, lost };
}

/** Matière posée sur le sol du lieu (x, z), ou sur ses parois selon leur face (repère du monde). */
export const onGround = (set, o) => lay(set, positionWorld.xz, dFdx(positionWorld.xz), dFdy(positionWorld.xz), o);
export const onSides = (set, o) => {
  const n = normalWorldGeometry.abs();
  const face = (v) => select(n.x.greaterThan(n.y).and(n.x.greaterThan(n.z)), v.zy, select(n.y.greaterThan(n.z), v.xz, v.xy));
  return lay(set, face(positionWorld), face(dFdx(positionWorld)), face(dFdy(positionWorld)), o);
};
