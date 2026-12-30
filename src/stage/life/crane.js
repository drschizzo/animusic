// Grues en origami, pendues à leur fil comme tout ce qui vole dans ce théâtre. De vrais plis : chaque facette est plane, le papier
// garde l'imprimé de sa feuille, l'arête est usée et blanchie. Un marionnettiste invisible tient les fils : à l'accent, il les hisse et elles battent des ailes.

import * as THREE from 'three';
import { attribute, cos, float, floor, fract, fwidth, length, max, min, mix, sin, smoothstep, step, uv, vec2, vec3 } from 'three/tsl';
import { clamp, smoothstep as ease } from '../../core/util.js';
import { lay, pulp } from '../../render/reliefs.js';
import { nodes } from '../../render/gpu.js';
import { cavity, wear } from '../../render/skins.js';
import { dice } from '../places/kit.js';
import { Herd } from './herd.js';

const TAU = Math.PI * 2;
const COUNT = 26;
const SIZE = 0.36; // (m) du milieu du corps au bout de l'aile
// Fond, encre.
const PAPERS = [[0xf4efe0, 0x2b5fa8], [0xf0ad1e, 0xfff3d0], [0x148a9a, 0xe9f2e4], [0x1f3a80, 0xe9c46a], [0xf4efe0, 0xcf3a26], [0xe4567c, 0xfff0e6], [0x6240a4, 0xf0d27a]];

/**
 * La grue : corps en losange creux, cou et queue pliés en deux, bec, deux ailes en trois panneaux.
 * rig : [aile (0..1, part de la flexion), côté, pièce (0 corps, 1 aile, 2 cou, 3 queue), tirage du pan] ; `edge` tient dans uv.
 */
