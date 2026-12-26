// Nuit néon : un carrefour après la pluie. Bitume mouillé où tout se double, immeubles percés de
// fenêtres, enseignes en tubes, câbles tendus d'une façade à l'autre, et la brume rose de la ville.

import * as THREE from 'three';
import { dot, float, floor, fract, fwidth, length, max, mix, normalWorldGeometry, positionGeometry, positionWorld, pow, sin, smoothstep, step, texture, vec2, vec3, vertexColor } from 'three/tsl';
import { mat } from '../../render/materials.js';
import { concrete } from '../../render/bakery.js';
import { asphalt as asphaltMap, onGround, onSides, rain } from '../../render/reliefs.js';
import { cavity, wear } from '../../render/skins.js';
import { nodes } from '../../render/gpu.js';
import { softBox } from '../../views/machineKit.js';
import { Place, dice, fuse, noise, paint, shower, time, tube } from './kit.js';

const { recipe, bumped, embossed } = nodes;
const PINK = 0xff2f8e;
const CYAN = 0x22d8ff;
const VIOLET = 0x8a4cff;
const AMBER = 0xff9a2e;
const GREEN = 0x3dff9a;

/** Bitume : granulats, fissures ; les flaques prennent les creux, et la pluie y fait des ronds. */
function asphalt() {
  return wear(nodes.physical({ color: 0xffffff, roughness: 0.7, metalness: 0, envMapIntensity: 1 }), 'place:asphalt', () => {
    const p = positionWorld.xz;
    const a = onGround(asphaltMap(), { scale: 0.62 });
    const mid = texture(concrete(), p.div(2.7)).toVar();
    const broad = texture(concrete(), p.div(11.3).add(0.21)).toVar();
    // L'eau monte : elle noie le liant d'abord, les cailloux affleurent encore au bord des flaques.
    const level = broad.a.mul(0.65).add(mid.a.mul(0.35)).sub(a.h.sub(0.4).mul(0.12)).toVar();
    const wet = smoothstep(0.47, 0.5, level).toVar();
    const damp = smoothstep(0.34, 0.47, level).toVar();
    // Ronds de pluie : une goutte par case et par seconde, chacune à son heure.
    const drops = (size, k) => {
      const q = p.div(size);
      const cell = floor(q);
      const h = (n) => fract(sin(dot(cell, vec2(127.1, 311.7)).add(n + k)).mul(43758.5453));
      const age = fract(time.mul(0.9).add(h(1)));
      const c = vec2(h(2), h(3)).mul(0.5).add(0.25);
      const x = length(fract(q).sub(c)).mul(size);
      const front = age.mul(size * 0.42);
      return sin(x.sub(front).mul(90)).mul(smoothstep(0.05, 0, x.sub(front).abs())).mul(age.oneMinus());
    };
    const seen = smoothstep(0.03, 0.006, max(fwidth(p.x), fwidth(p.y)));
    const rings = drops(0.55, 0).add(drops(0.83, 5)).mul(wet).mul(seen);
    // Passage piéton : une peinture épaisse, usée jusqu'aux cailloux, devant la scène.
    const lane = smoothstep(0.46, 0.44, fract(p.x.div(1.5)).sub(0.5).abs().mul(2)).mul(step(9, p.y)).mul(step(p.y, 12.4)).mul(smoothstep(0.42, 0.5, mid.r.add(a.h.sub(0.5).mul(-0.35)))).mul(0.8);
    const stone = mix(vec3(0.007, 0.007, 0.009), mix(vec3(0.022, 0.023, 0.027), vec3(0.075, 0.07, 0.068), a.a), a.b.oneMinus());
    const dry = mix(stone, vec3(0.2, 0.195, 0.2).mul(mid.g), lane).mul(a.c.mul(-0.7).add(1));
    return {
      color: mix(dry, dry.mul(0.42), damp).mul(cavity(a.ao, 0.5)),
      rough: mix(mix(float(0.86), float(0.3), damp).sub(a.a.mul(0.08)), float(0.03), wet).add(a.lost.mul(wet.oneMinus())).clamp(0.03, 1),
      normal: bumped(a.dh.mul(wet.mul(-0.96).add(1)).mul(damp.mul(-0.35).add(1)), embossed(rings.mul(0.0012))),
      ao: mix(a.ao, float(1), wet),
    };
  });
}

