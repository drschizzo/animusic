// Naissance d'une bille (machine unique, voir mint.js) : à l'instant où l'on entend sa note, une perle de métal fondu
// gonfle à la pointe de la dent du peigne, nourrie par la note qui y fond ; elle pend, s'étire, son col s'amincit et se rompt, puis elle tombe en
// oscillant et refroidit jusqu'à sa couleur. Une seule surface de révolution par goutte, recalculée à chaque image :
// elles ne sont jamais que quelques-unes.

import * as THREE from 'three';
import { moltenMaterial } from '../render/materials.js';
import { clamp, smoothstep } from '../core/util.js';

const SIDES = 14;
const RINGS = 26;
const RING = Array.from({ length: SIDES + 1 }, (_, k) => [Math.cos((k / SIDES) * 2 * Math.PI), Math.sin((k / SIDES) * 2 * Math.PI)]);
const NECK = 0.075; // (s) après son départ, le col se rompt
const RING_OUT = 0.34; // (s) oscillations après la rupture
const GLOW = 5.5; // incandescence à la naissance

export class DropView {
  constructor(parent, tower, colors) {
    this.tower = tower;
    this.colors = colors;
    const { births, form } = tower.mint;
    this.life = form + NECK + RING_OUT; // au-delà, une bille comme les autres
    let most = 1;
    for (let i = 0, j = 0; i < births.length; i++) {
      while (births[j].time < births[i].time - this.life) j++;
      most = Math.max(most, i - j + 1);
    }
    // (Une goutte rompue, c'est deux corps : la bille, et ce qui reste au cylindre.)
    this.most = 2 * most;
    const n = this.most * (RINGS + 1) * (SIDES + 1);
    const g = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'color', 'heat']) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const index = [];
    for (let b = 0; b < this.most; b++)
      for (let i = 0; i < RINGS; i++)
        for (let k = 0; k < SIDES; k++) {
          const a = (b * (RINGS + 1) + i) * (SIDES + 1) + k;
          const c = a + SIDES + 1;
          index.push(a, c, a + 1, a + 1, c, c + 1);
        }
    g.setIndex(index);
    this.mesh = new THREE.Mesh(g, moltenMaterial());
    this.mesh.name = 'gouttes';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.userData.fx = true; // ni solide pour le contrôle, ni à fusionner
    parent.add(this.mesh);
    this.count = 0;
    this._u = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._w = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._c = new THREE.Vector3();
    this._r = new Float32Array(RINGS + 1);
    this._h = new Float32Array(RINGS + 1);
  }

  begin() {
    this.count = 0;
  }

  /** Surface de révolution : du point `o`, le long de `u`, rayon `shape(s)` pour s de a à b ; `heat(part)` : incandescence. */
  body(o, u, a, b, shape, color, heat) {
    if (this.count >= this.most) return;
    const { position, normal, color: tint, heat: glow } = this.mesh.geometry.attributes;
    const [v, w] = [this._v, this._w];
    v.set(1, 0, 0).addScaledVector(u, -u.x).normalize();
    w.crossVectors(u, v);
    const { _r: r, _h: h } = this;
    for (let i = 0; i <= RINGS; i++) {
      h[i] = (a + b) / 2 - (Math.cos((i / RINGS) * Math.PI) * (b - a)) / 2;
      r[i] = Math.max(0, shape(h[i]));
    }
    let at = this.count * (RINGS + 1) * (SIDES + 1) * 3;
    for (let i = 0; i <= RINGS; i++) {
      const [p, q] = [Math.max(0, i - 1), Math.min(RINGS, i + 1)];
      const [dr, dh] = [r[q] - r[p], h[q] - h[p]];
      const l = Math.hypot(dr, dh) || 1;
      // (Aux deux pointes, la normale est dans l'axe.)
      const [out, along] = i === 0 ? [0, -1] : i === RINGS ? [0, 1] : [dh / l, -dr / l];
      const hot = heat(i / RINGS);
      for (let k = 0; k <= SIDES; k++, at += 3) {
        const [c, s] = RING[k];
        const [x, y, z] = [v.x * c + w.x * s, v.y * c + w.y * s, v.z * c + w.z * s];
        position.array[at] = o.x + u.x * h[i] + x * r[i];
        position.array[at + 1] = o.y + u.y * h[i] + y * r[i];
        position.array[at + 2] = o.z + u.z * h[i] + z * r[i];
        normal.array[at] = u.x * along + x * out;
        normal.array[at + 1] = u.y * along + y * out;
        normal.array[at + 2] = u.z * along + z * out;
        tint.array[at] = color.r;
        tint.array[at + 1] = color.g;
        tint.array[at + 2] = color.b;
        // Du blanc orangé au rouge sombre en refroidissant, teinté par la couleur de la note.
        const own = 1 - 0.8 * hot;
        glow.array[at] = hot * (own * color.r + (1 - own)) * GLOW;
        glow.array[at + 1] = hot * (own * color.g + (1 - own) * (0.12 + 0.4 * hot * hot)) * GLOW;
        glow.array[at + 2] = hot * (own * color.b + (1 - own) * (0.01 + 0.16 * hot ** 3)) * GLOW;
      }
    }
    this.count++;
  }

  /** Dessine la bille née il y a `age` secondes, au point p, de vitesse v ; faux si elle n'est plus une goutte. */
  add(b, p, v, age) {
    if (age >= this.life) return false;
    const { drum: d, mint: m } = this.tower;
    const { form, radius } = m;
    const color = this.colors[b.track];
    const { _s: S, _c: C, _u: u } = this;
    // Elle pend à la pointe de la dent (qui, elle, ne bouge pas).
    S.set(p[0], d.y + m.tip[1] - 0.004, d.z + m.tip[0]);
    C.set(p[0], p[1], p[2]);
    const grow = Math.cbrt(smoothstep(clamp(age / (form * 0.72), 0, 1)));
    const rho = radius * grow;
    const since = age - form;
    const cool = Math.exp(-Math.max(0, age - 0.05) * 5.5);
    const soft = (x, y, z) => (x ** 4 + y ** 4 + z ** 4) ** 0.25;
    if (since < NECK) {
      // D'un seul tenant : la perle, son pied évasé, et le col entre les deux.
      u.subVectors(C, S);
      const D = u.length() * grow;
      u.normalize();
      const pinch = clamp((since + form * 0.35) / (NECK + form * 0.35), 0, 1);
      const waist = rho * (0.9 * (1 - pinch) ** 0.8 + 0.05);
      const foot = rho * (0.95 - 0.25 * pinch);
      const long = rho * (1 + 0.16 * pinch);
      const wide = rho * (1 - 0.07 * pinch);
      this.body(S, u, 0, D + long, (s) => {
        const e = (s - D) / long;
        const ball = wide * Math.sqrt(Math.max(0, 1 - e * e));
        return s > D ? ball : soft(ball, foot * Math.exp(-s / (0.35 * rho + 1e-5)), waist * smoothstep(clamp((D - s) / (0.7 * rho + 1e-5), 0, 1)));
      }, color, (f) => cool * (0.65 + 0.35 * f));
      return true;
    }
    // Rompue : la bille garde un instant sa queue, puis vibre, tantôt allongée, tantôt aplatie.
    const free = since - NECK;
    const speed = Math.hypot(...v) || 1;
    const turn = smoothstep(clamp(free / 0.12, 0, 1));
    u.subVectors(C, S).normalize().multiplyScalar(1 - turn);
    u.x += (v[0] / speed) * turn;
    u.y += (v[1] / speed) * turn;
    u.z += (v[2] / speed) * turn;
    u.normalize();
    const k = 1 + 0.2 * Math.exp(-free / 0.1) * Math.cos((2 * Math.PI * free) / 0.105);
    const [long, wide] = [radius * k, radius / Math.sqrt(k)];
    const tail = radius * 1.5 * Math.exp(-free / 0.022);
    this.body(C, u, -long - tail, long, (s) => {
      const ball = wide * Math.sqrt(Math.max(0, 1 - (s / long) ** 2));
      if (s > 0 || tail < 1e-4) return ball;
      const f = clamp((s + long + tail) / (long + tail), 0, 1);
      return Math.max(ball, wide * f ** 2.2 * Math.min(1, tail / radius + 0.15) * 0.9);
    }, color, () => cool);
    // Ce qui reste à la dent se rétracte.
    const left = 1 - clamp(free / 0.13, 0, 1);
    if (left > 0) {
      const w = radius * 0.7 * left ** 0.5;
      const high = radius * (0.25 + 1.1 * Math.exp(-free / 0.02)) * left;
      u.set(0, -1, 0);
      this.body(S, u, 0, high, (s) => w * (1 - s / high) ** (1.2 + 1.5 * Math.exp(-free / 0.03)), color, () => cool);
    }
    return true;
  }

  end() {
    const g = this.mesh.geometry;
    g.setDrawRange(0, this.count * RINGS * SIDES * 6);
    this.mesh.visible = this.count > 0;
    // Seules les gouttes vivantes partent vers la carte graphique : la réserve entière pèse trois mégaoctets.
    if (this.count)
      for (const k of ['position', 'normal', 'color', 'heat']) {
        const a = g.attributes[k];
        a.clearUpdateRanges();
        a.addUpdateRange(0, this.count * (RINGS + 1) * (SIDES + 1) * 3);
        a.needsUpdate = true;
      }
  }
}
