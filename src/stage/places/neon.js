// Nuit néon : un carrefour après la pluie. Bitume mouillé où tout se double, immeubles percés de
// fenêtres, enseignes en tubes, câbles tendus d'une façade à l'autre, et la brume rose de la ville.

import * as THREE from 'three';
import { attribute, cameraPosition, dot, exp, float, floor, fract, fwidth, length, max, min, mix, normalView, normalWorldGeometry, normalize, positionGeometry, positionViewDirection, positionWorld, pow, renderGroup, sign, sin, smoothstep, step, texture, uniform, uniformArray, uv, vec2, vec3, vertexColor } from 'three/tsl';
import { mat } from '../../render/materials.js';
import { concrete } from '../../render/bakery.js';
import { asphalt as asphaltMap, onGround, onSides, rain } from '../../render/reliefs.js';
import { cavity, wear } from '../../render/skins.js';
import { nodes } from '../../render/gpu.js';
import { softBox } from '../../views/machineKit.js';
import { mergeGeometries } from '../../views/merge.js';
import { Place, carried, dice, fuse, limp, noise, paint, plumes, shower, time, tube } from './kit.js';

const { recipe, bumped, embossed } = nodes;
const PINK = 0xff2f8e;
const CYAN = 0x22d8ff;
const VIOLET = 0x8a4cff;
const AMBER = 0xff9a2e;
const GREEN = 0x3dff9a;

// Enseignes et anneau, pour les flaques : leur place, et la couleur de leur gaz (voir `asphalt`).
const LAMPS = 14;
const lampAt = Array.from({ length: LAMPS }, () => new THREE.Vector4());
const lampHue = Array.from({ length: LAMPS }, () => new THREE.Vector3());
const lampDay = uniform(1);
// (Au module, pas au lieu : lus par des recettes que toutes les visites se partagent.)
const awake = uniform(1); // part des fenêtres et des enseignes allumées
const pouring = uniform(1); // la pluie
const [lampAts, lampHues] = [uniformArray(lampAt).setGroup(renderGroup), uniformArray(lampHue).setGroup(renderGroup)];

/**
 * Ce que l'eau renvoie d'elles : le regard rebondit sur le sol et passe plus ou moins près de chacune. Le reflet
 * calculé à l'écran ne connaît que ce qui est dans l'image et tout près ; celui-ci s'étire vers nous, comme sur une rue mouillée.
 */
const mirrored = (ruffle) => {
  const look = positionWorld.sub(cameraPosition);
  const eye = normalize(look);
  const out = normalize(vec3(eye.x.add(ruffle.x), eye.y.negate(), eye.z.add(ruffle.y)));
  let sum = vec3(0);
  for (let i = 0; i < LAMPS; i++) {
    const lamp = lampAts.element(i);
    const to = lamp.xyz.sub(positionWorld);
    const miss = to.sub(out.mul(max(dot(to, out), 0)));
    const wide = length(miss.xz).div(lamp.w);
    const tall = miss.y.div(lamp.w.mul(3.2));
    sum = sum.add(lampHues.element(i).mul(exp(wide.mul(wide).add(tall.mul(tall)).negate())));
  }
  return sum.mul(pow(max(eye.y.add(1), 0), 5).mul(0.9).add(0.06)).mul(lampDay);
};

