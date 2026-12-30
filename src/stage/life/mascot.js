// Le personnage du lieu (core/mascot.js dit où et quand ; watchers.js, de quoi il a l'air). Il écoute l'instrument près de lui.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { covers, FILMING, framing } from '../../core/filming.js';
import { gazeAt, planVisits, startleAt } from '../../core/mascot.js';
import { strikesOf } from '../../core/shots.js';
import { clamp, lerp, lowerBound } from '../../core/util.js';
import { CAST } from './watchers.js';
import { mat } from '../../render/materials.js';
import { grained } from '../../views/grain.js';
import { mergeGeometries } from '../../views/merge.js';
import { Herd } from './herd.js';
import { findPerches, findSeats, SHELF } from './perches.js';

const SHELVES = 12;

const [way, side] = [new THREE.Vector3(), new THREE.Vector3()];

export class Mascot {
  constructor(world) {
    const kind = (this.kind = CAST[world]);
    this.herd = new Herd(1, kind.bend);
    for (const { geometry, material, name, cast = true } of kind.parts(this.herd)) this.herd.part(geometry, material, { cast, name: `${kind.name} ${name}` });
    // Ses tablettes, dans la matière du lieu.
    this.group = new THREE.Group();
    this.group.name = 'tablettes';
    this.wood = world === 'neon' ? mat.gunmetal() : mat.wood(0x6a5542);
    this.hide();
    this.visits = [];
  }

  hide() {
    this.herd.now[0].set(0, -50, 0, 0);
  }

  /** Une planche, deux équerres contre le longeron. */
  shelf([x, y, z]) {
    const { wide, deep, thick } = SHELF;
    const brace = (u) => {
      const s = new THREE.Shape([[0, 0], [deep * 0.72, 0], [deep * 0.72, -0.02], [0.03, -0.16], [0, -0.16]].map(([a, b]) => new THREE.Vector2(a, b)));
      return new THREE.ExtrudeGeometry(s, { depth: 0.022, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 1 }).rotateY(-Math.PI / 2).translate(u + 0.011, -thick, -deep / 2);
    };
    const parts = [new RoundedBoxGeometry(wide, thick, deep, 3, 0.005).translate(0, -thick / 2, 0), brace(-0.13), brace(0.13)];
    const mesh = new THREE.Mesh(mergeGeometries(parts.map((g) => grained(g))).translate(x, y, z), this.wood);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = 'tablette';
    this.group.add(mesh);
  }

  clear() {
    for (const m of this.group.children) m.geometry.dispose();
    this.group.clear();
  }

  settle(o) {
    this.o = o;
    this.seats = findSeats(o, { tall: this.kind.tall * 1.08, wide: this.kind.wide, perches: o.film ? findPerches(o) : [] });
    this.strikes = o.ensemble.instruments.map((_, k) => strikesOf(o.ensemble, k));
  }

