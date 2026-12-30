// La baleine à bosse des Abysses : elle passe une fois, au-dessus de la machine, et son ombre la balaie. Tout est modelé : gorge
// plissée, longues nageoires au bord noueux, dorsale basse, caudale échancrée. Longueur du corps : 1, le nez vers +z.

import * as THREE from 'three';
import { attribute, cos, float, max, mix, normalView, positionViewDirection, sin, smoothstep, step, vec3 } from 'three/tsl';
import { nodes } from '../../render/gpu.js';
import { wear } from '../../render/skins.js';
import { assemble, mirrored, profile, rigged, sheet } from './herd.js';

const TAU = Math.PI * 2;
const [NOSE, STEM] = [0.5, -0.4];
const zAt = (s) => NOSE + (STEM - NOSE) * s;
const TOP = profile([[0, 0.002], [0.03, 0.016], [0.1, 0.03], [0.2, 0.046], [0.32, 0.066], [0.46, 0.074], [0.6, 0.062], [0.74, 0.044], [0.88, 0.028], [1, 0.02]]);
const LOW = profile([[0, -0.012], [0.03, -0.034], [0.1, -0.066], [0.2, -0.094], [0.32, -0.104], [0.46, -0.092], [0.6, -0.066], [0.74, -0.042], [0.88, -0.026], [1, -0.018]]);
const WIDE = profile([[0, 0.006], [0.03, 0.03], [0.1, 0.054], [0.2, 0.076], [0.32, 0.092], [0.46, 0.09], [0.6, 0.068], [0.74, 0.042], [0.88, 0.019], [1, 0.01]]);

/** Gréement : [pièce (0 corps, 1 pectorale, 2 caudale et dorsale, 3 œil), s ou rang, hauteur ou part au bord, côté] */
export function whaleGeometry() {
  const parts = [
    sheet(84, 48, (i, j) => {
      const s = i ** 1.15;
      const a = j * TAU - Math.PI / 2;
      const [c, d] = [Math.cos(a), Math.sin(a)];
      const [t, l, w] = [TOP(s), LOW(s), WIDE(s)];
      // La mâchoire du dessous déborde celle du dessus ; l'arête du crâne, au milieu.
      const lip = Math.exp(-(((d + 0.12 + s * 1.1) / 0.1) ** 2)) * Math.exp(-(((s - 0.1) / 0.12) ** 2)) * 0.006;
      const ridge = Math.exp(-((c / 0.1) ** 2)) * (d > 0 ? 1 : 0) * Math.exp(-(((s - 0.12) / 0.08) ** 2)) * 0.006;
      return { p: [(w + lip) * Math.sign(c) * Math.abs(c) ** 0.92, (t + l) / 2 + ((t - l) / 2) * d + ridge, zAt(s)], uv: [s, d * 0.5 + 0.5], rig: [0, s, d, c < 0 ? -1 : 1] };
    }, { closed: true }),
  ];
  // Pectorale : un tiers du corps, bord d'attaque à bosses.
  const chord = profile([[0, 0.05], [0.12, 0.064], [0.4, 0.056], [0.75, 0.036], [0.93, 0.02], [1, 0.003]]);
  const fin = (top) => sheet(30, 10, (u, v) => {
    const knobs = 0.0045 * Math.abs(Math.sin(u * 26)) * (1 - v) ** 3 * (u > 0.06 ? 1 : 0);
    const w = chord(u);
    const x = 0.066 + 0.27 * u;
    const thick = 0.011 * (1 - u * 0.75) * Math.sin(Math.PI * Math.min(1, v * 1.02)) ** 0.7;
    return { p: [x, -0.05 - 0.045 * u + (top ? thick : -thick) * 0.6, zAt(0.27) + 0.026 + knobs - w * v - 0.13 * u ** 1.6], uv: [u, v], rig: [1, u, top ? 1 : -1, 1] };
  });
  for (const g of [fin(true), fin(false)]) parts.push(g, mirrored(g, 3));
  // Caudale : deux lobes effilés, une échancrure.
  const lobe = profile([[0, 0.072], [0.2, 0.082], [0.55, 0.062], [0.85, 0.028], [1, 0.002]]);
  for (const top of [1, -1])
    parts.push(sheet(44, 8, (i, v) => {
      const u = i * 2 - 1;
      const k = Math.abs(u);
      const notch = 0.028 * Math.exp(-((k / 0.07) ** 2));
      const thick = 0.009 * (1 - k * 0.8) * Math.sin(Math.PI * v) ** 0.6;
      return { p: [u * 0.165, 0.001 + top * thick, STEM + 0.03 - 0.075 * k ** 1.35 - (lobe(k) - notch * 1) * v], uv: [k, v], rig: [2, k, top, Math.sign(u)] };
    }));
  // Dorsale : une bosse basse et crochue.
  parts.push(sheet(12, 6, (u, v) => {
    const s = 0.6 + 0.1 * u;
    const h = 0.03 * Math.sin(Math.PI * Math.min(1, u * 0.9 + 0.1)) ** 1.4;
    return { p: [0, TOP(s) - 0.004 + h * v, zAt(s) - 0.028 * v * v], uv: [u, v], rig: [2, 0.2, 1, 0] };
  }));
  const eye = rigged(new THREE.SphereGeometry(0.0052, 14, 10).translate(0.0735, -0.034, zAt(0.205)), [3, 0, 0, 1]);
  parts.push(eye, mirrored(eye, 3));
  return assemble(parts);
}

