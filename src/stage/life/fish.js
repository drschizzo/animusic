// Anthias : le petit poisson des tombants. Corps de satin orangé, un trait mauve de l'œil à la joue, queue en lyre, premier rayon
// de la dorsale étiré en filament. Tout est modelé : profil, opercule, bouche, œil sous sa cornée, nageoires tendues sur leurs
// rayons, écailles qui se recouvrent.

import * as THREE from 'three';
import { attribute, cos, float, floor, fract, fwidth, max, mix, normalView, positionViewDirection, sin, smoothstep, step, vec2, vec3 } from 'three/tsl';
import { nodes } from '../../render/gpu.js';
import { wear } from '../../render/skins.js';
import { assemble, mirrored, profile, rigged, sheet } from './herd.js';

const TAU = Math.PI * 2;
// Longueur du corps : 1, du museau (z = 0,5) au pédoncule (z = −0,32) ; la queue au-delà.
const [SNOUT, STEM] = [0.5, -0.32];
const zAt = (s) => SNOUT + (STEM - SNOUT) * s;

const TOP = profile([[0, 0.004], [0.03, 0.03], [0.09, 0.07], [0.18, 0.112], [0.3, 0.146], [0.44, 0.152], [0.6, 0.128], [0.78, 0.078], [0.92, 0.05], [1, 0.054]]);
const LOW = profile([[0, -0.02], [0.03, -0.042], [0.09, -0.07], [0.18, -0.104], [0.3, -0.136], [0.44, -0.144], [0.6, -0.116], [0.78, -0.066], [0.92, -0.045], [1, -0.05]]);
const WIDE = profile([[0, 0.012], [0.03, 0.026], [0.09, 0.045], [0.18, 0.064], [0.3, 0.076], [0.44, 0.072], [0.6, 0.056], [0.78, 0.031], [0.92, 0.017], [1, 0.012]]);

/** Point du corps : s du museau à la queue, a l'angle (0 : flanc droit, π/2 : dos). */
function skin(s, a) {
  const [t, l, w] = [TOP(s), LOW(s), WIDE(s)];
  const mid = (t + l) / 2;
  const [c, d] = [Math.cos(a), Math.sin(a)];
  // Section en amande : le dos et le ventre se pincent.
  const x = w * Math.sign(c) * Math.abs(c) ** 0.86;
  // L'opercule : un volet, dont le bord fait une marche au-dessus du corps.
  const h = d * 0.9;
  const lid = 0.262 + 0.028 * (1 - h * h * 1.6);
  const flap = s < lid ? 0.0035 * Math.max(0, 1 - (lid - s) / 0.13) * Math.max(0, 1 - Math.abs(h) ** 3) : 0;
  return [x + Math.sign(c) * flap, mid + ((t - l) / 2) * Math.sign(d) * Math.abs(d) ** 0.94, zAt(s)];
}

