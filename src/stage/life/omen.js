// Le grand événement d'un lieu (core/event.js), vu de la scène : ce qui passe, son ombre, la pluie, la poussière. La lumière du lieu
// lui obéit par environment.js (`light`). Tout se lit à un instant du morceau.

import * as THREE from 'three';
import { cameraPosition, cos, exp, float, instancedBufferAttribute, max, mod, normalView, positionGeometry, positionViewDirection, sin, smoothstep, step, uniform, vec2, vec3 } from 'three/tsl';
import { omenAt } from '../../core/event.js';
import { framing } from '../../core/filming.js';
import { clamp, lerp } from '../../core/util.js';
import { nodes } from '../../render/gpu.js';
import { dice } from '../places/kit.js';
import { thread } from './crane.js';
import { dragonSkin, flutter, headGeometry, ringGeometry } from './dragon.js';
import { Herd } from './herd.js';
import { cruise, whaleGeometry, whaleSkin } from './whale.js';

const TAU = Math.PI * 2;
const WHALE = { long: 7.6, half: 2.6, tall: 0.75 }; // (m) longueur, demi-envergure, demi-hauteur
const RINGS = 40;
const DRAGON = { size: 0.52, step: 0.4, half: 1, tall: 0.6, rods: 9 };
// Grosseur de chaque anneau, et sa place le long du corps (m) : ils se touchent, jusqu'au bout de la queue.
const BODY = [];
for (let i = 0, at = 0.24; i < RINGS; i++) {
  const taper = Math.min(1, 0.8 + i * 0.05) * Math.min(1, 0.16 + (RINGS - i) / 15);
  BODY.push({ taper, at: at + (DRAGON.step * taper) / 2 });
  at += DRAGON.step * taper;
}
const RAIN = 1100;
const DUST = { falls: 16, each: 110 };
const TRAIN = 9; // (m/s)

const [way, p0, p1] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

/** Des grains qui tombent, posés dans le shader d'après l'heure du morceau. `place(s, clock)` : s = (x, z, taille, hasard). */
class Falling {
  constructor(name, geometry, count, paint, place) {
    this.seeds = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
    this.clock = { value: uniform(-1e3), past: uniform(-1e3), level: uniform(0) };
    const s = instancedBufferAttribute(this.seeds);
    const material = nodes.grains(() => paint(this.clock.level, s));
    material.positionNode = place(s, this.clock.value);
    nodes.movedFrom(material, place(s, this.clock.past));
    this.mesh = new THREE.InstancedMesh(geometry, material, count);
    const one = new THREE.Matrix4();
    for (let i = 0; i < count; i++) this.mesh.setMatrixAt(i, one);
    Object.assign(this.mesh, { frustumCulled: false, castShadow: false, name });
    this.count = count;
  }

  fill(items) {
    for (let i = 0; i < this.count; i++) this.seeds.array.set(items[i % Math.max(1, items.length)] ?? [0, -90, 0, 0], i * 4);
    this.seeds.needsUpdate = true;
  }