/** a : force du coup de queue, phase, pectorales (rad), virage */
export function cruise(p, n, a) {
  const rig = attribute('rig', 'vec4');
  const is = (k) => step(k - 0.5, rig.x).mul(step(rig.x, k + 0.5));
  // Les pectorales montent et descendent, le bout en retard.
  const w = a.z.mul(rig.y.mul(0.7).add(0.5)).mul(rig.w).mul(is(1)).toVar();
  const [s, c] = [sin(w), cos(w)];
  const [x, y] = [p.x.sub(rig.w.mul(0.06)), p.y.add(0.05)];
  let q = mix(p, vec3(x.mul(c).sub(y.mul(s)).add(rig.w.mul(0.06)), y.mul(c).add(x.mul(s)).sub(0.05), p.z), is(1)).toVar();
  let m = mix(n, vec3(n.x.mul(c).sub(n.y.mul(s)), n.y.mul(c).add(n.x.mul(s)), n.z), is(1)).toVar();
  // L'onde, verticale, part du milieu du corps ; la caudale fouette en dernier.
  const back = float(0.22).sub(q.z).max(0).toVar();
  const wave = a.y.sub(back.mul(3.4)).toVar();
  const grow = back.mul(back).mul(a.x).toVar();
  const lift = sin(wave).mul(grow).toVar();
  const slope = sin(wave).mul(back.mul(2)).sub(cos(wave).mul(back.mul(back)).mul(3.4)).mul(a.x).negate().toVar();
  const k = slope.mul(slope).add(1).sqrt().toVar();
  const aside = back.mul(back).mul(a.w);
  q = vec3(q.x.add(aside), q.y.div(k).add(lift), q.z.sub(q.y.mul(slope).div(k)));
  m = vec3(m.x, m.y.add(m.z.mul(slope)).div(k), m.z.sub(m.y.mul(slope)).div(k));
  return { p: q, n: m };
}

export function whaleSkin(herd) {
  const m = nodes.physical({ color: 0xffffff, roughness: 0.6, metalness: 0, clearcoat: 0.16, clearcoatRoughness: 0.5, side: THREE.DoubleSide });
  return wear(m, `life:whale|${herd.id}`, () => {
    const rig = attribute('rig', 'vec4').toVarying('vWhaleRig');
    const at = attribute('position', 'vec3').toVarying('vWhaleAt');
    const is = (k) => step(k - 0.5, rig.x).mul(step(rig.x, k + 0.5));
    const [body, pec, tail, eye] = [is(0).toVar(), is(1).toVar(), is(2).toVar(), is(3).toVar()];
    const wob = (f, o) => sin(at.z.mul(f).add(at.y.mul(f * 0.7)).add(o)).mul(sin(at.x.mul(f * 1.1).sub(at.z.mul(f * 0.53)).add(o * 2.3)));
    const noise = wob(23, 1).mul(0.5).add(wob(57, 4).mul(0.3)).add(wob(131, 2).mul(0.2)).toVar();
    // Dos d'ardoise, ventre et dessous des nageoires blancs, bord déchiqueté entre les deux.
    const pale = body.mul(smoothstep(-0.28, -0.62, rig.z.add(noise.mul(0.42)))).mul(smoothstep(0.75, 0.5, rig.y))
      .add(pec.mul(smoothstep(-0.2, 0.55, noise.mul(0.8).sub(rig.z.mul(0.6)))))
      .add(tail.mul(smoothstep(0.1, 0.5, noise.sub(rig.z.mul(0.55))))).clamp(0, 1).toVar();
    const slate = mix(vec3(0.007, 0.012, 0.018), vec3(0.026, 0.038, 0.046), noise.mul(0.5).add(0.5));
    // Plis de la gorge, du menton au nombril.
    const under = smoothstep(-0.18, -0.4, rig.z).mul(smoothstep(0.56, 0.44, rig.y)).mul(smoothstep(0.015, 0.05, rig.y)).mul(body).toVar();
    const groove = sin(at.x.mul(430).add(at.z.mul(6))).mul(0.5).add(0.5).toVar();
    const pleat = smoothstep(0.62, 0.95, groove).mul(under).toVar();
    // La bouche : une longue ligne qui remonte vers l'œil. Cicatrices et balanes, çà et là.
    const mouth = smoothstep(0.045, 0.012, rig.z.add(0.13).add(rig.y.mul(1.15)).abs()).mul(smoothstep(0.215, 0.18, rig.y)).mul(body).toVar();
    const scar = smoothstep(0.985, 1, sin(at.z.mul(61).add(at.y.mul(190)).add(wob(9, 1).mul(6)))).mul(smoothstep(0.1, 0.5, noise));
    const knob = smoothstep(0.86, 0.97, sin(at.z.mul(210)).mul(sin(at.x.mul(240).add(at.y.mul(120))))).mul(smoothstep(0.19, 0.12, rig.y)).mul(smoothstep(-0.25, 0.1, rig.z)).mul(body).toVar();
    const color = mix(slate, vec3(0.3, 0.34, 0.33), pale).mul(pleat.mul(0.72).oneMinus()).mul(mouth.mul(0.85).oneMinus()).add(vec3(0.06, 0.07, 0.065).mul(scar)).add(vec3(0.05, 0.055, 0.05).mul(knob)).mul(eye.oneMinus()).add(vec3(0.004).mul(eye)).toVar();
    const rim = positionViewDirection.dot(normalView).abs().clamp(0, 1).oneMinus().pow(3);
    return {
      color,
      rough: mix(noise.mul(0.12).add(0.62), float(0.08), eye),
      normal: nodes.embossed(groove.mul(under).mul(-0.03).sub(mouth.mul(0.03)).add(knob.mul(0.03)).add(noise.mul(0.006)).mul(max(body, 0.3))),
      // (L'eau, entre elle et nous, lui rend un peu de jour.)
      glow: color.mul(0.12).add(vec3(0.05, 0.16, 0.2).mul(rim.mul(0.5).add(0.05))),
    };
  });
}
