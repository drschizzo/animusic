// Voies aériennes du réseau (voir models/skyway.js) : rails, poutre et liaisons aux couleurs de
// la piste, poteaux plantés dans le couloir de la ligne, plots des escaliers, anneaux des sauts,
// taquets qui poussent les billes dans les côtes.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { railPair } from './circuitView.js';
import { sweepGeometry } from './trunksView.js';
import { rod, rbox, cylinder, turn, nut, toX } from './machineKit.js';
import { themed } from '../core/theme.js';
import { mat } from '../render/materials.js';
import { nodes } from '../render/gpu.js';
import { voicedColor, voiceOf } from '../core/voices.js';
import { MAST, SKYWAY } from '../models/skyway.js';
import { TRUNK_DEFAULTS } from '../models/trunks.js';

const UP = [0, 1, 0];
const WHITE = new THREE.Color(1, 1, 1);
const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const len = (a) => Math.hypot(...a);
const unit = (a) => a.map((v) => v / (len(a) || 1));

const HAIRPIN = 0.054; // rayon des épingles de verre des lacets

/**
 * Construit les voies d'une ligne. La peinture (rails, poutre) est rendue à part,
 * à la couleur de sa piste ; le reste va dans le lot commun `kit`.
 * @returns { geometry, track } la peinture (voir paintSkyways), ou null
 */
