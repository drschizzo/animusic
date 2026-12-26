// Peaux de matière : la même machine, faite d'autre chose. Chaque monde (core/theme.js) reprend
// les fabriques de materials.js (laiton, bois, laque…) et en donne sa version : du bronze rongé par
// le sel, du papier plié, un tube au néon, de la pierre gravée. Les vues n'en savent rien.
//
// Un graphe par famille de matière, partagé par tous les matériaux de la famille (nodes.recipe) :
// la couleur vient du matériau (`materialColor`), jamais du graphe. Tout motif se lit en mètres
// dans le repère de la pièce, comme le grain de l'atelier (nodes.detail) ; le relief vient de
// matières cuites en vraie grandeur, pente et occlusion comprises (reliefs.js).

import * as THREE from 'three';
import { cos, cross, dFdx, dFdy, dot, faceDirection, float, floor, fract, fwidth, length, max, min, mix, normalize, positionGeometry, normalGeometry, modelScale, positionView, positionViewDirection, normalView, normalViewGeometry, normalWorldGeometry, materialColor, materialEmissive, materialMetalness, materialOpacity, materialRoughness, diffuseColor, select, sign, sin, smoothstep, step, texture, varying, vec2, vec3 } from 'three/tsl';
import { nodes } from './gpu.js';
import { concrete, surface, timber } from './bakery.js';
import { ashlar, carvings, cirripeds, crust, lamellae, lay, moss, planished, pulp, rain, tesserae, veined } from './reliefs.js';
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

/**
 * Pose un graphe sur un matériau : { color, rough, metal, dh (pente, voir nodes.bumped), ao,
 * coat (pente du vernis seul), normal, glow, opacity }.
 */