export function craneGeometry() {
  const [pos, uv_, rig, edge] = [[], [], [], []];
  let pane = 0;
  const seed = dice(5);
  // Un pan de papier : ses sommets, sa place sur la feuille d'origine (motif), et l'éloignement de chaque sommet au bord opposé (plis).
  const facet = (a, b, c, part, side, bend = [0, 0, 0], flat = -1) => {
    const [A, B, C] = [a, b, c].map((p) => new THREE.Vector3(...p));
    const n = new THREE.Vector3().crossVectors(B.clone().sub(A), C.clone().sub(A));
    const area = n.length();
    n.normalize();
    const u = B.clone().sub(A).normalize();
    const v = new THREE.Vector3().crossVectors(n, u);
    const o = [seed.next(), seed.next()];
    const id = pane++;
    [[A, B, C], [B, C, A], [C, A, B]].forEach(([P, Q, R], k) => {
      pos.push(P.x, P.y, P.z);
      const d = P.clone().sub(A);
      uv_.push(o[0] + d.dot(u), o[1] + d.dot(v));
      rig.push(bend[k], side, part, (id * 0.618) % 1);
      // (Hauteur issue de ce sommet ; `flat` : le côté d'en face n'est pas un pli, juste la diagonale d'un panneau.)
      const h = area / Math.max(1e-5, Q.distanceTo(R));
      edge.push(...[0, 1, 2].map((i) => (i === flat ? 9 : i === k ? h : 0)));
    });
  };
  const quad = (a, b, c, d, part, side, bend = [0, 0, 0, 0]) => {
    facet(a, b, c, part, side, [bend[0], bend[1], bend[2]], 1);
    facet(a, c, d, part, side, [bend[0], bend[2], bend[3]], 2);
  };
  const [nose, rear] = [[0, -0.02, 0.27], [0, -0.02, -0.27]];
  const keel = [0, -0.17, 0];
  for (const s of [-1, 1]) {
    // Le corps : deux flancs qui se rejoignent à la quille, et la bosse du dos, ouverte entre les ailes.
    const flank = [s * 0.105, 0.02, 0];
    const crest = [0, 0.1, 0];
    facet(nose, keel, flank, 0, s);
    facet(keel, rear, flank, 0, s);
    facet(nose, flank, crest, 0, s);
    facet(flank, rear, crest, 0, s);
    // L'aile : une longue pointe, un pli au milieu et un au bout ; elle a une épaisseur de deux feuilles à l'emplanture.
    const [r0, r1] = [[s * 0.02, 0.05, 0.215], [s * 0.02, 0.05, -0.215]];
    const [m0, m1, mm] = [[s * 0.46, 0.075, 0.125], [s * 0.46, 0.075, -0.125], [s * 0.46, 0.088, 0]];
    const [t0, t1, tm] = [[s * 0.76, 0.06, 0.062], [s * 0.76, 0.06, -0.062], [s * 0.76, 0.068, 0]];
    const rm = [s * 0.02, 0.078, 0];
    const tip = [s * 1, 0.03, 0];
    quad(r0, m0, mm, rm, 1, s, [0, 0.46, 0.46, 0]);
    quad(rm, mm, m1, r1, 1, s, [0, 0.46, 0.46, 0]);
    quad(m0, t0, tm, mm, 1, s, [0.46, 0.76, 0.76, 0.46]);
    quad(mm, tm, t1, m1, 1, s, [0.46, 0.76, 0.76, 0.46]);
    facet(t0, tip, tm, 1, s, [0.76, 1, 0.76]);
    facet(tm, tip, t1, 1, s, [0.76, 1, 0.76]);
    // Le cou, la tête repliée, le bec ; la queue, plus droite.
    const [n0, n1, n2] = [[0, -0.05, 0.2], [0, 0.02, 0.13], [s * 0.032, 0.0, 0.19]];
    const [h0, h1, h2] = [[0, 0.37, 0.52], [0, 0.4, 0.475], [s * 0.012, 0.375, 0.5]];
    quad(n0, h0, h2, n2, 2, s, [0, 1, 1, 0]);
    quad(n2, h2, h1, n1, 2, s, [0, 1, 1, 0]);
    const beak = [0, 0.285, 0.66];
    facet(h0, beak, h2, 2, s, [1, 1, 1]);
    facet(h2, beak, h1, 2, s, [1, 1, 1]);
    const [q0, q1, q2] = [[0, -0.05, -0.2], [0, 0.03, -0.13], [s * 0.03, 0.0, -0.19]];
    const end = [0, 0.4, -0.62];
    facet(q0, end, q2, 3, s, [0, 1, 0]);
    facet(q2, end, q1, 3, s, [0, 1, 0]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv_, 2));
  g.setAttribute('rig', new THREE.Float32BufferAttribute(rig, 4));
  g.setAttribute('fold', new THREE.Float32BufferAttribute(edge, 3));
  g.computeVertexNormals();
  // (Chaque pan regarde dehors, pour que l'envers du papier soit bien dedans.)
  const [P, N] = [g.attributes.position, g.attributes.normal];
  for (let i = 0; i < P.count; i += 3) {
    const part = rig[i * 4 + 2];
    const s = rig[i * 4 + 1];
    const out = part === 1 ? N.getY(i) : part === 0 ? N.getX(i) * s : N.getX(i) * s;
    if (out < 0) for (const a of Object.values(g.attributes)) {
      const w = a.itemSize;
      for (let k = 0; k < w; k++) [a.array[(i + 1) * w + k], a.array[(i + 2) * w + k]] = [a.array[(i + 2) * w + k], a.array[(i + 1) * w + k]];
    }
  }
  g.computeVertexNormals();
  return g;
}

/** a : battement (rad), retard du bout, cou, queue ; b : teinte 0..1, motif, tirage, — */
function beat(p, n, a, b) {
  const rig = attribute('rig', 'vec4');
  const wing = step(0.5, rig.z).mul(step(rig.z, 1.5));
  // L'aile plie sur ses deux charnières : à l'emplanture, puis au milieu, en retard.
  const turn = (v, m, hinge, angle) => {
    const w = angle.mul(rig.y);
    const [s, c] = [sin(w), cos(w)];
    const x = v.x.sub(rig.y.mul(hinge[0]));
    const y = v.y.sub(hinge[1]);
    return [vec3(rig.y.mul(hinge[0]).add(x.mul(c)).sub(y.mul(s)), y.mul(c).add(x.mul(s)).add(hinge[1]), v.z), vec3(m.x.mul(c).sub(m.y.mul(s)), m.y.mul(c).add(m.x.mul(s)), m.z)];
  };
  const outer = wing.mul(step(0.47, rig.x));
  const outerN = wing.mul(step(0.4, rig.x)); // (la normale est celle du pan)
  const [p1, n1] = turn(p, n, [0.46, 0.082], a.y);
  let q = mix(p, p1, outer);
  let m = mix(n, n1, outerN.mul(step(0.3, rig.x)));
  const [p2, n2] = turn(q, m, [0.02, 0.06], a.x);
  q = mix(q, p2, wing);
  m = mix(m, n2, wing);
  // Le cou et la queue basculent un peu à leur attache.
  const neck = step(1.5, rig.z).mul(step(rig.z, 2.5)).mul(a.z).add(step(2.5, rig.z).mul(a.w).negate());
  const z = q.z.sub(rig.z.sub(2.5).sign().negate().mul(0.17));
  const [s, c] = [sin(neck), cos(neck)];
  const long = step(1.5, rig.z);
  const y0 = q.y.add(0.02);
  q = mix(q, vec3(q.x, y0.mul(c).add(z.mul(s)).sub(0.02), z.mul(c).sub(y0.mul(s)).add(q.z.sub(z))), long);
  return { p: q, n: m };
}

