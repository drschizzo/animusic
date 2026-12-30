// Peaux de matière : la même machine, faite d'autre chose. Chaque monde (core/theme.js) reprend
// les fabriques de materials.js (laiton, bois, laque…) et en donne sa version : du bronze rongé par
// le sel, du papier plié, un tube au néon, de la pierre gravée. Les vues n'en savent rien.
//
// Un graphe par famille de matière, partagé par tous les matériaux de la famille (nodes.recipe) :
// la couleur vient du matériau (`materialColor`), jamais du graphe. Tout motif se lit en mètres
// dans le repère de la pièce, comme le grain de l'atelier (nodes.detail) ; le relief vient de
// matières cuites en vraie grandeur, pente et occlusion comprises (reliefs.js).

import * as THREE from 'three';
import { attribute, cos, exp, screenCoordinate, cross, dFdx, dFdy, dot, faceDirection, float, floor, fract, fwidth, length, max, min, mix, normalize, positionGeometry, normalGeometry, modelScale, positionView, positionViewDirection, positionWorld, normalView, normalViewGeometry, normalWorld, normalWorldGeometry, materialColor, materialEmissive, materialMetalness, materialOpacity, materialRoughness, diffuseColor, select, sign, sin, smoothstep, step, texture, varying, varyingProperty, vec2, vec3 } from 'three/tsl';
import { nodes } from './gpu.js';
import { concrete, surface, timber } from './bakery.js';
import { ashlar, carvings, cirripeds, crust, lamellae, lay, moss, planished, pulp, rain, tesserae, veined } from './reliefs.js';
import { spillLight } from './spill.js';
import { tone } from '../core/theme.js';

const { recipe, bumped, embossed } = nodes;
const S = (o) => nodes.standard(o);
const P = (o) => nodes.physical(o);
const TAU = 6.2831853;

// ---- Outils communs aux graphes -------------------------------------------------------------

/** La pièce à plat, face par face (axe dominant de la normale), v vers le haut : { q (m), read, up }. */
const planar = () =>
  recipe('skin:planar', () => {
    const p = varying(positionGeometry.mul(modelScale), 'vSkinP');
    const axis = varying(normalGeometry, 'vSkinN').abs();
    const isX = axis.x.greaterThan(axis.y).and(axis.x.greaterThan(axis.z));
    const isY = axis.y.greaterThan(axis.z);
    const pick = (v) => select(isX, v.zy, select(isY, v.xz, v.xy));
    const q = pick(p);
    const [gx, gy] = [pick(dFdx(p)), pick(dFdy(p))];
    // `turn` : seconde lecture, tournée et sans rapport avec la première (aucun motif ne revient).
    const spin = (v) => vec2(v.x.mul(0.799).sub(v.y.mul(0.602)), v.x.mul(0.602).add(v.y.mul(0.799)));
    const read = (map, period, turn = false) => {
      const f = (v) => (turn ? spin(v) : v).div(period);
      return texture(map, f(q).add(turn ? 0.37 : 0)).grad(f(gx), f(gy));
    };
    return { p, q, gx, gy, read, lay: (set, o) => lay(set, q, gx, gy, o), flat: isY };
  });
const hash2 = (c, k) => fract(sin(dot(c, vec2(127.1, 311.7)).add(k)).mul(43758.5453));
// (Forme de la pièce, sans ses bosses : sinon chaque goutte, chaque écaille passerait pour une arête.)
const smoothNormal = () => normalViewGeometry.mul(faceDirection);
const facing = () => positionViewDirection.dot(smoothNormal()).clamp(0, 1);
const curvature = () => nodes.curvature(smoothNormal());
/** Ce qui regarde le ciel (0..1), sans bord net : `veil` y met des trouées. */
const skyward = (veil, from = 0.35, to = 0.9) => smoothstep(from, to, normalWorldGeometry.y.add(veil.sub(0.5).mul(0.7)));
const ridge = (k, from = 9, to = 40) => smoothstep(from, to, k);
const hollow = (k, from = 9, to = 60) => smoothstep(-from, -to, k);

/** Ce que l'eau fonce : le bois et le calcaire la boivent, la pierre polie et l'or ne font que briller. */
const SOAKS = { jungle: 0.52, limestone: 0.45, gem: 0.12, mosaic: 0.16, beaten: 0.05 };
/**
 * Mouillé par l'averse (nodes.realism.uWet) : d'abord des gouttes éparses sur ce qui regarde le ciel, puis tout fonce et luit ;
 * des coulures descendent les chants. En séchant, l'eau se retire par plages. Le dessous reste sec.
 */
const soaked = (s, thirst) => {
  const [w, up] = [positionWorld, normalWorldGeometry.y];
  const wet = nodes.realism.uWet;
  const slow = sin(w.dot(vec3(2.3, 1.7, 2.9)).add(sin(w.dot(vec3(-1.1, 3.1, 0.9))).mul(1.8))).mul(0.3).add(sin(w.dot(vec3(9.7, 6.1, -8.3)).add(sin(w.dot(vec3(5.3, -7.9, 6.7))).mul(1.6))).mul(0.2)).add(0.5).toVar();
  // Les premières gouttes : de toutes tailles, semées sans rang ni file, et seulement tant qu'il pleut.
  const drops = (at, k) => {
    const cell = floor(at).toVar();
    const r = hash2(cell, k + 5).mul(0.2).add(0.05);
    return smoothstep(r, r.mul(0.75), length(fract(at).sub(0.5).add(vec2(hash2(cell, k + 1), hash2(cell, k + 2)).sub(0.5).mul(0.5)))).mul(step(hash2(cell, k + 9), nodes.realism.uRain.mul(0.75)));
  };
  const spot = max(drops(vec2(w.x.mul(0.86).add(w.z.mul(0.51)), w.z.mul(0.86).sub(w.x.mul(0.51))).div(0.071), 0), drops(vec2(w.x.mul(0.34).sub(w.z.mul(0.94)), w.z.mul(0.34).add(w.x.mul(0.94))).div(0.047), 40)).mul(smoothstep(0.5, 0.8, up));
  const run = smoothstep(0.35, 0.85, sin(w.x.add(w.z).mul(43).add(sin(w.y.mul(2.7).add(w.x.mul(9))).mul(1.5))).add(slow.sub(0.5))).mul(smoothstep(0.6, 0.2, up.abs()));
  const film = smoothstep(slow.mul(0.72), slow.mul(0.72).add(0.24), wet.add(run.mul(wet).mul(0.35))).mul(smoothstep(-0.5, 0.1, up));
  const cover = max(film, spot.mul(0.85)).mul(step(1e-4, wet)).toVar();
  const fill = cover.mul(-0.65).add(1); // (l'eau comble le grain)
  const rough = s.rough.isNode ? s.rough : float(s.rough);
  return { ...s, color: s.color.mul(cover.mul(-thirst).add(1)), rough: mix(rough, float(0.11), cover.mul(slow.mul(0.3).add(0.68))), ...(s.normal ? { normal: normalize(mix(normalView, s.normal, fill)) } : {}), ...(s.dh ? { dh: s.dh.mul(fill) } : {}) };
};

/**
 * Pose un graphe sur un matériau : { color, rough, metal, dh (pente, voir nodes.bumped), ao,
 * coat (pente du vernis seul), normal, glow, opacity }.
 */
export function wear(material, key, make) {
  const r = recipe(`skin:${key}`, () => {
    const s = SOAKS[key.split(':')[0]] ? soaked(make(), SOAKS[key.split(':')[0]]) : make();
    return { ...s, normal: s.normal ?? (s.dh ? bumped(s.dh) : null), coat: s.coat ? bumped(s.coat) : null };
  });
  if (r.color) material.colorNode = r.color;
  if (r.rough) material.roughnessNode = r.rough.isNode ? r.rough : float(r.rough);
  if (r.metal) material.metalnessNode = r.metal;
  if (r.normal) material.normalNode = r.normal;
  if (r.coat && material.isMeshPhysicalMaterial) material.clearcoatNormalNode = r.coat;
  if (r.ao) material.aoNode = r.ao;
  if (r.opacity) material.opacityNode = r.opacity;
  if (r.glow) {
    material.emissiveNode = r.glow;
    material.userData.glows = true; // elle ajoute sa lueur à celle que pilotent les vues (freeze.js peut donc la fusionner)
    material.userData.adds = !r.filters; // (`filters` : elle la module, comme une peau de tambour ; fusionnée, elle la rendrait telle quelle)
  }
  material.userData.freezable = true;
  return material;
}
/** Un creux ne reçoit pas toute la lumière directe non plus : part de l'occlusion portée par la couleur. */
export const cavity = (ao, k = 0.6) => float(1).sub(ao.oneMinus().mul(k));

/** Ce que les vues demandent en « bois » : la charpente d'un côté, les instruments de l'autre. */
const FRAME_WOODS = new Set([0x564638, 0x6a5542, 0x43352a, 0x4a3222, 0x4a2c1a]);
const MAPLE = 0x9c6c3e; // l'érable des luthiers (views/parts.js, LUTHIER_WOODS)
function woodKind(hex) {
  if (FRAME_WOODS.has(hex)) return 'frame';
  const [r, g, b] = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
  if (hex === MAPLE || r + g + b > 480) return 'pale';
  if (r > 0x90) return 'warm';
  if (r > 0x60) return 'red';
  return 'dark';
}

const twoSided = (m) => Object.assign(m, { side: THREE.DoubleSide, shadowSide: THREE.BackSide });

/** Cymbale : sillons tournés de l'atelier (la vue en pilote le frisson), sur un autre métal. */
const cymbal = ({ grooves = 0.3, ...o }) => () => {
  const m = S({ emissive: 0x000000, side: THREE.DoubleSide, ...o });
  const u = (m.userData.lathe = nodes.uniforms({ uLathe: { value: new THREE.Vector2(TAU / 0.006, grooves) }, uShimmer: { value: new THREE.Vector2(0, 0) } }));
  m.userData.freezable = true;
  return nodes.lathed(m, u);
};

