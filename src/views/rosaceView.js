// La rosace (voir models/rosace.js) : une roue de bronze noirci, percée d'une alvéole par note, qui tourne avec les
// mesures derrière la machine ; un bras où descendent les billes de verre ; des tubes qui les montent du coffre.
//
// Les billes sont posées par le GPU : chaque instance porte son alvéole, son instant et sa rigole, et le programme en
// déduit sa place. Un seul appel de rendu pour tout le morceau, et rien à recopier d'une image à l'autre.

import * as THREE from 'three';
import { base, mat } from '../render/materials.js';
import { rosaceBeads, rosaceCups, rosacePlate, rosaceUniforms } from '../render/rosaceNodes.js';
import { Kit, cylinder, ring, rbox, rod, toZ, turn } from './machineKit.js';
import { nearestOnSegment } from '../models/air.js';
import { theme } from '../core/theme.js';
import { spinAt } from '../models/cascade.js';

/** Finitions par monde : le plateau, et ce que les alvéoles laissent passer. */
const LOOKS = {
  atelier: { plate: 0x17130f, metal: 0.85, rough: 0.42 },
  abysses: { plate: 0x0e2023, metal: 0.8, rough: 0.5 },
  papier: { plate: 0x1b2340, metal: 0, rough: 0.92 },
  neon: { plate: 0x07070b, metal: 0.4, rough: 0.16 },
  temple: { plate: 0x2a2519, metal: 0.25, rough: 0.7 },
};

const ROSE_LAYER = 2; // (voir stage/environment.js)
const THICK = 0.09;
const TOOTH = 0.15; // pas de la denture

export class RosaceView {
  /** @param grooves rainures des conduites d'air au plancher, [[x, y, z], [x, y, z]][] */
  constructor(rosace, trackColors, parent, { grooves = [] } = {}) {
    this.model = rosace;
    this.grooves = grooves;
    const { R, inner, center, options: o, seats } = rosace;
    this.group = new THREE.Group();
    this.group.name = 'Rosace';
    this.group.position.set(...center);
    this.group.rotation.x = -o.tilt;
    this.site = new THREE.Group();
    this.site.position.set(rosace.site.x, 0, rosace.site.z);
    this.site.rotation.y = rosace.site.yaw;
    this.site.add(this.group);
    parent.add(this.site);
    this.wheel = new THREE.Group();
    this.wheel.name = 'roue';
    this.group.add(this.wheel);
    const look = LOOKS[theme().world] ?? LOOKS.atelier;
    this.u = rosaceUniforms();
    const paper = theme().world === 'papier'; // (rien n'y brille : ses billes sont peintes, comme celles qui jouent)
    this.u.uMatte.value = paper ? 1 : 0;
    this.look = { brass: mat.brass(), dark: mat.gunmetal(), steel: mat.machined(), iron: mat.castIron(), glass: mat.glass(), gold: mat.gold() };

    this.teeth = Math.round((2 * Math.PI * R) / TOOTH);
    const face = o.face;
    const plate = new THREE.Mesh(new THREE.RingGeometry(inner * 0.5, R - 0.1, 192, 6).translate(0, 0, face), rosacePlate(base.standard({ color: look.plate, roughness: look.rough, metalness: look.metal }), { bars: rosace.bars, phase: rosace.arm, inner, outer: rosace.outer }));
    const back = new THREE.Mesh(new THREE.RingGeometry(inner * 0.5, R - 0.1, 128, 1).rotateY(Math.PI).translate(0, 0, face - THICK), this.look.dark);
    plate.name = 'plateau';
    back.name = 'dos';
    plate.receiveShadow = true;
    back.castShadow = true;
    this.wheel.add(plate, back);
    this.buildWheel();
    this.buildLeads();
    this.buildFrame();
    this.buildArm();

    // Alvéoles : une collerette par note, dessinée au pixel sur un simple carré.
    const hue = (s) => trackColors[s.track] ?? new THREE.Color(0xffffff);
    const n = seats.length;
    const cups = new THREE.BufferGeometry();
    const [pos, at, tint] = [new Float32Array(n * 12), new Float32Array(n * 16), new Float32Array(n * 12)];
    const index = new Uint32Array(n * 6);
    seats.forEach((s, i) => {
      const [x, y, w] = [s.r * Math.cos(s.a), s.r * Math.sin(s.a), s.ball * 1.22];
      const c = hue(s);
      for (let k = 0; k < 4; k++) {
        const [u, v] = [k & 1 ? 1 : -1, k & 2 ? 1 : -1];
        pos.set([x + u * w, y + v * w, face + 0.004], (i * 4 + k) * 3);
        at.set([u * 1.22, v * 1.22, s.time, s.ball], (i * 4 + k) * 4);
        tint.set([c.r, c.g, c.b], (i * 4 + k) * 3);
      }
      const b = i * 4;
      index.set([b, b + 1, b + 3, b, b + 3, b + 2], i * 6);
    });
    cups.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    cups.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 12).map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
    cups.setAttribute('seat', new THREE.BufferAttribute(at, 4));
    cups.setAttribute('tint', new THREE.BufferAttribute(tint, 3));
    cups.setIndex(new THREE.BufferAttribute(index, 1));
    this.cups = new THREE.Mesh(cups, rosaceCups(base.standard({ color: 0xffffff, roughness: 0.3, metalness: 1 }), this.u));
    this.cups.name = 'alvéoles';
    this.cups.receiveShadow = true;
    this.wheel.add(this.cups);