/** Papiers imprimés : asanoha, vagues, pois, uni. `q` en mètres. */
const motif = (q, pick) => {
  const w = q.div(0.062).toVar();
  // Vagues : cercles concentriques qui se recouvrent, rang après rang.
  const row = floor(w.y.mul(2)).toVar();
  const rings = (k) => {
    const y = w.y.mul(2).sub(row).add(k);
    const x = fract(w.x.add(row.sub(k).mul(0.5))).sub(0.5);
    return length(vec2(x, y.mul(0.5))).toVar();
  };
  const [r0, r1] = [rings(0), rings(1)];
  const r = mix(r1, r0, step(r0, 0.5));
  const px = fwidth(w.x).mul(2).toVar();
  const arc = smoothstep(px.add(0.08), 0.05, fract(r.mul(6)).sub(0.5).abs().sub(0.2).abs());
  // Asanoha : six branches dans une trame de triangles.
  const h = w.mul(0.75).toVar();
  const lines = [[1, 0], [0.5, 0.866], [-0.5, 0.866], [0, 1], [0.866, 0.5], [-0.866, 0.5]].map(([x, y], i) => fract(h.dot(vec2(x, y)).mul(i < 3 ? 1.1547 : 2)).sub(0.5).abs());
  const star = smoothstep(px.mul(1.2).add(0.06), 0.03, lines.reduce((a, b) => min(a, b)));
  const dot = smoothstep(0.25, 0.2, length(fract(w.add(vec2(floor(w.y).mul(0.5), 0))).sub(0.5)));
  const seen = smoothstep(0.7, 0.2, px);
  return mix(mix(arc, star, step(0.33, pick)), dot.mul(step(pick, 0.9)), step(0.66, pick)).mul(seen);
};

function paperSkin(herd) {
  const m = nodes.standard({ color: 0xffffff, roughness: 0.93, metalness: 0, side: THREE.DoubleSide });
  return wear(m, `life:crane|${herd.id}`, () => {
    const rig = attribute('rig', 'vec4').toVarying('vCraneRig');
    const fold = attribute('fold', 'vec3').toVarying('vCraneFold');
    const one = herd.trait(3);
    const q = uv().mul(SIZE).toVar();
    const [gx, gy] = [q.dFdx(), q.dFdy()];
    const a = lay(pulp(), q, gx, gy, { scale: 0.55 });
    const b = lay(pulp(), q, gx, gy, { scale: 1.4, turn: true, shift: 0.31 });
    const pick = (k) => PAPERS.reduce((sum, pair, i) => {
      const c = new THREE.Color(pair[k]);
      return sum.add(vec3(c.r, c.g, c.b).mul(step(float(i), one.x).mul(step(one.x, float(i + 0.99)))));
    }, vec3(0));
    const [ground, print] = [pick(0), pick(1)];
    const pale = vec3(0.9, 0.86, 0.76);
    const ink = motif(q, one.y).toVar();
    const face = mix(ground, print, ink.mul(0.85));
    // Le pli : la fibre cassée blanchit, un creux d'ombre la borde.
    const d = min(fold.x, min(fold.y, fold.z)).mul(SIZE).toVar();
    const px = fwidth(d).toVar();
    const crease = smoothstep(max(px.mul(0.9), 0.0013), 0, d.sub(a.a.mul(0.0006))).toVar();
    const near = smoothstep(0.02, 0, d);
    const dye = a.a.mul(0.24).add(b.a.mul(0.26)).add(0.74).mul(rig.w.sub(0.5).mul(0.07).add(1));
    const color = mix(face.mul(dye).mul(near.mul(-0.12).add(1)), pale, crease.mul(0.5).add(a.b.mul(0.14))).mul(a.c.mul(-0.25).add(1)).mul(cavity(a.ao, 0.5)).toVar();
    return {
      color,
      rough: float(0.93),
      // (Mince, le papier laisse passer le jour : l'aile à contre-jour n'est jamais noire.)
      // (Une feuille n'est jamais tout à fait plane : elle ondule un peu entre ses plis.)
      normal: nodes.bumped(a.dh.add(b.dh.mul(0.5)).add(vec2(b.a.dFdx(), b.a.dFdy()).mul(0.004))),
      ao: a.ao,
      glow: color.mul(0.2),
    };
  });
}