/** Verre de l'atelier (bords épais), teinté. */
const glassy = (color, { opacity = 0.16, edge = 0.7, env = 2.2, side = THREE.DoubleSide } = {}) =>
  nodes.rimmed(Object.assign(P({ color, roughness: 0.04, metalness: 0, transparent: true, opacity, depthWrite: false, side, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: env }), {}), edge);
const free = (m) => ((m.userData.freezable = true), m);

/** Billes : `make(c)` peint la bille, c = sa couleur ; `grey` (0..1) : elle a déjà joué, elle est brute. */
function ball(material, key, make) {
  nodes.ballGlow(material);
  // La couleur au-delà de 1 rayonne (cœur brûlant, bord teinté) ; éclairée en plus comme une peinture, elle s'écrêtait.
  const born = nodes.ballLight();
  const r = recipe(`skin:ball:${key}`, () => {
    // (`diffuseColor` n'est écrite qu'après la couleur : lue ici, elle vaudrait zéro, et toute bille passerait pour jouée.)
    const c = varyingProperty('vec3', 'vInstanceColor');
    const top = max(c.r, max(c.g, c.b));
    const grey = smoothstep(0.3, 0.16, top.sub(min(c.r, min(c.g, c.b))).div(max(top, 1e-4)));
    const q = varying(positionGeometry.mul(9), 'vBallP');
    const a = q.abs();
    const at = select(a.x.greaterThan(max(a.y, a.z)), q.yz, select(a.y.greaterThan(a.z), q.xz, q.xy));
    const made = make({ c, grey, at, q, y: varying(normalGeometry, 'vBallN').y.abs() });
    return { ...made, color: nodes.lacquer(made.color, grey.oneMinus()).mul(mix(float(1), normalWorld.y.mul(0.26).add(0.74), grey.oneMinus())).mul(min(float(1), float(1.25).div(max(top, 1e-4)))) };
  });
  material.colorNode = r.color;
  if (r.rough) material.roughnessNode = r.rough;
  if (r.metal) material.metalnessNode = r.metal;
  if (r.normal) material.normalNode = r.normal;
  if (r.glow) material.emissiveNode = recipe(`skin:ball:${key}:glow`, () => born.add(r.glow));
  return material;
}

/**
 * Roue de machine, coulée puis tournée : la face de jante garde les sillons du tour (les reflets s'y ouvrent en éventail),
 * les flancs des dents sont polis par l'engrènement, le chanfrein est à nu, l'huile a noirci le pied des dents et le
 * moyeu ; le reste est resté brut de fonderie. Attribut `wheel` : distance (m) au pied des dents, puis au bord du moyeu.
 * `rim` : lumière de la rue prise par le chanfrein (néon).
 */
export const turnedWheel = (material, { key = 'plain', polish = 2.4, rim = null, green = 0 } = {}) =>
  wear(material, `wheel:${key}`, () => {
    const g = planar();
    const p = g.p;
    const at = varying(attribute('wheel', 'vec2'), 'vWheel');
    const face = varying(normalGeometry, 'vWheelN').z.abs();
    const r = length(p.xy).toVar();
    const cloud = g.read(concrete(), 1.3, true).toVar();
    const grit = g.read(surface(), 0.5).toVar();
    const teeth = smoothstep(0.004, 0.02, at.x);
    const turned = smoothstep(0.041, 0.044, p.z.abs()).mul(smoothstep(0.97, 0.995, face)).toVar();
    const bevel = smoothstep(0.12, 0.3, face).mul(smoothstep(0.985, 0.95, face)).mul(smoothstep(0.25, 0.6, cloud.r.mul(0.6).add(grit.a.mul(0.4))).mul(0.6).add(0.4)).toVar();
    // (Là où deux dents roulent l'une sur l'autre, une bande de métal nu ; la tête et le pied gardent leur crasse.)
    const rubbed = smoothstep(0.012, 0.035, at.x).mul(smoothstep(0.125, 0.085, at.x)).mul(grit.a.mul(0.5).add(0.65));
    const flank = teeth.mul(smoothstep(0.3, 0.1, face)).mul(rubbed.mul(1.15).add(0.15)).toVar();
    const oil = smoothstep(0.05, 0, at.x.abs()).mul(0.95).add(smoothstep(0.09, 0, at.y.abs()).mul(0.8)).mul(smoothstep(0.35, 0.65, cloud.a).mul(0.7).add(0.3)).clamp(0, 1).toVar();
    const bare = max(bevel, max(flank.mul(0.8), turned.mul(0.42))).mul(oil.mul(-0.6).add(1)).toVar();
    // Passes d'outil : des bandes larges, et sous le pixel un tirage au hasard, dans le sens du rayon seulement.
    const band = sin(r.mul(97)).mul(0.5).add(sin(r.mul(211).add(1.7)).mul(0.3)).add(sin(r.mul(41).add(0.6)).mul(0.4));
    const dither = fract(fract(screenCoordinate.xy.dot(vec2(0.06711056, 0.00583715))).mul(52.9829189)).mul(2).sub(1);
    const slope = band.mul(0.035).add(dither.mul(0.16)).mul(turned);
    let color = materialColor.mul(cloud.r.mul(0.85).add(0.42)).mul(bare.mul(polish).add(1)).mul(oil.mul(-0.75).add(1));
    let crusted = float(0);
    let dh = vec2(dFdx(r), dFdy(r)).mul(slope);
    if (green) {
      // Vert-de-gris : il s'amasse dans le voile et au bas de la roue, en croûtes, et respecte ce que l'engrènement frotte.
      const a = g.lay(crust(), { scale: 0.5 });
      const low = smoothstep(0.02, 0.2, at.y).mul(smoothstep(-0.05, -0.16, at.x)).mul(0.16);
      crusted = smoothstep(0.5, 0.64, cloud.a.mul(0.5).add(a.h.mul(0.42)).add(low).add(green)).mul(bare.mul(-1.3).add(1).clamp(0, 1)).toVar();
      const scale = mix(vec3(0.02, 0.075, 0.06), vec3(0.2, 0.36, 0.28), smoothstep(0.25, 0.9, a.a)).mul(a.b.mul(-0.4).add(1));
      color = mix(color.mul(mix(vec3(1), vec3(0.5, 0.36, 0.26), smoothstep(0.38, 0.52, cloud.a.mul(0.5).add(a.h.mul(0.42)).add(green)).mul(0.7))), scale, crusted.mul(0.85)).mul(cavity(a.ao, crusted.mul(0.7)));
      dh = dh.add(a.dh.mul(crusted.mul(0.9)));
    }
    return {
      color,
      rough: mix(materialRoughness.add(grit.a.sub(0.5).mul(0.35)).add(0.08), float(0.27).add(grit.b.mul(0.25)).add(band.mul(0.04)), bare.clamp(0, 1)).sub(oil.mul(0.22)).add(crusted.mul(0.3)).clamp(0.12, 1),
      metal: mix(materialMetalness, float(1), bare.clamp(0, 1)).mul(crusted.oneMinus()),
      dh,
      glow: rim ? materialEmissive.add(rim({ bevel, cloud })) : null,
    };
  });

// ---- Les abysses ----------------------------------------------------------------------------

/**
 * Bronze rongé : métal nu frotté sur les arêtes, cuprite brune et lisse autour, puis croûte
 * poudreuse en écailles. La croûte gagne par ses reliefs : son bord suit les écailles.
 */
const patina = (material, amount, kind = 'green') =>
  wear(material, `patina:${amount}:${kind}`, () => {
    const g = planar();
    const a = g.lay(crust(), { scale: 0.62 });
    const b = g.lay(crust(), { scale: 1.9, turn: true, shift: 0.37 });
    const far = g.read(concrete(), 2.3, true).toVar();
    const k = curvature().toVar();
    // L'eau descend : l'oxyde suit ses coulures et s'amasse au bas des pièces, pas au hasard.
    const run = texture(concrete(), vec2(g.q.x.div(0.34), g.q.y.div(2.9)).add(0.21)).a.toVar();
    const field = far.a.mul(0.3).add(run.mul(0.24)).add(b.a.mul(0.24)).add(0.1).add(hollow(k).mul(0.75)).sub(ridge(k, 14, 60).mul(0.5)).add(amount).add(a.h.sub(0.45).mul(0.34)).toVar();
    const eaten = smoothstep(0.54, 0.65, field).toVar();
    const film = smoothstep(0.36, 0.55, field).toVar();
    const rust = kind === 'rust';
    const [deep, mid, pale] = rust ? [vec3(0.05, 0.016, 0.008), vec3(0.24, 0.075, 0.02), vec3(0.46, 0.22, 0.08)] : [vec3(0.012, 0.075, 0.07), vec3(0.05, 0.2, 0.165), vec3(0.25, 0.44, 0.35)];
    const salt = a.a.mul(0.75).add(b.a.mul(0.35)).toVar();
    const scale = mix(mix(deep, mid, smoothstep(0.1, 0.5, salt)), pale, smoothstep(0.55, 1, salt)).mul(a.b.mul(-0.35).add(1));
    const oxide = rust ? vec3(0.075, 0.045, 0.034) : vec3(0.13, 0.052, 0.026);
    const fine = g.read(surface(), 0.34).toVar();
    const metal = mix(materialColor.mul(fine.a.mul(0.3).add(0.82)), oxide, film.mul(0.86));
    return {
      color: mix(metal, scale, eaten).mul(cavity(a.ao, eaten.mul(0.75))),
      metal: materialMetalness.mul(film.mul(-0.55).add(1)).mul(eaten.oneMinus()),
      rough: mix(materialRoughness.add(fine.a.sub(0.4).mul(0.22)).add(fine.b.mul(0.2)).add(film.mul(0.16)), a.a.mul(-0.12).add(0.95), eaten).add(a.lost.mul(eaten)).clamp(0.05, 1),
      dh: a.dh.mul(eaten.mul(0.92).add(0.05)).add(b.dh.mul(eaten.mul(0.3))),
      ao: mix(float(1), a.ao, eaten),
    };
  });