  /** Les places à l'image, plan par plan : bien visibles, jamais devant l'instrument filmé. */
  film(shots, see, event) {
    const { spots, drum } = this.o;
    const subjects = drum ? [...spots, { face: drum }] : spots;
    const { tall } = this.kind;
    const all = this.strikes;
    const takes = shots.filter((s) => s.end - s.start > 1.6).map(({ start, end, rosace }) => {
      const cams = [0.05, 0.5, 0.95].map((x) => framing(see(start + (end - start) * x), FILMING.aspect));
      const seats = [];
      if (rosace || (event && start < event.end && end > event.start) || start < 0) return { start, end, seats };
      // Ce qui sonne pendant ce plan, vu de l'objectif : il ne passe devant aucun de ces chocs.
      const hits = all.flatMap((list, k) => {
        const from = lowerBound(list, start, (s) => s.time);
        const own = cams[1].featured.includes(k);
        return list.slice(from, lowerBound(list, end, (s) => s.time)).filter((_, i) => own || i % 4 === 0).map((s) => s.p);
      });
      const views = cams.map((c) => hits.map((p) => c.project(p)).filter(([u, v, d]) => d > 0 && Math.abs(u) < 1 && Math.abs(v) < 1));
      this.seats.forEach(({ at: [x, y, z], of }, i) => {
        const p = [x, y + tall * 0.55, z];
        let [near, edge] = [99, 0];
        for (const [n, c] of cams.entries()) {
          const [u, v, d] = c.project(p);
          if (!(d > 1.9 && d < 13 && Math.abs(u) < 0.84 && Math.abs(v) < 0.8)) return;
          const [, up] = c.project([x, y + tall * 1.12, z]);
          const [, low] = c.project([x, y, z]);
          if (low < -0.96 || up > 0.98) return; // (en pied : jamais coupé par le bord)
          const half = (up - low) * 0.36 * (9 / 16) + 0.012;
          if (views[n].some(([hu, hv, hd]) => hd > d - 0.2 && Math.abs(hu - u) < half && hv > low - 0.02 && hv < up + 0.02)) return;
          near = Math.min(near, d);
          edge = Math.max(edge, Math.abs(u));
        }
        if (cams.some((c) => covers(c, p, subjects, tall * 0.2, drum ? [spots.length] : []) || !this.sees(c.eye, p))) return;
        const mid = cams[1];
        const size = tall / near;
        seats.push({ i, score: Math.min(1, size * 5) + 0.25 * Math.min(1, edge * 1.5) + (mid.featured.includes(of) ? 0.35 : 0) });
      });
      return { start, end, seats };
    });
    this.visits = planVisits(takes, {}, (i, j) => Math.hypot(...this.seats[i].at.map((v, k) => v - this.seats[j].at[k])) < 1);
    for (const v of this.visits) {
      const seat = this.seats[v.seat];
      const mid = framing(see((v.start + v.end) / 2), FILMING.aspect);
      // Il écoute celui que l'on filme, sinon le plus proche qui joue.
      const busy = (k) => all[k]?.some((s) => s.time > v.start && s.time < v.end);
      const gap = (k) => Math.hypot(...all[k].find((s) => s.time > v.start && s.time < v.end).p.map((q, i) => q - seat.at[i]));
      const k = mid.featured.filter(busy).concat(all.map((_, i) => i).filter(busy).sort((a, b) => gap(a) - gap(b)))[0];
      v.strikes = k === undefined ? [] : all[k];
      // Assis de trois quarts, entre l'objectif et ce qu'il écoute.
      way.set(mid.eye[0] - seat.at[0], 0, mid.eye[2] - seat.at[2]).normalize();
      const g = gazeAt(v.strikes, (v.start + v.end) / 2).p;
      if (g) {
        side.set(g[0] - seat.at[0], 0, g[2] - seat.at[2]);
        if (side.lengthSq() > 0.01) way.addScaledVector(side.normalize(), 0.45);
      }
      if (way.lengthSq() < 0.05) way.set(seat.out[0], 0, seat.out[1]);
      v.yaw = Math.atan2(way.x, way.z);
      v.eye = mid.eye;
    }
    // Toutes ses tablettes sont là d'un bout à l'autre : seul lui se déplace.
    this.hide();
    const used = [...new Set(this.visits.map((v) => v.seat))].filter((i) => this.seats[i].shelf).slice(0, SHELVES);
    this.clear();
    for (const i of used) this.shelf(this.seats[i].at);
    this.visits = this.visits.filter((v) => !this.seats[v.seat].shelf || used.includes(v.seat));
  }

  /** Rien de monté entre l'objectif et lui ? */
  sees(eye, p) {
    const { air } = this.o;
    const d = Math.hypot(...p.map((v, i) => v - eye[i]));
    for (let s = 0.5; s < d - 0.45; s += 0.16) if (!air.clear(lerp(eye[0], p[0], s / d), lerp(eye[1], p[1], s / d), lerp(eye[2], p[2], s / d), 0.05, 1)) return false;
    return true;
  }

  update(t) {
    const { herd, kind, visits } = this;
    const v = visits.find((q) => t >= q.start && t < q.end);
    if (!v) return void herd.now[0].set(0, -50, 0, 0);
    const { plan, last } = this.o;
    const { at } = this.seats[v.seat];
    const { hop, wide } = startleAt(plan.frights, t, (this.s ??= {}));
    const look = gazeAt(v.strikes, t, (this.g ??= {}));
    const awake = Math.max(look.awake, wide) * clamp((last + 5 - t) / 2, 0, 1);
    // Éveillé, il suit la bille ; de temps en temps, il jette un œil à l'objectif.
    const glance = clamp(Math.sin(t * 0.63 + v.seat) * 6 - 4.6, 0, 1);
    const aim = (look.p ?? v.eye).map((q, i) => lerp(q, v.eye[i], glance) - at[i] - (i === 1 ? kind.eye : 0));
    let yaw = Math.atan2(aim[0], aim[2]) - v.yaw;
    yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    const rise = Math.atan2(aim[1], Math.hypot(aim[0], aim[2]));
    herd.place(0, ...at, kind.scale ?? 1, way.set(Math.sin(v.yaw), 0, Math.cos(v.yaw)));
    kind.pose(herd.a(0), herd.b(0), { t, yaw, rise, awake, wide, hop, seed: v.seat });
  }

  dispose() {
    this.clear();
    this.wood.dispose();
  }
}