/**
 * Façades : des fenêtres case par case, éteintes ou habitées, chacune sa lampe et son store.
 * Couleur de sommet : r = part des fenêtres allumées, g = chaleur, b = tirage de l'immeuble.
 */
function facade(day) {
  const m = nodes.physical({ color: 0xffffff, roughness: 0.5, metalness: 0.1 });
  const r = recipe('place:facade', () => {
    const n = normalWorldGeometry;
    const p = vec2(dot(positionWorld, vec3(n.z, 0, n.x.negate())), positionWorld.y);
    const b = vertexColor().rgb;
    const size = vec2(1.55, 2.5);
    const q = p.div(size).add(b.b.mul(37));
    const cell = floor(q);
    const f = fract(q).sub(0.5).toVar();
    const h = (k) => fract(sin(dot(cell, vec2(127.1, 311.7)).add(k).add(b.b.mul(91))).mul(43758.5453));
    const px = max(fwidth(q.x), fwidth(q.y)).clamp(0.002, 1);
    const box = (hx, hy) => smoothstep(px, 0, f.x.abs().sub(hx)).mul(smoothstep(px, 0, f.y.abs().sub(hy)));
    const wall = smoothstep(0.5, 0.2, n.y.abs());
    const pane = box(0.36, 0.33).mul(wall).toVar();
    const lit = step(h(1), b.r).toVar();
    const store = step(f.y, mix(float(-0.33), float(0.4), h(4)).mul(step(0.45, h(5))).add(step(h(5), 0.45).mul(0.4)));
    const mullion = smoothstep(0.012, float(0.02).add(px), f.x.abs()).mul(0.75).add(0.25);
    const lamp = smoothstep(0.75, 0, length(f.sub(vec2(h(6).sub(0.5).mul(0.4), 0.2))));
    const warm = mix(vec3(0.3, 0.62, 1), vec3(1, 0.62, 0.28), step(h(2), b.g));
    const odd = mix(warm, vec3(1, 0.16, 0.55), step(0.93, h(3)));
    // Au loin, les fenêtres se fondent en une seule lueur.
    const glow = odd.mul(lamp.mul(0.9).add(0.25)).mul(store.mul(0.75).add(0.25)).mul(mullion).mul(h(7).mul(0.8).add(0.35));
    const grime = texture(concrete(), p.div(6.1)).toVar();
    const water = onSides(rain(), { scale: 2.2 });
    // Coulures noires sous les appuis ; reflets brouillés par l'eau sur les vitres.
    const streak = texture(concrete(), vec2(p.x.div(2.3), p.y.div(19))).r.toVar();
    const slab = smoothstep(0.035, 0, fract(q.y).sub(0.03).abs().sub(0.02)).mul(wall);
    return {
      color: mix(vec3(0.034, 0.036, 0.048).mul(grime.r.mul(1.2).add(0.3)).mul(smoothstep(0.35, 0.75, streak).mul(0.8).add(0.35)).add(slab.mul(0.03)), vec3(0.006, 0.008, 0.012), pane),
      rough: mix(float(0.82).sub(streak.mul(0.35)), float(0.06).add(water.c.mul(0.12)), pane),
      glow: glow.mul(pane).mul(lit).mul(water.a.mul(0.25).add(water.b.mul(-0.3)).add(0.95)),
      normal: bumped(water.dh.mul(pane), embossed(pane.mul(-0.05).add(grime.b.mul(0.01)))),
    };
  });
  m.colorNode = r.color;
  m.roughnessNode = r.rough;
  m.normalNode = r.normal;
  m.emissiveNode = r.glow.mul(day);
  return m;
}