/** Chêne d'épave : le veinage de l'atelier, noirci et creusé ; film d'algues dessus, balanes par colonies. */
export function wreckWood(color, shade = 1, shells = 1) {
  const material = nodes.timber(P({ color, roughness: 0.8, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.28 }), timber(), { bump: 2.6 });
  material.userData.timber = true;
  const [wood, rough, grain] = [material.colorNode, material.roughnessNode, material.normalNode];
  return wear(material, `wreck:${shade}:${shells}`, () => {
    const g = planar();
    const far = g.read(concrete(), 3.1, true).toVar();
    const near = g.read(concrete(), 0.9).toVar();
    const s = g.lay(cirripeds(), { scale: 1.15 });
    const film = g.lay(crust(), { scale: 0.8, turn: true });
    // Le jour vient d'en haut : chaque coquille en couvre une autre de son ombre.
    const above = lay(cirripeds(), g.q.add(vec2(0, 0.011)), g.gx, g.gy, { scale: 1.15 });
    const cast = smoothstep(0.03, 0.4, above.h.sub(s.h)).toVar();
    // (Une colonie : dense au cœur, ses dernières coquilles isolées au bord.)
    const colony = smoothstep(0.5, 0.56, far.a.mul(0.75).add(near.a.mul(0.2)).add(s.h.mul(0.12)).sub(0.15)).mul(smoothstep(0.35, 0.75, s.b)).mul(shells).toVar();
    const slime = skyward(near.r).mul(0.6).add(smoothstep(0.5, 0.72, far.r.mul(0.7).add(film.h.mul(0.35))).mul(0.65)).clamp(0, 0.74).mul(colony.oneMinus()).toVar();
    const weed = mix(vec3(0.028, 0.032, 0.018), vec3(0.058, 0.06, 0.026), film.a);
    const lime = mix(vec3(0.05, 0.045, 0.035), vec3(0.27, 0.235, 0.18), s.a).mul(cast.mul(-0.65).add(1)).mul(mix(vec3(1), vec3(0.86, 0.72, 0.8), s.c.mul(0.7)));
    return {
      color: mix(mix(wood.mul(0.8), weed, slime), lime, colony).mul(mix(cavity(film.ao, 0.4), cavity(s.ao, 0.85), colony)).mul(shade),
      rough: mix(mix(rough, float(0.42), slime), float(0.82), colony).add(s.lost).clamp(0.05, 1),
      normal: embossed(colony.mul(s.h.mul(0.5).add(0.5)).mul(0.012), bumped(s.dh.mul(colony.mul(1.5)).add(film.dh.mul(slime.mul(1.5))), grain)),
      ao: mix(mix(float(1), film.ao, slime), s.ao, colony),
    };
  });
}

/** Peau tendue : parchemin veiné, plus sombre et poli là où les billes frappent ; la lumière passe un peu au travers. */
const hide = (material, stain) =>
  wear(material, `hide:${stain}`, () => {
    const g = planar();
    const a = g.lay(crust(), { scale: 0.5 });
    const v = g.lay(veined(), { scale: 0.34, turn: true });
    const far = g.read(concrete(), 0.9, true).toVar();
    const mottled = far.r.mul(0.45).add(far.a.mul(0.35)).add(0.52);
    return {
      color: materialColor.mul(mottled).mul(v.a.mul(-0.28).add(1)).mul(mix(vec3(1), vec3(...stain), smoothstep(0.45, 0.75, far.a).mul(0.6))).mul(a.b.mul(-0.12).add(1)),
      rough: materialRoughness.add(far.g.oneMinus().mul(0.2)).sub(v.b.mul(0.1)).clamp(0.05, 1),
      dh: a.dh.mul(0.16).add(v.dh.mul(1.4)),
    };
  });

/**
 * Peau qui a servi, par-dessus la matière du monde : lustrée et noircie là où tombe la bille, criblée de ses marques autour ;
 * le pli de l'arête du fût en dessous, la crasse contre le cercle. Attribut `strike` : écart au point de frappe (m), part
 * du rayon, rayon (m).
 */
export function played(material) {
  const [own, dull] = [material.colorNode, material.roughnessNode];
  const r = recipe(`played|${own?.id ?? ''}|${dull?.id ?? ''}`, () => {
    const s = varying(attribute('strike', 'vec4'), 'vStrike');
    const q = s.xy;
    const cloud = texture(concrete(), q.div(0.6).add(0.3)).toVar();
    const fine = texture(surface(), q.div(0.19)).toVar();
    const off = length(q).add(cloud.a.sub(0.5).mul(0.09)).toVar();
    const worn = smoothstep(0.1, 0.012, off).toVar();
    // Une marque par frappe un peu forte : des ronds gris, serrés au point de chute, de plus en plus rares en s'éloignant.
    let marks = float(0);
    for (const [size, k] of [[0.019, 3], [0.027, 17], [0.041, 31]]) {
      const at = q.div(size).add(k * 0.37);
      const c = floor(at);
      const heart = vec2(hash2(c, k), hash2(c, k + 5)).sub(0.5).mul(0.4).add(0.5);
      const far = length(fract(at).sub(heart));
      const on = step(hash2(c, k + 9), exp(length(q).div(-0.055)).mul(1.1)).mul(hash2(c, k + 13).mul(0.7).add(0.3));
      marks = max(marks, smoothstep(0.29, 0.17, far).mul(smoothstep(0.02, 0.2, far).mul(0.45).add(0.55)).mul(on));
    }
    const smudge = marks.mul(fine.a.mul(0.6).add(0.6)).clamp(0, 1).toVar();
    const collar = exp(s.z.sub(0.94).div(0.011).pow(2).negate());
    const grime = smoothstep(0.8, 1, s.z.add(cloud.r.sub(0.5).mul(0.18))).toVar();
    const tone = worn.mul(-0.24).add(1).mul(smudge.mul(-0.34).add(1)).mul(collar.mul(-0.2).add(1)).mul(grime.mul(-0.4).add(1));
    // Peau de veau : des nuages d'épaisseur, ambrés où elle est mince, et de fines veines ; jamais une feuille unie.
    const hide = texture(concrete(), q.div(1.13).add(0.71)).toVar();
    const thin = smoothstep(0.35, 0.7, hide.a.mul(0.6).add(cloud.r.mul(0.4))).toVar();
    const vein = smoothstep(0.035, 0, hide.r.add(cloud.a.mul(0.35)).sub(0.67).abs()).mul(0.13);
    const calf = mix(vec3(1.06, 1.05, 1.04), vec3(0.86, 0.75, 0.58), thin.mul(0.75)).mul(vein.oneMinus());
    // Le coup éclaire la peau par transparence, au plus fort sous la bille, et s'étale en s'éloignant ; la peau mince laisse mieux passer.
    const spread = exp(length(q).div(s.w.mul(0.62)).pow(1.4).negate()).mul(1.05).add(0.1).mul(thin.mul(0.5).add(0.75)).mul(fine.a.mul(0.3).add(0.85));
    return {
      glow: vec3(materialEmissive).mul(spread),
      color: (own ?? materialColor).mul(tone).mul(calf).mul(mix(vec3(1), vec3(1, 0.9, 0.76), max(grime, worn.mul(0.6)))),
      rough: (dull ?? materialRoughness).sub(worn.mul(0.2)).add(thin.sub(0.5).mul(0.16)).sub(smudge.mul(0.1)).add(grime.mul(0.15)).clamp(0.12, 1),
    };
  });
  return Object.assign(material, { colorNode: r.color, roughnessNode: r.rough, emissiveNode: r.glow });
}

/** Nacre : couches de croissance qui affleurent, et leur interférence, réglée par l'épaisseur et le regard. */
const nacre = (material, sheen = 1) =>
  wear(material, `nacre:${sheen}`, () => {
    const g = planar();
    const a = g.lay(lamellae(), { scale: 0.85 });
    const b = g.lay(lamellae(), { scale: 2.3, turn: true, shift: 0.21 });
    // Épaisseur optique d'une lame d'aragonite : la teinte glisse le long des couches et avec l'angle.
    const inside = facing().pow(2).oneMinus().mul(-0.43).add(1).sqrt();
    const thick = a.a.mul(1.5).add(b.a.mul(1.3)).add(0.9);
    const wave = cos(vec3(1 / 0.65, 1 / 0.54, 1 / 0.45).mul(thick.mul(inside)).mul(TAU)).mul(0.5).add(0.5);
    const cream = mix(materialColor, materialColor.mul(materialColor), b.c.mul(0.4));
    // De face, la couche mate ; de biais, l'orient : c'est là que la nacre s'irise. Le sel et la vase ternissent ses creux.
    const glance = facing().oneMinus().pow(1.4);
    const silt = smoothstep(0.42, 0.78, g.read(concrete(), 1.3, true).r.mul(0.7).add(b.c.mul(0.3)));
    return {
      color: cream.mul(mix(vec3(1), wave.mul(0.95).add(0.5), glance.mul(0.7).add(0.3).mul(sheen))).mul(a.b.mul(-0.12).add(1.04)).mul(mix(vec3(1), vec3(0.42, 0.47, 0.4), silt.mul(0.6 * sheen))),
      rough: materialRoughness.add(a.b.mul(0.16)).add(b.c.sub(0.5).mul(0.2)).clamp(0.05, 1),
      dh: a.dh.add(b.dh.mul(0.8)),
      coat: b.dh.mul(0.5),
    };
  });