export function wear(material, key, make) {
  const r = recipe(`skin:${key}`, () => {
    const s = make();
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
  }
  material.userData.freezable = true;
  return material;
}
/** Un creux ne reçoit pas toute la lumière directe non plus : part de l'occlusion portée par la couleur. */
export const cavity = (ao, k = 0.6) => float(1).sub(ao.oneMinus().mul(k));

/** Ce que les vues demandent en « bois » : la charpente d'un côté, les instruments de l'autre. */
const FRAME_WOODS = new Set([0x564638, 0x6a5542, 0x43352a, 0x4a3222, 0x4a2c1a]);
function woodKind(hex) {
  if (FRAME_WOODS.has(hex)) return 'frame';
  const [r, g, b] = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
  if (r + g + b > 480) return 'pale';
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
  const born = material.emissiveNode;
  const r = recipe(`skin:ball:${key}`, () => {
    const c = diffuseColor.rgb;
    const top = max(c.r, max(c.g, c.b));
    const grey = smoothstep(0.3, 0.16, top.sub(min(c.r, min(c.g, c.b))).div(max(top, 1e-4)));
    const q = varying(positionGeometry.mul(9), 'vBallP');
    const a = q.abs();
    const at = select(a.x.greaterThan(max(a.y, a.z)), q.yz, select(a.y.greaterThan(a.z), q.xz, q.xy));
    return make({ c, grey, at, q, y: varying(normalGeometry, 'vBallN').y.abs() });
  });
  material.colorNode = r.color;
  if (r.rough) material.roughnessNode = r.rough;
  if (r.metal) material.metalnessNode = r.metal;
  if (r.normal) material.normalNode = r.normal;
  if (r.glow) material.emissiveNode = recipe(`skin:ball:${key}:glow`, () => born.add(r.glow));
  return material;
}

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
    const field = far.a.mul(0.55).add(b.a.mul(0.45)).add(hollow(k).mul(0.35)).sub(ridge(k, 14, 60).mul(0.24)).add(amount).add(a.h.sub(0.45).mul(0.34)).toVar();
    const eaten = smoothstep(0.55, 0.61, field).toVar();
    const film = smoothstep(0.36, 0.55, field).toVar();
    const rust = kind === 'rust';
    const [deep, mid, pale] = rust ? [vec3(0.05, 0.016, 0.008), vec3(0.24, 0.075, 0.02), vec3(0.46, 0.22, 0.08)] : [vec3(0.012, 0.075, 0.07), vec3(0.055, 0.26, 0.22), vec3(0.36, 0.62, 0.5)];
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
function wreckWood(color) {
  const material = nodes.timber(P({ color, roughness: 0.8, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.28 }), timber(), { bump: 2.6 });
  material.userData.timber = true;
  const [wood, rough, grain] = [material.colorNode, material.roughnessNode, material.normalNode];
  return wear(material, 'wreck', () => {
    const g = planar();
    const far = g.read(concrete(), 3.1, true).toVar();
    const near = g.read(concrete(), 0.9).toVar();
    const s = g.lay(cirripeds(), { scale: 1.15 });
    const film = g.lay(crust(), { scale: 0.8, turn: true });
    // (Une colonie : dense au cœur, ses dernières coquilles isolées au bord.)
    const colony = smoothstep(0.5, 0.56, far.a.mul(0.75).add(near.a.mul(0.2)).add(s.h.mul(0.12)).sub(0.15)).mul(smoothstep(0.35, 0.75, s.b)).toVar();
    const slime = skyward(near.r).mul(0.6).add(smoothstep(0.5, 0.72, far.r.mul(0.7).add(film.h.mul(0.35))).mul(0.65)).clamp(0, 0.92).mul(colony.oneMinus()).toVar();
    const weed = mix(vec3(0.014, 0.017, 0.01), vec3(0.07, 0.07, 0.026), film.a);
    const lime = mix(vec3(0.05, 0.045, 0.035), vec3(0.34, 0.3, 0.235), s.a).mul(mix(vec3(1), vec3(0.86, 0.72, 0.8), s.c.mul(0.7)));
    return {
      color: mix(mix(wood.mul(0.8), weed, slime), lime, colony).mul(mix(cavity(film.ao, 0.4), cavity(s.ao, 0.85), colony)),
      rough: mix(mix(rough, float(0.42), slime), float(0.82), colony).add(s.lost).clamp(0.05, 1),
      normal: bumped(s.dh.mul(colony).add(film.dh.mul(slime.mul(0.5))), grain),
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
    return {
      color: cream.mul(mix(vec3(1), wave.mul(0.72).add(0.6), 0.62 * sheen)).mul(a.b.mul(-0.12).add(1.04)),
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
const SHELL_WOODS = { pale: 0xf6ece2, warm: 0xf2d4c4, red: 0xd98a80 };

const abysses = {
  chrome: () => patina(S({ color: 0xc4cfc6, roughness: 0.26, metalness: 1 }), -0.2),
  machined: () => patina(S({ color: 0xc8ccb8, roughness: 0.32, metalness: 1 }), -0.16),
  steel: () => patina(S({ color: 0x7e8a86, roughness: 0.5, metalness: 0.9 }), 0, 'rust'),
  gunmetal: () => patina(S({ color: 0x33403f, roughness: 0.6, metalness: 0.8 }), 0.04, 'rust'),
  castIron: () => patina(twoSided(S({ color: 0x2c3534, roughness: 0.7, metalness: 0.6 })), 0.08, 'rust'),
  brass: () => patina(S({ color: 0xd8a850, roughness: 0.32, metalness: 1 }), -0.04),
  copper: () => patina(S({ color: 0xc87850, roughness: 0.34, metalness: 1 }), 0.04),
  hammered: () => patina(S({ color: 0xc87850, roughness: 0.36, metalness: 1 }), 0.06),
  gold: () => patina(S({ color: 0xffcf6a, roughness: 0.2, metalness: 1 }), -0.3),
  cymbal: cymbal({ color: 0x9fb088, roughness: 0.36, metalness: 0.9 }),
  shell: () => shellOf(0xe8e0d0),
  lacquer: (color) => shellOf(tone(color)),
  enamel: (color = 0x24453a) => twoSided(nacre(P({ color: tone(color), roughness: 0.36, metalness: 0.05, clearcoat: 0.8, clearcoatRoughness: 0.2 }), 0.45)),
  plastic: (color = 0x141518) => nacre(S({ color: tone(color), roughness: 0.4, metalness: 0 }), 0.35),
  deck: () => wreckWood(0x57503f),
  wood: (color = 0xb5562a) => (woodKind(color) in WRECK_WOODS ? wreckWood(WRECK_WOODS[woodKind(color)]) : shellOf(SHELL_WOODS[woodKind(color)])),
  paleWood: () => shellOf(0xf6ece2),
  ivory: () => shellOf(0xf4eadc, { emissive: 0x000000 }),
  ebony: () => shellOf(0x24484e, { emissive: 0x000000 }),
  skin: () => hide(P({ color: 0xb9b79c, roughness: 0.55, metalness: 0, emissive: 0x000000, sheen: 0.4, sheenRoughness: 0.4, sheenColor: 0x9fe8d8 }), [0.5, 0.62, 0.45]),
  felt: (color = 0xd9cfbd) => sponge(S({ color: tone(color), roughness: 1 })),
  cloth: () => sponge(S({ color: 0xb06a4a, roughness: 1 })),
  rubber: () => patina(S({ color: 0x14261e, roughness: 0.55, metalness: 0 }), -0.5),
  glass: () => free(glassy(0x9fe8d8, { opacity: 0.2 })),
  mechanism: (color = 0xffffff) => patina(S({ color: new THREE.Color(color).lerp(new THREE.Color(0x6a8a80), 0.35), roughness: 0.7, metalness: 0.35, envMapIntensity: 0.7 }), 0.02),
  /** Perles : la couleur de la note sous un orient irisé. */
  ball: () =>
    ball(P({ color: 0xffffff, metalness: 0, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.06 }), 'pearl', ({ grey }) => {
      const film = cos(facing().mul(0.95).add(vec3(0, 0.33, 0.67)).mul(TAU)).mul(0.5).add(0.5);
      return { color: materialColor.mul(mix(vec3(1), film.mul(0.7).add(0.65), mix(0.35, 0.8, grey))), rough: float(0.24), glow: diffuseColor.rgb.mul(facing().oneMinus().pow(2).mul(0.22)) };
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
 */
const paper = (material, { ribs = false } = {}) =>
  wear(material, `paper:${ribs}`, () => {
    const g = planar();
    const a = g.lay(pulp(), { scale: 0.7 });
    const b = g.lay(pulp(), { scale: 1.9, turn: true, shift: 0.43 });
    const k = curvature().toVar();
    const cut = ridge(k.add(a.a.sub(0.5).mul(9)), 11, 30).toVar();
    // Nuage de la pâte, deux tirages de teinture, fibres claires et sombres.
    const dye = a.a.mul(0.2).add(b.a.mul(0.3)).add(0.74);
    let color = materialColor.mul(dye);
    color = mix(color, materialColor.mul(0.5).add(vec3(0.44, 0.41, 0.35)), a.b.mul(0.42).add(b.b.mul(0.16)));
    color = color.mul(a.c.mul(-0.32).add(1)).mul(cavity(a.ao, 0.55));
    let dh = a.dh.add(b.dh.mul(0.5));
    let ao = a.ao;
    if (ribs) {
      const x = g.q.x.mul(TAU / 0.013).add(b.a.mul(0.9));
      const seen = smoothstep(2.2, 0.7, fwidth(x));
      const wave = sin(x).mul(0.5).add(0.5);
      const slope = cos(x).mul(0.32).mul(seen);
      dh = dh.add(vec2(g.gx.x, g.gy.x).mul(slope));
      ao = ao.mul(wave.oneMinus().mul(-0.4).mul(seen).add(1));
      // Kraft : paillettes de bois et reste de colle au sommet des cannelures.
      color = color.mul(wave.mul(0.16).mul(seen).add(0.9)).mul(mix(float(1), float(0.72), a.c.mul(0.8)));
    }
    return { color: mix(color, mix(materialColor, vec3(0.93, 0.89, 0.8), 0.62).mul(a.a.mul(0.3).add(0.78)), cut.mul(0.6)), rough: float(0.93), normal: bumped(dh, folded()), ao };
  });
const sheet = (hex, o = {}) => paper(S({ color: hex, roughness: 0.92, metalness: 0, envMapIntensity: 1, ...o }));
const board = (hex) => paper(S({ color: hex, roughness: 0.95, metalness: 0 }), { ribs: true });

/** Papier calque : laiteux, un peu plus dense de biais ; la bille s'y voit. */
const tracing = (opacity = 0.2) => {
  const m = P({ color: 0xf6f1e4, roughness: 0.5, metalness: 0, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 0.6 });
  return wear(m, 'tracing', () => {
    const a = planar().lay(pulp(), { scale: 0.9 });
    return { opacity: mix(materialOpacity.mul(a.a.mul(0.9).add(0.55)).add(a.b.mul(0.1)), float(0.62), facing().oneMinus().pow(2.2)), dh: a.dh.mul(0.5) };
  });
};

const PAPER_WOODS = { frame: 0xc79c6a, dark: 0x2f4a72, pale: 0xf6e6c4, warm: 0xf0b256, red: 0xd9543a };

const papier = {
  chrome: () => sheet(0xe9eef0),
  machined: () => sheet(0xf4f0e6),
  steel: () => sheet(0x8fb3c4),
  gunmetal: () => sheet(0x35507c),
  castIron: () => twoSided(sheet(0x2f4a72)),
  brass: () => sheet(0xefac38),
  copper: () => sheet(0xe8744e),
  hammered: () => sheet(0xe8744e),
  gold: () => sheet(0xf8cf5c),
  cymbal: cymbal({ color: 0xf4c04a, roughness: 0.9, metalness: 0, grooves: 0.12 }),
  shell: () => sheet(0xf4ead6),
  lacquer: (color) => sheet(tone(color)),
  enamel: (color = 0x24453a) => twoSided(sheet(tone(color))),
  plastic: (color = 0x141518) => sheet(color === 0x141518 ? 0x35507c : tone(color)),
  paintedDrum: () => twoSided(sheet(0x3f9fb4)),
  grille: () => sheet(0x35507c),
  cloth: () => board(0xc79c6a),
  deck: () => board(0xe4c594),
  wood: (color = 0xb5562a) => (woodKind(color) === 'frame' ? board(PAPER_WOODS.frame) : sheet(PAPER_WOODS[woodKind(color)])),
  paleWood: () => sheet(0xf6e6c4),
  ivory: () => sheet(0xfaf4e6, { emissive: 0x000000 }),
  ebony: () => sheet(0x2b3f63, { emissive: 0x000000 }),
  skin: () => paper(P({ color: 0xf6efdf, roughness: 0.9, metalness: 0, emissive: 0x000000 })),
  felt: (color = 0xd9cfbd) => sheet(tone(color)),
  rubber: () => sheet(0x4a4a5c),
  glass: () => tracing(0.2),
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
    const far = planar().read(surface(), 2.1, true);
    return {
      color: mix(materialColor, vec3(0.02), lit),
      rough: materialRoughness.add(far.a.sub(0.5).mul(0.2)).clamp(0.05, 1),
      metal: materialMetalness.mul(lit.oneMinus()),
      // (Le gaz n'est pas égal : il se serre par endroits, comme dans un vrai tube.)
      glow: materialEmissive.add(c.mul(look.mul(1.5).add(0.45)).add(vec3(core.mul(core).mul(1.1))).mul(lit).mul(far.a.mul(0.5).add(0.76)).mul(power)).add(c.mul(look.oneMinus().pow(4)).mul(0.22 * power)),
    };
  });

/**
 * Verre noir sous la pluie : un vernis profond, la tranche éclairée de l'intérieur, des gouttes
 * bombées qui prennent chacune toute la rue. Le vernis porte l'eau, le fond reste lisse.
 */
const blackGlass = (material, gas, power = 0.55) =>
  wear(material, `black:${gas}:${power}`, () => {
    const g = planar();
    const a = g.lay(rain(), { scale: 0.55 });
    const far = g.read(concrete(), 2.6, true).toVar();
    const k = curvature().toVar();
    const edge = smoothstep(9, 26, k);
    const c = vec3(...gas);
    const wet = smoothstep(0.38, 0.55, far.a).mul(0.75).add(0.25).toVar();
    const fine = g.read(surface(), 0.8).toVar();
    // Bord de goutte : la lumière de la tranche s'y rassemble.
    const lens = a.a.mul(smoothstep(0.02, 0.35, length(a.dh).div(max(length(g.gx), length(g.gy)).max(1e-6)))).mul(wet);
    return {
      color: materialColor.mul(a.a.mul(wet).mul(-0.35).add(1)).add(fine.b.mul(0.02)),
      rough: mix(materialRoughness.add(a.c.sub(0.45).mul(0.34)).add(fine.b.mul(0.2)), float(0.03), a.a.mul(wet)).add(a.lost).clamp(0.03, 1),
      dh: a.dh.mul(wet),
      coat: a.dh.mul(wet),
      glow: materialEmissive.add(c.mul(edge.mul(power).mul(fine.a.mul(0.5).add(0.72)).add(facing().oneMinus().pow(4).mul(0.5 * power)).add(lens.mul(0.02 * power)))),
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
    };
  });
const slab = (hex, gas, power) => blackGlass(P({ color: hex, roughness: 0.2, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.05, emissive: 0x000000 }), gas, power);
const NEON_WOODS = { frame: [0x0c0c14, CYAN, 0.16], dark: [0x0e0c18, VIOLET, 0.4], pale: [0x101a22, CYAN, 0.9], warm: [0x1a0e18, PINK, 0.9], red: [0x1c0e0c, AMBER, 0.8] };
const dim = (hex, k = 0.35) => new THREE.Color(hex).multiplyScalar(k);

const neon = {
  chrome: () => wetMetal(S({ color: 0x9aa4bc, roughness: 0.12, metalness: 1 })),
  machined: () => wetMetal(S({ color: 0x8a92a8, roughness: 0.2, metalness: 1 })),
  steel: () => wetMetal(S({ color: 0x6a7288, roughness: 0.3, metalness: 1 })),
  gunmetal: () => wetMetal(S({ color: 0x343848, roughness: 0.4, metalness: 0.9 })),
  castIron: () => wetMetal(twoSided(S({ color: 0x2c2f3e, roughness: 0.42, metalness: 0.85 }))),
  brass: () => tube(S({ color: 0x6a5880, roughness: 0.16, metalness: 1 }), PINK, { power: 0.95 }),
  copper: () => tube(S({ color: 0x74464e, roughness: 0.16, metalness: 1 }), AMBER, { power: 0.9 }),
  hammered: () => tube(S({ color: 0x74464e, roughness: 0.22, metalness: 1 }), AMBER, { power: 0.9 }),
  gold: () => tube(S({ color: 0x24344a, roughness: 0.14, metalness: 1 }), CYAN, { power: 1 }),
  cymbal: cymbal({ color: 0xb8a4e0, roughness: 0.24, metalness: 1 }),
  shell: () => slab(0x181824, CYAN, 0.4),
  lacquer: (color) => slab(dim(tone(color)), PINK, 0.5),
  enamel: (color = 0x24453a) => twoSided(slab(dim(tone(color), 0.6), VIOLET, 0.25)),
  plastic: (color = 0x141518) => slab(dim(tone(color), 0.6), CYAN, 0.12),
  paintedDrum: () => twoSided(slab(0x14141e, AMBER, 0.6)),
  deck: () => slab(0x0b0b12, VIOLET, 0.1),
  wood: (color = 0xb5562a) => slab(...NEON_WOODS[woodKind(color)]),
  paleWood: () => slab(...NEON_WOODS.pale),
  ivory: () => slab(0xb8bce0, CYAN, 0.3),
  ebony: () => slab(0x0c0a16, PINK, 0.7),
  skin: () => free(P({ color: 0x5a5478, roughness: 0.35, metalness: 0, emissive: 0x000000, clearcoat: 0.6, clearcoatRoughness: 0.2 })),
  felt: (color = 0xd9cfbd) => free(P({ color: tone(color), roughness: 0.9, metalness: 0, sheen: 1, sheenRoughness: 0.4, sheenColor: 0x9a62ff })),
  rubber: () => free(S({ color: 0x07070b, roughness: 0.5, metalness: 0 })),
  glass: () => {
    const m = free(glassy(0x9ab4ff, { opacity: 0.12 }));
    m.emissiveNode = recipe('skin:neonGlass', () => vec3(...VIOLET).mul(facing().oneMinus().pow(3)).mul(0.3));
    return m;
  },
  mechanism: (color = 0xffffff) => tube(S({ color: new THREE.Color(color).multiplyScalar(0.3), roughness: 0.35, metalness: 0.8 }), VIOLET, { from: 24, to: 60, power: 0.2 }),
  /** Billes : des lampes. Celles qui ont joué sont éteintes, de verre fumé. */
  ball: () =>
    ball(P({ color: 0xffffff, metalness: 0, roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.04 }), 'lamp', ({ c, grey }) => {
      const core = facing().toVar();
      return { color: materialColor.mul(mix(float(0.5), float(0.35), grey)), rough: float(0.15), glow: c.mul(core.mul(2.6).add(1.1)).add(vec3(core.pow(4).mul(1))).mul(grey.oneMinus()).add(c.mul(grey).mul(0.1)) };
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
  const [dx, dy] = [g.gx, g.gy];
  const uv = pick.add(fract(at).mul(0.98).add(0.01)).div(8);
  const set = carvings();
  const r = texture(set.relief, uv).grad(dx.div(size * 8), dy.div(size * 8)).toVar();
  const t = texture(set.tint, uv).grad(dx.div(size * 8), dy.div(size * 8)).toVar();
  const far = max(length(dx), length(dy)).div(size);
  const on = step(hash2(cell, 11), share).mul(smoothstep(0.25, 0.06, far)).toVar();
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
    const green = smoothstep(0.5, 0.62, damp.add(m.b.sub(0.5).mul(0.55))).toVar();
    const fuzz = facing().oneMinus().pow(2).mul(0.9).add(1); // les brins accrochent la lumière rasante
    const mossy = mix(mix(vec3(0.012, 0.022, 0.004), vec3(0.055, 0.1, 0.012), m.b), vec3(0.2, 0.27, 0.035), m.a.mul(m.a)).mul(fuzz).mul(m.c.mul(-0.4).add(1));
    const stoneAo = a.ao.mul(b.ao.mul(0.5).add(0.5)).mul(cut ? cut.ao : 1);
    return {
      color: mix(color.mul(cavity(stoneAo, 0.6)), mossy.mul(cavity(m.ao, 0.7)), green),
      rough: mix(a.b.mul(0.08).add(0.86), float(1), green),
      dh: mix(a.dh.add(b.dh.mul(0.7)).add(cut ? cut.dh : vec2(0)), m.dh, green),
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
    return {
      color: mix(body, mix(vec3(0.72, 0.66, 0.5), materialColor.mul(1.6), b.b), vein.mul(0.6)).add(materialColor.mul(skin).mul(0.35)).add(materialColor.mul(a.c).mul(0.35)),
      rough: materialRoughness.add(vein.mul(0.22)).add(a.c.mul(-0.06)).add(a.b.sub(0.5).mul(0.08)).clamp(0.05, 1),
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

const rock = (hex, o) => limestone(S({ color: hex, roughness: 0.9, metalness: 0 }), o);
/** La même pierre pour l'architecture du lieu (stage/places/temple.js) ; `size` : côté d'un glyphe (m). */
export const carvedStone = rock;
const TEMPLE_WOODS = { dark: 0x2c5a44, pale: 0xeee2c4, warm: 0xd8703a, red: 0xa8321e };

const temple = {
  chrome: () => stone(0x4f9a72),
  machined: () => beaten(S({ color: 0xe8c070, roughness: 0.3, metalness: 1 })),
  steel: () => beaten(S({ color: 0x8a6a42, roughness: 0.42, metalness: 1 })),
  gunmetal: () => rock(0x4a4a44, { moss: 0.7 }),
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
  deck: () => rock(0xb5a681, { size: 0.5, moss: 0.5, share: 0.26 }),
  wood: (color = 0xb5562a) => (woodKind(color) === 'frame' ? rock(0xc4b48c, { size: 0.15, moss: 0.7, share: 0.4 }) : stone(TEMPLE_WOODS[woodKind(color)])),
  paleWood: () => stone(0xeee2c4),
  ivory: () => stone(0xf0e6cc, { emissive: 0x000000 }),
  ebony: () => stone(0x10181c, { emissive: 0x000000 }),
  skin: () => hide(P({ color: 0xc49a64, roughness: 0.6, metalness: 0, emissive: 0x000000, sheen: 0.4, sheenColor: 0xffd8a0 }), [0.6, 0.4, 0.26]),
  rubber: () => rock(0x2c2c28, { moss: 0.3 }),
  glass: () => free(glassy(0xd8f0c0, { opacity: 0.16 })),
  mechanism: (color = 0xffffff) => limestone(S({ color: new THREE.Color(color).lerp(new THREE.Color(0xa89c7c), color === 0xffffff ? 0 : 0.6), roughness: 0.9, metalness: 0 }), { size: 0.24, moss: 0, share: 0.3 }),
  /** Billes de pierre dure, polies ; celles qui ont joué sont d'or. */
  ball: () =>
    ball(P({ color: 0xffffff, metalness: 0, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.05 }), 'gem', ({ grey, at }) => {
      const t = texture(veined().tint, at.mul(0.23)).toVar();
      const vein = t.r.mul(0.55);
      return { color: mix(mix(materialColor.mul(t.g.mul(0.75).add(0.5)), vec3(1.3, 1.2, 1), vein), vec3(2.2, 1.5, 0.5), grey), metal: grey, rough: mix(float(0.16), float(0.28), grey) };
    }),
};

/** Peaux de chaque monde ; l'atelier garde les matières de materials.js. */
export const SKINS = { abysses, papier, neon, temple };
