// La matière répond : chaque note fait sauter ce qui se trouve là. De la sciure à l'atelier, des bulles au fond de l'eau, des
// gouttes au temple, des bouts de papier, des étincelles sous les néons. C'est petit et bref : on le voit de près, là où la
// caméra regarde, et la bille qui frappe passe toujours avant.

import * as THREE from 'three';
import { cameraWorldMatrix, cross, exp, max, mx_fractal_noise_float, mx_noise_float, normalView, positionGeometry, positionViewDirection, select, smoothstep, vec2, vec3 } from 'three/tsl';
import { planMotes, liveMotes } from '../../core/motes.js';
import { strikesOf } from '../../core/shots.js';
import { clamp } from '../../core/util.js';
import { nodes } from '../../render/gpu.js';
import { Herd } from './herd.js';

const COUNT = 288;
const TAU = Math.PI * 2;
const G = 9.81;
const lot = (id, n) => {
  const s = Math.sin(id * 12.9898 + n * 78.233) * 43758.5453;
  return s - Math.floor(s);
};
const way = new THREE.Vector3();
const color = new THREE.Color();
const still = (p, n) => ({ p, n });
const facing = () => normalView.dot(positionViewDirection).abs().clamp(0, 1);
const ball = (detail) => new THREE.IcosahedronGeometry(1, detail);
/** Départ en gerbe : `out` (m/s) de côté, `up` vers le haut. */
const spray = (id, out, up) => {
  const a = lot(id, 1) * TAU;
  const v = out * (0.35 + 0.65 * lot(id, 2));
  return [Math.cos(a) * v, up * (0.5 + 0.5 * lot(id, 3)), Math.sin(a) * v];
};