export function buildSkyway(line, kit, M) {
  if (!line.figures?.length) return null;
  const o = SKYWAY;
  const b = line.ballRadius;
  const painted = [];
  for (const f of line.figures) {
    const world = f.world;
    /** Repère d'une pièce : le long de la voie (z), en travers (x), debout (y). */
    const frame = (p, tilt = 0) => {
      const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(...f.across), new THREE.Vector3(...UP), new THREE.Vector3(...f.dir));
      if (f.across[0] * f.dir[2] - f.across[2] * f.dir[0] < 0) m.makeBasis(new THREE.Vector3(...f.across).negate(), new THREE.Vector3(...UP), new THREE.Vector3(...f.dir));
      return m.multiply(new THREE.Matrix4().makeRotationX(-tilt)).setPosition(...p);
    };
    const post = (top, r = 0.009) => {
      if (top[1] < 0.03) return;
      kit.add(M.iron, rod([top[0], 0.004, top[2]], top, r, 10));
      kit.add(M.iron, rbox(0.06, 0.008, 0.075, 0.002).translate(0, 0.004, 0), frame([top[0], 0, top[2]]));
      for (const z of [-0.026, 0.026]) kit.add(M.steel, nut(0.004).translate(0, 0.01, z), frame([top[0], 0, top[2]]));
      kit.add(M.steel, cylinder(r + 0.005, 0.014, 0.002, 12).translate(top[0], 0.015, top[2]));
    };
    // Côte : un liseré peint court sur chaque longeron, du pied à la crête.
    const lift = f.bed;
    for (const side of [-1, 1]) painted.push(sweepGeometry(lift.map((p) => add(add(p, f.across, side * (TRUNK_DEFAULTS.radius - 0.007)), UP, 0.0215)), 0.0045, 6));
    // Tronçons de rails d'un seul tenant : des morceaux qui se suivent sans vol entre eux.
    const spans = [];
    for (const p of f.pieces) {
      if (p.look !== 'rails') continue;
      const back = spans[spans.length - 1];
      if (back && back.to === p.from) back.to = p.to;
      else spans.push({ from: p.from, to: p.to });
      if (p.ups) (spans[spans.length - 1].ups ??= []).push(p);
    }
    let covered = -1;
    for (const span of spans) {
      let pts = [];
      let ups = [];
      for (let i = span.from; i <= span.to; i++) {
        const loop = f.pieces.find((p) => p.ups && i >= p.from && i <= p.to);
        const [a, c] = [world[Math.max(span.from, i - 1)], world[Math.min(span.to, i + 1)]];
        const t = unit(sub(c, a));
        const u = loop ? loop.ups[i - loop.from] : null;
        const up = u ? add(add(f.dir.map((v) => v * u[0]), UP, u[1]), f.across, u[2] ?? 0) : UP;
        ups.push(unit(add(up, t, -(up[0] * t[0] + up[1] * t[1] + up[2] * t[2]))));
        pts.push(world[i]);
      }
      // Les rails s'arrêtent juste avant les rouleaux de la bande, à chaque bout.
      const trim = (list, d) => {
        let k = 0;
        for (let run = 0; k < list.length - 2 && run < d; k++) run += len(sub(list[k + 1], list[k]));
        return k;
      };
      const head = f.pieces.some((p) => p.look === 'belt' && p.to === span.from) ? trim(pts, 0.034) : 0;
      const tail = span.to === world.length - 1 ? trim([...pts].reverse(), 0.034) : 0;
      pts = pts.slice(head, pts.length - tail);
      ups = ups.slice(head, ups.length - tail);
      const [A, B] = railPair(pts, b, o.rail, ups);
      painted.push(sweepGeometry(A, o.rail, 8), sweepGeometry(B, o.rail, 8));
      const spine = pts.map((p, i) => add(p, ups[i], -(b + o.beam)));
      painted.push(sweepGeometry(spine, o.beamR, 8));
      let run = 0.08;
      for (let i = 1; i < pts.length - 1; i++) {
        run += len(sub(pts[i], pts[i - 1]));
        if (run < 0.1) continue;
        run = 0;
        for (const side of [A, B]) painted.push(sweepGeometry([spine[i], side[i]], 0.0045, 6));
      }
      // Poteaux : sous la poutre, tous les 50 cm, jamais dans un looping (il tient à ses deux pieds).
      let since = 0.4;
      for (let i = 1; i < pts.length; i++) {
        since += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]);
        const k = span.from + head + i;
        // Une tresse se pose là où sa voie passe au plus bas, rails dessous.
        if (f.pieces.some((p) => p.braid && k > p.from && k < p.to) && ups[i][1] < 0.96) continue;
        if (f.pieces.some((p) => p.masted && k > p.from && k <= p.to)) continue; // lacets : portés par leurs montants
        const inLoop = f.pieces.some((p) => p.ups && !p.braid && k > p.from + 1 && k < p.to - 1);
        const end = i === pts.length - 1 && !inLoop;
        if (inLoop || (since < 0.5 && !end)) continue;
        const foot = add(spine[i], UP, -o.beamR * 0.6);
        // Un looping voisin repasse au-dessus de ses pieds : le poteau reste sous la voie basse.
        if (f.pieces.some((p) => p.ups && !p.braid && Math.abs(f.points[k][0] - f.points[(p.from + p.to) >> 1][0]) < 0.12) && foot[1] > 0.2) continue;
        if (covered >= 0 && Math.abs(f.points[k][0] - covered) < 0.14) continue;
        post(foot);
        covered = f.points[k][0];
        since = 0;
      }
    }
    // Escalier : sous chaque rebond, un culbuteur (voir Rockers) sur sa chape et son poteau.
    for (const p of f.pads) {
      const at = [f.world[0][0] + f.dir[0] * (p[0] - ROCKER.arm), p[1] - ROCKER.drop, f.world[0][2] + f.dir[2] * (p[0] - ROCKER.arm)];
      for (const s of [-1, 1]) kit.add(M.iron, rbox(0.005, 0.04, 0.02, 0.001).translate(s * 0.0125, -0.008, 0), frame(at));
      kit.add(M.iron, rbox(0.03, 0.008, 0.02, 0.001).translate(0, -0.03, 0), frame(at));
      kit.add(M.brass, toX(cylinder(0.0055, 0.036, 0.001, 12)), frame(at));
      post([at[0], at[1] - 0.032, at[2]], 0.008);
    }
    // Lacets : les épingles de verre, et un montant de chaque côté, avec une patte sous chaque rail.
    for (const p of f.pieces) if (p.look === 'glass') kit.add(M.glass, sweepGeometry(world.slice(p.from, p.to + 1), HAIRPIN, 12));
    for (const m of f.masts) {
      const at = (w, y) => add(add([world[0][0], y, world[0][2]], f.dir, m.q), f.across, w);
      const out = m.side * MAST;
      const top = Math.max(...m.ties) - b - o.beam;
      post(at(out, top + 0.012), 0.0065);
      for (const y of m.ties) kit.add(M.iron, rod(at(out, y - b - o.beam), at(m.side * 0.004, y - b - o.beam), 0.0055, 8));
    }
    // Saut, puits : des anneaux de laiton, sur leur pied.
    for (const h of f.hoops) {
      const at = [f.world[0][0] + f.dir[0] * h.at[0], h.at[1], f.world[0][2] + f.dir[2] * h.at[0]];
      const R = Math.min(0.071, b + 0.026);
      kit.add(M.brass, new THREE.TorusGeometry(R, 0.0055, 8, 32), frame(at, h.tilt));
      post(add(add(at, f.dir, R * Math.sin(h.tilt)), UP, -R * Math.cos(h.tilt) - 0.004), 0.006);
    }
  }
  // (mergeGeometries veut les mêmes attributs partout.)
  const plain = painted.map((g) => {
    const q = g.index ? g.toNonIndexed() : g;
    for (const name of Object.keys(q.attributes)) if (name !== 'position' && name !== 'normal') q.deleteAttribute(name);
    return q;
  });
  return { geometry: mergeGeometries(plain), track: mostPlayed(line) };
}

