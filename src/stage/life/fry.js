// Le banc que la baleine traverse : quatre-vingts de petits poissons de métal, d'une seule feuille repliée. Ils tournent
// ensemble, la même tête en avant ; elle arrive, le banc s'ouvre autour d'elle comme un rideau, et se referme sur sa queue.

import * as THREE from 'three';
import { clamp, smoothstep } from '../../core/util.js';
import { mat } from '../../render/materials.js';
import { dice } from '../places/kit.js';
import { LENGTH, swim } from './fish.js';
import { assemble, Herd, profile, sheet } from './herd.js';

const COUNT = 88;
const TAU = Math.PI * 2;
const SPAN = { along: 2.1, tall: 0.95, deep: 1.1 }; // (m) demi-axes du banc
const SHY = { ahead: 3, behind: 2.2, wide: 2.75, tall: 1.25, deep: 2.25 }; // (m) où ils s'écartent, et de combien (`deep` : dessous, où pend sa nageoire)
const DRIFT = 0.35; // (m/s) le banc va au-devant d'elle

const [way, dir] = [new THREE.Vector3(), new THREE.Vector3()];

function build() {
  const high = profile([[0, 0.004], [0.12, 0.05], [0.35, 0.095], [0.6, 0.075], [0.85, 0.028], [1, 0.02]]);
  const zAt = (s) => 0.5 - 0.84 * s;
  const rig = (z) => [0, z, 0, 0]; // (chaque point suit l'onde : une feuille mince, elle plie)
  const body = sheet(14, 12, (u, v) => {
    const a = v * TAU;
    const c = Math.cos(a);
    return { p: [high(u) * 0.46 * Math.sign(c) * Math.abs(c) ** 0.8, high(u) * Math.sin(a), zAt(u)], rig: rig(zAt(u)) };
  }, { closed: true });
  /** Une nageoire : un voile de deux faces, de la racine au bord. */
  const fin = (root, edge) => sheet(4, 5, (u, v) => {
    const [a, b] = [root(v), edge(v)];
    const z = a[1] + (b[1] - a[1]) * u;
    return { p: [0.0015 * (1 - u), a[0] + (b[0] - a[0]) * u, z], rig: rig(z) };
  });
  const tail = fin((v) => [0.02 * (v * 2 - 1), zAt(0.98)], (v) => [0.13 * (v * 2 - 1), zAt(1) - 0.09 - 0.1 * Math.abs(v * 2 - 1) ** 1.5]);
  const back = fin((v) => [high(0.3 + 0.3 * v) - 0.004, zAt(0.3 + 0.3 * v)], (v) => [high(0.34 + 0.3 * v) + 0.075 * (1 - 0.6 * v), zAt(0.36 + 0.32 * v)]);
  const under = fin((v) => [-high(0.55 + 0.25 * v) + 0.004, zAt(0.55 + 0.25 * v)], (v) => [-high(0.6 + 0.25 * v) - 0.055 * (1 - 0.6 * v), zAt(0.63 + 0.26 * v)]);
  return assemble([body, tail, back, under]).scale(LENGTH, LENGTH, LENGTH);
}

export class Fry {
  constructor() {
    this.herd = new Herd(COUNT, swim);
    this.herd.part(build(), Object.assign(mat.chrome(), { side: THREE.DoubleSide }), { cast: false, name: 'banc' });
    this.fish = [];
  }

  /**
   * Le trajet de la baleine est connu : le banc l'attend, un peu plus loin que le milieu de l'image.
   * @param whale { at(t, out), dir: Vector3 (unitaire), long (m) } ; @param clear (x, y, z, r) → libre ?
   */
  stage(event, whale, clear) {
    Object.assign(this, { event, whale });
    const d = dice(101);
    this.meet = event.start + (event.end - event.start) * 0.5;
    this.heart = whale.at(this.meet, new THREE.Vector3()).clone();
    this.fish = [];
    const p = new THREE.Vector3();
    for (let tries = 0; tries < COUNT * 4 && this.fish.length < COUNT; tries++) {
      // Plus serrés au cœur du banc qu'à son bord.
      const [a, h, r] = [d.range(0, TAU), d.range(-1, 1), d.next() ** 0.45];
      const flat = Math.sqrt(1 - h * h) * r;
      const f = { u: Math.cos(a) * flat * SPAN.along, y: h * r * SPAN.tall, v: Math.sin(a) * flat * SPAN.deep, size: d.range(1.05, 1.6), beat: d.range(9, 13), r: [d.next(), d.next(), d.next()] };
      let open = true;
      for (let t = event.start - 1; open && t < event.end + 1.5; t += 0.25) open = clear(...this.spot(f, t, p).toArray(), 0.16);
      if (open) this.fish.push(f);
    }
  }