// Gréement, par sommet : [pièce, r, q, côté]. Pièces : 0 corps, 1 nageoire, 2 œil, 3 pectorale. r : rang entre les rayons, q : 0 à la
// base et 1 au bord de la nageoire (corps : s, hauteur) ; œil : écart à l'axe du regard.
function build({ rings, around, ray }) {
  const parts = [];
  parts.push(
    sheet(rings, around, (i, j) => {
      const s = i ** 1.35; // (plus serré vers la tête)
      const a = j * TAU - Math.PI / 2;
      return { p: skin(s, a), uv: [s, Math.sin(a) * 0.5 + 0.5], rig: [0, s, Math.sin(a), Math.cos(a) < 0 ? -1 : 1] };
    }, { closed: true }),
  );

  // Dorsale : épines d'abord, la troisième en long filament, puis la partie molle, arrondie.
  const crest = profile([[0, 0.03], [0.06, 0.085], [0.14, 0.12], [0.2, 0.1], [0.4, 0.088], [0.55, 0.082], [0.75, 0.11], [0.9, 0.1], [1, 0.02]]);
  const filament = (u) => 0.13 * Math.exp(-(((u - 0.13) / 0.022) ** 2));
  parts.push(
    sheet(ray * 3, 5, (u, q) => {
      const s = 0.27 + 0.59 * u;
      const h = crest(u) + filament(u) * q;
      return { p: [0.004 * Math.sin(u * 40) * q, TOP(s) - 0.008 + h * q * 0.93, zAt(s) - h * q * (0.55 + 0.45 * u)], rig: [1, u * 19, q, 0] };
    }),
  );
  // Anale.
  const keel = profile([[0, 0.05], [0.2, 0.105], [0.5, 0.11], [0.85, 0.075], [1, 0.02]]);
  parts.push(
    sheet(ray, 5, (u, q) => {
      const s = 0.6 + 0.26 * u;
      return { p: [0, LOW(s) + 0.008 - keel(u) * q, zAt(s) - keel(u) * q * 0.75], rig: [1, u * 9, q, 0] };
    }),
  );
  // Caudale en lyre : les lobes filent, le milieu reste court.
  parts.push(
    sheet(ray * 2, 8, (u, q) => {
      const k = u * 2 - 1;
      const long = 0.14 + 0.19 * Math.abs(k) ** 2.2;
      const fan = k * (0.62 - 0.14 * q * Math.abs(k));
      const r = long * q;
      return { p: [0, k * 0.047 + r * Math.sin(fan), STEM + 0.012 - r * Math.cos(fan)], rig: [1, u * 17, q, 0] };
    }),
  );
  // Pelviennes et pectorales, par paires.
  const pelvic = sheet(6, 5, (u, q) => {
    const long = 0.15 * (1 - 0.55 * u);
    const fan = 0.35 + 0.5 * u;
    return { p: [0.022 + 0.05 * q * (1 - u * 0.5), LOW(0.33) + 0.012 - long * q * Math.sin(fan), zAt(0.33) - 0.02 * u - long * q * Math.cos(fan)], rig: [1, u * 5, q, 1] };
  });
  const pectoral = sheet(12, 6, (u, q) => {
    const k = u * 2 - 1;
    const long = 0.19 * (1 - 0.35 * k * k - 0.12 * k);
    const fan = k * 0.62 - 0.12;
    return { p: [WIDE(0.31) * 0.93 + 0.012 * q, -0.03 + k * 0.02 + long * q * Math.sin(fan), zAt(0.31) - long * q * Math.cos(fan)], rig: [3, u * 12, q, 1] };
  });
  parts.push(pelvic, mirrored(pelvic, 3), pectoral, mirrored(pectoral, 3));
  // L'œil : une calotte qui affleure, bombée.
  const [es, er] = [0.135, 0.031];
  const eye = new THREE.SphereGeometry(er, 22, 14).rotateZ(-Math.PI / 2); // (l'axe des pôles : le regard, +x)
  const look = new THREE.Vector3(0.93, 0.12, 0.34).normalize();
  eye.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), look));
  const at = [WIDE(es) * 0.86 - er * 0.42, 0.036, zAt(es)];
  rigged(eye, (x, y, z) => [2, Math.acos(Math.min(1, (x * look.x + y * look.y + z * look.z) / er)) / Math.PI, 0, 1]);
  eye.translate(...at);
  parts.push(eye, mirrored(eye, 3));
  return assemble(parts);
}

export const fishGeometry = () => build({ rings: 44, around: 30, ray: 18 });

/**
 * La nage. a : ampleur (part de la longueur), phase, virage (rad, le corps en arc), pectorales (rad) ; b : ouverture des
 * nageoires 0..1, ouïes 0..1, teinte, tirage.
 */
export function swim(p, n, a, b) {
  const rig = attribute('rig', 'vec4');
  const isPec = step(2.5, rig.x);
  const isFin = step(0.5, rig.x).mul(step(rig.x, 1.5));
  let q = p;
  let m = n;
  // Pectorales : elles rament autour de leur attache, le bord en retard.
  const swing = a.w.sub(rig.z.mul(cos(a.y.mul(0.5)).mul(0.25))).mul(isPec);
  const [hx, hz] = [float(WIDE(0.31) * 0.93).mul(rig.w), float(zAt(0.31))];
  const s = sin(swing).mul(rig.w);
  const c = cos(swing);
  const [dx, dz] = [q.x.sub(hx), q.z.sub(hz)];
  q = mix(q, vec3(hx.add(dx.mul(c).sub(dz.mul(s))), q.y, hz.add(dz.mul(c).add(dx.mul(s)))), isPec);
  m = mix(m, vec3(m.x.mul(c).sub(m.z.mul(s)), m.y, m.z.mul(c).add(m.x.mul(s))), isPec);
  // Nageoires impaires : rabattues en filant, déployées à l'arrêt ; leur bord ondule un peu.
  q = q.add(vec3(sin(a.y.mul(0.7).add(rig.y.mul(0.55))).mul(0.011).mul(rig.z.mul(rig.z)).mul(isFin), 0, 0));
  // Les ouïes respirent.
  const gill = smoothstep(0.15, 0.27, rig.y).mul(smoothstep(0.31, 0.275, rig.y)).mul(step(rig.x, 0.5));
  q = q.add(vec3(rig.w.mul(gill).mul(b.y).mul(0.006), 0, 0));
  // L'onde part de derrière la tête et grandit vers la queue ; le virage courbe tout le corps.
  const back = float(0.36).sub(q.z).max(0).toVar();
  const wave = a.y.sub(back.mul(6.2)).toVar();
  const grow = back.mul(back).mul(1.05).add(back.mul(0.12)).toVar();
  const side = sin(wave).mul(grow).mul(a.x).add(back.mul(back).mul(a.z)).sub(cos(a.y).mul(a.x).mul(0.035));
  const slope = sin(wave).mul(back.mul(2.1).add(0.12)).sub(cos(wave).mul(grow).mul(6.2)).mul(a.x).add(back.mul(a.z).mul(2)).negate();
  // (Le corps tourne avec sa courbe au lieu de se cisailler.)
  const k = slope.mul(slope).add(1).sqrt().toVar();
  const x = q.x;
  q = vec3(x.div(k).add(side), q.y, q.z.sub(x.mul(slope).div(k)));
  m = vec3(m.x.add(m.z.mul(slope)).div(k), m.y, m.z.sub(m.x.mul(slope)).div(k));
  return { p: q, n: m };
}