/** Tubes de néon : couleur de sommet = gaz ; le cœur blanchit. Ils grésillent à peine. */
function gas(day, accent) {
  const m = nodes.basic({ fog: true });
  const c = vertexColor().rgb;
  const buzz = sin(time.mul(47).add(positionWorld.x)).mul(0.03).add(0.97);
  m.colorNode = c.mul(2.1).add(accent.mul(0.12)).add(0.18).mul(buzz).mul(day);
  return m;
}

/** Dessins d'enseignes : listes de tracés (x, y), environ deux mètres de haut. */
const arc = (cx, cy, r, a0, a1, n = 24) => Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos(a0 + ((a1 - a0) * i) / n), cy + r * Math.sin(a0 + ((a1 - a0) * i) / n)]);
const TAU = Math.PI * 2;
const SIGNS = {
  note: [[PINK, arc(-0.45, -0.7, 0.3, 0, TAU)], [PINK, arc(0.55, -0.5, 0.3, 0, TAU)], [CYAN, [[-0.15, -0.7], [-0.15, 0.75], [0.85, 0.95], [0.85, -0.5]]], [CYAN, [[-0.15, 0.45], [0.85, 0.65]]]],
  star: [[AMBER, [...Array.from({ length: 10 }, (_, i) => [Math.sin((i * Math.PI) / 5) * (i % 2 ? 0.42 : 1), Math.cos((i * Math.PI) / 5) * (i % 2 ? 0.42 : 1)]), [0, 1]]], [PINK, arc(0, 0, 1.2, 0, TAU, 40)]],
  wave: [0, 1, 2].map((k) => [[CYAN, VIOLET, PINK][k], Array.from({ length: 33 }, (_, i) => [-1.4 + (2.8 * i) / 32, 0.45 - k * 0.45 + 0.24 * Math.sin((i / 32) * TAU * 2 + k)])]),
  disc: [[VIOLET, arc(0, 0, 1.1, 0, TAU, 40)], [CYAN, arc(0, 0, 0.75, 0.3, 2.6)], [CYAN, arc(0, 0, 0.75, 3.44, 5.74)], [PINK, arc(0, 0, 0.35, 0, TAU)]],
  bolt: [[AMBER, [[0.35, 1.15], [-0.45, 0.05], [0.05, 0.05], [-0.3, -1.1], [0.55, 0.3], [0.05, 0.3], [0.35, 1.15]]]],
  heart: [[PINK, Array.from({ length: 41 }, (_, i) => ((t) => [0.065 * 16 * Math.sin(t) ** 3, 0.065 * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))])((i / 40) * TAU))]],
  arrow: [[GREEN, [[0, 1.1], [0, -0.9]]], [GREEN, [[-0.55, -0.3], [0, -0.95], [0.55, -0.3]]], [AMBER, arc(0, 0.1, 1.05, 2.2, 7.2, 30)]],
  keys: [[CYAN, [[-1.2, -0.7], [1.2, -0.7], [1.2, 0.7], [-1.2, 0.7], [-1.2, -0.7]]], ...[-0.8, -0.4, 0, 0.4, 0.8].map((x, i) => [i % 2 ? PINK : CYAN, [[x, i % 2 ? -0.7 : -0.1], [x, 0.7]]])],
};

export class Neon extends Place {
  constructor() {
    super('néon');
    this.floor = asphalt();
  }