    // Billes : des calottes tournées vers la salle, un peu plus d'une demi-sphère (on ne passe jamais derrière).
    const [seat, when, color] = [new Float32Array(n * 4), new Float32Array(n * 4), new Float32Array(n * 4)];
    seats.forEach((s, i) => {
      const c = hue(s);
      seat.set([s.r, s.a, s.ball, s.off], i * 4);
      when.set([s.time, s.end, s.release, rosace.lanes[s.lane].start], i * 4);
      color.set([c.r, c.g, c.b, s.force], i * 4);
    });
    this.leave = new THREE.InstancedBufferAttribute(new Float32Array(n).fill(1e9), 1);
    const fine = n < 3500 ? [18, 8] : n < 9000 ? [14, 6] : [10, 4];
    const dome = new THREE.SphereGeometry(1, fine[0], fine[1], 0, Math.PI * 2, 0, Math.PI * 0.62).rotateX(Math.PI / 2);
    const arm = { arm: rosace.arm, lift: o.lift, fall: o.fall, depth: face + 0.17, face: face + 0.35 * rosace.ball, foot: (o.foot - center[1]) / Math.cos(o.tilt) };
    this.beads = new THREE.InstancedMesh(dome, rosaceBeads(base.physical({ color: 0xffffff, roughness: paper ? 0.82 : 0.08, metalness: 0, clearcoat: paper ? 0 : 1, clearcoatRoughness: 0.03 }), this.u, { seat, when, color, leave: this.leave }, arm), n);
    const one = new THREE.Matrix4();
    for (let i = 0; i < n; i++) this.beads.setMatrixAt(i, one);
    this.beads.frustumCulled = false;
    this.beads.receiveShadow = true;
    this.beads.name = 'billes de verre';
    this.beads.userData.spread = { radius: rosace.R + 1, scale: rosace.ball }; // (voir lod.js : leur place n'est connue que du GPU)
    this.beads.userData.fx = true; // posées par le GPU : rien à fusionner ni à contrôler ici
    this.group.add(this.beads);
    // La roue n'arrête pas le contre-jour comme un écran : il la traverse (rosaceSlide.js).
    for (const o of [...this.wheel.children, this.beads]) o.layers.set(ROSE_LAYER);
    this.update(rosace.first - 10);
  }

  /** Jante dentée, cercles, moyeu et rayons du dos. */
  buildWheel() {
    const { R, inner, options: o } = this.model;
    const { face } = o;
    const kit = new Kit();
    const { brass, dark, steel } = this.look;
    // Jante : un cercle de laiton mouluré, puis la couronne dentée.
    kit.add(brass, toZ(turn([[R - 0.21, face], [R - 0.2, face + 0.035], [R - 0.17, face + 0.05], [R - 0.14, face + 0.03], [R - 0.07, face + 0.03], [R - 0.05, face + 0.045], [R - 0.02, face + 0.03], [R, face - 0.02], [R, face - 0.13], [R - 0.21, face - 0.13]].reverse(), { segments: 240 })));
    const shape = new THREE.Shape();
    const w = TOOTH;
    shape.moveTo(-0.29 * w, -0.012);
    shape.lineTo(-0.27 * w, 0.02);
    shape.lineTo(-0.14 * w, 0.075);
    shape.lineTo(0.14 * w, 0.075);
    shape.lineTo(0.27 * w, 0.02);
    shape.lineTo(0.29 * w, -0.012);
    const tooth = new THREE.ExtrudeGeometry(shape, { depth: 0.09, bevelEnabled: false }).translate(0, R, face - 0.12);
    for (let i = 0; i < this.teeth; i++) kit.add(brass, tooth.clone().rotateZ((i / this.teeth) * Math.PI * 2));
    // Moyeu : un bossage étagé, ses boulons, ses pétales découpés.
    const h = inner - 0.12;
    kit.add(brass, toZ(turn([[h, face], [h, face + 0.03], [h - 0.03, face + 0.045], [h - 0.07, face + 0.03], [h * 0.62, face + 0.03], [h * 0.6, face + 0.06], [h * 0.42, face + 0.075], [h * 0.4, face + 0.05], [0.13, face + 0.05], [0.13, face - 0.2], [h, face - 0.2]], { segments: 96 })));
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      kit.add(dark, new THREE.CylinderGeometry(h * 0.062, h * 0.062, 0.02, 20).rotateX(Math.PI / 2).translate(h * 0.76 * Math.cos(a), h * 0.76 * Math.sin(a), face + 0.032));
      kit.add(steel, toZ(cylinder(0.018, 0.03, 0.005, 6)).translate(h * 0.51 * Math.cos(a + 0.26), h * 0.51 * Math.sin(a + 0.26), face + 0.072));
    }
    // Au dos : des rayons en T, qui tiennent le plateau.
    for (let i = 0; i < 12; i++) kit.add(dark, rbox(R - h - 0.15, 0.09, 0.1, 0.01).translate((R + h - 0.15) / 2, 0, face - THICK - 0.05).rotateZ((i / 12) * Math.PI * 2));
    for (const m of kit.build(this.wheel, 'roue')) m.castShadow = true;
  }

  /** Les plombs du vitrail : un filet de laiton le long de chaque frontière entre deux voix. */
  buildLeads() {
    const { voices, bars, arm, options: o } = this.model;
    const n = bars * 5;
    const [pos, index] = [[], []];
    const edge = voices.slice(0, -1).map((v) => Array.from({ length: n + 1 }, (_, i) => v.band((i / n) * bars)));
    const next = voices.slice(1).map((v) => Array.from({ length: n + 1 }, (_, i) => v.band((i / n) * bars)));
    edge.forEach((line, k) => {
      let before = -1;
      line.forEach(([far, near], i) => {
        // (Une voix qui se tait n'a plus de bande : son plomb rejoint celui de la voisine, il s'arrête là.)
        const own = far - near > 0.05 && next[k][i][0] - next[k][i][1] > 0.004;
        if (!own) return void (before = -1);
        const r = (near + next[k][i][0]) / 2;
        const a = arm + (i / n) * 2 * Math.PI;
        const w = 0.009;
        const at = pos.length / 3;
        for (const [d, z] of [[w, 0], [w * 0.5, 0.014], [-w * 0.5, 0.014], [-w, 0]]) pos.push((r + d) * Math.cos(a), (r + d) * Math.sin(a), o.face + z);
        if (before >= 0) for (let j = 0; j < 3; j++) index.push(before + j, at + j, before + j + 1, before + j + 1, at + j, at + j + 1);
        before = at;
      });
    });
    if (!index.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    const leads = new THREE.Mesh(g, this.look.gold);
    leads.name = 'plombs';
    leads.receiveShadow = true;
    this.wheel.add(leads);
  }

  /** Axe, palier et chevalet, derrière ; pignon d'entraînement au pied. */
  buildFrame() {
    const { center, R, side, options: o } = this.model;
    const { iron, steel, brass, dark } = this.look;
    const kit = new Kit();
    const [cx, cy, cz] = center;
    const zb = cz - 0.97;
    // (Le chevalet est d'aplomb : il est construit dans le repère du plateau de scène, pas dans celui de la roue.)
    const frame = (this.frame = new THREE.Group());
    frame.name = 'chevalet';
    this.group.parent.add(frame);
    const back = [cx, cy + (zb - cz) * Math.tan(o.tilt), zb];
    kit.add(steel, rod(back, [cx, cy + 0.22 * Math.sin(o.tilt), cz + 0.22], 0.085, 28));
    kit.add(iron, toZ(ring(0.27, 0.115, 0.3, 0.03, 40)).translate(...back));
    kit.add(brass, toZ(ring(0.3, 0.2, 0.08, 0.02, 40)).translate(back[0], back[1], back[2] + 0.13));
    // Pieds aussi écartés que possible, mais jamais sur la rainure d'une conduite d'air.
    const wide = Math.min(2.6, R * 0.45);
    const clear = (v) => Math.min(...[-1, 1].map((s) => this.offGrooves(cx + s * v, zb)));
    const spreads = Array.from({ length: 12 }, (_, i) => wide - i * 0.1);
    const spread = spreads.find((v) => clear(v) > 0.45) ?? spreads.reduce((a, b) => (clear(b) > clear(a) ? b : a));
    for (const s of [-1, 1]) {
      const foot = [cx + s * spread, 0.05, zb];
      kit.add(iron, rod([cx + s * 0.16, back[1] - 0.2, zb], foot, 0.075, 18));
      kit.add(iron, rbox(0.55, 0.07, 0.4, 0.012).translate(foot[0], 0.035, zb));
      for (const [dx, dz] of [[-0.2, -0.13], [0.2, -0.13], [-0.2, 0.13], [0.2, 0.13]]) kit.add(steel, cylinder(0.022, 0.04, 0.005, 6).translate(foot[0] + dx, 0.085, zb + dz));
      kit.add(brass, rod([foot[0] - s * 0.02, 0.3, zb], [foot[0] - s * 0.035, 0.42, zb], 0.09, 20));
    }
    for (const f of [0.35, 0.68]) kit.add(iron, rod([cx - spread * f - 0.05, back[1] * (1 - f), zb], [cx + spread * f + 0.05, back[1] * (1 - f), zb], 0.035, 12));
    kit.build(frame, 'chevalet');

    // Le pignon : au bas de la roue, vers le dehors, sur son propre pied.
    const p = (this.pinion = { teeth: 18, at: -Math.PI / 2 + side * 0.42 });
    p.r = (p.teeth * TOOTH) / (2 * Math.PI);
    const d = R + p.r + 0.052;
    const [px, py] = [d * Math.cos(p.at), d * Math.sin(p.at)];
    p.group = new THREE.Group();
    p.group.name = 'pignon';
    p.group.position.set(px, py, 0);
    this.group.add(p.group);
    const gear = new Kit();
    const zg = o.face - 0.075;
    gear.add(steel, toZ(ring(p.r - 0.01, p.r * 0.62, 0.1, 0.01, 48)).translate(0, 0, zg));
    gear.add(steel, toZ(cylinder(0.11, 0.16, 0.02, 24)).translate(0, 0, zg));
    for (let i = 0; i < 5; i++) gear.add(steel, rbox(p.r * 0.62, 0.05, 0.05, 0.01).translate(p.r * 0.36, 0, zg).rotateZ((i / 5) * Math.PI * 2));
    const t = new THREE.Shape([[-0.043, -0.012], [-0.036, 0.025], [-0.018, 0.062], [0.018, 0.062], [0.036, 0.025], [0.043, -0.012]].map((q) => new THREE.Vector2(...q)));
    for (let i = 0; i < p.teeth; i++) gear.add(steel, new THREE.ExtrudeGeometry(t, { depth: 0.09, bevelEnabled: false }).translate(0, p.r - 0.005, zg - 0.045).rotateZ((i / p.teeth) * Math.PI * 2));
    gear.build(p.group, 'pignon');
    // Son axe, et le pied qui le porte : d'aplomb, donc dans le repère de la scène.
    const world = (x, y, z) => new THREE.Vector3(x, y, z).applyAxisAngle(new THREE.Vector3(1, 0, 0), -o.tilt).add(this.group.position).toArray();
    const stand = new Kit();
    const [a, b] = [world(px, py, zg + 0.12), world(px, py, zg - 0.5)];
    stand.add(steel, rod(a, b, 0.045, 18));
    const hold = world(px, py, zg - 0.4);
    stand.add(iron, rbox(0.3, 0.3, 0.16, 0.03).translate(...hold));
    stand.add(iron, rod([hold[0], hold[1] - 0.1, hold[2]], [hold[0], 0.04, hold[2]], 0.08, 18));
    stand.add(iron, rbox(0.6, 0.06, 0.42, 0.012).translate(hold[0], 0.03, hold[2]));
    stand.add(brass, cylinder(0.12, 0.05, 0.01, 24).translate(hold[0], 0.09, hold[2]));
    stand.build(frame, 'pied du pignon');
  }

  /** Bras : cinq rigoles entre deux flasques, tenues par le bout de l'axe et par le mât des tubes. */
  buildArm() {
    const { arm, up, lanes, ball, step, inner, center, options: o } = this.model;
    const { brass, dark, steel, glass, iron } = this.look;
    const depth = o.face + 0.17;
    const dir = [Math.cos(arm), Math.sin(arm)];
    const nor = [-Math.sin(arm) * up, Math.cos(arm) * up]; // vers le haut
    const at = (along, h, z = depth) => [dir[0] * along + nor[0] * h, dir[1] * along + nor[1] * h, z];
    const kit = new Kit();
    const r = Math.max(0.006, ball * 0.16);
    const most = lanes.at(-1).start;
    const half = ((lanes.length - 1) / 2) * step;
    // Un rail sous chaque file, un devant qui la tient contre la roue ; le côté de la roue reste ouvert.
    lanes.forEach((l, i) => {
      const h = (i - (lanes.length - 1) / 2) * step;
      kit.add(brass, rod(at(inner - 0.05, h - ball - r * 1.4), at(l.start - ball * 2.1, h - ball - r * 1.4), r, 8)); // (la bille monte juste après son bout)
    });
    const [low, high] = [-half - ball - 0.05, half + ball + 0.05];
    const front = depth + ball + 0.035;
    for (const h of [low, high]) kit.add(dark, rod(at(0.12, h * 1.15, front), at(most, h * 1.15, front), 0.02, 12));
    // Des étriers les relient à la main courante et portent les rails par devant.
    const n = Math.round((most - inner) / 0.62);
    for (let i = 0; i <= n; i++) {
      const s = inner + ((most - inner - 0.1) * i) / n;
      kit.add(steel, rod(at(s, low * 1.15, front), at(s, high * 1.15, front), 0.009, 8));
      lanes.forEach((l, k) => {
        const h = (k - (lanes.length - 1) / 2) * step - ball - r * 1.4;
        if (s < l.start - ball * 2.2) kit.add(steel, rod(at(s, h, front), at(s, h, depth), 0.0055, 6));
      });
    }
    // La tête du bras : un disque fixe, sur le bout de l'axe.
    kit.add(brass, toZ(turn([[0, front + 0.05], [0.09, front + 0.045], [0.12, front + 0.02], [Math.max(0.24, high * 1.25), front + 0.012], [Math.max(0.26, high * 1.3), front - 0.03], [0.1, front - 0.03], [0.1, 0.16]].reverse(), { segments: 64 })));
    // Les tubes de verre, leurs coudes, le mât qui les tient, le coffre d'où montent les billes.
    const floor = -center[1] / Math.cos(o.tilt);
    const foot = floor + o.foot;
    const R = ball * 1.3 + 0.004;
    const tops = lanes.map((l, i) => at(l.start, (i - (lanes.length - 1) / 2) * step));
    const drop = ball * 1.06 + (R + 0.022) * Math.tan(arm > Math.PI / 2 ? Math.PI - arm : arm) + 0.045; // la collerette reste sous la bille qui part sur le bras
    for (const p of tops) {
      kit.add(glass, new THREE.CylinderGeometry(R, R, p[1] - drop + 0.01 - foot, 20, 1, true).translate(p[0], (p[1] - drop + 0.01 + foot) / 2, depth));
      kit.add(brass, toZ(ring(R + 0.022, R - 0.001, 0.05, 0.008, 28)).rotateX(-Math.PI / 2).translate(p[0], p[1] - drop, depth));
      for (let y = foot + 1.4; y < p[1] - 0.6; y += 1.9) kit.add(brass, toZ(ring(R + 0.014, R + 0.0005, 0.03, 0.006, 24)).rotateX(-Math.PI / 2).translate(p[0], y, depth));
    }
    const [x0, x1] = [Math.min(...tops.map((p) => p[0])), Math.max(...tops.map((p) => p[0]))];
    const mast = [(x0 + x1) / 2, depth - R - 0.12];
    const over = tops[2][1] + (2 * step) / Math.abs(dir[0]) + ball * 1.1 + 0.05; // la traverse enjambe les deux files du haut
    kit.add(iron, rod([mast[0], foot - 0.2, mast[1]], [mast[0], over + 0.05, mast[1]], 0.05, 18));
    for (let y = foot + 1.4; y < tops[0][1] - 0.6; y += 1.9) kit.add(iron, rbox(x1 - x0 + 0.3, 0.05, 0.03, 0.008).translate(mast[0], y, depth - R - 0.045));
    kit.add(dark, rod([mast[0], over, mast[1]], [mast[0], over, front], 0.024, 12));
    kit.add(dark, rod([mast[0], over, front], at((mast[0] - 0) / dir[0], high * 1.15, front), 0.02, 12));
    for (const m of kit.build(this.group, 'bras')) if (m.material !== glass) m.castShadow = true;
    // Le coffre, d'aplomb, sur quatre pieds.
    const base_ = new Kit();
    const zf = center[2] + depth * Math.cos(o.tilt) - foot * Math.sin(o.tilt);
    const w = x1 - x0 + 0.62;
    base_.add(iron, rbox(w, o.foot + 0.08, 0.62, 0.03).translate(center[0] + mast[0], (o.foot + 0.16) / 2, zf - 0.04));
    // (Il enjambe une conduite d'air : chaque pied évite les rainures, telles que la vue les a tracées.)
    for (const way of [1, -1])
      for (const z of [zf - 0.26, zf + 0.18]) {
        const inward = Array.from({ length: 16 }, (_, i) => center[0] + mast[0] - way * (w / 2 - 0.07 - i * 0.05));
        const x = inward.find((q) => this.offGrooves(q, z) > 0.2) ?? inward.reduce((a, b) => (this.offGrooves(b, z) > this.offGrooves(a, z) ? b : a));
        base_.add(dark, rod([x, 0, z], [x, 0.05, z], 0.045, 18));
      }
    base_.add(brass, rbox(w + 0.05, 0.03, 0.67, 0.008).translate(center[0] + mast[0], o.foot + 0.13, zf - 0.04));
    base_.build(this.frame, 'coffre');
  }

  /** Distance d'un point du plancher (repère de la roue) à la rainure la plus proche, telle que la vue l'a tracée. */
  offGrooves(x, z) {
    const { site } = this.model;
    const p = [site.x + Math.cos(site.yaw) * x + Math.sin(site.yaw) * z, site.z - Math.sin(site.yaw) * x + Math.cos(site.yaw) * z];
    return Math.min(9, ...this.grooves.map(([a, b]) => { const q = nearestOnSegment([a[0], a[2]], [b[0], b[2]], p); return Math.hypot(q[0] - p[0], q[1] - p[1]); }));
  }

  /** La chute est prête (models/cascade.js) : la roue s'emballera, chaque bille la quittera à son heure. null : elle n'a pas lieu. */
  release(start) {
    if (this.fall === start) return;
    this.fall = start;
    this.leave.array.fill(1e9);
    start?.gone.forEach((s, i) => (this.leave.array[i] = this.model.last + s));
    this.leave.needsUpdate = true;
  }

  /** État à l'instant t : tout le reste s'en déduit dans les programmes. */
  update(t) {
    const { model, u, pinion } = this;
    const turn_ = model.angle(t) + (this.fall ? spinAt(t - model.last, this.fall.way).turn : 0);
    const jump = this._t === undefined || Math.abs(t - this._t) > 0.12;
    u.uBefore.value.set(jump ? t : this._t, jump ? turn_ : this._turn);
    u.uNow.value.set(t, turn_);
    this._t = t;
    this._turn = turn_;
    this.wheel.rotation.z = turn_;
    // Le pignon engrène : une dent de l'un dans un creux de l'autre, au point de contact.
    const n = this.teeth / pinion.teeth;
    pinion.group.rotation.z = pinion.at + Math.PI / 2 + n * (pinion.at - Math.PI / 2 - turn_) - Math.PI / pinion.teeth;
  }

  dispose() {
    this.site.removeFromParent();
  }
}