// Portrait des enseignes, vues de face, pour les flaques : un tableau tendu dans le plan des façades (voir `reflect`).
const MIRROR = { w: 3072, h: 512 };
const mirror = { map: null, box: uniform(new THREE.Vector4(0, 0, 1, 1)), depth: uniform(-5), gain: uniform(18), share: uniform(1) };
const mirrorTexture = () => {
  if (mirror.map) return mirror.map;
  const canvas = document.createElement('canvas');
  canvas.width = MIRROR.w;
  canvas.height = MIRROR.h;
  mirror.canvas = canvas;
  mirror.map = new THREE.CanvasTexture(canvas);
  mirror.map.colorSpace = THREE.SRGBColorSpace;
  mirror.map.anisotropy = 8;
  return mirror.map;
};
/** Peint les tubes (géométries à couleur de sommet, en place dans la scène) sur le tableau. */
function reflect(gases, { wide, high }) {
  mirrorTexture();
  const g = mirror.canvas.getContext('2d');
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = '#000';
  g.fillRect(0, 0, MIRROR.w, MIRROR.h);
  g.globalCompositeOperation = 'lighten';
  g.lineJoin = 'round';
  const [sx, sy] = [MIRROR.w / (2 * wide), MIRROR.h / high];
  const ink = new THREE.Color();
  // (Le décor s'enroule autour de la scène : seules celles qui nous font face.)
  const faced = gases.filter((q) => Math.abs(q.attributes.position.getX(0)) < wide && q.attributes.position.getZ(0) < 0);
  for (const { attributes: { position: p, color }, index } of faced) {
    ink.fromBufferAttribute(color, 0);
    g.fillStyle = g.strokeStyle = `#${ink.getHexString()}`;
    g.lineWidth = 2.5;
    g.beginPath();
    const n = index ? index.count : p.count;
    for (let i = 0; i < n; i += 3)
      for (let k = 0; k < 3; k++) {
        const v = index ? index.getX(i + k) : i + k;
        g[k ? 'lineTo' : 'moveTo']((p.getX(v) + wide) * sx, MIRROR.h - p.getY(v) * sy);
      }
    g.fill();
    g.stroke();
  }
  mirror.box.value.set(-wide, 0, 2 * wide, high);
  // Plan moyen des enseignes proches (l'avenue, qui file au loin, ne compte pas).
  const near = faced.map((q) => q.attributes.position.getZ(0)).filter((z) => z > -16);
  mirror.depth.value = near.length ? near.reduce((a, z) => a + z, 0) / near.length : -8;
  mirror.map.needsUpdate = true;
}
/** L'image des enseignes dans l'eau : nette au creux d'une flaque, étirée en hauteur là où l'eau frémit. */
const doubled = (ruffle, calm) => {
  const eye = normalize(positionWorld.sub(cameraPosition)).toVar();
  const out = vec3(eye.x.add(ruffle.x), eye.y.abs(), eye.z.add(ruffle.y.mul(0.4))).toVar();
  const run = mirror.depth.sub(positionWorld.z).div(min(out.z, -0.02)).toVar();
  const x = positionWorld.x.add(out.x.mul(run)).sub(mirror.box.x).div(mirror.box.z);
  const y = positionWorld.y.add(out.y.mul(run));
  const smear = mix(float(0.085), float(0.012), calm).mul(run);
  let sum = vec3(0);
  const taps = [[-1, 0.12], [-0.5, 0.22], [0, 0.32], [0.5, 0.22], [1, 0.12]];
  for (const [k, w] of taps) sum = sum.add(texture(mirrorTexture(), vec2(x, y.add(smear.mul(k)).div(mirror.box.w))).level(mix(float(3.6), float(0.8), calm)).rgb.mul(w));
  const inside = step(0, y).mul(smoothstep(mirror.box.w, mirror.box.w.mul(0.92), y)).mul(step(out.z, -0.02)).mul(smoothstep(0.5, 0.42, x.sub(0.5).abs()));
  return sum.mul(inside).mul(pow(max(eye.y.add(1), 0), 5).mul(0.9).add(0.06)).mul(lampDay).mul(mirror.share);
};

/** Bitume : granulats, fissures ; les flaques prennent les creux, et la pluie y fait des ronds. */
function asphalt() {
  return wear(nodes.physical({ color: 0xffffff, roughness: 0.7, metalness: 0, envMapIntensity: 1 }), 'place:asphalt', () => {
    const p = positionWorld.xz;
    const a = onGround(asphaltMap(), { scale: 0.62 });
    const mid = texture(concrete(), p.div(2.7)).toVar();
    const broad = texture(concrete(), p.div(11.3).add(0.21)).toVar();
    // L'eau monte : elle noie le liant d'abord, les cailloux affleurent encore au bord des flaques.
    const level = broad.a.mul(0.65).add(mid.a.mul(0.35)).sub(a.h.sub(0.4).mul(0.12)).toVar();
    const wet = smoothstep(0.42, 0.57, level).toVar();
    const damp = smoothstep(0.2, 0.46, level).toVar();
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
    const rings = drops(0.55, 0).add(drops(0.83, 5)).mul(wet).mul(seen).mul(pouring);
    // Passage piéton : une peinture épaisse, usée jusqu'aux cailloux, devant la scène.
    const lane = smoothstep(0.46, 0.44, fract(p.x.div(1.5)).sub(0.5).abs().mul(2)).mul(step(9, p.y)).mul(step(p.y, 12.4)).mul(smoothstep(0.42, 0.5, mid.r.add(a.h.sub(0.5).mul(-0.35)))).mul(0.8);
    const stone = mix(vec3(0.007, 0.007, 0.009), mix(vec3(0.022, 0.023, 0.027), vec3(0.075, 0.07, 0.068), a.a), a.b.oneMinus());
    const dry = mix(stone, vec3(0.2, 0.195, 0.2).mul(mid.g), lane).mul(a.c.mul(-0.7).add(1));
    return {
      color: mix(dry, dry.mul(0.5), damp).mul(cavity(a.ao, 0.5)).mul(nodes.seated(p, mid.a)),
      rough: mix(mix(float(0.86), float(0.3), damp).sub(a.a.mul(0.08)), float(0.03), wet).add(a.lost.mul(wet.oneMinus())).add(wet.mul(mid.b.mul(0.07))).clamp(0.03, 1),
      normal: bumped(a.dh.mul(wet.mul(-0.96).add(1)).mul(damp.mul(-0.35).add(1)), embossed(rings.mul(0.0012))),
      ao: mix(a.ao, float(1), wet),
      // (La nappe de couleur d'une enseigne sur le bitume humide ; dans les flaques, son image.)
      glow: mirrored(vec2(mid.r.sub(0.5), mid.g.sub(0.5)).mul(0.09).add(rings.mul(0.02))).mul(wet.mul(-0.2).add(damp.mul(0.3)).add(0.03)).mul(4.5)
        .add(doubled(vec2(mid.r.sub(0.5), mid.g.sub(0.5)).mul(0.035).add(a.a.sub(0.5).mul(wet.oneMinus()).mul(0.06)).add(rings.mul(0.014)), wet).mul(wet.mul(0.85).add(damp.mul(0.2))).mul(mirror.gain)),
    };
  });
}

