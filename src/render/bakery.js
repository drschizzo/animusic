// Textures de surface cuites une fois par le processeur graphique : fil du bois, micro-relief et
// rayures des métaux, béton. En 8 bits et 256 px, comme celles que dessine le processeur
// (materials.js), un gros plan n'y trouvait que du flou ; ici, 1024 à 2048 px, niveaux
// réduits compris, en quelques millisecondes. Toutes se raccordent à elles-mêmes.
//
// Hors navigateur (tests, outils sous Node), une texture d'un pixel tient lieu de chacune.

import { DataTexture, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, NodeMaterial, QuadMesh, RenderTarget, RepeatWrapping, RGBAFormat, UnsignedByteType } from 'three/webgpu';
import { Fn, Loop, abs, cos, dot, exp, float, floor, fract, int, length, max, min, mix, mod, pow, select, sin, smoothstep, uint, uv, vec2, vec3, vec4 } from 'three/tsl';

let renderer = null;
const baked = new Map();

/** Moteur qui cuit les textures (gpu.js, une fois prêt). */
export const useBakery = (r) => (renderer = r);

export const wrap = (x, p) => mod(mod(x, p).add(p), p);

/** Tirage (0..1) d'une case entière : mélange d'entiers, sans le motif des sinus. */
export const cellHash = Fn(([x, y, seed]) => {
  const h = uint(int(x)).mul(uint(374761393)).add(uint(int(y)).mul(uint(668265263))).add(uint(int(seed)).mul(uint(2147483647))).toVar();
  h.assign(h.bitXor(h.shiftRight(uint(13))).mul(uint(1274126177)));
  h.assign(h.bitXor(h.shiftRight(uint(16))).mul(uint(2246822519)));
  h.assign(h.bitXor(h.shiftRight(uint(13))));
  return float(h.bitAnd(uint(0xffffff))).div(16777215);
});

/** Bruit de gradient périodique (−0,7..0,7), de période entière p = (px, py) : aucune trame visible. */
export const gradient = Fn(([at, p, seed]) => {
  const i = floor(at).toVar();
  const f = fract(at).toVar();
  const corner = (ox, oy) => {
    const c = i.add(vec2(ox, oy));
    const a = cellHash(wrap(c.x, p.x), wrap(c.y, p.y), seed).mul(6.2831853);
    return dot(vec2(cos(a), sin(a)), f.sub(vec2(ox, oy)));
  };
  const s = f.mul(f).mul(f).mul(f.mul(f.mul(6).sub(15)).add(10));
  return mix(mix(corner(0, 0), corner(1, 0), s.x), mix(corner(0, 1), corner(1, 1), s.x), s.y);
});

/** Somme d'octaves (0..1, moyenne 0,5) ; p : périodes de la première. */
export const fbm = (at, px, py, seed, octaves = 5, gain = 0.5) => {
  let sum = float(0);
  let k = 1;
  for (let o = 0; o < octaves; o++) {
    const s = 2 ** o;
    sum = sum.add(gradient(at.mul(vec2(px * s, py * s)), vec2(px * s, py * s), float(seed + o * 17)).mul(k));
    k *= gain;
  }
  return sum.mul(0.9).add(0.5);
};

/** Cuit `fn(uv)` → vec4 dans une texture répétée de `w` × `h` pixels. */
export function bake(name, w, h, fn, { half = false, passing = false } = {}) {
  if (baked.has(name)) return baked.get(name);
  let texture;
  let spare = null;
  if (!renderer) {
    texture = new DataTexture(new Uint8Array([128, 128, 128, 128]), 1, 1);
    texture.needsUpdate = true;
  } else {
    const target = new RenderTarget(w, h, { depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, format: RGBAFormat, type: half ? HalfFloatType : UnsignedByteType });
    texture = target.texture;
    spare = target;
    texture.anisotropy = 16;
    const material = new NodeMaterial();
    material.fragmentNode = Fn(() => fn(uv()))();
    material.depthTest = material.depthWrite = false;
    const quad = new QuadMesh(material);
    const before = renderer.getRenderTarget();
    const [clear, mrt] = [renderer.autoClear, renderer.getMRT()];
    renderer.setMRT(null);
    renderer.autoClear = true;
    renderer.setRenderTarget(target);
    quad.render(renderer);
    renderer.setRenderTarget(before);
    renderer.setMRT(mrt);
    renderer.autoClear = clear;
    material.dispose();
  }
  texture.wrapS = texture.wrapT = RepeatWrapping;
  if (passing) return Object.assign(texture, { free: () => spare?.dispose() }); // étape intermédiaire : à jeter une fois lue
  baked.set(name, texture);
  return texture;
}