/** Livrée : { back, flank, belly, streak, fin, edge } en couleurs linéaires. */
const vec = (hex) => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

export function fishSkin(herd, key = 'anthias', hues = { back: 0x8e1f08, flank: 0xe8480a, belly: 0xf29a5a, streak: 0x7a3cc8, fin: 0xe86a12, edge: 0x5a44d8 }) {
  const m = nodes.physical({ color: 0xffffff, roughness: 0.34, metalness: 0, clearcoat: 0.7, clearcoatRoughness: 0.12, side: THREE.DoubleSide, alphaTest: 0.5 });
  return wear(m, `life:${key}|${herd.id}`, () => {
    const rig = attribute('rig', 'vec4').toVarying('vFishRig');
    const one = herd.trait(3);
    const body = step(rig.x, 0.5).toVar();
    const eye = step(1.5, rig.x).mul(step(rig.x, 2.5)).toVar();
    const fin = float(1).sub(body).sub(eye).toVar();
    const [s, h] = [rig.y, rig.z];
    // --- Écailles : rangs décalés, chacune recouvre la suivante. Deux candidates par point : celle de devant l'emporte.
    const q = vec2(s.mul(40), h.asin().mul(9.5)).toVar();
    const scaleAt = (shift) => {
      const p = q.add(vec2(shift, 0));
      const col = floor(p.x);
      const row = floor(p.y.add(fract(col.mul(0.5)).step(0.25).mul(0.5)));
      const d = vec2(fract(p.x), fract(p.y.add(fract(col.mul(0.5)).step(0.25).mul(0.5))).sub(0.5)).toVar();
      const rim = float(1).sub(d.y.mul(d.y).mul(2.6)); // bord arrondi, tourné vers la queue
      return { d, on: step(d.x, rim), rim, id: fract(sin(col.mul(12.9).add(row.mul(78.2))).mul(43758.5)) };
    };
    const first = scaleAt(0);
    const second = scaleAt(1);
    const near = smoothstep(0.55, 0.18, max(fwidth(q.x), fwidth(q.y))).mul(smoothstep(0.17, 0.3, s)).mul(body).toVar(); // (la tête est nue)
    const along = mix(second.d.x.mul(0.5), first.d.x.mul(0.5).add(0.5), first.on).toVar();
    const luck = mix(second.id, first.id, first.on);
    const edge = smoothstep(0.2, 0.02, first.rim.sub(first.d.x).abs()).mul(near).toVar();
    // --- Corps : dos profond, flanc vif, ventre clair ; fard mauve de l'œil à la pectorale ; opercule cerné ; bouche.
    const tint = one.z;
    const [back, flank, belly, streak] = [vec(hues.back), vec(hues.flank), vec(hues.belly), vec(hues.streak)];
    let coat = mix(mix(belly, flank, smoothstep(-0.95, -0.25, h)), back, smoothstep(0.25, 0.95, h)).toVar();
    coat = coat.mul(luck.sub(0.5).mul(0.24).mul(near).add(1)).mul(edge.mul(0.42).oneMinus()).add(vec3(1, 0.62, 0.22).mul(smoothstep(0.5, 0.1, along).mul(near).mul(0.08)));
    // Marbrures : le dos fume, chaque écaille du flanc porte un point plus clair.
    const cloud = sin(s.mul(23).add(h.mul(4)).add(one.w.mul(30))).mul(sin(s.mul(9).sub(h.mul(7)).add(one.w.mul(17)))).toVar();
    coat = coat.mul(cloud.mul(0.13).add(1)).add(vec(hues.belly).mul(smoothstep(0.32, 0.1, vec2(first.d.x.sub(0.45), first.d.y).length()).mul(first.on).mul(near).mul(smoothstep(0.85, 0.2, h)).mul(0.16)));
    const line = h.sub(s.sub(0.13).mul(-1.7)).sub(0.16).abs();
    const mauve = smoothstep(0.17, 0.09, line).mul(smoothstep(0.12, 0.15, s)).mul(smoothstep(0.34, 0.27, s)).toVar();
    coat = mix(coat, streak.mul(0.75), mauve.mul(0.85));
    const lid = s.sub(float(0.262).add(float(1).sub(h.mul(h).mul(1.3)).mul(0.028))).toVar();
    const seam = smoothstep(0.009, 0.001, lid.sub(0.004).abs()).mul(smoothstep(0.98, 0.75, h.abs())).toVar();
    const lips = smoothstep(0.075, 0.03, h.add(0.18).add(s.mul(4.5)).abs()).mul(smoothstep(0.062, 0.05, s)).toVar();
    coat = coat.mul(seam.mul(0.62).oneMinus()).mul(lips.mul(0.82).oneMinus());
    // --- Nageoires : membrane claire que le jour traverse, rayons plus denses, liseré violet.
    // (Chaque rayon se dédouble vers le bord.)
    const fork = fract(rig.y.add(0.5)).sub(0.5).abs().sub(smoothstep(0.45, 1, rig.z).mul(0.13)).abs().toVar();
    const px = fwidth(rig.y).toVar();
    const ray = smoothstep(px.add(0.085), 0.02, fork).mul(smoothstep(0.6, 0.2, px)).toVar();
    const trim = smoothstep(0.86, 0.97, rig.z).toVar();
    const web = mix(mix(flank, vec(hues.fin), smoothstep(0, 0.35, rig.z)).mul(rig.z.mul(0.5).add(0.62)), vec(hues.edge).mul(0.7), trim).mul(ray.mul(0.55).oneMinus()).toVar();
    // --- Œil : pupille, iris doré cerclé de mauve, sclère sombre ; la cornée fait le reflet (vernis).
    const r = rig.y;
    const iris = mix(vec3(0.95, 0.5, 0.1), vec3(0.32, 0.1, 0.5), smoothstep(0.24, 0.36, r)).mul(sin(r.mul(90)).mul(0.1).add(0.95));
    const globe = mix(mix(vec3(0.003), iris, smoothstep(0.185, 0.2, r)), vec3(0.03, 0.012, 0.03), smoothstep(0.37, 0.42, r));
    const facing = positionViewDirection.dot(normalView).abs().clamp(0, 1).toVar();
    // Satin : au bord du corps, l'orangé tourne au rose violacé.
    const sheen = facing.oneMinus().pow(2.4).mul(body.add(fin.mul(0.4)));
    const color = coat.mul(body).add(web.mul(fin)).add(globe.mul(eye)).toVar();
    const shade = mix(color, vec3(0.62, 0.16, 0.6), sheen.mul(0.5)).mul(tint.mul(0.3).add(0.85)).toVar();
    // Relief : chaque écaille monte vers son bord, la couture de l'ouïe creuse, les rayons saillent.
    const height = along.mul(0.0009).mul(near).sub(seam.mul(0.0022)).sub(lips.mul(0.003)).add(ray.mul(fin).mul(0.0003)).mul(herd.trait(0).w);
    return {
      color: shade,
      rough: mix(mix(float(0.36).sub(luck.mul(near).mul(0.12)), float(0.5), fin), float(0.06), eye),
      metal: near.mul(0.18).mul(smoothstep(0.6, 0.1, along)),
      normal: nodes.embossed(height),
      // La lumière passe à travers les nageoires ; l'eau rend un peu de jour partout.
      opacity: float(1).sub(fin.mul(step(rig.z, 0.94).oneMinus()).mul(step(0.17, fork)).mul(step(px, 0.25))),
      glow: shade.mul(fin.mul(ray.mul(0.8).oneMinus()).mul(0.42).add(vec3(0.03, 0.07, 0.09))),
    };
  });
}