/**
 * Façades : des fenêtres case par case, éteintes ou habitées, chacune sa lampe et son store.
 * Couleur de sommet : r = part des fenêtres allumées, g = chaleur, b = tirage de l'immeuble.
 */
function facade({ day }) {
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
    // La pièce derrière la vitre : le regard y entre et touche un mur, le plafond ou le fond.
    const ray = positionWorld.sub(cameraPosition);
    const into = max(dot(ray, n).negate(), 0.05);
    const r2 = vec2(dot(ray, vec3(n.z, 0, n.x.negate())), ray.y).div(into).clamp(-6, 6).toVar();
    const start = f.mul(size).toVar();
    const wallAt = size.mul(0.5).sub(start.mul(sign(r2))).div(r2.abs().add(1e-3)).toVar();
    const deep = min(float(2.1), min(wallAt.x, wallAt.y)).toVar();
    const hit = start.add(r2.mul(deep)).toVar();
    const box = (hx, hy) => smoothstep(px, 0, f.x.abs().sub(hx)).mul(smoothstep(px, 0, f.y.abs().sub(hy)));
    const wall = smoothstep(0.5, 0.2, n.y.abs());
    // Chaque immeuble a ses baies : hautes et étroites, en bandeau, presque carrées.
    const kind = fract(b.b.mul(37.7)).toVar();
    const [W, H] = [mix(float(0.24), float(0.46), kind).toVar(), mix(float(0.42), float(0.25), fract(b.b.mul(83.1))).toVar()];
    const pane = box(W, H).mul(wall).toVar();
    // Embrasure : 14 cm d'épaisseur de mur, que l'on voit de biais.
    const inner = f.add(r2.mul(0.14).div(size)).toVar();
    const reveal = smoothstep(W, W.sub(0.015), inner.x.abs()).mul(smoothstep(H, H.sub(0.01), inner.y.abs())).toVar();
    const lit = step(h(1), b.r.mul(awake.mul(0.6).add(0.4))).toVar();
    const store = step(f.y, mix(float(-0.33), float(0.4), h(4)).mul(step(0.45, h(5))).add(step(h(5), 0.45).mul(0.4)));
    const mullion = smoothstep(0.012, float(0.02).add(px), inner.x.abs()).mul(0.75).add(0.25);
    const bulb = vec3(h(6).sub(0.5).mul(0.8), 0.75, 1.1);
    const far = length(vec3(hit, deep).sub(bulb));
    // Meubles : une masse sombre contre le fond, à hauteur et place tirées au sort.
    const thing = smoothstep(0.03, 0, hit.x.sub(h(8).sub(0.5)).abs().sub(h(9).mul(0.3).add(0.12))).mul(smoothstep(0.03, 0, hit.y.sub(h(10).mul(0.7).sub(0.75)))).mul(step(1.9, deep));
    const lamp = float(0.9).div(far.mul(far).add(0.35)).mul(thing.mul(-0.75).add(1)).mul(mix(float(0.75), float(1), step(2.09, deep)));
    const warm = mix(vec3(0.3, 0.62, 1), vec3(1, 0.62, 0.28), step(h(2), b.g));
    const odd = mix(warm, vec3(1, 0.16, 0.55), step(0.93, h(3)));
    // Au loin, les fenêtres se fondent en une seule lueur.
    const glow = odd.mul(lamp.mul(0.75).add(0.08)).mul(reveal.mul(0.85).add(0.15)).mul(store.mul(0.75).add(0.25)).mul(mullion).mul(h(7).mul(0.8).add(0.35));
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
  m.colorNode = r.color.mul(0.5);
  m.roughnessNode = r.rough;
  m.normalNode = r.normal;
  // (La ville reste derrière : ses fenêtres ne doivent pas passer devant la machine.)
  m.emissiveNode = r.glow.mul(day).mul(0.3);
  return m;
}