const shellOf = (hex, o = {}) => nacre(P({ color: hex, roughness: 0.26, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.12, ...o }));

/** Éponge et corail mou : une matière criblée d'oscules. */
const sponge = (material) =>
  wear(material, 'sponge', () => {
    const g = planar();
    const s = g.lay(cirripeds(), { scale: 0.32 });
    const n = g.lay(crust(), { scale: 0.4, turn: true });
    return { color: materialColor.mul(n.a.mul(0.6).add(0.55)).mul(s.b.mul(s.ao.oneMinus()).mul(-0.9).add(1)), rough: float(0.95), dh: s.dh.mul(-0.6).add(n.dh.mul(0.6)), ao: s.ao.mul(n.ao) };
  });

const WRECK_WOODS = { frame: 0x3a3630, dark: 0x4a4238 };
const SHELL_WOODS = { pale: 0x9a958c, warm: 0x8d9a92, red: 0xa07c78 }; // (nacre grise, à reflets : rose et claire, elle passait pour du savon)

const abysses = {
  chrome: () => patina(S({ color: 0xaab4aa, roughness: 0.32, metalness: 1 }), -0.1),
  machined: () => patina(S({ color: 0xc8ccb8, roughness: 0.32, metalness: 1 }), -0.16),
  steel: () => patina(S({ color: 0x7e8a86, roughness: 0.5, metalness: 0.9 }), 0, 'rust'),
  gunmetal: () => patina(S({ color: 0x33403f, roughness: 0.6, metalness: 0.8 }), 0.04, 'rust'),
  castIron: () => patina(twoSided(S({ color: 0x2c3534, roughness: 0.7, metalness: 0.6 })), 0.08, 'rust'),
  brass: () => patina(S({ color: 0xd8a850, roughness: 0.32, metalness: 1 }), -0.04),
  copper: () => patina(S({ color: 0xc87850, roughness: 0.34, metalness: 1 }), 0.04),
  hammered: () => patina(S({ color: 0xc87850, roughness: 0.36, metalness: 1 }), 0.06),
  gold: () => patina(S({ color: 0xffcf6a, roughness: 0.2, metalness: 1 }), -0.3),
  cymbal: cymbal({ color: 0x9fb088, roughness: 0.36, metalness: 0.9 }),
  shell: () => shellOf(0xc8bdac),
  lacquer: (color) => shellOf(tone(color)),
  enamel: (color = 0x24453a) => twoSided(nacre(P({ color: tone(color), roughness: 0.36, metalness: 0.05, clearcoat: 0.8, clearcoatRoughness: 0.2 }), 0.45)),
  plastic: (color = 0x141518) => nacre(S({ color: tone(color), roughness: 0.4, metalness: 0 }), 0.35),
  deck: () => wreckWood(0x57503f, 1, 0), // (ses balanes sont de vraies pièces : views/overgrowth.js)
  wood: (color = 0xb5562a) => (woodKind(color) in WRECK_WOODS ? wreckWood(WRECK_WOODS[woodKind(color)]) : shellOf(SHELL_WOODS[woodKind(color)])),
  paleWood: () => shellOf(0xccbeb2),
  ivory: () => shellOf(0xd8cbbb, { emissive: 0x000000 }),
  ebony: () => shellOf(0x24484e, { emissive: 0x000000 }),
  skin: () => hide(P({ color: 0x7c7a66, roughness: 0.55, metalness: 0, emissive: 0x000000, sheen: 0.4, sheenRoughness: 0.4, sheenColor: 0x9fe8d8 }), [0.5, 0.62, 0.45]),
  felt: (color = 0xd9cfbd) => sponge(S({ color: tone(color), roughness: 1 })),
  cloth: () => sponge(S({ color: 0xb06a4a, roughness: 1 })),
  rubber: () => patina(S({ color: 0x14261e, roughness: 0.55, metalness: 0 }), -0.5),
  glass: () => free(glassy(0x9fe8d8, { opacity: 0.14, env: 1.3 })),
  mechanism: (color = 0xffffff) => patina(S({ color: new THREE.Color(color).lerp(new THREE.Color(0x6a8a80), 0.35), roughness: 0.7, metalness: 0.35, envMapIntensity: 0.7 }), 0.02),
  /** Perles : la couleur de la note sous un orient irisé. */
  ball: () =>
    ball(P({ color: 0xffffff, metalness: 0, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.06 }), 'pearl', ({ grey }) => {
      const film = cos(facing().mul(0.95).add(vec3(0, 0.33, 0.67)).mul(TAU)).mul(0.5).add(0.5);
      return { color: materialColor.mul(mix(vec3(1), film.mul(0.7).add(0.65), mix(0.14, 0.8, grey))).mul(mix(float(1), float(0.2), grey)), rough: float(0.24), glow: diffuseColor.rgb.mul(facing().oneMinus().pow(2).mul(0.22)).mul(grey.oneMinus()) }; // jouée : une perle noire
    }),
};

// ---- Théâtre de papier ----------------------------------------------------------------------

/** Normale de la facette : la surface n'est plus lisse, elle est pliée. */
const folded = () =>
  recipe('skin:folded', () => {
    const n = normalize(cross(dFdx(positionView), dFdy(positionView)));
    return n.mul(sign(dot(n, positionViewDirection)));
  });

/**
 * Papier à la cuve, teinté dans la masse : dents du feutre, fibres couchées dans la pâte, tranche
 * claire et pelucheuse là où l'on a coupé. `ribs` : carton ondulé, ses cannelures sous la feuille.
 * `print` : papier imprimé (pois, rayures, chevrons), l'encre claire un peu mangée par le grain.
 */
const PRINTS = {
  dots: (q) => {
    const f = q.div(0.055).toVar();
    const c = fract(f.add(vec2(floor(f.y).mul(0.5), 0))).sub(0.5);
    return smoothstep(0.24, 0.2, length(c)).mul(smoothstep(0.5, 0.2, fwidth(f.x)));
  },
  stripes: (q) => {
    const x = q.x.div(0.032).toVar();
    return smoothstep(0.17, 0.21, fract(x).sub(0.5).abs()).oneMinus().mul(smoothstep(0.6, 0.25, fwidth(x)));
  },
  chevrons: (q) => {
    const y = q.y.add(fract(q.x.div(0.06)).sub(0.5).abs().mul(0.05)).div(0.026).toVar();
    return smoothstep(0.17, 0.22, fract(y).sub(0.5).abs()).oneMinus().mul(smoothstep(0.6, 0.25, fwidth(y)));
  },
};
const paper = (material, { ribs = false, print = '' } = {}) =>
  wear(material, `paper:${ribs}:${print}`, () => {
    const g = planar();
    const a = g.lay(pulp(), { scale: 0.7 });
    const b = g.lay(pulp(), { scale: 1.9, turn: true, shift: 0.43 });
    const k = curvature().toVar();
    const cut = ridge(k.add(a.a.sub(0.5).mul(9)), 11, 30).toVar();
    // Nuage de la pâte, deux tirages de teinture, fibres claires et sombres.
    const dye = a.a.mul(0.2).add(b.a.mul(0.3)).add(0.74);
    let color = materialColor.mul(dye);
    color = mix(color, materialColor.mul(0.5).add(vec3(0.44, 0.41, 0.35)), a.b.mul(0.42).add(b.b.mul(0.16)));
    if (print) color = mix(color, mix(materialColor, vec3(0.95, 0.9, 0.78), 0.72).mul(dye), PRINTS[print](g.q).mul(a.a.mul(0.5).add(0.5)).mul(0.8));
    color = color.mul(a.c.mul(-0.32).add(1)).mul(cavity(a.ao, 0.55));
    let dh = a.dh.add(b.dh.mul(0.5));
    let ao = a.ao;
    if (ribs) {
      const x = g.q.x.mul(TAU / 0.013).add(b.a.mul(0.9));
      const seen = smoothstep(1.1, 0.35, fwidth(x)); // (éteint avant le moiré)
      const wave = sin(x).mul(0.5).add(0.5);
      const slope = cos(x).mul(0.32).mul(seen);
      dh = dh.add(vec2(g.gx.x, g.gy.x).mul(slope));
      ao = ao.mul(wave.oneMinus().mul(-0.4).mul(seen).add(1));
      // Kraft : paillettes de bois et reste de colle au sommet des cannelures.
      color = color.mul(wave.mul(0.16).mul(seen).add(0.9)).mul(mix(float(1), float(0.72), a.c.mul(0.8)));
    }
    return { color: mix(color, mix(materialColor, vec3(0.93, 0.89, 0.8), 0.62).mul(a.a.mul(0.3).add(0.78)), cut.mul(0.85)), rough: float(0.93), normal: bumped(dh, folded()), ao };
  });
const sheet = (hex, o = {}, print = '') => paper(S({ color: hex, roughness: 0.92, metalness: 0, envMapIntensity: 1, ...o }), { print });
/**
 * Carton doré : une encre mate tirée sur bristol, pas du métal. L'encre manque au sommet des grains et laisse le
 * blanc du carton à la coupe ; seul un léger satiné la distingue des autres feuilles.
 */
const gilded = (hex) => paper(S({ color: hex, roughness: 0.7, metalness: 0.12, envMapIntensity: 0.9 }));
const board = (hex) => paper(S({ color: hex, roughness: 0.95, metalness: 0 }), { ribs: true });

/** Papier calque : laiteux, un peu plus dense de biais ; la bille s'y voit. */
const tracing = (opacity = 0.2) => {
  const m = P({ color: 0xf6f1e4, roughness: 0.95, metalness: 0, specularIntensity: 0.25, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 0.6 });
  return wear(m, 'tracing', () => {
    const a = planar().lay(pulp(), { scale: 0.9 });
    const f = facing().toVar();
    // Une feuille roulée : clair au milieu, dense vers le bord, et l'épaisseur du papier en trait net sur la tranche.
    const wall = smoothstep(0.66, 0.5, f);
    const body = mix(materialOpacity.mul(a.a.mul(0.4).add(0.8)).add(a.b.mul(0.08)), float(0.6), f.oneMinus().pow(2.6));
    return { color: materialColor.mul(wall.mul(-0.16).add(1)).mul(a.a.mul(0.16).add(0.9)), opacity: mix(body, float(0.86), wall), dh: a.dh.mul(0.5) };
  });
};