  update(t, level) {
    const { value, past } = this.clock;
    past.value = Math.abs(t - value.value) < 0.25 ? value.value : t;
    value.value = t;
    this.clock.level.value = level;
    this.mesh.visible = level > 0.002;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

export class Omen {
  constructor(world) {
    this.world = world;
    this.light = omenAt(null, world, 0);
    this.herds = [];
    this.falls = [];
    this.event = null;
    if (world === 'abysses') {
      this.whale = new Herd(1, cruise);
      this.whale.part(whaleGeometry(), whaleSkin(this.whale), { cast: false, name: 'baleine' }); // (son ombre est peinte dans la lumière : elle dépasse du cadre d'ombre)
      this.herds.push(this.whale);
    } else if (world === 'papier') {
      this.body = new Herd(RINGS, flutter);
      this.body.part(ringGeometry(), dragonSkin(this.body), { name: 'dragon' });
      this.head = new Herd(1, flutter);
      this.head.part(headGeometry(), dragonSkin(this.head), { name: 'tête du dragon' });
      this.rods = new Herd(DRAGON.rods, thread);
      this.rods.part(new THREE.CylinderGeometry(0.006, 0.006, 1, 6, 1).translate(0, 0.5, 0), nodes.standard({ color: 0xe9dfc8, roughness: 1, metalness: 0 }), { name: 'fils du dragon' });
      this.herds.push(this.body, this.head, this.rods);
    } else if (world === 'temple') {
      const streak = new THREE.PlaneGeometry(0.009, 0.5);
      this.rain = new Falling('averse', streak, RAIN, (level) => vec3(0.62, 0.75, 0.72).mul(smoothstep(0.25, 0, positionGeometry.y.abs())).mul(0.42).mul(level), (s, clock) =>
        // (De loin, un trait garde l'épaisseur d'un pixel : une averse se voit d'abord en masse.)
        vec3(positionGeometry.x.mul(max(1, vec2(s.x, s.y).sub(cameraPosition.xz).length().div(7))), positionGeometry.y, 0).mul(s.z).add(vec3(s.x, mod(s.w.mul(977).sub(clock.mul(s.w.mul(3).add(11))), 19).add(0.1), s.y)));
      this.falls.push(this.rain);
    } else if (world === 'atelier') {
      // De la poussière des poutres : des filets qui se détachent à chaque essieu, s'élargissent, et traversent le jour.
      this.dust = new Falling('poussière des poutres', new THREE.IcosahedronGeometry(1, 0), DUST.falls * DUST.each, (level) =>
        vec3(1, 0.8, 0.52).mul(positionViewDirection.dot(normalView).max(0).mul(0.8).add(0.2)).mul(level).mul(1.1), (s, clock) => {
        const r = (k) => sin(s.w.mul(k)).mul(43758.5).fract();
        const age = clock.sub(r(127.1).mul(7.5)).toVar();
        const on = step(0, age);
        const pace = r(311.7).mul(0.9).add(0.7).toVar();
        const down = age.max(0).mul(pace).add(exp(age.max(0).mul(-1.6)).oneMinus().mul(0.9)).toVar();
        const y = this.top.sub(down);
        const wide = down.mul(0.045).add(0.04);
        const a = r(74.7).mul(TAU);
        const size = s.z.mul(max(1, vec2(s.x, s.y).sub(cameraPosition.xz).length().div(11))).mul(on).mul(smoothstep(0, 0.5, y));
        return positionGeometry.mul(size).add(vec3(s.x.add(cos(a).mul(wide)), max(y, 0), s.y.add(sin(a).mul(wide))));
      });
      this.falls.push(this.dust);
    }
    this.hide();
  }

  // (Hauteur des poutres.)
  get top() {
    return (this._top ??= uniform(14));
  }

  settle({ air, film, half, crest, front, stageR }) {
    Object.assign(this, { air, filmed: film, front: film ? front : 0, crest, half });
    const d = dice(83);
    const wide = (film ? half : stageR) + 2;
    const open = (x, z, r) => {
      for (let y = 0.3; y < crest + 2.5; y += 0.45) if (!air.clear(x, y, z, r)) return false;
      return true;
    };
    const spots = (n, r, far) => {
      const out = [];
      for (let k = 0; k < n * 9 && out.length < n; k++) {
        const x = d.range(-wide, wide);
        const z = film ? front + 0.25 + far * d.next() ** 1.3 : d.range(-wide, wide);
        if (open(x, z, r)) out.push([x, z]);
      }
      return out;
    };
    this.rain?.fill(spots(RAIN, 0.06, 4.6).map(([x, z]) => [x, z, d.range(0.6, 1.25), d.next()]));
    if (this.dust) {
      this.top.value = crest + 2.6;
      this.dust.fill(spots(DUST.falls, 0.32, 2.4).flatMap(([x, z]) => Array.from({ length: DUST.each }, () => [x, z, 0.0035 + 0.008 * d.next() ** 2, d.next()])));
    }
    this.ready = true;
  }

  /** Son plan est connu : le trajet en part. @param see (t) → pose de la caméra */
  stage(event, see) {
    this.event = event;
    this.route = null;
    if (!event || !this.herds.length) return;
    const o = this.whale ? WHALE : DRAGON;
    const cams = [0, 0.5, 1].map((x) => framing(see(lerp(event.start, event.end - 0.02, x)), 16 / 9));
    const mid = cams[1];
    const side = event.side;
    // Au-dessus de ce qui joue, en avant de la machine, dans le haut du cadre.
    const free = (a, b) => {
      for (let i = -3; i <= 13; i++) if (!this.air.clear(lerp(a[0], b[0], i / 10), lerp(a[1], b[1], i / 10), lerp(a[2], b[2], i / 10), o.tall + 0.35)) return false;
      return true;
    };
    const floor = (p) => (this.filmed ? p[2] - this.front > o.half + 0.4 : Math.hypot(p[0], p[2]) > 0 && p[2] > o.half) && p[1] > o.tall + (this.filmed ? 1 : 3.5);
    let best = null;
    for (let v = 0.85; v > 0.38; v -= 0.05)
      for (let z = 0.75; z > 0.3; z -= 0.05) {
        const [a, b] = [mid.point(-side * 0.95, v - 0.08, z * mid.reach), mid.point(side * 0.95, v + 0.04, z * mid.reach)];
        if (!floor(a) || !floor(b) || z * mid.reach < 4.5 || !(this.filmed || free(a, b))) continue;
        const score = -Math.abs(v - 0.62) - Math.abs(z - 0.55) * 0.5;
        if (!best || score > best.score) best = { score, a, b };
      }
    if (!best) {
      // (Nulle part où passer sans toucher : on ne verra que son ombre.)
      best = { a: [-side * this.half, this.crest + 4, this.front + 4], b: [side * this.half, this.crest + 4, this.front + 4] };
    }
    this.route = best;
  }

  hide() {
    for (const h of this.herds) for (let i = 0; i < h.count; i++) h.now[i * 4].set(0, -50, 0, 0);
  }

  /** Trajet : x parcourt [0, 1] d'un bord du cadre à l'autre, et continue au-delà en prenant de la hauteur. */
  path(x, out) {
    const { a, b } = this.route;
    const over = Math.max(0, -x - 0.35, x - 1.35);
    return out.set(lerp(a[0], b[0], x), lerp(a[1], b[1], x) + over * over * 7, lerp(a[2], b[2], x));
  }

  /** Avant la lumière (environment.js) : l'heure qu'il est. */
  foresee(t) {
    omenAt(this.event, this.world, t, this.light);
    this.shade(t);
  }

  /** Son ombre, ou les fenêtres du train : dans la lumière principale (nodes.cookieAt). */
  shade(t) {
    const { uPassA, uPassB, uTrain } = nodes.cookie;
    uPassB.value.z = 0;
    uTrain.value.y = this.light.train;
    if (this.light.train) uTrain.value.set(((t - this.event.start) * TRAIN) % 1188, this.light.train, this.crest + 2.1, this.filmed ? 1 : 0);
    const { event, route } = this;
    if (!route || t < event.start - 5 || t > event.end + 5) return;
    const x = this.along(t);
    const [r, u] = [nodes.cookie.uRight.value, nodes.cookie.uUp.value];
    this.path(x, p0);
    this.path(x - 0.05, p1);
    if (this.body) this.path(x - 0.35, p0); // (le milieu du corps)
    const sun = way.crossVectors(r, u);
    const [dx, dy] = [p0.clone().sub(p1).dot(r), p0.clone().sub(p1).dot(u)];
    const l = Math.hypot(dx, dy) || 1;
    uPassA.value.set(p0.dot(r), p0.dot(u), dx / l, dy / l);
    const near = clamp(t - event.start + 5, 0, 1) * clamp(event.end + 5 - t, 0, 1);
    if (this.whale) uPassB.value.set(WHALE.long * 0.36, WHALE.long * 0.085, 0.86 * near, p0.dot(sun) - 1.2);
    else uPassB.value.set(3.2, 0.3, 0.6 * near, p0.dot(sun) - 1.2);
  }

  along(t) {
    const { start, end } = this.event;
    const x = (t - start) / (end - start);
    // (La tête du dragon est déjà bien entrée à la coupe.)
    return this.body ? 0.3 + 0.85 * x : 0.08 + 0.84 * x;
  }

  update(t) {
    if (this.rain) this.rain.update(t, this.light.rain);
    if (this.dust) this.dust.update(this.event ? t - this.event.start + 2.6 : -1e3, this.event && t > this.event.start - 3 ? clamp((this.event.end + 14 - t) / 4, 0, 1) * this.light.sky : 0);
    if (!this.herds.length) return;
    const { event, route } = this;
    if (!route || t < event.start - 7 || t > event.end + 7) return this.hide();
    const x = this.along(t);
    const span = Math.hypot(...route.b.map((v, k) => v - route.a[k]));
    if (this.whale) {
      this.path(x, p0);
      this.path(x + 0.02, p1);
      const beat = t * 1.9;
      way.subVectors(p1, p0).normalize();
      way.y += 0.05 * Math.cos(beat);
      p0.y += 0.12 * Math.sin(beat);
      // Elle roule un peu vers nous : on voit sa gorge et son œil.
      const roll = (way.x > 0 ? 1 : -1) * (0.3 + 0.12 * Math.sin(t * 0.5));
      this.whale.place(0, p0.x, p0.y, p0.z, WHALE.long, way, roll);
      this.whale.a(0).set(0.42, beat, 0.32 * Math.sin(t * 0.95) - 0.1, 0.12 * Math.sin(t * 0.4));
      return;
    }
    const at = (s, out) => {
      // Tous suivent le même chemin : la tête y passe, le corps y repasse.
      this.path(s, out);
      const q = s * span;
      out.y += 0.42 * Math.sin(q * 0.95);
      out.z += 0.34 * Math.sin(q * 0.62 + 1);
      return out;
    };
    const { size } = DRAGON;
    for (let i = 0; i < RINGS; i++) {
      const { taper, at: back } = BODY[i];
      const s = x - back / span;
      at(s, p0);
      at(s + 0.4 / span, p1);
      way.subVectors(p1, p0);
      this.body.place(i, p0.x, p0.y, p0.z, size * taper, way);
      this.body.a(i).set(0.35, t * 5 - i * 0.5, 0, 0);
      this.body.b(i).set((i * 0.618) % 1, 0, 0, 0);
      if (i % 5 === 1 && (i - 1) / 5 < DRAGON.rods - 1) this.rod((i - 1) / 5, p0, size * taper * 0.5);
    }
    at(x, p0);
    at(x + 0.5 / span, p1);
    way.subVectors(p1, p0).normalize();
    way.y += 0.12 * Math.sin(t * 2.1);
    // (Il regarde un peu vers la salle.)
    way.z += 0.35;
    this.head.place(0, p0.x, p0.y, p0.z, size * 0.95, way, 0.12 * Math.sin(t * 1.7));
    this.head.a(0).set(0.3, t * 5, 0, 0);
    this.head.b(0).set(0.5, 0, 0, 0);
    this.rod(DRAGON.rods - 1, p0, size * 0.55);
  }

  /** Le fil qui le porte, jusqu'au cintre. */
  rod(k, p, up) {
    this.rods.place(k, p.x, p.y + up, p.z, 1, way.set(0, 0, 1));
    this.rods.a(k).set(0, 26, 0, 0);
  }

  dispose() {
    for (const f of this.falls) f.dispose();
  }
}