/** Toutes les voies en un seul maillage, peint par sommet : la couleur de la piste, qui suit le thème. */
export function paintSkyways(list, trackColors) {
  if (!list.length) return null;
  const g = mergeGeometries(list.map((x) => x.geometry));
  const color = new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3);
  g.setAttribute('color', color);
  themed(() => {
    let i = 0;
    for (const { geometry, track } of list) {
      const c = trackColors[track] ?? WHITE;
      for (let k = 0; k < geometry.attributes.position.count; k++) color.setXYZ(i++, c.r * 0.8, c.g * 0.8, c.b * 0.8);
    }
    color.needsUpdate = true;
  });
  // Rang de la piste : la voie suit sa voix (core/voices.js).
  const voice = new Float32Array(color.count);
  let at = 0;
  for (const { geometry, track } of list) voice.fill(track, at, (at += geometry.attributes.position.count));
  g.setAttribute('voice', new THREE.BufferAttribute(voice, 1));
  const paint = nodes.voiced(mat.enamel(0xffffff).clone());
  const mesh = new THREE.Mesh(g, paint);
  mesh.name = 'voie aérienne';
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** Piste la plus présente parmi les billes d'une ligne. */
function mostPlayed(line) {
  const n = new Map();
  for (const q of line.balls) n.set(q.track, (n.get(q.track) ?? 0) + 1);
  return [...n].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 0;
}

/** Culbuteur : du plot à l'axe (m), de l'axe au contrepoids, profondeur de l'axe sous le plot. */
const ROCKER = { arm: 0.07, back: 0.085, drop: 0.052, hit: 0.34 };

/**
 * Culbuteurs des escaliers : un plot au bout d'un petit fléau à contrepoids. La bille le frappe à
 * plat, il bascule sous elle et revient en se balançant.
 */
export class Rockers {
  constructor(group, lines, trackColors, M) {
    this.lines = new Map();
    let n = 0;
    for (const line of lines)
      for (const f of line.figures ?? []) {
        if (!f.pads.length) continue;
        if (!this.lines.has(line)) this.lines.set(line, []);
        const x = new THREE.Vector3(f.dir[2], 0, -f.dir[0]);
        for (const p of f.pads) {
          const d = p[0] - ROCKER.arm;
          const rest = new THREE.Matrix4().makeBasis(x, new THREE.Vector3(0, 1, 0), new THREE.Vector3(...f.dir)).setPosition(f.world[0][0] + f.dir[0] * d, p[1] - ROCKER.drop, f.world[0][2] + f.dir[2] * d);
          this.lines.get(line).push({ f, q: p[0], y: p[1], rest, since: Infinity, i: n++, track: mostPlayed(line) });
        }
      }
    this.parts = [];
    if (!n) return;
    const { arm, back, drop } = ROCKER;
    const pad = turn([[0, 0], [0.047, 0], [0.05, -0.004], [0.05, -0.012], [0.03, -0.02], [0, -0.02]], { segments: 28 }).translate(0, drop, arm);
    const beam = mergeGeometries([rbox(0.016, 0.012, arm + back, 0.002).translate(0, 0, (arm - back) / 2), rbox(0.014, drop - 0.014, 0.014, 0.002).translate(0, (drop - 0.014) / 2, arm)].map((g) => (g.index ? g.toNonIndexed() : g)));
    const weight = new THREE.SphereGeometry(0.024, 20, 14).translate(0, 0, -back);
    for (const [g, m] of [[pad, mat.enamel(0xffffff).clone()], [beam, M.iron], [weight, M.brass]]) {
      const mesh = new THREE.InstancedMesh(g, m, n);
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.name = 'culbuteurs';
      group.add(mesh);
      this.parts.push(mesh);
    }
    this.trackColors = trackColors;
    this.c = new THREE.Color();
    this.m = new THREE.Matrix4();
  }