// (La charpente en carton brun passait pour du bois : elle est de bristol peint, blanc à la coupe.)
const PAPER_WOODS = { frame: 0xcf6248, dark: 0x2f4a72, pale: 0xf6e6c4, warm: 0xf0b256, red: 0xd9543a };

const papier = {
  chrome: () => sheet(0xe9eef0),
  machined: () => sheet(0xf4f0e6),
  steel: () => sheet(0x8fb3c4),
  gunmetal: () => sheet(0x4d78ae, {}, 'dots'),
  castIron: () => twoSided(sheet(0x2f4a72, {}, 'dots')),
  brass: () => gilded(0xe6a53a),
  copper: () => sheet(0xe8744e, {}, 'chevrons'),
  hammered: () => sheet(0xe8744e),
  gold: () => gilded(0xf2c659),
  cymbal: cymbal({ color: 0xf0b63c, roughness: 0.46, metalness: 0.7, grooves: 0.32 }),
  shell: () => sheet(0xf4ead6),
  lacquer: (color) => sheet(tone(color), {}, 'chevrons'),
  enamel: (color = 0x24453a) => twoSided(sheet(tone(color), {}, 'stripes')),
  plastic: (color = 0x141518) => sheet(color === 0x141518 ? 0x35507c : tone(color)),
  paintedDrum: () => twoSided(sheet(0x3f9fb4, {}, 'stripes')),
  grille: () => sheet(0x35507c),
  cloth: () => board(0xc79c6a),
  deck: () => board(0xe4c594),
  wood: (color = 0xb5562a) => sheet(PAPER_WOODS[woodKind(color)]),
  paleWood: () => sheet(0xf6e6c4),
  ivory: () => sheet(0xfaf4e6, { emissive: 0x000000 }),
  ebony: () => sheet(0x2b3f63, { emissive: 0x000000 }),
  skin: () => paper(P({ color: 0xf6efdf, roughness: 0.9, metalness: 0, emissive: 0x000000 })),
  felt: (color = 0xd9cfbd) => sheet(tone(color)),
  rubber: () => sheet(0xb08a62), // (des bandes de kraft : noires, les courroies passaient pour des traits)
  glass: () => tracing(0.34),
  bowlGlass: () => tracing(0.07),
  floorGlass: () => tracing(0.16),
  mechanism: (color = 0xffffff) => sheet(new THREE.Color(color).lerp(new THREE.Color(0xa8c4c0), color === 0xffffff ? 0 : 0.5)),
  /** Boules de papier mâché, peintes ; celles qui ont joué sont de papier journal, blanc cassé. */
  ball: () =>
    ball(S({ color: 0xffffff, metalness: 0, roughness: 0.75 }), 'mache', ({ grey, at }) => {
      const t = texture(pulp().tint, at.mul(0.17)).toVar();
      return { color: mix(materialColor.mul(1.05), vec3(1.7, 1.62, 1.45), grey).mul(t.r.mul(0.5).add(0.68)).add(t.g.mul(0.08)), rough: float(0.8), normal: embossed(t.a.mul(0.0012)) };
    }),
};

// ---- Nuit néon ------------------------------------------------------------------------------

/**
 * La rue comme trois grandes gélatines : cyan d'en haut, rose de gauche, ambre de droite, violet du sol. C'est elle qui
 * modèle les pièces : chaque face prend sa couleur selon où elle regarde. (Les tubes seuls ne dessinaient que des arêtes.)
 */
const gels = () => {
  const n = normalWorld;
  const from = (x, y, z, p) => n.dot(normalize(vec3(x, y, z))).mul(0.8).add(0.2).clamp(0, 1).pow(p);
  return vec3(0.1, 0.5, 0.78).mul(from(0.2, 0.9, 0.3, 2.2)).add(vec3(1, 0.14, 0.42).mul(from(-0.9, 0.1, 0.45, 2.6)).mul(0.85)).add(vec3(1, 0.42, 0.1).mul(from(0.95, 0, 0.35, 3)).mul(0.5)).add(vec3(0.2, 0.08, 0.5).mul(from(0, -1, 0.2, 2)).mul(0.35));
};
/** Lumière des billes et des pavillons allumés, reçue par une pièce (spill.js) : ce qu'elle en diffuse, et son reflet. */
const caught = (body, shine, base = 0.035) => spillLight(materialColor.mul(body).add(base), shine);
const PINK = [1, 0.06, 0.36];
const CYAN = [0.03, 0.72, 1];
const VIOLET = [0.34, 0.1, 1];
const AMBER = [1, 0.36, 0.03];

/**
 * Métal noir ou chrome sombre ; tout ce qui y est fin (tige, filet, bord roulé, arête) est un tube
 * allumé. La finesse se lit sur la courbure : la même matière fait un corps de cuivre éteint et
 * son bord de lumière. Cœur presque blanc, bords dans la couleur du gaz.
 */
const tube = (material, gas, { from = 13, to = 30, power = 1 } = {}) =>
  wear(material, `tube:${gas}:${from}:${power}`, () => {
    const k = curvature().toVar();
    const lit = smoothstep(from, to, k).toVar();
    const look = facing().toVar();
    const core = look.pow(3);
    const c = vec3(...gas);
    const g = planar();
    const far = g.read(surface(), 2.1, true);
    // Tube fatigué : des longueurs pleines, d'autres à bout de gaz, et la couleur qui vire en s'éteignant.
    const old = g.read(concrete(), 1.1, true).toVar();
    const alive = smoothstep(0.42, 0.6, old.a.mul(0.6).add(old.r.mul(0.4))).toVar();
    return {
      color: mix(materialColor, vec3(0.02), lit),
      rough: materialRoughness.add(far.a.sub(0.5).mul(0.2)).clamp(0.05, 1),
      metal: materialMetalness.mul(lit.oneMinus()),
      // (Le gaz n'est pas égal : il se serre par endroits, comme dans un vrai tube.)
      glow: materialEmissive.add(mix(c.mul(vec3(0.75, 0.45, 1)), c, alive).mul(look.mul(1.5).add(0.45)).add(vec3(core.mul(core).mul(1.1))).mul(lit).mul(far.a.mul(0.5).add(0.76)).mul(alive.mul(1.05).add(0.12)).mul(power)).add(c.mul(look.oneMinus().pow(4)).mul(0.22 * power)).add(materialColor.mul(gels()).mul(far.a.mul(0.5).add(0.7)).mul(lit.oneMinus()).mul(0.3)).add(caught(1.2, materialColor.mul(1.6))),
    };
  });

/**
 * Verre noir sous la pluie : un vernis profond, la tranche éclairée de l'intérieur, des gouttes
 * bombées qui prennent chacune toute la rue. Le vernis porte l'eau, le fond reste lisse.
 */
// (La tranche ne luit que par endroits : égale d'un bout à l'autre, elle cernait chaque pièce comme un trait de dessin.)
// La rue vue par la tranche des pièces : l'anneau cyan au-dessus et derrière, les enseignes roses à gauche, ambre à
// droite. Seules les arêtes rasantes les reflètent ; de face, la machine reste noire et la note garde la lumière.
const street = () => {
  const n = normalWorld;
  const graze = facing().oneMinus().pow(2.6);
  const side = (x, y, z) => n.dot(normalize(vec3(x, y, z))).clamp(0, 1).pow(1.5);
  return vec3(...CYAN).mul(side(0.25, 0.75, -0.5)).add(vec3(...PINK).mul(side(-0.95, 0.15, -0.1))).add(vec3(...AMBER).mul(side(0.95, 0.1, -0.1)).mul(0.7)).mul(graze).mul(smoothstep(0.6, 0.85, n.y).oneMinus());
};
// `floor` : un plancher. Ses joints sont noirs (allumés, ils le réglaient comme une portée), et l'eau y renvoie les lampes.
const blackGlass = (material, gas, power = 0.55, floor = false) =>
  wear(material, `black:${gas}:${power}:${floor}`, () => {
    const g = planar();
    const a = g.lay(rain(), { scale: 0.55 });
    const far = g.read(concrete(), 2.6, true).toVar();
    const k = curvature().toVar();
    const edge = smoothstep(9, 26, k).mul(floor ? 0.1 : 1);
    const c = vec3(...gas);
    // Un liseré n'est jamais continu : ici l'enseigne d'en face l'allume, là il s'éteint, plus loin il en prend une autre.
    const along = g.read(concrete(), 0.95, true).toVar();
    const sign = smoothstep(0.44, 0.6, along.a.mul(0.65).add(far.r.mul(0.35))).toVar();
    const hue = mix(c, vec3(...VIOLET).mul(1.2), smoothstep(0.48, 0.62, along.r).mul(0.7));
    const wet = smoothstep(0.38, 0.55, far.a).mul(0.75).add(0.25).toVar();
    const fine = g.read(surface(), 0.8).toVar();
    // Bord de goutte : la lumière de la tranche s'y rassemble.
    const lens = a.a.mul(smoothstep(0.02, 0.35, length(a.dh).div(max(length(g.gx), length(g.gy)).max(1e-6)))).mul(wet);
    return {
      color: materialColor.mul(a.a.mul(wet).mul(-0.35).add(1)).add(fine.b.mul(0.02)),
      rough: mix(materialRoughness.add(a.c.sub(0.45).mul(0.34)).add(fine.b.mul(0.2)), float(0.03), a.a.mul(wet)).add(a.lost).clamp(0.03, 1),
      dh: a.dh.mul(wet),
      coat: a.dh.mul(wet),
      glow: materialEmissive.add(hue.mul(edge.mul(power).mul(sign.mul(1.25).add(0.03)).add(facing().oneMinus().pow(4).mul(0.5 * power)).add(lens.mul(0.02 * power)))).add(street().mul(edge.mul(0.5).mul(sign.mul(0.85).add(0.15)).add(0.03))).add(materialColor.mul(gels()).mul(sign.mul(0.75).add(0.35)).mul(0.6)).add(floor ? caught(3, wet.mul(1.5).add(0.35), 0.16) : caught(2.2, wet.mul(0.3).add(0.12))),
    };
  });