/** Un grain, `s` secondes après le choc : fly(id, s, q, frappe, rang) remplit q { d: [x, y, z] depuis le choc, size, way: [x, y, z], light 0..1 } ; ou ses réglages entiers, q.a et q.b. */
const KINDS = {
  // La poudre de bois chassée par le choc : un jet qui part de l'impact, s'enroule, s'effiloche et se perd dans la lumière, avec
  // quelques copeaux fins comme des cils. Aucune frappe n'en soulève autant ni du même côté ; beaucoup n'en soulèvent presque pas.
  atelier: {
    each: 7,
    life: 2.6,
    geometry: () => new THREE.PlaneGeometry(2, 2),
    // Volute (a.x = 0) : une carte tournée vers l'œil, le long de son jet (b.xyz). Copeau : une lamelle dans le sens de sa course.
    bend(p, n, a, b) {
      const eye = cameraWorldMatrix[2].xyz;
      const flat = b.xyz.sub(eye.mul(b.xyz.dot(eye).mul(0.8)));
      const along = flat.div(max(flat.length(), 0.05));
      const jet = along.mul(p.x.add(0.85)).add(cross(eye, along).mul(p.y.mul(a.w)));
      return { p: select(a.x.lessThan(0.5), jet, vec3(p.x, 0, p.y.mul(a.x))), n };
    },
    material(trait, a) {
      const m = nodes.grains(() => {
        const [x, y] = [positionGeometry.x.mul(0.5).add(0.5), positionGeometry.y]; // x : 0 à l'impact, 1 au bout
        const [age, seed] = [a.y, a.z];
        // Le jet serpente, de plus en plus loin de l'impact ; l'air le brasse à deux échelles.
        const q = vec2(x.mul(1.5).sub(age.mul(0.5)), y.mul(0.85));
        const stir = vec2(mx_noise_float(vec3(q, seed)), mx_noise_float(vec3(q.add(7.3), seed.add(age.mul(0.6))))).toVar();
        const off = y.sub(stir.x.mul(x).mul(1.15)).toVar();
        const n = mx_fractal_noise_float(vec3(q.mul(vec2(1.7, 2.1)).add(stir.mul(0.9)), seed.mul(1.7).add(age.mul(0.5))), 3, 2.2, 0.55).toVar();
        const wide = x.mul(0.5).add(0.16).add(stir.y.mul(0.22)).max(0.09);
        const body = exp(off.div(wide).pow2().negate());
        // Elle quitte l'impact, puis se troue de partout : les filaments restent les derniers.
        const front = smoothstep(1, 0.45, x.add(n.mul(0.35)));
        const tail = smoothstep(age.mul(0.75).sub(0.25), age.mul(0.75).add(0.3), x.add(n.mul(0.3)));
        const cover = smoothstep(-0.25, 1.15, n.mul(1.35).add(body.mul(0.9)).sub(age.mul(0.55)).sub(0.15)).pow(1.25).mul(body.pow(0.75)).mul(front).mul(tail);
        const edge = smoothstep(1, 0.7, y.abs()).mul(smoothstep(1, 0.8, x)).mul(smoothstep(0, 0.08, x));
        const lamella = positionGeometry.x.abs().oneMinus().mul(positionGeometry.y.abs().oneMinus()).mul(1.6);
        return vec3(1, 0.8, 0.55).mul(select(a.x.lessThan(0.5), cover.mul(edge), lamella)).mul(trait.w).max(0);
      });
      m.side = THREE.DoubleSide;
      return m;
    },
    fly(id, s, q, hit, j) {
      const own = hit.first + 1; // (le tirage de la frappe)
      const dose = clamp(hit.force, 0.7, 2.2) * (0.12 + 0.88 * lot(own, 21) ** 1.8);
      q.b = [0, 0, 0];
      q.a = [0, 0, 0, 0];
      if (j < 3) {
        // Un jet principal ; parfois un second d'un autre côté ; parfois une nappe rasante.
        const here = j === 0 || lot(own, 22 + j) < (j === 1 ? 0.4 : 0.28);
        const turn = (lot(own, 25) + j * (0.3 + 0.3 * lot(own, 26))) * TAU;
        const climb = j === 2 ? 0.06 : 0.1 + 1.3 * lot(id, 7) ** 1.4;
        const pace = 2.2 + 4 * lot(id, 8);
        const open = 1 - Math.exp(-s * pace);
        const long = (0.05 + 0.13 * lot(id, 9) ** 1.3) * (0.6 + 0.5 * dose) * (j ? 0.75 : 1);
        const end = 1.1 + 1.5 * lot(id, 10);
        const age = s / end;
        const drift = 0.012 + 0.03 * lot(id, 12);
        q.d = [0.018 * s, 0.012 + drift * s, 0.02];
        q.size = here && age < 1 ? long * (0.25 + 0.75 * open) * (1 + 0.28 * s) : 0;
        q.b = [Math.cos(turn), climb + 0.35 * s, Math.sin(turn)]; // (l'air chaud le redresse)
        q.a = [0, age, lot(id, 13) * 90, (j === 2 ? 0.5 : 0.65 + 0.6 * lot(id, 14)) * (0.8 + 0.35 * age)];
        q.light = age < 1 ? 0.3 * Math.min(1, 0.3 + dose) * (0.55 + 0.45 * lot(id, 15)) * clamp(s / 0.05, 0, 1) * (1 - age) ** 0.9 : 0;
        q.way = [0, 0, 1];
        return;
      }
      const v = spray(id, 0.55, 0.7);
      const x = (1 - Math.exp(-s * 5)) / 5;
      const turn = s * (4 + 5 * lot(id, 5)) + id;
      q.d = [v[0] * x + 0.025 * s * Math.sin(s * 1.3 + id), v[1] * x + 0.01 * s - 0.05 * s * s, v[2] * x + 0.025 * s * Math.cos(s * 1.1 + id * 2)];
      q.size = lot(id, 16) < 0.3 + dose * 0.6 ? 0.0008 + 0.0009 * lot(id, 4) : 0;
      q.a = [2.5 + 4 * lot(id, 6), 0, 0, 0];
      q.light = 0.75 * clamp(s / 0.04, 0, 1) * (1 - s / 2.6) ** 1.4;
      q.way = [Math.sin(turn), Math.cos(turn * 0.8), Math.cos(turn)];
    },
  },
  // Des bulles : elles sortent du choc, trouvent leur vitesse et montent en zigzag.
  abysses: {
    each: 5,
    life: 2.4,
    geometry: () => ball(2),
    material: (trait) => nodes.grains(() => {
      const f = facing();
      const spark = normalView.dot(vec3(-0.45, 0.72, 0.53).normalize()).max(0).pow(38);
      return trait.xyz.mul(f.oneMinus().pow(2.4).mul(0.75).add(0.035)).add(spark.mul(1.6)).mul(trait.w);
    }),
    tone: (hue) => (hue ? color.copy(hue).lerp(new THREE.Color(0.55, 0.9, 1), 0.7) : color.setRGB(0.55, 0.9, 1)),
    fly(id, s, q) {
      const v = spray(id, 0.35, 0);
      const x = (1 - Math.exp(-s * 4)) / 4;
      const r = 0.006 + 0.014 * lot(id, 4) ** 2;
      const rise = 0.24 + 11 * r;
      const w = 0.03 * clamp(s * 2, 0, 1);
      q.d = [v[0] * x + w * Math.sin(s * 7 + id), rise * (s - (1 - Math.exp(-s * 5)) / 5) + 0.02, v[2] * x + w * Math.cos(s * 6.2 + id * 1.7)];
      q.size = r * clamp(s / 0.12, 0, 1) * (1 + 0.12 * s);
      q.light = clamp((2.4 - s) / 0.5, 0, 1);
      q.way = [0, 1, 0.01];
    },
  },
  // La rosée posée partout saute en gouttes, et retombe.
  temple: {
    each: 5,
    life: 0.62,
    geometry: () => ball(1),
    material: (trait) => nodes.grains(() => {
      const spark = normalView.dot(vec3(0.3, 0.75, 0.58).normalize()).max(0).pow(14);
      return trait.xyz.mul(facing().oneMinus().pow(1.5).mul(0.7).add(0.1)).add(spark.mul(1.8)).mul(trait.w);
    }),
    tone: () => color.setRGB(0.75, 0.95, 0.85),
    fly(id, s, q) {
      const v = spray(id, 0.7, 2.1);
      q.d = [v[0] * s, v[1] * s - 0.5 * G * s * s, v[2] * s];
      q.size = 0.0045 + 0.006 * lot(id, 4) ** 2;
      q.light = clamp(s / 0.02, 0, 1) * clamp((0.62 - s) / 0.12, 0, 1);
      q.way = [v[0], v[1] - G * s, v[2]];
      q.long = 1.35;
    },
  },
  // Des confettis de la couleur de la voix : lancés, ils s'arrêtent net dans l'air et tombent en papillonnant.
  papier: {
    each: 4,
    life: 2,
    geometry: () => new THREE.CircleGeometry(1, 7).scale(1, 0.8, 1),
    material: (trait) => {
      const m = nodes.standard({ color: 0xffffff, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
      m.colorNode = trait.xyz;
      m.emissiveNode = trait.xyz.mul(0.16); // (papier mince : la lumière le traverse)
      return m;
    },
    tone: (hue) => (hue ? color.copy(hue).lerp(new THREE.Color(1, 0.93, 0.8), 0.25) : color.setRGB(0.9, 0.8, 0.55)),
    fly(id, s, q) {
      const v = spray(id, 1.5, 2.6);
      const x = (1 - Math.exp(-s * 5)) / 5;
      const sway = 0.09 * clamp(s * 1.5, 0, 1);
      const turn = s * (5 + 5 * lot(id, 5)) + id;
      q.d = [v[0] * x + sway * Math.sin(turn * 0.7), v[1] * x - 0.42 * (s - (1 - Math.exp(-s * 3)) / 3), v[2] * x + sway * Math.cos(turn * 0.6)];
      q.size = (0.015 + 0.011 * lot(id, 4)) * clamp(s / 0.05, 0, 1) * clamp((2 - s) / 0.35, 0, 1);
      q.light = 1;
      q.way = [Math.sin(turn), 0.8 * Math.cos(turn * 0.9), Math.cos(turn)];
    },
  },
  // Des étincelles : un trait qui suit sa chute, blanc puis couleur de la voix.
  neon: {
    each: 6,
    life: 0.55,
    geometry: () => ball(1),
    material: (trait) => nodes.grains(() => trait.xyz.mul(facing().pow(1.2)).mul(trait.w)),
    tone: (hue) => (hue ? color.copy(hue) : color.setRGB(0.5, 0.8, 1)),
    fly(id, s, q) {
      const v = spray(id, 1.7, 2.3);
      q.d = [v[0] * s, v[1] * s - 0.5 * G * s * s, v[2] * s];
      q.way = [v[0], v[1] - G * s, v[2]];
      q.size = 0.004 + 0.003 * lot(id, 4);
      q.long = 5;
      q.light = 1.9 * (1 - s / 0.55) ** 1.6 * (0.7 + 0.3 * Math.sin(s * 90 + id));
    },
  },
};

export class Motes {
  constructor(world) {
    this.kind = KINDS[world];
    // (Allongé dans le sens de sa course : a.x.)
    this.herd = new Herd(COUNT, this.kind.bend ?? ((p, n, a) => still(vec3(p.x, p.y, p.z.mul(a.x)), n)));
    this.herd.part(this.kind.geometry(), this.kind.material(this.herd.trait(3), this.herd.trait(2)), { cast: false, name: 'matière' });
    this.used = new Uint8Array(COUNT);
    this.q = {};
  }

  settle({ ensemble, plan }) {
    this.plan = planMotes(ensemble.instruments.map((inst, k) => ({ strikes: strikesOf(ensemble, k), drum: inst.kind === 'drums' })), { each: this.kind.each, frights: plan.frights });
  }

  update(t, { spots }) {
    const { kind, herd, used, q } = this;
    const before = used.slice();
    used.fill(0);
    let last = -1;
    liveMotes(this.plan, t, kind.life, COUNT, (i, s, id, age) => {
      used[i] = 1;
      kind.fly(id, age, q, s, id - s.first);
      way.set(...q.way);
      if (way.lengthSq() < 1e-6) way.set(0, 0, 1);
      herd.place(i, s.p[0] + q.d[0], s.p[1] + q.d[1], s.p[2] + q.d[2], q.size, way);
      if (q.a) {
        herd.a(i).set(...q.a);
        herd.b(i).set(...q.b, q.light);
      } else {
        herd.a(i).x = q.long ?? 1;
        if (last !== s.k) kind.tone(spots?.[s.k]?.hue), (last = s.k);
        herd.b(i).set(color.r, color.g, color.b, q.light);
      }
      // (Né à l'instant : il n'était nulle part avant, il n'a pas de traînée.)
      if (age < 0.02 || !before[i]) for (let k = 0; k < 4; k++) herd.was[i * 4 + k].copy(herd.now[i * 4 + k]);
    });
    for (let i = 0; i < COUNT; i++) if (!used[i]) herd.now[i * 4].set(0, -50, 0, 0);
  }
}