/** Le fil : un cylindre mince, tendu du dos de la grue jusqu'au cintre. a : haut du fil (dx, dy, dz), en tailles. */
export const thread = (p, n, a) => ({ p: vec3(p.x, 0, p.z).add(a.xyz.mul(p.y)), n });

const way = new THREE.Vector3();
const up = new THREE.Vector3();

export class Cranes {
  constructor() {
    this.herd = new Herd(COUNT, beat);
    this.herd.part(craneGeometry(), paperSkin(this.herd), { name: 'grues' });
    this.lines = new Herd(COUNT, thread);
    const cotton = nodes.standard({ color: 0xe9dfc8, roughness: 1, metalness: 0 });
    this.lines.part(new THREE.CylinderGeometry(0.0016, 0.0016, 1, 6, 1).translate(0, 0.5, 0), cotton, { name: 'fils des grues' });
    this.herds = [this.herd, this.lines];
  }

  settle({ air, film, half, crest, front, stageR, plan, ensemble, cast }) {
    const d = dice(61);
    this.plan = plan;
    this.all = [];
    const near = (c, k) => this.all.some((q) => Math.hypot(q.c[0] - c[0], (q.c[2] - c[2]) * 2) < k || (Math.abs(q.c[0] - c[0]) < 1.6 && Math.abs(q.c[1] - c[1]) < 0.7));
    const born = (c, lift, top) => this.all.push({ c, lift, top, hue: d.range(0, PAPERS.length - 0.02), size: SIZE * d.range(0.82, 1.12), r: Array.from({ length: 8 }, () => d.next()), lag: d.range(0, 0.22) });
    // Les unes pendent sous les consoles de la machine, au-dessus de ce qui joue ; leur fil est noué au longeron.
    const beams = (ensemble.tower?.bays ?? []).filter((b) => !b.deck.kit && b.y > 2.4);
    for (let tries = 0; beams.length && tries < 1600 && this.all.length < 15; tries++) {
      const b = beams[tries % beams.length];
      const c = [d.range(b.deck.x0 + 0.3, b.deck.x1 - 0.3), b.y - d.range(0.62, 1.25), b.deck.z1 - 0.02];
      if (near(c, 1.1)) continue;
      const lift = b.y - 0.42 - c[1];
      if ([0, 0.33, 0.66, 1].every((k) => air.clear(c[0], c[1] + lift * k, c[2], 0.29))) born(c, lift, b.y + 0.015);
    }
    // Les autres viennent du cintre.
    for (let tries = 0; tries < 4000 && this.all.length < COUNT; tries++) {
      const far = film ? null : [d.range(0, TAU), stageR * Math.sqrt(d.range(0.05, 1))];
      const c = film
        ? [d.range(-0.95, 0.95) * half, d.range(2.2, crest * 0.86), front + d.range(0.45, 1.1 + tries / 2500)]
        : [Math.sin(far[0]) * far[1], d.range(2.6, 5), Math.cos(far[0]) * far[1]];
      if (near(c, tries < 2000 ? 1.3 : 0.9)) continue;
      const lift = d.range(0.7, 1.5);
      // Son fil monte droit : rien au-dessus d'elle, jusqu'au cintre ; et la place de se balancer.
      let open = true;
      for (let y = c[1] - 0.35; open && y < crest + 3; y += 0.18) open = air.clear(c[0], y, c[2], y < c[1] + lift + 0.4 ? 0.32 : 0.1);
      if (open) born(c, lift, crest + 14);
    }
    // Celles du cintre descendent une à une à mesure que l'orchestre se remplit ; celles qui pendent près d'un instrument
    // se dressent juste avant qu'il entre.
    const hung = this.all.filter((one) => one.top > crest + 10);
    hung.forEach((one, i) => (one.come = cast.arrival((this.all.length - hung.length + i + 1) / this.all.length)));
    const { bays = [] } = ensemble.tower ?? {};
    const spots = ensemble.instruments.map((inst, k) => {
      const b = bays.find((q) => q.instrument === k);
      return b ? [(b.x0 + b.x1) / 2, b.y + b.height / 2, b.deck.z1, (b.x1 - b.x0) / 2] : [inst.footprint.center[0], inst.riser + 1.2, inst.footprint.center[1], inst.footprint.halfW];
    });
    for (const one of this.all) {
      const beside = (k) => Math.hypot(Math.max(0, Math.abs(one.c[0] - spots[k][0]) - spots[k][3]), one.c[1] - spots[k][1], film ? 0 : one.c[2] - spots[k][2]) < (film ? 1.9 : 4);
      one.calls = [...plan.frights, ...cast.entrances.filter((e) => beside(e.k) && plan.frights.every((f) => Math.abs(f.time - e.time) > 5)).map((e) => ({ time: e.time - 0.8, force: 0.42 }))];
    }
    for (let i = this.all.length; i < COUNT; i++) for (const h of this.herds) h.now[i * 4].set(0, -50, 0, 0);
  }