/** Pierre et béton des corniches : noircis par la pluie, plus clairs sur leurs dessus lavés. */
const masonry = () =>
  wear(nodes.standard({ color: 0xffffff, roughness: 0.85, metalness: 0 }), 'place:masonry', () => {
    const n = normalWorldGeometry;
    const p = vec2(positionWorld.x.add(positionWorld.z), positionWorld.y);
    const soot = texture(concrete(), p.div(5.3)).toVar();
    const run = texture(concrete(), vec2(p.x.div(0.9), p.y.div(13))).r;
    return {
      color: mix(vec3(0.026, 0.027, 0.034), vec3(0.1, 0.098, 0.105), soot.r).mul(smoothstep(0.3, 0.75, run).mul(0.7).add(0.4)).mul(max(n.y, 0).mul(0.5).add(1)),
      rough: mix(float(0.88), float(0.35), smoothstep(0.45, 0.8, run).mul(0.7).add(max(n.y, 0).mul(0.5)).clamp(0, 1)),
      normal: embossed(soot.b.mul(0.012)),
    };
  });

/** Allumée ? Chaque enseigne a son tour (`limp` : 0, toujours ; 1, la dernière) ; elle bégaie une seconde en prenant. */
const alight = (lit) => {
  const since = lit.sub(attribute('limp', 'float')).toVar();
  const stutter = step(0.45, fract(sin(floor(time.mul(19)).add(attribute('limp', 'float').mul(311))).mul(43758.5)));
  return smoothstep(0, 0.004, since).mul(mix(stutter, float(1), smoothstep(0.006, 0.014, since)));
};
const turn = (g, lot) => limp(g, () => lot);

/** Tubes de néon : couleur de sommet = gaz ; le cœur blanchit. Ils grésillent à peine. */
function gas({ day, accent, lit }) {
  const m = nodes.basic({ fog: true });
  const c = vertexColor().rgb;
  const buzz = sin(time.mul(47).add(positionWorld.x)).mul(0.03).add(0.97);
  m.colorNode = c.mul(2.1).add(accent.mul(0.12)).add(0.18).mul(buzz).mul(day).mul(alight(lit));
  return m;
}