/** Métal nu sous la même pluie : brossage, rayures, gouttes. */
const wetMetal = (material) =>
  wear(material, 'wet', () => {
    const g = planar();
    const a = g.lay(rain(), { scale: 0.5, turn: true });
    const fine = g.read(surface(), 0.42).toVar();
    const veil = g.read(concrete(), 1.7, true).toVar();
    const wet = smoothstep(0.42, 0.58, veil.a).toVar();
    const w = a.a.mul(wet).toVar();
    return {
      color: materialColor.mul(veil.r.mul(0.5).add(0.62)).mul(fine.b.mul(0.35).add(1)),
      rough: mix(materialRoughness.add(a.c.sub(0.45).mul(0.4)).add(fine.b.mul(0.25)).add(veil.g.oneMinus().mul(0.2)), float(0.05), w).add(a.lost).clamp(0.05, 1),
      dh: a.dh.mul(wet),
      glow: materialEmissive.add(street().mul(0.3)).add(materialColor.mul(gels()).mul(veil.r.mul(0.6).add(0.5)).mul(0.2)).add(caught(0.8, materialColor.mul(1.3))),
    };
  });
/** Roues du néon : fonte noire et huilée ; seul le chanfrein prend la couleur de l'enseigne qu'il regarde. */
const wheelRim = ({ bevel, cloud }) => gels().mul(bevel).mul(cloud.r.mul(0.7).add(0.4)).mul(0.13);
/** Peau de tambour translucide, éclairée par-dessous : la lueur passe inégalement, les gouttes la concentrent. */
const wetSkin = (material) =>
  wear(material, 'wetSkin', () => {
    const g = planar();
    const a = g.lay(rain(), { scale: 0.42 });
    const cloud = g.read(concrete(), 0.9, true).toVar();
    const fine = g.read(surface(), 0.36).toVar();
    return {
      color: materialColor.mul(cloud.r.mul(0.6).add(0.55)),
      rough: mix(materialRoughness.add(fine.b.mul(0.3)), float(0.04), a.a).clamp(0.04, 1),
      dh: a.dh,
      coat: a.dh,
      glow: materialEmissive.mul(smoothstep(0.25, 0.75, cloud.a).mul(0.3).add(0.14).add(a.a.mul(0.25))).mul(fine.b.mul(-0.4).add(1)).add(caught(1.6, 0.12)),
      filters: true,
    };
  });
const slab = (hex, gas, power, floor) => blackGlass(P({ color: hex, roughness: 0.2, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.05, emissive: 0x000000 }), gas, power, floor);
const NEON_WOODS = { frame: [0x181a26, CYAN, 0.05], dark: [0x1c182c, VIOLET, 0.14], pale: [0x223440, CYAN, 0.26], warm: [0x381a30, PINK, 0.26], red: [0x3e1a16, AMBER, 0.26] };
const dim = (hex, k = 0.35) => new THREE.Color(hex).multiplyScalar(k);

// Au repos, presque rien ne luit : la lumière revient à ce qui joue, sinon la corde frappée se perd parmi ses voisines.
const neon = {
  chrome: () => wetMetal(S({ color: 0x9aa4bc, roughness: 0.12, metalness: 1 })),
  machined: () => wetMetal(S({ color: 0x8a92a8, roughness: 0.2, metalness: 1 })),
  steel: () => wetMetal(S({ color: 0x6a7288, roughness: 0.3, metalness: 1 })),
  gunmetal: () => wetMetal(S({ color: 0x343848, roughness: 0.4, metalness: 0.9 })),
  castIron: () => wetMetal(twoSided(S({ color: 0x2c2f3e, roughness: 0.42, metalness: 0.85 }))),
  brass: () => tube(S({ color: 0x72607e, roughness: 0.2, metalness: 1 }), PINK, { power: 0.22 }),
  copper: () => tube(S({ color: 0x7c5256, roughness: 0.2, metalness: 1 }), AMBER, { power: 0.22 }),
  hammered: () => tube(S({ color: 0x7c5256, roughness: 0.26, metalness: 1 }), AMBER, { power: 0.22 }),
  gold: () => tube(S({ color: 0x3c5870, roughness: 0.17, metalness: 1 }), CYAN, { power: 0.2 }),
  cymbal: cymbal({ color: 0xb8a4e0, roughness: 0.24, metalness: 1 }),
  shell: () => slab(0x26283c, CYAN, 0.26),
  lacquer: (color) => slab(dim(tone(color)), PINK, 0.5),
  enamel: (color = 0x24453a) => twoSided(slab(dim(tone(color), 0.6), VIOLET, 0.25)),
  plastic: (color = 0x141518) => slab(dim(tone(color), 0.6), CYAN, 0.12),
  paintedDrum: () => twoSided(slab(0x281e28, AMBER, 0.4)),
  deck: () => slab(0x14141e, VIOLET, 0.1, true),
  wood: (color = 0xb5562a) => slab(...NEON_WOODS[woodKind(color)]),
  paleWood: () => slab(...NEON_WOODS.pale),
  ivory: () => slab(0x8e92b4, CYAN, 0.03),
  ebony: () => slab(0x0c0a16, PINK, 0.3),
  skin: () => wetSkin(P({ color: 0x3a3650, roughness: 0.35, metalness: 0, emissive: 0x000000, clearcoat: 0.8, clearcoatRoughness: 0.12 })),
  felt: (color = 0xd9cfbd) => free(P({ color: tone(color), roughness: 0.9, metalness: 0, sheen: 1, sheenRoughness: 0.4, sheenColor: 0x9a62ff })),
  rubber: () => free(S({ color: 0x07070b, roughness: 0.5, metalness: 0 })),
  glass: () => {
    const m = free(glassy(0x9ab4ff, { opacity: 0.12 }));
    m.emissiveNode = recipe('skin:neonGlass', () => vec3(...VIOLET).mul(facing().oneMinus().pow(3)).mul(0.3));
    return m;
  },
  wheel: () => turnedWheel(S({ color: new THREE.Color(0xffffff).multiplyScalar(0.3), roughness: 0.42, metalness: 0.85 }), { key: 'neon', polish: 2.6, rim: wheelRim }),
  mechanism: (color = 0xffffff) => tube(S({ color: new THREE.Color(color).multiplyScalar(0.38), roughness: 0.35, metalness: 0.8 }), VIOLET, { from: 24, to: 60, power: 0.2 }),
  /** Billes : du verre épais autour d'un cœur de gaz. Celles qui ont joué sont éteintes, de verre fumé. */
  ball: () =>
    ball(P({ color: 0xffffff, metalness: 0, roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.03 }), 'lamp', ({ c, grey, at }) => {
      const f = facing().toVar();
      const gas = c.mul(min(float(1), float(1.5).div(max(max(c.r, max(c.g, c.b)), 1e-4)))).toVar();
      // Volutes prises dans la masse : elles roulent avec la bille.
      const smoke = texture(veined().tint, at.mul(0.31)).toVar();
      const swirl = smoke.r.mul(0.9).add(smoke.g.mul(0.5)).toVar();
      // Le cœur, net et petit ; autour, le verre se charge de couleur, puis s'assombrit avant le bord.
      const heart = smoothstep(0.8, 0.98, f.add(swirl.sub(0.5).mul(0.07))).toVar();
      const body = f.pow(2).mul(0.26).mul(swirl.mul(0.9).add(0.45));
      // La lumière du cœur ressort au bas de la bille, en croissant (la caustique d'une boule pleine).
      const under = smoothstep(0.25, 0.9, normalView.y.negate()).mul(smoothstep(0.12, 0.4, f)).mul(smoothstep(0.78, 0.5, f)).mul(0.55);
      const rim = gels().mul(f.oneMinus().pow(3)).mul(0.5);
      const alive = gas.mul(heart.mul(0.9).add(body).add(under)).add(vec3(heart.mul(heart).mul(0.04)));
      return { color: materialColor.mul(mix(float(0.16), float(0.3), grey)).mul(swirl.mul(0.5).add(0.7)), rough: float(0.1), glow: alive.mul(grey.oneMinus()).add(c.mul(grey).mul(body)).add(rim.mul(grey.mul(0.75).add(0.25))) }; // (la rue ne se mire guère dans une bille allumée : elle lui prenait sa couleur)
    }),
};

// ---- Le temple perdu ------------------------------------------------------------------------

/**
 * Glyphes gravés, une case de `size` m chacun, tirés au sort dans la planche (reliefs.js) : aucune
 * suite ne se répète. Quelques blocs seulement sont gravés, le sculpteur a laissé respirer la pierre.
 */