/**
 * Planche sciée : 2,4 m dans le fil (u) sur 0,6 m de large (v).
 * r : clarté (cernes de printemps et d'été, veines) ; g : pores et fibres (1 : plein) ;
 * b : relief ; a : nuance large, d'une planche à l'autre.
 */
export const timber = () =>
  bake('timber', 2048, 1024, (at) => {
    // Le cœur de l'arbre passe de biais sous la planche : les cernes s'ouvrent en flammes.
    const sway = fbm(at, 2, 3, 3, 4).sub(0.5).mul(0.30).add(fbm(at, 5, 9, 9, 3).sub(0.5).mul(0.05)).toVar();
    // (Raccord : v fait un nombre entier de tours.)
    const across = at.y.add(sway);
    const swell = sin(across.mul(6.2831853)).mul(0.55).add(sin(across.mul(12.566371).add(1.7)).mul(0.22));
    const ring = across.mul(38).add(swell.mul(8)).toVar();
    // Là où le cerne se retourne, il s'étalerait en tache sombre : il s'y efface.
    const turning = across.mul(6.2831853);
    const pace = abs(cos(turning).mul(27.6).add(cos(turning.mul(2).add(1.7)).mul(22.1)).add(38));
    const f = fract(ring).toVar();
    const id = wrap(floor(ring), float(38));
    const width = cellHash(id, float(2), float(5)).mul(0.5).add(0.5);
    // Bois d'été : montée progressive, arrêt net.
    const late = smoothstep(0.25, 0.93, f).pow(2.2).mul(smoothstep(0.93, 1, f).oneMinus()).mul(width).mul(smoothstep(3, 24, pace));
    // Fibres : très étirées dans le fil.
    const fibre = fbm(at.add(vec2(0, sway.mul(0.3))), 6, 170, 21, 3, 0.6).toVar();
    // Pores : tirets sombres, serrés dans le bois de printemps.
    const pore = smoothstep(0.66, 0.8, gradient(at.mul(vec2(44, 330)), vec2(44, 330), float(41)).add(0.5)).mul(late.mul(0.75).oneMinus()).toVar();
    // Maillure et reflets moirés, en travers.
    const curl = fbm(at.add(sway.mul(0.2)), 16, 4, 55, 3).sub(0.5);
    const broad = fbm(at, 3, 2, 77, 3);
    const tone = float(0.78).sub(late.mul(0.34)).add(fibre.sub(0.5).mul(0.38)).sub(pore.mul(0.2)).add(curl.mul(0.06)).add(broad.sub(0.5).mul(0.22));
    const height = float(0.6).add(late.mul(0.16)).sub(pore.mul(0.5)).add(fibre.sub(0.5).mul(0.25));
    return vec4(tone.clamp(0, 1), pore.mul(0.8).add(fibre.sub(0.5).mul(0.35)).oneMinus().clamp(0, 1), height.clamp(0, 1), broad.clamp(0, 1));
  });

/**
 * Métaux et peintures : 60 cm de côté.
 * r, g : pente du micro-relief (0,5 = plat) ; b : rayures fines (0 : aucune) ; a : voile
 * (doigts, chiffon, poussière collée), sans échelle dominante.
 */