/** Lumière que les enseignes jettent sur leur mur : un halo par enseigne, à la couleur de son gaz. */
function spill({ day, lit }) {
  const m = nodes.basic({ fog: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const d = uv().sub(0.5).mul(2);
  const soft = pow(max(float(1).sub(length(d)), 0), 2.2);
  const wall = texture(concrete(), positionWorld.xy.div(3.1)).r;
  m.colorNode = vertexColor().rgb.mul(soft).mul(wall.mul(0.9).add(0.35)).mul(0.5).mul(day).mul(alight(lit));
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
    this.puddled = [];
    this.floor = asphalt();
  }

  update(o) {
    super.update(o);
    const lit = this.u.lit.value;
    lampDay.value = o.day;
    awake.value = lit;
    pouring.value = this.u.rain.value;
    mirror.share.value = Math.min(1, 0.15 + 0.85 * lit);
    this.puddled.forEach((l, i) => l && lampHue[i].set(l.c.r, l.c.g, l.c.b).multiplyScalar(lit > l.lot ? l.power : 0));
  }

  build({ film, half, rose }) {
    const d = dice(37);
    const { span, front, tall } = this;
    const { day, accent, pulse, night, rain: pour } = this.u;
    // --- Ciel de ville : nuit violette, nuages bas éclairés d'en dessous.
    this.sky((dir) => {
      const up = dir.y.clamp(0, 1);
      const cloud = texture(concrete(), dir.xz.div(up.add(0.22)).mul(0.16).add(time.mul(0.0012))).a;
      const smog = mix(vec3(0.2, 0.035, 0.15), vec3(0.025, 0.09, 0.22), smoothstep(-0.5, 0.6, dir.x));
      return mix(smog, accent, 0.15).mul(pow(up.oneMinus(), 5).mul(0.62)).add(mix(vec3(0.008, 0.007, 0.024), vec3(0.075, 0.03, 0.1), smoothstep(0.35, 0.8, cloud).mul(up.oneMinus())))
        // L'aube : elle pâlit d'abord au ras des toits, rose, puis bleue plus haut ; les nuages s'y découpent.
        .add(mix(vec3(0.5, 0.22, 0.2), vec3(0.1, 0.15, 0.3), smoothstep(0.02, 0.4, up)).mul(pow(up.oneMinus(), 1.3).mul(2.6)).mul(cloud.mul(-0.55).add(1)).mul(night)).mul(day);
    });

    // --- Immeubles : deux îlots de part et d'autre d'une avenue, la ville derrière.
    const blocks = [];
    const roofs = []; // [u, y, profondeur, largeur] des façades proches, où accrocher les enseignes
    const tower = (u, depth, w, h, deep, lit, warm) => {
      const draw = d.next();
      const c = new THREE.Color(lit, warm, draw);
      const list = [new THREE.BoxGeometry(w, h, deep).translate(0, h / 2, -deep / 2)];
      if (h > 14 && d.next() < 0.6) list.push(new THREE.BoxGeometry(w * 0.6, h * 0.22, deep * 0.6).translate(w * d.range(-0.15, 0.15), h * 1.11, -deep / 2));
      const g = fuse(list);
      const color = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < color.length; i += 3) color.set([c.r, c.g, c.b], i);
      g.setAttribute('color', new THREE.BufferAttribute(color, 3));
      blocks.push(g.applyMatrix4(this.spot(u, -0.2, depth)));
      return draw;
    };
    const avenue = film ? 5.5 : front * 0.2;
    // Modénature : pilastres, bandeaux d'étage, appuis, balcons et une échelle de secours. Une façade plate se lit comme un papier peint.
    const stone = [];
    const stairs = [];
    const e = dice(53);
    const relief = (u, depth, w, h, draw) => {
      const put = (g, x, y, z, to = stone) => to.push(g.translate(x, y, z).applyMatrix4(this.spot(u, 0, depth)));
      const floors = [];
      for (let y = 2.5 * (1 - ((draw * 37) % 1)); y < h - 0.6; y += 2.5) if (y > 3.6) floors.push(y);
      for (const s of [-1, 1]) put(new THREE.BoxGeometry(0.42, h, 0.34), s * (w / 2 - 0.21), h / 2, 0.17);
      put(new THREE.BoxGeometry(w + 0.3, 0.5, 0.6), 0, h - 0.25, 0.3);
      const proud = 0.16 + 0.2 * e.next();
      for (const y of floors) put(new THREE.BoxGeometry(w - 0.84, 0.2, proud), 0, y + 0.06, proud / 2);
      const side = e.sign() * w * 0.24;
      floors.forEach((y, i) => {
        // Escalier de secours : paliers à claire-voie, garde-corps, volées en zigzag.
        const [W, D] = [2.3, 0.95];
        const add = (g, x, yy, z) => put(g, side + x, yy, z, stairs);
        for (let k = 0; k < 4; k++) add(new THREE.BoxGeometry(W, 0.04, 0.12), 0, y + 0.22, 0.24 + k * 0.23);
        for (const yy of [0.72, 1.22]) add(new THREE.BoxGeometry(W, 0.045, 0.045), 0, y + yy, D);
        for (let k = 0; k <= 6; k++) add(new THREE.BoxGeometry(0.03, 1, 0.03), -W / 2 + (W * k) / 6, y + 0.72, D);
        for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.045, 0.045, D), (s * W) / 2, y + 1.22, D / 2);
        if (i === floors.length - 1) return;
        const lean = i % 2 ? 1 : -1;
        for (const z of [0.42, 0.78]) add(new THREE.BoxGeometry(0.05, Math.hypot(1.7, 2.5), 0.05).rotateZ(lean * Math.atan2(1.7, 2.5)), 0, y + 1.47, z);
        for (let k = 1; k < 9; k++) add(new THREE.BoxGeometry(0.2, 0.03, 0.36), lean * (0.85 - (1.7 * k) / 9), y + 0.22 + (2.5 * k) / 9, 0.6);
      });
    };
    for (const s of [-1, 1])
      for (let a = avenue; a < span; ) {
        const w = d.range(6, 10.5);
        const h = d.range(0.95, 1.75) * (tall + 5);
        const depth = d.range(3.2, 5.5);
        const draw = tower(s * (a + w / 2), depth, w, h, 9, d.range(0.16, 0.36), d.range(0.4, 0.8));
        roofs.push([s * (a + w / 2), h, depth, w]);
        relief(s * (a + w / 2), depth, w, h, draw);
        a += w + d.range(0.15, 0.8);
      }
    // L'avenue file vers le fond, bordée d'immeubles de plus en plus hauts.
    for (const s of [-1, 1]) for (let k = 0; k < 6; k++) tower(s * (avenue + 4.5 - k * 0.12), 15 + k * 9, 8, tall * d.range(1.2, 2.2) + k * 2, 8, 0.3, 0.55);
    for (let u = -span; u < span; u += d.range(7, 12)) if (Math.abs(u) > avenue + 5) tower(u, d.range(20, 40), d.range(7, 11), d.range(1.8, 3.8) * tall, 10, d.range(0.12, 0.3), d.range(0.2, 0.7));
    this.add(fuse(blocks), facade(this.u), { cast: false, name: 'immeubles' });
    this.add(fuse(stone), masonry(), { cast: true, name: 'modénature' });
    this.add(fuse(stairs), mat.gunmetal(), { cast: true, name: 'escaliers de secours' });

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
      if (k % 3 !== 2) gases.push(turn(line([[-w * 0.49, 0, 0], [w * 0.49, 0, 0]], shade[(k + 1) % 4], 0.04), 0.4 + 0.55 * noise(k * 5.3, 2)).applyMatrix4(this.spot(u, h - 0.1, depth - 0.12)));
    });

    // --- Enseignes : un panneau noir, son cadre, ses tubes, deux bras au mur.
    const names = Object.keys(SIGNS);
    const halos = [];
    const lamps = [];
    const shine = (m, hex, size, power, lot) => lamps.push({ lot, at: [m.elements[12], m.elements[13], m.elements[14]], c: new THREE.Color(hex), size, power });
    // (Les plus en vue sont déjà allumées au début ; les autres prennent une à une jusqu'au sommet.)
    let nth = 0;
    const lotOf = () => (nth++ % 5 < 2 ? 0 : 0.42 + 0.56 * noise(nth * 3.7, 5));
    const sign = (name, u, y, depth, s) => {
      const lot = lotOf();
      const m = this.spot(u, y, depth, { scale: s });
      const put = (g) => g.applyMatrix4(m);
      gear.push(put(softBox(3.1, 2.9, 0.12, 0.04).translate(0, 0, -0.16)));
      for (const x of [-1, 1]) gear.push(put(softBox(0.09, 0.09, 0.7, 0.02).translate(x, 0.8, -0.5)), put(softBox(0.09, 0.09, 0.7, 0.02).translate(x, -0.8, -0.5)));
      shine(m, SIGNS[name][0][0], 1.6 * s, 1, lot);
      halos.push(turn(paint(new THREE.PlaneGeometry(9.5, 9), SIGNS[name][0][0]), lot).translate(0, 0, -0.5).applyMatrix4(m));
      for (const [hex, pts] of SIGNS[name]) gases.push(turn(put(line(pts.map(([x, yy]) => [x, yy, 0]), hex)), lot));
    };
    // Enseignes verticales, en drapeau : des barres empilées, lues de l'avenue.
    const banner = (u, y, depth, h, hexes) => {
      const lot = lotOf();
      const m = this.spot(u, y, depth);
      gear.push(softBox(1.15, h, 0.22, 0.05).applyMatrix4(m));
      shine(m, hexes[0], 0.9, 0.9, lot);
      halos.push(turn(paint(new THREE.PlaneGeometry(6, h * 1.7), hexes[0]), lot).translate(0, 0, -0.45).applyMatrix4(m));
      gases.push(turn(line([[-0.5, -h / 2 + 0.1, 0.14], [0.5, -h / 2 + 0.1, 0.14], [0.5, h / 2 - 0.1, 0.14], [-0.5, h / 2 - 0.1, 0.14], [-0.5, -h / 2 + 0.1, 0.14]], hexes[0], 0.03), lot).applyMatrix4(m));
      const n = Math.floor(h / 0.85);
      for (let i = 0; i < n; i++) {
        const c = h / 2 - 0.55 - i * 0.82;
        const pts = [arc(0, c, 0.24, 0, TAU, 14), [[-0.28, c - 0.2], [0, c + 0.24], [0.28, c - 0.2]], [[-0.28, c + 0.2], [0.28, c + 0.2], [-0.28, c - 0.2], [0.28, c - 0.2]], [[-0.28, c], [0.28, c]]][Math.floor(noise(i * 7.7, u) * 4) % 4];
        gases.push(turn(line(pts.map(([x, yy]) => [x, yy, 0.15]), hexes[1 + (i % (hexes.length - 1))], 0.032), lot).applyMatrix4(m));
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

    // Dans les flaques : les plus proches de la scène d'abord.
    lamps.sort((a, b) => Math.hypot(a.at[0], a.at[2]) - Math.hypot(b.at[0], b.at[2]));
    lampHue.forEach((hue, i) => {
      const l = (this.puddled[i] = lamps[i]);
      if (!l) return hue.setScalar(0);
      lampAt[i].set(...l.at, l.size);
      hue.set(l.c.r, l.c.g, l.c.b).multiplyScalar(l.power);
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
    reflect(gases, { wide: film ? 46 : span, high: tall + 14 });
    this.add(fuse(gases), gas(this.u), { receive: false, name: 'enseignes' });
    this.add(mergeGeometries(halos), spill(this.u), { receive: false, name: 'halos' });

    // Un cercle de lumière au-dessus de l'avenue, qui bat avec la grosse caisse. (Avec la rosace, c'est elle.)
    if (!film && !rose) {
      const halo = nodes.basic({ fog: true });
      // Un vrai tube : cœur de gaz presque blanc, paroi qui s'assombrit au bord ; les électrodes noircissent ses bouts.
      const heart = positionViewDirection.dot(normalView).abs().clamp(0, 1);
      const ends = smoothstep(0, 0.035, uv().x).mul(smoothstep(1, 0.965, uv().x)).mul(0.85).add(0.15);
      const gasLight = accent.mul(pow(heart, 1.6).mul(1.25).add(0.12)).add(vec3(1).mul(pow(heart, 7).mul(0.3)));
      halo.colorNode = gasLight.mul(pulse.mul(1.3).add(0.62)).mul(ends).mul(day);
      // (Il tient dans la largeur de l'avenue : plus grand, les immeubles lui coupaient les flancs.)
      // Des sections soufflées de longueurs inégales, portées par un caisson d'acier, avec leurs manchons noirs.
      const ring = [];
      const cradle = [];
      [0.86, 0.77].forEach((r, k) => {
        const [R, thick, n] = [r * avenue, k ? 0.055 : 0.1, k ? 7 : 9];
        cradle.push(new THREE.TorusGeometry(R, thick * 1.5, 4, 120).scale(1, 1, 0.8).translate(0, 0, -thick * 3));
        for (let i = 0; i < n; i++) {
          const a0 = ((i + 0.16 * Math.sin(i * 2.4 + k)) / n) * Math.PI * 2 + 0.3 * k;
          const a1 = ((i + 1 + 0.16 * Math.sin((i + 1 === n ? 0 : i + 1) * 2.4 + k)) / n) * Math.PI * 2 + 0.3 * k;
          const gap = 0.45 / R;
          ring.push(new THREE.TorusGeometry(R, thick, 12, 26, a1 - a0 - gap).rotateZ(a0 + gap / 2));
          for (const a of [a0 + gap / 2, a1 - gap / 2]) cradle.push(new THREE.CylinderGeometry(thick * 1.35, thick * 1.35, 0.26, 12).translate(R, 0, 0).rotateZ(a), new THREE.CylinderGeometry(0.03, 0.03, thick * 3, 6).rotateX(Math.PI / 2).translate(R, 0, -thick * 1.5).rotateZ(a));
        }
      });
      this.add(fuse(cradle).applyMatrix4(this.spot(0, tall * 0.98, 9)), iron, { name: 'caisson' });
      this.add(mergeGeometries(ring).applyMatrix4(this.spot(0, tall * 0.98, 9)), halo, { receive: false, name: 'anneau' });
      // Il pend entre les deux façades.
      const stays = [-1, 1].flatMap((s) => [0.4, 1.1].map((a) => tube([[s * 7.2 * Math.cos(a) * (film ? 1 : 1.2), 7.2 * Math.sin(a) * (film ? 1 : 1.2), 0], [s * (avenue + 9), 7.2 * Math.sin(a) + 1.5, 0]], () => 0.03, { segments: 2, sides: 5 })));
      this.add(fuse(stays).applyMatrix4(this.spot(0, tall * 0.98, 9)), iron, { name: 'haubans' });
    }

    // --- Avant-plan : bornes à liseré, caisses mouillées, plaques d'égout, gravillons et tracts détrempés.
    if (film) {
      const e = dice(91);
      const posts = [];
      const rings = [];
      for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
        const [x, z] = [s * (15.2 + i * 1.7), 9.4 + i * 1.5];
        posts.push(new THREE.CylinderGeometry(0.1, 0.12, 0.95, 20).translate(x, 0.475, z), new THREE.SphereGeometry(0.1, 20, 10, 0, 6.2832, 0, 1.5708).translate(x, 0.95, z), new THREE.CylinderGeometry(0.19, 0.21, 0.05, 24).translate(x, 0.025, z));
        rings.push(paint(new THREE.TorusGeometry(0.108, 0.012, 8, 28).rotateX(Math.PI / 2).translate(x, 0.8, z), s > 0 ? PINK : CYAN));
      }
      for (const [x, z, y, w, turn] of [[-18.6, 9.6, 0, 1, 0.2], [-19.9, 10, 0, 1.15, -0.3], [-19.1, 9.8, 1, 0.8, 0.5], [18.9, 9.4, 0, 1.1, -0.25], [19.8, 10.8, 0, 0.9, 0.4]]) {
        const box = [softBox(w, w * 0.9, w, 0.03).translate(0, w * 0.45, 0)];
        for (const k of [0.12, 0.5, 0.88]) box.push(softBox(w * 1.03, 0.07, w * 1.03, 0.015).translate(0, w * 0.9 * k, 0));
        posts.push(fuse(box).rotateY(turn).translate(x, y * 0.98, z));
      }
      for (const [x, z] of [[-6.4, 9.2], [9.1, 11.5]]) {
        const lid = [new THREE.CylinderGeometry(0.42, 0.42, 0.012, 48), new THREE.TorusGeometry(0.44, 0.02, 6, 48).rotateX(Math.PI / 2)];
        for (let i = -3; i <= 3; i++) for (let k = -3; k <= 3; k++) if (Math.hypot(i, k) < 3.4) lid.push(softBox(0.07, 0.012, 0.03, 0.004).rotateY((i + k) % 2 ? 0.785 : -0.785).translate(i * 0.115, 0.01, k * 0.115));
        posts.push(fuse(lid).translate(x, 0.006, z));
      }
      this.add(fuse(posts), mat.gunmetal(), { name: 'bornes' });
      this.add(fuse(rings), gas(this.u), { receive: false, name: 'liserés' });
      this.many(new THREE.IcosahedronGeometry(1, 1).scale(1, 0.6, 0.8), mat.castIron(), this.near(e, 260, { low: true, scale: [0.008, 0.03] }));
      const flyer = new THREE.PlaneGeometry(0.21, 0.297, 6, 8).rotateX(-Math.PI / 2);
      const q = flyer.attributes.position;
      for (let i = 0; i < q.count; i++) q.setY(i, 0.012 + 0.03 * noise(q.getX(i) * 14, q.getZ(i) * 11) ** 2);
      flyer.computeVertexNormals();
      this.many(flyer, nodes.physical({ color: 0xffffff, roughness: 0.55, metalness: 0, clearcoat: 0.7, clearcoatRoughness: 0.15, side: THREE.DoubleSide }), this.near(e, 34, { low: true, scale: [0.8, 1.3] }), { tints: () => e.pick([0x8a8478, 0x7a3050, 0x2c5a70, 0x857038]) });
    }

    // --- Vieux journaux et tracts que le vent ramasse dans la rue.
    const sheet = new THREE.PlaneGeometry(1, 1.4, 5, 6).rotateX(-Math.PI / 2);
    const at_ = sheet.attributes.position;
    for (let i = 0; i < at_.count; i++) at_.setY(i, 0.22 * Math.sin(at_.getX(i) * 2.6 + at_.getZ(i)) + 0.12 * noise(at_.getX(i) * 5, at_.getZ(i) * 4));
    sheet.computeVertexNormals();
    carried(this, sheet, nodes.physical({ color: 0xffffff, roughness: 0.6, metalness: 0, side: THREE.DoubleSide }), 26, { size: [0.14, 0.3], low: 0.3, high: 4.5, name: 'journaux', tints: (q) => q.pick([0x9a968c, 0x8a8478, 0x7a3050, 0x2c5a70]) });

    // --- Bouches d'égout, au pied des façades : la vapeur du métro, teintée par l'enseigne la plus proche.
    const vents = [[-half - 3.1, 1.9, 5.4, 0xc05a9a], [half + 2.7, 2.1, 6, 0x5a9ac8], [avenue * 0.35, 8, 7.5, 0x8a78c0], [-half - 13, 1.6, 5, 0x5aa0b8], [half + 12, 1.7, 5.6, 0xb86a90]].filter(([u]) => Math.abs(u) < span * 0.9);
    const grates = vents.map(([u, depth]) => {
      const bars = [softBox(1.25, 0.05, 0.1, 0.01).translate(0, 0, 0.4), softBox(1.25, 0.05, 0.1, 0.01).translate(0, 0, -0.4)];
      for (let i = -6; i <= 6; i++) bars.push(softBox(0.035, 0.05, 0.78, 0.008).translate(i * 0.095, 0, 0));
      return fuse(bars).applyMatrix4(this.spot(u, 0.02, depth));
    });
    this.add(fuse(grates), mat.gunmetal(), { name: 'grilles' });
    plumes(this, vents.map(([u, depth, high, hue]) => ({ at: new THREE.Vector3().setFromMatrixPosition(this.spot(u, 0.03, depth)).toArray(), high, hue })), concrete());

    // --- Pluie : elle tombe derrière la machine et sur les côtés, jamais dedans.
    const drops = [];
    for (let i = 0; i < 2600; i++) {
      const p = new THREE.Vector3().setFromMatrixPosition(this.spot(d.range(-span, span), 0, 0.5 + 24 * d.next() ** 1.6));
      drops.push({ x: p.x, z: p.z, size: d.range(0.7, 1.3) });
    }
    const streak = fuse([new THREE.PlaneGeometry(0.012, 0.75), new THREE.PlaneGeometry(0.012, 0.75).rotateY(Math.PI / 2)]);
    const water = nodes.effect({}, () => mix(vec3(0.5, 0.65, 1), accent, 0.3).mul(smoothstep(0.375, 0, positionGeometry.y.abs())).mul(0.2).mul(day).mul(pour).toVec4(1), { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.add(shower(streak, water, drops, { high: tall + 16, speed: -17, vary: 0.15, blown: 0.7 }), null, { receive: false, name: 'pluie' });
  }
}