  build({ film, half }) {
    const d = dice(37);
    const { span, front, tall } = this;
    const { day, accent, pulse } = this.u;
    // --- Ciel de ville : nuit violette, nuages bas éclairés d'en dessous.
    this.sky((dir) => {
      const up = dir.y.clamp(0, 1);
      const cloud = texture(concrete(), dir.xz.div(up.add(0.22)).mul(0.16).add(time.mul(0.0012))).a;
      const smog = mix(vec3(0.2, 0.035, 0.15), vec3(0.025, 0.09, 0.22), smoothstep(-0.5, 0.6, dir.x));
      return mix(smog, accent, 0.15).mul(pow(up.oneMinus(), 5).mul(0.62)).add(mix(vec3(0.008, 0.007, 0.024), vec3(0.075, 0.03, 0.1), smoothstep(0.35, 0.8, cloud).mul(up.oneMinus()))).mul(day);
    });

    // --- Immeubles : deux îlots de part et d'autre d'une avenue, la ville derrière.
    const blocks = [];
    const roofs = []; // [u, y, profondeur, largeur] des façades proches, où accrocher les enseignes
    const tower = (u, depth, w, h, deep, lit, warm) => {
      const c = new THREE.Color(lit, warm, d.next());
      const list = [new THREE.BoxGeometry(w, h, deep).translate(0, h / 2, -deep / 2)];
      if (h > 14 && d.next() < 0.6) list.push(new THREE.BoxGeometry(w * 0.6, h * 0.22, deep * 0.6).translate(w * d.range(-0.15, 0.15), h * 1.11, -deep / 2));
      const g = fuse(list);
      const color = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < color.length; i += 3) color.set([c.r, c.g, c.b], i);
      g.setAttribute('color', new THREE.BufferAttribute(color, 3));
      blocks.push(g.applyMatrix4(this.spot(u, -0.2, depth)));
    };
    const avenue = film ? 5.5 : front * 0.2;
    for (const s of [-1, 1])
      for (let a = avenue; a < span; ) {
        const w = d.range(6, 10.5);
        const h = d.range(0.95, 1.75) * (tall + 5);
        const depth = d.range(3.2, 5.5);
        tower(s * (a + w / 2), depth, w, h, 9, d.range(0.16, 0.36), d.range(0.4, 0.8));
        roofs.push([s * (a + w / 2), h, depth, w]);
        a += w + d.range(0.15, 0.8);
      }
    // L'avenue file vers le fond, bordée d'immeubles de plus en plus hauts.
    for (const s of [-1, 1]) for (let k = 0; k < 6; k++) tower(s * (avenue + 4.5 - k * 0.12), 15 + k * 9, 8, tall * d.range(1.2, 2.2) + k * 2, 8, 0.3, 0.55);
    for (let u = -span; u < span; u += d.range(7, 12)) if (Math.abs(u) > avenue + 5) tower(u, d.range(20, 40), d.range(7, 11), d.range(1.8, 3.8) * tall, 10, d.range(0.12, 0.3), d.range(0.2, 0.7));
    this.add(fuse(blocks), facade(day), { cast: false, name: 'immeubles' });

    // --- Au pied des façades : rideaux de fer, auvents, climatiseurs, descentes d'eau.
    const iron = mat.gunmetal();
    const gear = [];
    const gases = [];
    const post = (g, u, y, depth, turn) => gear.push(g.applyMatrix4(this.spot(u, y, depth, turn)));
    // (Un point de part et d'autre de chaque angle : la courbe suit le tracé, coudée court comme un vrai tube.)
    const bent = (points) => points.flatMap((p, i) => {
      const q = points[i + 1];
      if (!q) return [p];
      const l = Math.hypot(...q.map((v, k) => v - p[k])) || 1;
      const t = Math.min(0.3, 0.05 / l);
      return l < 0.2 ? [p] : [p, p.map((v, k) => v + (q[k] - v) * t), p.map((v, k) => v + (q[k] - v) * (1 - t))];
    });
    const line = (points, hex, r = 0.045) => {
      const pts = bent(points);
      return paint(tube(pts, () => r, { segments: points.length === 2 ? 2 : pts.length * 3, sides: 7 }), hex);
    };
    const shade = [PINK, CYAN, VIOLET, AMBER];
    roofs.forEach(([u, h, depth, w], k) => {
      post(softBox(w * 0.94, 0.16, 1.4, 0.03), u, 3.3, depth - 0.65);
      for (let i = 0; i < 4; i++) post(softBox(w * 0.2, 2.6, 0.08, 0.02), u + (i - 1.5) * w * 0.235, 1.3, depth - 0.06);
      for (const s of [-1, 1]) post(new THREE.CylinderGeometry(0.07, 0.07, h, 8).translate(0, h / 2, 0), u + s * (w / 2 - 0.25), 0, depth - 0.1);
      for (let i = 0; i < 5; i++) post(softBox(0.85, 0.6, 0.45, 0.03), u + d.range(-0.38, 0.38) * w, d.range(4.6, h * 0.85), depth - 0.24);
      // Le bord de l'auvent et la corniche du toit sont soulignés d'un tube.
      const hex = shade[k % 4];
      gases.push(line([[-w * 0.47, 0, 0], [w * 0.47, 0, 0]], hex, 0.035).applyMatrix4(this.spot(u, 3.2, depth - 1.4)));
      if (k % 3 !== 2) gases.push(line([[-w * 0.49, 0, 0], [w * 0.49, 0, 0]], shade[(k + 1) % 4], 0.04).applyMatrix4(this.spot(u, h - 0.1, depth - 0.12)));
    });