const glyphs = (g, size, share) => {
  const at = g.q.div(size).toVar();
  const cell = floor(at).toVar();
  const pick = floor(vec2(hash2(cell, 3), hash2(cell, 7)).mul(8));
  // Chaque case est tournée ou retournée au sort : cinq motifs ne font plus une tapisserie.
  const [swap, sx, sy] = [step(0.5, hash2(cell, 17)), step(0.5, hash2(cell, 19)).mul(2).sub(1), step(0.5, hash2(cell, 23)).mul(2).sub(1)];
  const turned = (v) => mix(v, v.yx, swap).mul(vec2(sx, sy));
  const [dx, dy] = [turned(g.gx).toVar(), turned(g.gy).toVar()];
  const uv = pick.add(turned(fract(at).sub(0.5)).mul(0.98).add(0.5)).div(8);
  const set = carvings();
  const r = texture(set.relief, uv).grad(dx.div(size * 8), dy.div(size * 8)).toVar();
  const t = texture(set.tint, uv).grad(dx.div(size * 8), dy.div(size * 8)).toVar();
  const far = max(length(dx), length(dy)).div(size);
  // Mille ans de pluie : des pans entiers sont effacés, d'autres à demi, et le bord de la perte ronge le motif.
  const rain_ = g.read(concrete(), 7.3, true).a.mul(0.62).add(g.read(concrete(), 1.1).r.mul(0.38));
  const kept = smoothstep(0.37, 0.5, rain_).mul(hash2(cell, 29).mul(0.55).add(0.45));
  const on = step(hash2(cell, 11), share).mul(smoothstep(0.25, 0.06, far)).mul(kept).toVar();
  const slope = r.rg.sub(0.5).mul(2 * set.steep).mul(on).toVar();
  return { groove: t.r.mul(on).toVar(), pigment: t.g, dye: hash2(cell, 13), ao: mix(float(1), r.b, on), dh: vec2(dot(slope, dx), dot(slope, dy)) };
};

/**
 * Calcaire de temple : dressé à la gradine, piqué de pores, noirci par l'eau ; restes de pigment au
 * fond des glyphes ; coussins de mousse sur tout ce qui regarde le ciel et dans les creux.
 */
const limestone = (material, { size = 0, moss: green_ = 1, share = 0.5 } = {}) =>
  wear(material, `limestone:${size}:${green_}:${share}`, () => {
    const g = planar();
    const a = g.lay(ashlar(), { scale: 0.62 });
    const b = g.lay(ashlar(), { scale: 1.7, turn: true, shift: 0.31 });
    const far = g.read(concrete(), 3.4, true).toVar();
    const k = curvature().toVar();
    const cut = size ? glyphs(g, size, share) : null;
    const groove = cut ? cut.groove : float(0);
    // Pierre chaude à cœur, patine grise en surface, coulures noires de l'eau, éclats clairs aux arêtes.
    const warm = mix(vec3(0.84, 0.86, 0.88), vec3(1.14, 1, 0.78), b.a);
    let color = materialColor.mul(warm).mul(a.a.mul(0.7).add(0.52)).mul(b.c.mul(0.5).add(0.72));
    const soot = smoothstep(0.5, 0.72, far.r.mul(0.62).add(b.c.mul(0.38)));
    color = color.mul(soot.mul(-0.5).add(1)).mul(a.b.mul(-0.45).add(1));
    const lichen = smoothstep(0.6, 0.64, far.a.mul(0.6).add(a.h.mul(0.4)).add(b.a.sub(0.5).mul(0.2))).toVar();
    color = mix(color, mix(vec3(0.34, 0.36, 0.27), vec3(0.4, 0.33, 0.13), smoothstep(0.55, 0.62, b.a)).mul(a.a.mul(0.6).add(0.6)), lichen.mul(0.36));
    color = color.mul(ridge(k, 8, 30).mul(0.28).add(1));
    if (cut) {
      const paint = select(cut.dye.lessThan(0.45), vec3(0.36, 0.05, 0.025), select(cut.dye.lessThan(0.75), vec3(0.03, 0.2, 0.2), vec3(0.5, 0.27, 0.05)));
      color = mix(color.mul(groove.mul(-0.42).add(1)), paint, groove.mul(cut.pigment).mul(0.42));
    }
    const m = g.lay(moss(), { scale: 0.8 });
    const damp = skyward(b.c, 0.4, 0.8).mul(smoothstep(0.4, 0.66, far.a.mul(0.75).add(b.c.mul(0.25)))).mul(green_).add(smoothstep(0.55, 0.75, far.a).mul(groove.mul(0.6).add(hollow(k, 6, 30).mul(0.6)).add(0.1)).mul(green_));
    // La mousse gagne par ses coussins : son bord est fait de touffes, pas d'un dégradé.
    const green = smoothstep(0.5, 0.62, damp.add(m.b.sub(0.5).mul(1.15)).add(m.a.sub(0.5).mul(0.4))).toVar();
    const verge = green.mul(green.oneMinus()).mul(4); // elle a de l'épaisseur : son bord porte ombre sur la pierre
    const fuzz = facing().oneMinus().pow(2).mul(0.9).add(1); // les brins accrochent la lumière rasante
    const mossy = mix(mix(vec3(0.012, 0.022, 0.004), vec3(0.055, 0.1, 0.012), m.b), vec3(0.2, 0.27, 0.035), m.a.mul(m.a)).mul(fuzz).mul(m.c.mul(-0.4).add(1));
    const stoneAo = a.ao.mul(b.ao.mul(0.5).add(0.5)).mul(cut ? cut.ao : 1);
    return {
      color: mix(color.mul(cavity(stoneAo, 0.6)), mossy.mul(cavity(m.ao, 0.7)), green).mul(verge.mul(-0.6).add(1)),
      rough: mix(a.b.mul(0.08).add(0.86), float(1), green),
      // Le coussin se bombe au-dessus de la pierre et retombe à son bord.
      normal: embossed(green.mul(m.b.mul(0.6).add(0.4)).mul(0.014), bumped(mix(a.dh.add(b.dh.mul(0.7)).add(cut ? cut.dh : vec2(0)), m.dh.mul(1.7), green))),
      ao: mix(stoneAo, m.ao, green),
    };
  });

/** Pierre dure polie (jade, jaspe, turquoise) : veines ramifiées, nuages en profondeur sous le poli, cristaux. */
const gem = (material) =>
  wear(material, 'gem', () => {
    const g = planar();
    const a = g.lay(veined(), { scale: 0.62 });
    // Le nuage est pris sous la surface : il glisse avec le regard, la pierre a de l'épaisseur.
    const dip = normalView.sub(positionViewDirection).xy.mul(0.02);
    const b = lay(veined(), g.q.add(dip), g.gx, g.gy, { scale: 1.5, turn: true, shift: 0.27 });
    const deep = materialColor.mul(materialColor).mul(0.8);
    const body = mix(deep, materialColor.mul(1.35), a.b.mul(0.55).add(b.b.mul(0.5)).clamp(0, 1));
    const skin = facing().oneMinus().pow(2.5);
    const vein = a.a.mul(0.7).add(b.a.mul(0.35)).clamp(0, 1).toVar();
    // Mille ans dehors : la terre tient dans les creux et par plaques, l'arête est ébréchée et mate.
    const k = curvature().toVar();
    const far = g.read(concrete(), 1.7, true).toVar();
    const soil = hollow(k, 6, 40).mul(0.75).add(smoothstep(0.54, 0.7, far.a.mul(0.65).add(a.b.mul(0.35))).mul(0.5)).clamp(0, 1).toVar();
    const chip = ridge(k, 9, 32).mul(smoothstep(0.42, 0.6, far.r)).toVar();
    const polished = mix(body, mix(vec3(0.72, 0.66, 0.5), materialColor.mul(1.6), b.b), vein.mul(0.5)).add(materialColor.mul(skin).mul(0.25)).add(materialColor.mul(a.c).mul(0.35));
    const tan = mix(vec3(0.055, 0.04, 0.022), vec3(0.05, 0.065, 0.025), smoothstep(0.45, 0.62, far.r));
    return {
      color: mix(mix(polished, materialColor.mul(0.55).add(0.1), chip.mul(0.7)), tan, soil.mul(0.7)),
      rough: materialRoughness.add(soil.mul(0.55)).add(chip.mul(0.35)).add(vein.mul(0.22)).add(a.c.mul(-0.06)).add(a.b.sub(0.5).mul(0.08)).clamp(0.05, 1),
      dh: a.dh,
      coat: a.dh.mul(0.4),
    };
  });
const stone = (hex, o = {}) => gem(P({ color: hex, roughness: 0.2, metalness: 0, clearcoat: 0.9, clearcoatRoughness: 0.08, ...o }));

/** Mosaïque de tesselles (turquoise, corail, coquillage), chacune un peu de biais dans son mortier : elle scintille quand on tourne. */
const mosaic = (material) =>
  wear(material, 'mosaic', () => {
    const g = planar();
    const a = g.lay(tesserae(), { scale: 0.72 });
    const v = g.lay(veined(), { scale: 0.5, turn: true });
    const far = g.read(concrete(), 1.9, true).toVar();
    const odd = smoothstep(0.86, 0.9, a.c).toVar(); // une tesselle sur dix est d'or ou de coquille
    const tile = mix(materialColor.mul(a.a.mul(0.95).add(0.42)).mul(v.b.mul(0.4).add(0.8)), select(a.a.greaterThan(0.5), vec3(0.95, 0.62, 0.18), vec3(0.72, 0.68, 0.56)), odd);
    const mortar = mix(vec3(0.05, 0.045, 0.035), vec3(0.16, 0.14, 0.1), far.r);
    return {
      color: mix(tile, mortar, a.b).mul(cavity(a.ao, 0.7)).mul(smoothstep(0.55, 0.8, far.a).mul(-0.4).add(1)),
      metal: odd.mul(step(0.5, a.a)).mul(a.b.oneMinus()),
      rough: mix(a.c.mul(0.22).add(0.14), float(0.92), a.b).add(a.lost).clamp(0.05, 1),
      dh: a.dh,
      ao: a.ao,
    };
  });

