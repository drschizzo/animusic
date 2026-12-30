// La chute des billes de la rosace, à la fin du morceau (models/cascade.js) : calcul dans un fil à part, relecture, lumière.

import * as THREE from 'three';
import { base } from '../render/materials.js';
import { rosaceRain } from '../render/rosaceNodes.js';
import { VOLUMES, rainGain, rainLight } from '../render/rainLight.js';
import { noteLight } from '../render/noteLight.js';
import { cascadeStart, fallingSeats, sizeAt } from '../models/cascade.js';
import { pitchesOf } from '../models/tinkle.js';
import { clamp, smoothstep } from '../core/util.js';

const NEAR = 380; // billes dont la lumière proche est calculée au pixel
const REACH = 0.62; // (m) sa portée ; plus loin, la grille prend le relais
const POWER = 0.14; // lumière d'une bille de 8 cm de rayon, dans la grille
const BESIDE = 0.26; // … et sur ce qu'elle frôle
const GLOW = 7; // son éclat à l'œil
const HALL = 2.6; // l'orchestre s'étale sur quatre fois plus de place : chaque bille y éclaire d'autant plus
const SEATED = 0.3; // lumière d'une bille encore dans la roue, rapportée à celle d'une bille libre
const WAKE = [6, 8.2]; // (s) la grille s'allume pendant que la salle s'éteint (core/show.js, fall.night)
const SPARE = 10; // (s) la chute est prête au moins ce temps avant la dernière note
const HERE = new THREE.Object3D();
const P_ = new THREE.Vector3();

export class CascadeView {
  constructor(rosace, trackColors, parent) {
    this.rosace = rosace;
    this.colors = trackColors;
    const n = (this.n = fallingSeats(rosace.seats).length);
    const list = () => new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    this.lists = { place: list(), before: list(), tint: list() };
    const ball = new THREE.SphereGeometry(1, 14, 10);
    this.mesh = new THREE.InstancedMesh(ball, rosaceRain(base.physical({ color: 0xffffff, roughness: 0.08, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03 }), this.lists), n);
    const one = new THREE.Matrix4();
    for (let i = 0; i < n; i++) this.mesh.setMatrixAt(i, one);
    this.mesh.name = 'billes tombées';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.userData.fx = true;
    parent.add(this.mesh);
    this.run = null;
  }

  /** Lance le calcul. @param tris pièces solides (stage/solids.js) ; bounds, round : murs de la salle ; homes : voir cascade.js */
  prepare(tris, { bounds, round = 0, homes = null }) {
    this.dispose();
    this.start = cascadeStart(this.rosace, homes);
    const volume = homes ? VOLUMES.orchestra : VOLUMES.machine;
    this.force = homes ? HALL : 1;
    this.reach = REACH * (volume.cell / VOLUMES.machine.cell);
    const worker = (this.worker = new Worker(new URL('../models/cascadeWorker.js', import.meta.url), { type: 'module' }));
    const asked = performance.now();
    worker.onmessage = ({ data }) => {
      this.seconds = (performance.now() - asked) / 1000;
      rainLight.setMachine(data.dense, volume);
      this.sound = data.sound; // les tintements (models/tinkle.js)
      this.run = data.run;
      this.dispose();
    };
    worker.onerror = (e) => (console.warn('Chute finale non calculée :', e.message), this.dispose());
    worker.postMessage({ tris, start: this.start, bounds, round, volume, pitches: pitchesOf(this.rosace.seats, this.start) }, [tris.buffer]);
  }

  /**
   * Le calcul prend son temps pendant la lecture, et va au plus vite quand la musique est arrêtée ou que la fin approche.
   * @param left secondes de musique avant la finale ; wall : horloge (s)
   */
  hurry(left, wall) {
    if (!this.worker) return;
    const pace = (this._pace ??= { left, wall, due: Infinity, sent: null });
    if (wall - pace.wall < 0.5) return;
    const playing = left < pace.left - 0.1;
    Object.assign(pace, { left, wall });
    const due = playing ? wall + Math.max(0, left) : 0;
    if (pace.sent !== null && Math.abs(due - pace.sent) < 2) return;
    pace.sent = due;
    this.worker.postMessage({ left: playing ? Math.max(0, left - SPARE) : 0 });
  }

  dispose() {
    this._pace = null;
    this.worker?.terminate();
    this.worker = null;
  }

  /** Une bille encore dans la roue l'éclaire déjà. */
  addSeated(i, wheel) {
    const seat = this.rosace.seats[this.start.pick[i]];
    const c = this.colors[seat.track];
    if (!c) return;
    const a = seat.a + wheel.turn;
    P_.set(seat.r * Math.cos(a), seat.r * Math.sin(a), this.rosace.options.face + 0.2).applyMatrix4(wheel.matrix);
    const power = (SEATED * POWER * (seat.ball / 0.08) ** 1.4) / (0.3 + 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b);
    rainLight.add(P_.x, P_.y, P_.z, c.r ** 1.5 * power, c.g ** 1.5 * power, c.b ** 1.5 * power);
  }