  begin() {
    for (const list of this.lines.values()) for (const r of list) r.since = Infinity;
  }

  /** Bille en p : elle a frappé chaque plot qu'elle a dépassé il y a (distance / vitesse au sol). */
  add(line, p) {
    for (const r of this.lines.get(line) ?? []) {
      const o = r.f.world[0];
      const d = (p[0] - o[0]) * r.f.dir[0] + (p[2] - o[2]) * r.f.dir[2] - r.q;
      if (d < 0 || d > 1.3 || Math.abs((p[0] - o[0]) * r.f.across[0] + (p[2] - o[2]) * r.f.across[2]) > 0.06) continue;
      r.since = Math.min(r.since, d / SKYWAY.crestSpeed);
    }
  }

  end() {
    if (!this.parts.length) return;
    for (const list of this.lines.values())
      for (const r of list) {
        const a = r.since < 1 ? ROCKER.hit * Math.exp(-6 * r.since) * Math.sin(24 * r.since) : 0;
        this.m.makeRotationX(a).premultiply(r.rest);
        for (const mesh of this.parts) mesh.setMatrixAt(r.i, this.m);
        // Plot : la couleur de sa piste quand elle joue, et sous la bille qui le frappe.
        this.parts[0].setColorAt(r.i, voicedColor(this.c, this.trackColors[r.track] ?? WHITE, Math.max(voiceOf(r.track), Math.exp(-3 * r.since))));
      }
    for (const mesh of this.parts) mesh.instanceMatrix.needsUpdate = true;
    this.parts[0].instanceColor.needsUpdate = true;
  }
}

/** Taquets des côtes : une palette derrière chaque bille qui grimpe. */
export class Pushers {
  constructor(group, lines, material) {
    const most = lines.reduce((a, l) => a + (l.figures?.length ?? 0) * 24, 0);
    this.mesh = null;
    if (!most) return;
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.062, 0.034, 0.008).translate(0, 0.017, 0), material, most);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.name = 'taquets';
    this.mesh.count = 0;
    group.add(this.mesh);
    this.m = new THREE.Matrix4();
    this.t = new THREE.Vector3();
    this.x = new THREE.Vector3();
    this.y = new THREE.Vector3();
    this.p = new THREE.Vector3();
  }

  begin() {
    if (this.mesh) this.mesh.count = 0;
  }

  /** Bille de la ligne en p (centre), à la vitesse v : elle grimpe si elle monte sur la bande d'une côte. */
  add(line, p, v) {
    if (!this.mesh || v[1] < 0.6 || !line.figures?.length || this.mesh.count >= this.mesh.instanceMatrix.count) return;
    const b = line.ballRadius;
    const climbing = line.figures.some((f) => {
      const q = (p[0] - f.world[0][0]) * f.dir[0] + (p[2] - f.world[0][2]) * f.dir[2];
      const w = (p[0] - f.world[0][0]) * f.across[0] + (p[2] - f.world[0][2]) * f.across[2];
      return Math.abs(w) < 0.03 && q > f.climb[0] && q < f.climb[1];
    });
    if (!climbing) return;
    this.t.set(...v).normalize();
    this.x.set(this.t.z, 0, -this.t.x).normalize();
    this.y.crossVectors(this.t, this.x);
    this.p.set(...p).addScaledVector(this.y, -b + 0.001).addScaledVector(this.t, -b - 0.006);
    this.m.makeBasis(this.x, this.y, this.t).setPosition(this.p);
    this.mesh.setMatrixAt(this.mesh.count++, this.m);
  }

  end() {
    if (this.mesh) this.mesh.instanceMatrix.needsUpdate = true;
  }
}