    // --- Enseignes : un panneau noir, son cadre, ses tubes, deux bras au mur.
    const names = Object.keys(SIGNS);
    const sign = (name, u, y, depth, s, turn = 0) => {
      const m = this.spot(u, y, depth, { yaw: turn, scale: s });
      const put = (g) => g.applyMatrix4(m);
      gear.push(put(softBox(3.1, 2.9, 0.12, 0.04).translate(0, 0, -0.16)));
      for (const x of [-1, 1]) gear.push(put(softBox(0.09, 0.09, 0.7, 0.02).translate(x, 0.8, -0.5)), put(softBox(0.09, 0.09, 0.7, 0.02).translate(x, -0.8, -0.5)));
      for (const [hex, pts] of SIGNS[name]) gases.push(put(line(pts.map(([x, yy]) => [x, yy, 0]), hex)));
    };
    // Enseignes verticales, en drapeau : des barres empilées, lues de l'avenue.
    const banner = (u, y, depth, h, hexes) => {
      const m = this.spot(u, y, depth);
      gear.push(softBox(1.15, h, 0.22, 0.05).applyMatrix4(m));
      gases.push(line([[-0.5, -h / 2 + 0.1, 0.14], [0.5, -h / 2 + 0.1, 0.14], [0.5, h / 2 - 0.1, 0.14], [-0.5, h / 2 - 0.1, 0.14], [-0.5, -h / 2 + 0.1, 0.14]], hexes[0], 0.03).applyMatrix4(m));
      const n = Math.floor(h / 0.85);
      for (let i = 0; i < n; i++) {
        const c = h / 2 - 0.55 - i * 0.82;
        const pts = [arc(0, c, 0.24, 0, TAU, 14), [[-0.28, c - 0.2], [0, c + 0.24], [0.28, c - 0.2]], [[-0.28, c + 0.2], [0.28, c + 0.2], [-0.28, c - 0.2], [0.28, c - 0.2]], [[-0.28, c], [0.28, c]]][Math.floor(noise(i * 7.7, u) * 4) % 4];
        gases.push(line(pts.map(([x, yy]) => [x, yy, 0.15]), hexes[1 + (i % (hexes.length - 1))], 0.032).applyMatrix4(m));
      }
    };
    roofs.forEach(([u, h, depth, w], k) => {
      if (Math.abs(u) > span * 0.92) return;
      sign(names[k % names.length], u + w * 0.12, Math.min(h - 2, tall * (Math.abs(u) < half + 2 ? [1.3, 1.2][k % 2] : [0.72, 1.12, 0.9, 1.25][k % 4])), depth - 0.9, [1.25, 1.55, 1.1][k % 3]);
      if (Math.abs(u) < half) return; // rien qui clignote derrière les instruments
      const hh = Math.min(h * 0.5, 6.5);
      banner(u - w * 0.4, Math.min(h - hh / 2 - 0.4, 4.4 + hh / 2 + (k % 3)), depth - 0.75, hh, [[CYAN, PINK, AMBER], [PINK, CYAN, VIOLET], [AMBER, GREEN, CYAN]][k % 3]);
      for (const y of [-0.3, 0.3]) post(softBox(0.08, 0.08, 0.7, 0.02), u - w * 0.4, Math.min(h - hh / 2 - 0.4, 4.4 + hh / 2 + (k % 3)) + y * hh, depth - 0.35);
    });