export const surface = () =>
  bake('surface', 1024, 1024, (at) => {
    const height = (p) => fbm(p, 24, 24, 5, 4, 0.62);
    const e = 1 / 1024;
    const h0 = height(at).toVar();
    const dx = height(at.add(vec2(e, 0))).sub(h0).mul(7);
    const dy = height(at.add(vec2(0, e))).sub(h0).mul(7);
    // Rayures : traits courts au hasard, un par case, sur trois grilles.
    const scratches = float(0).toVar();
    for (const [n, seed, thin, gain] of [[5, 11, 0.0011, 0.9], [9, 23, 0.0008, 0.7], [14, 37, 0.0006, 0.5], [21, 53, 0.0005, 0.4]]) {
      Loop({ start: -1, end: 2, type: 'int' }, { start: -1, end: 2, type: 'int' }, ({ i, j }) => {
        const cell = floor(at.mul(n)).add(vec2(float(i), float(j))).toVar();
        const c = vec2(wrap(cell.x, float(n)), wrap(cell.y, float(n)));
        const r = (k) => cellHash(c.x, c.y, float(seed + k));
        const centre = cell.add(vec2(r(1), r(2))).div(n);
        const a = r(3).mul(6.2831853);
        const dir = vec2(cos(a), sin(a));
        const half = r(4).mul(0.55).add(0.12).div(n);
        const d = at.sub(centre).toVar();
        const s = dot(d, dir).toVar();
        const side = abs(d.x.mul(dir.y).sub(d.y.mul(dir.x)).add(s.mul(s).mul(r(5).sub(0.5)).mul(2.5)));
        const taper = s.abs().div(half).oneMinus().clamp(0, 1);
        const line = smoothstep(thin, thin * 0.25, side).mul(smoothstep(0, 0.35, taper)).mul(r(6).pow(2)).mul(gain);
        scratches.assign(max(scratches, line));
      });
    }
    // Voile : grandes nappes, et traces de chiffon en arcs.
    const cloud = fbm(at, 3, 3, 71, 6, 0.6).toVar();
    const wipe = fbm(at.add(vec2(cloud.mul(0.15), 0)), 3, 26, 91, 3, 0.55);
    const veil = cloud.mul(0.7).add(wipe.mul(0.3));
    return vec4(dx.add(0.5).clamp(0, 1), dy.add(0.5).clamp(0, 1), scratches.clamp(0, 1), veil.sub(0.5).mul(1.25).add(0.5).clamp(0, 1));
  });

/**
 * Béton : 4 m de côté. r : nuages et coulures ; g : grain et bulles (1 : plein) ; b : relief ;
 * a : taches larges.
 */
export const concrete = () =>
  bake('concrete', 2048, 2048, (at) => {
    const cloud = fbm(at, 3, 3, 13, 7, 0.55).toVar();
    const wide = fbm(at.add(cloud.mul(0.04)), 2, 2, 31, 5, 0.6).toVar();
    const streak = fbm(at.add(vec2(cloud.mul(0.02), 0)), 22, 2, 47, 5, 0.55);
    const sand = fbm(at, 190, 190, 61, 2, 0.6);
    const holes = float(0).toVar();
    for (const [n, seed, size, odds] of [[34, 7, 0.16, 0.72], [80, 19, 0.2, 0.8]]) {
      const cell = floor(at.mul(n));
      const r = (k) => cellHash(wrap(cell.x, float(n)), wrap(cell.y, float(n)), float(seed + k));
      const d = length(fract(at.mul(n)).sub(vec2(r(1), r(2)).mul(0.5).add(0.25)));
      const R = r(3).mul(size).add(0.03);
      holes.assign(max(holes, smoothstep(R, R.mul(0.6), d).mul(smoothstep(odds, odds + 0.02, r(4)))));
    }
    const tone = float(0.62).add(cloud.sub(0.5).mul(0.55)).add(streak.sub(0.5).mul(0.3)).add(sand.sub(0.5).mul(0.12)).sub(holes.mul(0.34));
    const grain = sand.sub(0.5).mul(0.5).add(0.75).sub(holes.mul(0.6));
    const height = float(0.6).add(cloud.sub(0.5).mul(0.25)).add(sand.sub(0.5).mul(0.2)).sub(holes.mul(0.55));
    return vec4(tone.clamp(0, 1), grain.clamp(0, 1), height.clamp(0, 1), wide.sub(0.5).mul(1.3).add(0.5).clamp(0, 1));
  });