  update(t, clock, dt, heard) {
    // Le dragon passe : elles tournent sur leur fil pour le suivre, et battent des ailes quand il est tout près.
    const past = (this._past ??= [0, 0, 0]);
    const here = heard.omen?.where(t, past) ?? 0;
    this.all.forEach((one, i) => {
      const { c, r, lift, lag, size } = one;
      // Hissée d'un coup, elle rebondit au bout de son fil, puis on la laisse redescendre.
      let [up_, swing, flap] = [0, 0, 0];
      for (const { time, force } of one.calls) {
        const s = t - time - lag;
        if (s <= 0 || s > 14) continue;
        const rise = 1 - Math.exp(-s / 0.22) * Math.cos(s * 6.5);
        up_ = Math.max(up_, force * rise * (1 - ease(clamp((s - 1.6 - r[0]) / 5, 0, 1))));
        swing += force * Math.sin(s * 3.1) * Math.exp(-s / 2.4) * (r[1] < 0.5 ? -1 : 1);
        flap = Math.max(flap, force * Math.exp(-s / 2.2));
      }
      const hush = heard.hush ?? 0;
      const beatNow = (heard.stir?.beat ?? 0) * (1 - hush);
      // Descente du cintre : vite d'abord, puis le fil la retient.
      const since = one.come === undefined ? Infinity : t - one.come;
      const aloft = since > 9 ? 0 : 13 * (1 - ease(clamp(since / 9, 0, 1))) ** 1.6;
      // Au repos : la pendule et la torsion du fil ; à chaque temps appuyé, le marionnettiste donne un petit coup.
      const a = 0.05 * Math.sin(clock * 0.9 + r[2] * TAU) + 0.11 * swing;
      const b = 0.03 * Math.sin(clock * 0.7 + r[3] * TAU);
      const x = c[0] + a;
      const y = c[1] + aloft + lift * up_ + 0.045 * beatNow + 0.03 * Math.sin(clock * 0.53 + r[4] * TAU);
      const z = c[2] + b;
      const own = (r[5] < 0.5 ? -1 : 1) * (Math.PI / 2 - 0.55 * r[6]) + 0.5 * Math.sin(clock * 0.27 + r[7] * TAU) + 0.6 * swing;
      const close = here * (1 - ease(clamp((Math.hypot(past[0] - x, past[1] - y, past[2] - z) - 2) / 4, 0, 1)));
      flap = Math.max(flap, 0.7 * close);
      const off = Math.atan2(past[0] - x, past[2] - z) - own;
      const yaw = own + 0.85 * here * Math.atan2(Math.sin(off), Math.cos(off));
      const pitch = 0.1 + 0.3 * up_ * Math.exp(-flap);
      way.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
      this.herd.place(i, x, y, z, size, way, -a * 0.8, up.set(0, 1, 0));
      one.phase = ((one.phase ?? r[0] * TAU) + dt * (2.2 + 11 * flap + 5 * beatNow)) % (TAU * 100);
      const stroke = 0.16 + (0.13 + 0.62 * flap + 0.3 * beatNow) * Math.sin(one.phase);
      this.herd.a(i).set(stroke, 0.1 + (0.1 + 0.42 * flap + 0.16 * beatNow) * Math.sin(one.phase - 0.9), 0.05 * Math.sin(one.phase + 1) - 0.12 * flap, 0.06 * Math.sin(one.phase * 0.5));
      this.herd.b(i).set(one.hue, r[4], r[2], 0);
      // Le fil part de la bosse du dos.
      const y0 = y + size * 0.095;
      this.lines.now[i * 4].set(x, y0, z, 1);
      this.lines.a(i).set(c[0] - x, one.top - y0, c[2] - z, 0);
    });
  }
}