  spot(f, t, out) {
    const { whale, heart } = this;
    dir.copy(whale.dir);
    const s = t - this.meet;
    // Le banc entier ondule ; chacun y a sa place, et la quitte un peu.
    const u = f.u - s * DRIFT + 0.16 * Math.sin(t * 0.7 + f.r[0] * TAU);
    let y = f.y + 0.22 * Math.sin(u * 1.1 + t * 0.6) + 0.07 * Math.sin(t * 0.9 + f.r[1] * TAU);
    const v = f.v + 0.18 * Math.sin(u * 0.8 - t * 0.5) + 0.07 * Math.sin(t * 0.8 + f.r[2] * TAU);
    // Elle passe : ils glissent hors d'une gaine un peu plus large qu'elle.
    whale.at(t, way);
    const along = (way.x - heart.x) * dir.x + (way.z - heart.z) * dir.z;
    const lift = way.y - heart.y;
    const x = u - along; // devant elle : positif
    const half = whale.long / 2;
    const near = smoothstep(clamp((half + SHY.ahead - x) / SHY.ahead, 0, 1)) * smoothstep(clamp((x + half + SHY.behind) / SHY.behind, 0, 1));
    if (near > 0) {
      // Chacun a son côté, pour tout le passage : dessus, ou dessous, plus loin (la nageoire y pend).
      const side = f.y + (f.r[1] < 0.5 ? 0.3 : -0.3) > 0 ? 1 : -1;
      const clear = (side > 0 ? SHY.tall : SHY.deep) * (1 + 0.3 * f.r[2]) * Math.sqrt(Math.max(0, 1 - (v / SHY.wide) ** 2));
      const rel = (y - lift) * side;
      const e = clear - rel;
      y = lift + side * (rel + near * 0.5 * (e + Math.sqrt(e * e + 0.05)));
    }
    // Avant et après, il est au large, plus haut.
    const over = Math.max(0, Math.abs(s) - 6);
    return out.set(heart.x + dir.x * u - dir.z * v, heart.y + y + over * over * 0.8, heart.z + dir.z * u + dir.x * v);
  }

  update(t) {
    const { herd, fish } = this;
    const [p, q] = [(this._p ??= new THREE.Vector3()), (this._q ??= new THREE.Vector3())];
    const here = this.event && Math.abs(t - this.meet) < 9.5;
    for (const m of herd.meshes) m.visible = Boolean(here);
    for (let i = 0; i < COUNT; i++) {
      const f = here ? fish[i] : null;
      if (!f) {
        herd.now[i * 4].set(0, -50, 0, 0);
        continue;
      }
      this.spot(f, t - 0.05, p);
      this.spot(f, t + 0.05, q);
      const step_ = q.clone().sub(p).multiplyScalar(10);
      // Tous regardent d'où elle vient ; pour s'écarter, ils nagent où ils vont.
      const head = step_.clone().addScaledVector(dir.copy(this.whale.dir), -0.35);
      const speed = step_.length();
      this.spot(f, t, p);
      herd.place(i, p.x, p.y, p.z, f.size, head.lengthSq() > 1e-6 ? head : dir, clamp(step_.y * 0.15, -0.4, 0.4));
      herd.a(i).set(0.09 + 0.09 * clamp(speed - 0.4, 0, 1), t * f.beat + f.r[0] * TAU, 0, 0);
      herd.b(i).set(0, 0, 0, 0);
    }
  }
}