/** Distances aux deux germes les plus proches d'un semis jeté sur une grille n × n : [d1, d2, tirage], en cases. */
export const seeds = Fn(([at, n, seed]) => {
  const p = at.mul(n).toVar();
  const near = vec3(9, 9, 0).toVar();
  Loop({ start: -1, end: 2, type: 'int' }, { start: -1, end: 2, type: 'int' }, ({ i, j }) => {
    const cell = floor(p).add(vec2(float(i), float(j))).toVar();
    const c = vec2(wrap(cell.x, n), wrap(cell.y, n)).toVar();
    const d = length(cell.add(vec2(cellHash(c.x, c.y, seed), cellHash(c.x, c.y, seed.add(1))).mul(0.84).add(0.08)).sub(p)).toVar();
    const closer = d.lessThan(near.x);
    near.assign(select(closer, vec3(d, near.x, cellHash(c.x, c.y, seed.add(2))), vec3(near.x, min(near.y, d), near.z)));
  });
  return near;
});

/** Balanes : r : clarté ; g : présence (0 : la pièce nue) ; b : relief. 40 cm de côté. */
export const barnacles = () =>
  bake('barnacles', 1024, 1024, (at) => {
    const body = float(0).toVar();
    const tone = float(0).toVar();
    const height = float(0).toVar();
    for (const [n, seed] of [[9, 3], [17, 29], [31, 61]]) {
      const s = seeds(at, float(n), float(seed));
      const R = s.z.mul(0.22).add(0.24);
      const u = s.x.div(R).toVar();
      const inside = smoothstep(1, 0.9, u).mul(smoothstep(0.35, 0.45, s.z));
      // Un cône strié, ouvert au sommet sur un creux sombre.
      const cone = smoothstep(1, 0.38, u).sub(smoothstep(0.34, 0.2, u).mul(0.75)).mul(R);
      const on = inside.mul(body.oneMinus()).toVar();
      tone.assign(mix(tone, mix(float(0.72), float(0.12), smoothstep(0.34, 0.24, u)).mul(s.z.mul(0.3).add(0.75)), on));
      height.assign(mix(height, cone.mul(9 / n + 0.35), on));
      body.assign(max(body, inside));
    }
    const grit = fbm(at, 60, 60, 7, 3).sub(0.5);
    return vec4(tone.add(grit.mul(0.25)).clamp(0, 1), body, height.add(grit.mul(0.06)).clamp(0, 1), 1);
  });

/** Caustiques : filets clairs où la surface de l'eau concentre le soleil. */
export const caustics = () =>
  bake('caustics', 1024, 1024, (at) => {
    const bend = vec2(fbm(at, 4, 4, 5, 3), fbm(at, 4, 4, 23, 3)).sub(0.5).mul(0.16);
    const web = (n, seed) => {
      const s = seeds(at.add(bend), float(n), float(seed));
      return smoothstep(0.34, 0, s.y.sub(s.x)).pow(2.6);
    };
    // (L'eau concentre la lumière, elle ne l'éteint pas : entre les filets, il en reste près de la moitié.)
    const v = web(5, 11).mul(0.6).add(web(9, 41).mul(0.32)).add(0.26);
    return vec4(v.clamp(0, 1), v.clamp(0, 1), v.clamp(0, 1), 1);
  });

/** Trouées dans un feuillage : des taches de soleil rondes, serrées par plaques, des feuilles entre elles. */
export const leaves = () =>
  bake('leaves', 1024, 1024, (at) => {
    const canopy = fbm(at, 4, 4, 9, 4, 0.55);
    const twigs = fbm(at, 18, 18, 33, 3, 0.6);
    const open = smoothstep(0.42, 0.62, canopy.mul(0.62).add(twigs.mul(0.42)));
    const s = seeds(at, float(13), float(77));
    const discs = smoothstep(s.z.mul(0.3).add(0.3), s.z.mul(0.2).add(0.12), s.x).mul(0.8);
    const v = max(open, discs.mul(smoothstep(0.3, 0.5, canopy)));
    return vec4(v, v, v, 1);
  });