/** Or battu à la main : facettes de marteau, arêtes polies par les doigts, crasse au fond des creux. */
const beaten = (material) =>
  wear(material, 'beaten', () => {
    const g = planar();
    const a = g.lay(planished(), { scale: 0.42 });
    const far = g.read(concrete(), 1.4, true).toVar();
    const fine = g.read(surface(), 0.3).toVar();
    const k = curvature().toVar();
    const dirt = hollow(k, 8, 50).mul(0.7).add(smoothstep(0.5, 0.66, far.a.mul(0.7).add(a.c.mul(0.35))).mul(0.55)).clamp(0, 1).toVar();
    const soil = mix(vec3(0.05, 0.03, 0.012), vec3(0.06, 0.12, 0.07), smoothstep(0.5, 0.62, far.r));
    return {
      color: mix(materialColor.mul(a.a.mul(0.22).add(0.86)).mul(mix(vec3(1), vec3(1.02, 0.86, 0.66), a.c.mul(0.6))), soil, dirt.mul(0.75)),
      metal: materialMetalness.mul(dirt.mul(-0.7).add(1)),
      rough: materialRoughness.add(a.a.sub(0.5).mul(0.16)).add(fine.b.mul(0.22)).add(a.b.mul(-0.06)).add(dirt.mul(0.42)).add(a.lost).clamp(0.06, 1),
      dh: a.dh,
      ao: a.ao,
    };
  });

/** Charpente du temple : un bois dur de la forêt. Le fil est creusé par les pluies, grisé là où le ciel le voit, noirci dessous ; la mousse s'installe en petits coussins sur le dessus. */
function jungleWood(color) {
  const material = nodes.timber(P({ color, roughness: 0.78, metalness: 0, clearcoat: 0.12, clearcoatRoughness: 0.5 }), timber(), { bump: 2.8 });
  material.userData.timber = true;
  const [wood, rough, grain] = [material.colorNode, material.roughnessNode, material.normalNode];
  return wear(material, 'jungle', () => {
    const g = planar();
    const far = g.read(concrete(), 2.7, true).toVar();
    const near = g.read(concrete(), 0.7).toVar();
    const film = g.lay(crust(), { scale: 0.45, turn: true });
    const m = g.lay(moss(), { scale: 0.34 });
    const k = curvature().toVar();
    const up = skyward(near.r, 0.2, 0.75).toVar();
    // Le gris de la pluie et du soleil suit les plages du bois ; l'eau a laissé ses noirs ailleurs.
    const lum = wood.dot(vec3(0.3, 0.55, 0.15));
    const grey = up.mul(0.3).add(smoothstep(0.42, 0.66, far.r.mul(0.7).add(near.a.mul(0.3))).mul(0.4)).clamp(0, 0.6).toVar();
    const wet = smoothstep(0.52, 0.7, far.a.mul(0.7).add(near.r.mul(0.3))).toVar();
    const silver = mix(vec3(0.02, 0.018, 0.015), vec3(0.24, 0.175, 0.11), smoothstep(0.01, 0.16, lum));
    const body = mix(wood, silver, grey).mul(wet.mul(-0.45).add(1)).mul(ridge(k, 8, 40).mul(0.45).add(1));
    const lichen = smoothstep(0.5, 0.85, near.a.mul(0.5).add(film.a.mul(0.5))).mul(0.3).mul(wet.oneMinus()).toVar();
    const damp = up.mul(smoothstep(0.42, 0.62, far.a.mul(0.6).add(near.a.mul(0.4))));
    const green = smoothstep(0.55, 1.15, damp.add(m.b.sub(0.5).mul(1.3)).add(film.a.sub(0.5).mul(0.5))).toVar();
    const mossy = mix(vec3(0.014, 0.024, 0.005), vec3(0.06, 0.066, 0.02), m.b).mul(facing().oneMinus().pow(2).mul(0.7).add(1));
    return {
      color: mix(mix(body, vec3(0.2, 0.19, 0.13).mul(film.a.mul(0.6).add(0.6)), lichen), mossy, green),
      rough: mix(rough.add(grey.mul(0.14)).sub(wet.mul(0.2)), float(1), green).clamp(0.05, 1),
      normal: embossed(green.mul(m.b.mul(0.6).add(0.4)).mul(0.004), bumped(film.dh.mul(lichen.mul(0.8)).add(m.dh.mul(green)), grain)),
      ao: mix(mix(float(1), film.ao, lichen), m.ao, green),
    };
  });
}

const rock = (hex, o) => limestone(S({ color: hex, roughness: 0.9, metalness: 0 }), o);
/** La même pierre pour l'architecture du lieu (stage/places/temple.js) ; `size` : côté d'un glyphe (m). */
export const carvedStone = rock;
const TEMPLE_WOODS = { dark: 0x2c5a44, pale: 0xb8a987, warm: 0x9a4220, red: 0x8a2a1a };

const temple = {
  chrome: () => patina(S({ color: 0x9a7444, roughness: 0.4, metalness: 1 }), 0.03), // (en jade, un pied de cymbale passait pour du plastique)
  machined: () => beaten(S({ color: 0xe8c070, roughness: 0.3, metalness: 1 })),
  steel: () => beaten(S({ color: 0x8a6a42, roughness: 0.42, metalness: 1 })),
  gunmetal: () => rock(0x4a4a44, { moss: 0.7 }),
  basin: () => rock(0x5a5a50, { moss: 0 }),
  castIron: () => twoSided(rock(0x55554c, { moss: 0.8 })),
  brass: () => beaten(S({ color: 0xffbf4a, roughness: 0.26, metalness: 1 })),
  copper: () => beaten(S({ color: 0xe88a4a, roughness: 0.3, metalness: 1 })),
  hammered: () => beaten(S({ color: 0xe88a4a, roughness: 0.32, metalness: 1 })),
  gold: () => beaten(S({ color: 0xffcc52, roughness: 0.18, metalness: 1 })),
  cymbal: cymbal({ color: 0xffc24a, roughness: 0.24, metalness: 1 }),
  shell: () => rock(0xb8ac8c, { moss: 0.3 }),
  lacquer: (color) => mosaic(S({ color: tone(color), roughness: 0.3, metalness: 0 })),
  enamel: (color = 0x24453a) => twoSided(mosaic(S({ color: tone(color), roughness: 0.3, metalness: 0 }))),
  plastic: (color = 0x141518) => stone(color === 0x141518 ? 0x1c2a2a : tone(color)),
  paintedDrum: () => twoSided(rock(0xa89a78, { size: 0.16 })),
  deck: () => rock(0x8f8160, { size: 0.5, moss: 0.2, share: 0.26 }), // (ses coussins de mousse : views/overgrowth.js)
  wood: (color = 0xb5562a) => (woodKind(color) === 'frame' ? jungleWood(0x74431f) : stone(TEMPLE_WOODS[woodKind(color)])),
  paleWood: () => stone(0xeee2c4),
  ivory: () => stone(0xcfc2a0, { emissive: 0x000000 }),
  ebony: () => stone(0x10181c, { emissive: 0x000000 }),
  skin: () => hide(P({ color: 0xc49a64, roughness: 0.6, metalness: 0, emissive: 0x000000, sheen: 0.4, sheenColor: 0xffd8a0 }), [0.6, 0.4, 0.26]),
  rubber: () => rock(0x2c2c28, { moss: 0.3 }),
  glass: () => free(glassy(0xd8f0c0, { opacity: 0.16 })),
  mechanism: (color = 0xffffff) => limestone(S({ color: new THREE.Color(color).lerp(new THREE.Color(0xa89c7c), color === 0xffffff ? 0 : 0.6), roughness: 0.9, metalness: 0 }), { size: 0.24, moss: 0, share: 0.3 }),
  /** Roues de bronze antique : la fonte a verdi, les dents et les chanfreins, polis par l'engrènement, sont restés dorés. */
  wheel: () => turnedWheel(S({ color: 0xffffff, roughness: 0.6, metalness: 0.55, envMapIntensity: 1.3 }), { key: 'temple', polish: 3, green: 0.06 }),
  /** Billes de pierre dure, polies ; celles qui ont joué, d'obsidienne : éteintes, elles ne se confondent avec aucune voix. */
  ball: () =>
    ball(P({ color: 0xffffff, metalness: 0, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.05 }), 'gem', ({ grey, at }) => {
      const t = texture(veined().tint, at.mul(0.23)).toVar();
      const vein = t.r.mul(grey.mul(0.3).add(0.25)); // (plus veinée, elle virait au rose pâle)
      return { color: mix(mix(materialColor.mul(t.g.mul(0.75).add(0.5)), vec3(1.3, 1.2, 1), vein), vec3(0.2, 0.21, 0.2), grey), metal: grey.mul(0.5), rough: mix(float(0.16), float(0.12), grey) };
    }),
};

/** Peaux de chaque monde ; l'atelier garde les matières de materials.js. */
export const SKINS = { abysses, papier, neon, temple };

/** Ce qui pousse sur un plancher (views/overgrowth.js). */
export const GROWTH = {
  temple: () =>
    wear(S({ color: 0xffffff, roughness: 1, metalness: 0 }), 'cushion', () => {
      const g = planar();
      const m = g.lay(moss(), { scale: 0.3 });
      const far = g.read(concrete(), 0.8, true).toVar();
      // Vert sombre au creux, jaune aux pointes ; par places elle a séché.
      const live = mix(mix(vec3(0.014, 0.026, 0.004), vec3(0.06, 0.105, 0.012), m.b), vec3(0.2, 0.26, 0.035), m.a.mul(m.a));
      const dry = mix(vec3(0.05, 0.036, 0.012), vec3(0.2, 0.15, 0.05), m.b);
      return { color: mix(live, dry, smoothstep(0.52, 0.7, far.a).mul(0.6)).mul(facing().oneMinus().pow(2).mul(0.9).add(1)).mul(cavity(m.ao, 0.7)), rough: float(1), dh: m.dh.mul(1.4), ao: m.ao };
    }),
  abysses: () => S({ color: 0xb9ab94, roughness: 0.85, metalness: 0, vertexColors: true }),
};