  /** @param wheel { matrix, turn } : la roue ; s secondes depuis la dernière note ; end : noir complet ; eye : caméra */
  update(s, end, eye, wheel) {
    const { run, start, lists, n } = this;
    const live = Boolean(run) && s >= WAKE[0];
    this.mesh.visible = live && s >= run.from;
    rainGain.on.value = live ? smoothstep(clamp((s - WAKE[0]) / (WAKE[1] - WAKE[0]), 0, 1)) : 0;
    if (!live) return void (this._f = undefined);
    const f = clamp((s - run.from) * run.rate, 0, run.frames - 1.001);
    const last = this._f !== undefined && Math.abs(f - this._f) < 15 ? this._f : f;
    this._f = f;
    const [i0, w] = [Math.floor(f), f % 1];
    const [j0, v] = [Math.floor(last), last % 1];
    const { track, glow, origin, scale } = run;
    const [P, B, T] = [lists.place.array, lists.before.array, lists.tint.array];
    const near = (this._near ??= []);
    near.length = 0;
    // La grille se remplit en deux images (une bille sur deux à chaque fois) et n'est envoyée qu'à la seconde.
    const half = (this._half = 1 - (this._half ?? 1));
    if (!half) rainLight.begin();
    const { cut = 0 } = this; // (les billes nettement moins utiles que la dernière retenue ne sont même pas triées)
    for (let i = 0; i < n; i++) {
      const a = i * 4;
      if (s < start.at[i]) {
        P[a + 3] = 0;
        if ((i & 1) === half) this.addSeated(i, wheel);
        continue;
      }
      const [p0, p1, b0, b1] = [(i0 * n + i) * 3, ((i0 + 1) * n + i) * 3, (j0 * n + i) * 3, ((j0 + 1) * n + i) * 3];
      for (let k = 0; k < 3; k++) {
        P[a + k] = origin[k] + scale[k] * (track[p0 + k] + (track[p1 + k] - track[p0 + k]) * w);
        B[a + k] = origin[k] + scale[k] * (track[b0 + k] + (track[b1 + k] - track[b0 + k]) * v);
      }
      const radius = (P[a + 3] = B[a + 3] = sizeAt(start, i, s - start.at[i]));
      const color = this.colors[this.rosace.seats[start.pick[i]].track] ?? null;
      // Chacune s'éteint à son heure, dans les dernières secondes.
      const off = end - 0.8 - 4.2 * (((i * 0.754877) % 1) ** 0.7);
      const alive = 1 - smoothstep(clamp((s - off) / 0.9, 0, 1));
      const hit = (glow[i0 * n + i] + (glow[(i0 + 1) * n + i] - glow[i0 * n + i]) * w) / 255;
      const force = alive * (0.55 + 2.4 * hit);
      T[a] = color?.r ?? 1;
      T[a + 1] = color?.g ?? 1;
      T[a + 2] = color?.b ?? 1;
      T[a + 3] = GLOW * force * Math.sqrt(this.force);
      if (force < 0.01) continue;
      // Une grosse bille éclaire davantage ; à force égale, un bleu paraîtrait plus sombre qu'un jaune.
      const gray = 0.2126 * T[a] + 0.7152 * T[a + 1] + 0.0722 * T[a + 2];
      const power = (POWER * force * (radius / 0.08) ** 1.4) / (0.3 + gray);
      const [r, g, b] = [T[a] ** 1.5 * power, T[a + 1] ** 1.5 * power, T[a + 2] ** 1.5 * power];
      // (Tout près de la roue, d'où elles partent ensemble, elles la brûlaient au blanc.)
      const k = this.force === 1 ? 1 : this.force * (0.35 + 0.65 * clamp((P[a + 2] - start.place[a - i + 2]) / 9, 0, 1));
      if ((i & 1) === half) rainLight.add(P[a], P[a + 1], P[a + 2], r * k, g * k, b * k);
      const far = (P[a] - eye.x) ** 2 + (P[a + 1] - eye.y) ** 2 + (P[a + 2] - eye.z) ** 2;
      if (power / far > cut) near.push({ i, power: Math.min(1.6, power / POWER), worth: power / far });
    }
    if (half) rainLight.end();
    near.sort((x, y) => y.worth - x.worth);
    this.cut = near.length > NEAR ? near[NEAR].worth * 0.6 : 0;
    for (const { i, power } of near.slice(0, NEAR)) {
      const at = [P[i * 4], P[i * 4 + 1], P[i * 4 + 2]];
      noteLight.add(HERE, at, at, P[i * 4 + 3], { r: T[i * 4], g: T[i * 4 + 1], b: T[i * 4 + 2] }, BESIDE * power * Math.sqrt(this.force), -1, this.reach);
    }
    for (const l of Object.values(lists)) l.needsUpdate = true;
  }
}
