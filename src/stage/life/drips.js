// L'eau qui s'égoutte : au bord des consoles, une goutte enfle, pend, se décroche et tombe sur ce qu'il y a dessous. Chacune à son
// rythme ; après l'averse elles se font rares, une à une. Un seul appel de rendu, tout se calcule dans le shader.

import * as THREE from 'three';
import { cameraPosition, clamp, float, fract, max, mix, mod, normalView, positionGeometry, positionViewDirection, sin, smoothstep, vec3 } from 'three/tsl';
import { dice } from '../places/kit.js';
import { Falling } from './falling.js';
import { probe, railsOf } from './perches.js';

const COUNT = 170;
const HUES = { temple: [[0.75, 0.95, 0.85], [0.95, 0.95, 0.8]], neon: [[0.4, 0.85, 1.1], [1.15, 0.45, 0.85]] };

const luck = (s, k) => fract(sin(s.x.mul(127.1).add(s.y.mul(311.7)).add(s.z.mul(74.7)).add(k)).mul(43758.5453));

const drop = (s, clock, level) => {
  const deep = s.z.sub(s.w);
  const fall = deep.mul(2 / 9.81).max(0).sqrt();
  const slow = luck(s, 1);
  const hang = mix(float(0.9), float(7), slow.mul(slow));
  const ph = mod(clock.add(luck(s, 5).mul(97)), hang.add(fall));
  const grown = clamp(ph.div(hang), 0, 1);
  const s_ = ph.sub(hang).max(0);
  const far = max(1, vec3(s.x, s.z, s.y).sub(cameraPosition).length().div(4.5));
  const here = smoothstep(0, 0.12, level.sub(luck(s, 9).mul(0.88)));
  const size = grown.pow(0.6).mul(luck(s, 3).mul(0.003).add(0.0048)).mul(far).mul(here);
  // Pendue, elle s'allonge ; en l'air, elle redevient presque ronde.
  const long = mix(grown.mul(0.7).add(1), float(1.25), smoothstep(0, 0.08, s_));
  return positionGeometry.mul(vec3(1, long, 1)).mul(size).add(vec3(s.x, s.z.sub(size.mul(long).mul(0.7)).sub(s_.mul(s_).mul(9.81 / 2)), s.y));
};

export class Drips {
  constructor(world) {
    const [a, b] = HUES[world].map((c) => vec3(...c));
    const geometry = new THREE.IcosahedronGeometry(1, 3);
    geometry.deleteAttribute('uv');
    this.fall = new Falling('gouttes', geometry, COUNT, (level, s) => {
      const f = normalView.dot(positionViewDirection).abs().clamp(0, 1);
      const spark = normalView.dot(vec3(0.3, 0.75, 0.58).normalize()).max(0).pow(14);
      return mix(a, b, smoothstep(0.35, 0.65, luck(s, 13))).mul(f.oneMinus().pow(1.5).mul(0.4).add(0.035).add(spark.mul(1.1)));
    }, drop);
  }

  /** Les bords d'où elle tombe : le dessous des consoles, lu sur les pièces montées ; et la première pièce au-dessous. */
  settle({ ensemble, triangles, air }) {
    const d = dice(57);
    const rails = railsOf({ ensemble });
    const spots = [];
    for (let k = 0; k < COUNT * 7 && rails.length; k++) {
      const r = d.pick(rails);
      const x = d.next();
      // (Le bas du chant, à un centimètre du bord.)
      spots.push({ x: r.a[0] + (r.b[0] - r.a[0]) * x, z: r.a[1] + (r.b[1] - r.a[1]) * x, y: r.y, low: -0.42, high: -0.012, tops: [-Infinity] });
    }
    if (spots.length) probe(triangles, spots.map((s) => ({ s, k: 0, x: s.x, z: s.z })), -1);
    const kept = [];
    for (const { x, z, tops } of spots) {
      const y = -tops[0];
      if (!Number.isFinite(y) || kept.length >= COUNT || kept.some((q) => Math.hypot(q[0] - x, q[2] - y) < 0.09)) continue;
      let land = y - 0.12;
      let free = true;
      for (; land > 0.02; land -= 0.05) {
        if (!air.clear(x, land, z, 0.08, 2) && !(free = false)) break; // (une bille passe là)
        if (air.at(x, land, z) >= 0 && air.full[air.at(x, land, z)] & 1) break;
      }
      if (free && y - land > 0.25) kept.push([x, z, y, Math.max(0, land)]);
    }
    this.count = kept.length;
    this.fall.fill(kept, false);
  }

  update(t, level) {
    this.fall.update(t, this.count ? level : 0);
  }
}