    // --- Lampadaires de l'avenue, et câbles d'une façade à l'autre, avec leurs ampoules.
    for (let k = 0; k < 7; k++)
      for (const s of [-1, 1]) {
        const [u, z] = [s * (avenue - 1.2), 4 + k * 8];
        post(new THREE.CylinderGeometry(0.06, 0.09, 5.4, 8).translate(0, 2.7, 0), u, 0, z);
        post(softBox(1.5, 0.08, 0.14, 0.02), u - s * 0.7, 5.4, z);
        gases.push(line([[-0.4, 0, 0], [0.4, 0, 0]], k % 2 ? 0xfff0dc : CYAN, 0.05).applyMatrix4(this.spot(u - s * 0.9, 5.32, z)));
      }
    const inner = roofs.filter(([u]) => Math.abs(u) < front).sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < inner.length - 1; i++)
      for (let k = 0; k < 2; k++) {
        const [a, b] = [inner[i], inner[i + 1]];
        const y0 = Math.min(a[1], b[1]) * (0.6 + 0.28 * k);
        const pts = Array.from({ length: 13 }, (_, j) => {
          const t = j / 12;
          return new THREE.Vector3(a[0] + (b[0] - a[0]) * t, y0 - (1.1 + k * 0.5) * 4 * t * (1 - t), -(Math.min(a[2], b[2]) - 0.35));
        });
        gear.push(this.bend(tube(pts, () => 0.022, { segments: 24, sides: 5 })));
        if (!k) for (let j = 1; j < 12; j++) gases.push(this.bend(paint(new THREE.SphereGeometry(0.075, 8, 6).translate(pts[j].x, pts[j].y - 0.09, pts[j].z), shade[(i + j) % 4])));
      }
    this.add(fuse(gear), iron, { cast: true, name: 'ferronnerie' });
    this.add(fuse(gases), gas(day, accent), { receive: false, name: 'enseignes' });

    // Un cercle de lumière au-dessus de l'avenue, qui bat avec la grosse caisse.
    const halo = nodes.basic({ fog: true });
    halo.colorNode = accent.mul(pulse.mul(2.2).add(1.3)).add(0.1).mul(day);
    const ring = [7.2, 6.5].map((r, k) => new THREE.TorusGeometry(r * (film ? 1 : 1.2), k ? 0.05 : 0.1, 8, 90));
    this.add(fuse(ring).applyMatrix4(this.spot(0, tall * 0.98, 9)), halo, { receive: false, name: 'anneau' });
    // Il pend entre les deux façades.
    const stays = [-1, 1].flatMap((s) => [0.4, 1.1].map((a) => tube([[s * 7.2 * Math.cos(a) * (film ? 1 : 1.2), 7.2 * Math.sin(a) * (film ? 1 : 1.2), 0], [s * (avenue + 9), 7.2 * Math.sin(a) + 1.5, 0]], () => 0.03, { segments: 2, sides: 5 })));
    this.add(fuse(stays).applyMatrix4(this.spot(0, tall * 0.98, 9)), iron, { name: 'haubans' });

    // --- Pluie : elle tombe derrière la machine et sur les côtés, jamais dedans.
    const drops = [];
    for (let i = 0; i < 2600; i++) {
      const p = new THREE.Vector3().setFromMatrixPosition(this.spot(d.range(-span, span), 0, 0.5 + 24 * d.next() ** 1.6));
      drops.push({ x: p.x, z: p.z, size: d.range(0.7, 1.3) });
    }
    const streak = fuse([new THREE.PlaneGeometry(0.012, 0.75), new THREE.PlaneGeometry(0.012, 0.75).rotateY(Math.PI / 2)]);
    const water = nodes.effect({}, () => mix(vec3(0.5, 0.65, 1), accent, 0.3).mul(smoothstep(0.375, 0, positionGeometry.y.abs())).mul(0.2).mul(day).toVec4(1), { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.add(shower(streak, water, drops, { high: tall + 16, speed: 17, vary: 0.15 }), null, { receive: false, name: 'pluie' });
  }
}

