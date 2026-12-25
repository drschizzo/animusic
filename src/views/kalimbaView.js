import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { tineAngle, tineState, malletAngle } from '../models/kalimba.js';
import { mat, fx } from '../render/materials.js';
import { plinth, lamp, rod, roundedBox, V } from './parts.js';
import { softCylinder, nut } from './machineKit.js';
import { springSum } from '../core/util.js';

/**
 * Rendu du kalimba (voir kalimba.js) : une caisse de résonance en bois dressée sur deux pieds,
 * percée d'une rosace ; devant elle, les lames d'acier, tenues par une barre de pression
 * boulonnée (devant) et un chevalet de laiton (derrière). Seule la partie libre d'une lame,
 * au-dessus de la barre, vibre. Les lames et leurs lueurs sont instanciées (deux maillages). Sans
 * billes, une mailloche par lame, sur une barre sous la caisse.
 */
export class KalimbaView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const g = this.group;
    const o = model.options;
    const tines = model.tines;
    const chrome = mat.chrome();
    const steel = mat.steel();
    const brass = mat.brass();
    const dark = mat.gunmetal();
    const wood = mat.wood(0x8a4a22);
    const baseH = 0.35;
    const base = plinth(model.width, 0.9, baseH, { color: 0xffb35c, mounted: model.mounted });
    this.led = base.led;
    g.add(base.group);
    const floor = baseH + 0.027;

    // Caisse de résonance cintrée, derrière le plan des lames : son dessus suit le V des lames
    // (une arche au-dessus de leurs bouts) ; corps de bois sombre, panneau de façade plus clair.
    const half = Math.max(...tines.map((t) => Math.abs(t.x))) + 0.16;
    const boxBottom = o.barY - o.tail - 0.42;
    const boxTop = model.top + 0.1;
    const arch = (x, top, edge, h) => edge + (top - edge) * (1 - (x / h) ** 2);
    // Bord de l'arche : assez haut pour passer 6 cm au-dessus du bout de chaque lame.
    let edgeTop = boxBottom + 0.5;
    for (const t of tines) {
      const k = 1 - (t.x / half) ** 2;
      if (k < 1) edgeTop = Math.max(edgeTop, (t.tip + 0.06 - boxTop * k) / (1 - k));
    }
    const zFront = -0.03;
    const depth = 0.17;
    const outline = (h, bottom, top, edge, r) => {
      const sh = new THREE.Shape();
      sh.moveTo(-h + r, bottom);
      sh.lineTo(h - r, bottom);
      sh.quadraticCurveTo(h, bottom, h, bottom + r);
      sh.lineTo(h, edge);
      for (let k = 1; k <= 24; k++) {
        const x = h - (2 * h * k) / 24;
        sh.lineTo(x, arch(x, top, edge, h));
      }
      sh.lineTo(-h, bottom + r);
      sh.quadraticCurveTo(-h, bottom, -h + r, bottom);
      return sh;
    };
    const darkWood = mat.wood(0x4a2414);
    const bevel = 0.012;
    const body = new THREE.Mesh(
      new THREE.ExtrudeGeometry(outline(half - bevel, boxBottom + bevel, boxTop - bevel, edgeTop - bevel, 0.05), { depth: depth - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 8 }),
      darkWood,
    );
    body.position.z = zFront - depth + bevel;
    body.castShadow = body.receiveShadow = true;
    // Panneau de façade incrusté, 3 cm en retrait du bord.
    const inset = 0.035;
    const panel = new THREE.Mesh(new THREE.ExtrudeGeometry(outline(half - inset, boxBottom + inset, boxTop - inset, edgeTop - inset, 0.03), { depth: 0.003, bevelEnabled: false, curveSegments: 8 }), wood);
    panel.position.z = zFront;
    panel.receiveShadow = true;
    g.add(body, panel);
    const face = zFront + 0.003; // devant du panneau
    // Rosace sous la barre : trou sombre cerclé de laiton.
    const holeY = o.barY - o.tail - 0.16;
    const hole = new THREE.Mesh(new THREE.CircleGeometry(0.085, 40), mat.bore());
    hole.position.set(0, holeY, face + 0.001);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.008, 8, 40), brass);
    ring.position.set(0, holeY, face + 0.004);
    g.add(hole, ring);
    // Pied : deux montants, une traverse, deux jambes de force vers l'arrière.
    const zLeg = zFront - depth / 2;
    const legX = half - 0.14;
    const brace = floor + (boxBottom - floor) * 0.45;
    for (const s of [-1, 1]) {
      const x = s * legX;
      g.add(rod(V(x, floor, zLeg), V(x, boxBottom + 0.02, zLeg), 0.03, dark, 12));
      const foot = new THREE.Mesh(softCylinder(0.08, 0.1, 0.03, 18), dark);
      foot.position.set(x, floor + 0.015, zLeg);
      g.add(foot);
      g.add(rod(V(x, floor + 0.02, zLeg - 0.3), V(x, brace + 0.25, zLeg - 0.02), 0.018, dark, 10));
      const shoe = new THREE.Mesh(softCylinder(0.05, 0.06, 0.02, 14), dark);
      shoe.position.set(x, floor + 0.01, zLeg - 0.3);
      g.add(shoe);
    }
    g.add(rod(V(-legX, brace, zLeg), V(legX, brace, zLeg), 0.02, dark, 10));

    // Barre de pression devant les lames, boulonnée dans la caisse ; chevalet derrière, une
    // tige de laiton sur un sabot de bois.
    const xs = tines.map((t) => t.x).sort((a, b) => a - b);
    const xa = xs[0] - 0.08;
    const xb = xs[xs.length - 1] + 0.08;
    const barZ = 0.0145;
    // Rayons exacts : la barre et le chevalet viennent au contact des lames, sans y entrer.
    g.add(rod(V(xa, o.barY, barZ), V(xb, o.barY, barZ), 0.014, chrome, 14, { exact: true }));
    for (const x of [xa, xb]) g.add(rod(V(x, o.barY, barZ), V(x, o.barY, face), 0.008, dark, 8));
    // Boulons de la barre, entre deux lames : au milieu et vers les bouts.
    const gaps = xs.slice(1).map((x, i) => (x + xs[i]) / 2);
    const bolts = gaps.length ? [...new Set([gaps[0], gaps[Math.floor(gaps.length / 2)], gaps[gaps.length - 1]])] : [];
    for (const x of bolts) {
      const head = new THREE.Mesh(nut(0.011, 0.008).rotateX(Math.PI / 2), steel);
      head.position.set(x, o.barY, barZ + 0.014);
      g.add(head);
    }
    const bridgeZ = -o.thick - 0.0075;
    g.add(rod(V(xa, o.barY + 0.04, bridgeZ), V(xb, o.barY + 0.04, bridgeZ), 0.007, brass, 10, { exact: true }));
    // Sabot : du panneau jusque sous la tige.
    const saddle = roundedBox(xb - xa, 0.03, bridgeZ - 0.007 - face, 0.002, darkWood);
    saddle.position.set((xa + xb) / 2, o.barY + 0.04, (bridgeZ - 0.007 + face) / 2);
    g.add(saddle);

    // Grelots (comme sur une mbira) : anneaux de laiton enfilés sur une tige sous la rosace ;
    // ils frémissent à chaque note.
    const buzzY = holeY - 0.15;
    const buzzZ = 0.02; // assez devant le panneau : un anneau qui tourne n'y touche jamais
    const buzzHalf = Math.min(0.24, half - 0.2);
    g.add(rod(V(-buzzHalf, buzzY, buzzZ), V(buzzHalf, buzzY, buzzZ), 0.004, brass, 8, { exact: true }));
    for (const x of [-buzzHalf, buzzHalf]) g.add(rod(V(x, buzzY, buzzZ), V(x, buzzY, face), 0.005, brass, 8));
    const rings = 6;
    this.buzz = new THREE.InstancedMesh(new THREE.TorusGeometry(0.03, 0.005, 8, 28).rotateY(Math.PI / 2), brass, rings);
    this.buzz.castShadow = true;
    this.buzz.frustumCulled = false;
    this.buzz.userData.unfold = true;
    g.add(this.buzz);
    this.buzzRings = Array.from({ length: rings }, (_, k) => ({ x: -buzzHalf + 0.05 + ((2 * buzzHalf - 0.1) * k) / (rings - 1), phase: k * 1.7 }));
    this.buzzAt = [buzzY, buzzZ];
    this.allHits = tines.flatMap((t) => t.hits).sort((a, b) => a.time - b.time);

    // Lames : queues fixes sous la barre, parties libres au-dessus (elles vibrent).
    const unit = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, -0.5);
    const n = tines.length;
    const tails = new THREE.InstancedMesh(unit, chrome, n);
    const free = (this.free = new THREE.InstancedMesh(unit, chrome, n));
    // Bout arrondi : un demi-disque d'acier prolonge la partie libre, qui s'arrête d'autant.
    const capGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 20, 1, false, Math.PI / 2, Math.PI).rotateX(Math.PI / 2).translate(0, 0, -0.5); // demi-disque vers +y
    const caps = (this.caps = new THREE.InstancedMesh(capGeo, chrome, n));
    for (const mesh of [tails, free, caps]) {
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      mesh.userData.unfold = true; // pièces solides : l'export et le contrôle des collisions les déplient
      g.add(mesh);
    }
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    tines.forEach((t, i) => tails.setMatrixAt(i, m4.compose(V(t.x, o.barY - o.tail, 0), q, V(t.width, o.tail, o.thick))));
    // Repères gravés sur la queue des Do, comme sur un vrai kalimba.
    const dot = new THREE.CircleGeometry(1, 20);
    const engraved = mat.bore();
    for (const t of tines)
      if (t.midi % 12 === 0) {
        const mark = new THREE.Mesh(dot, engraved);
        mark.scale.setScalar(t.width * 0.22);
        mark.position.set(t.x, o.barY - o.tail * 0.5, 0.0006);
        g.add(mark);
      }
    // Lueur sur la moitié basse de la partie libre (le haut est frappé).
    const glowGeo = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0.001);
    const glow = (this.glow = fx(new THREE.InstancedMesh(glowGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), n)));
    glow.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    glow.frustumCulled = false;
    g.add(glow);

    // Sans billes : mailloches sur une barre sous la caisse, tête décalée vers la lame.
    this.mallets = [];
    if (model.row) this.attachRow();
    else {
      const pivotY = o.barY - o.tail - 0.06;
      const zc = 0.042;
      g.add(rod(V(xa, pivotY, zc), V(xb, pivotY, zc), 0.012, dark, 10));
      for (const x of [xa, xb]) g.add(rod(V(x, pivotY, zc), V(x, pivotY, zFront), 0.01, dark, 8));
      const head = new THREE.SphereGeometry(0.026, 18, 12);
      const shaftMat = mat.paleWood();
      const rubber = mat.rubber();
      for (const t of tines) {
        const arm = new THREE.Group();
        arm.position.set(t.x, pivotY, zc);
        const L = t.tip - 0.05 - pivotY;
        const shaft = new THREE.Mesh(softCylinder(0.005, 0.005, L, 8), shaftMat);
        shaft.position.y = L / 2;
        const neck = new THREE.Mesh(softCylinder(0.005, 0.005, 0.02, 8).rotateX(Math.PI / 2), shaftMat);
        neck.position.set(0, L, -0.008);
        const ball = new THREE.Mesh(head, rubber);
        ball.position.set(0, L, 0.0275 - zc); // la tête vient au contact de la face avant de la lame
        arm.add(shaft, neck, ball);
        g.add(arm);
        this.mallets.push(arm);
      }
    }

    this.lamp = lamp(0xffffff, 0, 9, 1.6);
    this.lamp.position.set(0, o.barY + 0.3, 1.3);
    g.add(this.lamp);
    this._c = new THREE.Color();
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._s = new THREE.Vector3();
    this._p = new THREE.Vector3();
    this._t = new THREE.Vector3();
    this._q2 = new THREE.Quaternion();
    this.update(-100);
  }

  update(t) {
    const m = this.model;
    const o = m.options;
    this.rowView?.update(t);
    let energy = 0;
    m.tines.forEach((tine, i) => {
      // Rotation autour de la barre : un angle positif repousse le bout vers l'arrière (−z).
      this._q.setFromEuler(this._e.set(-tineAngle(m, tine, t), 0, 0));
      this._p.set(tine.x, o.barY, 0);
      const straight = tine.length - tine.width / 2;
      this.free.setMatrixAt(i, this._m.compose(this._p, this._q, this._s.set(tine.width, straight, o.thick)));
      // Bout arrondi : au sommet de la partie droite, dans le même mouvement.
      this._t.set(0, straight, 0).applyQuaternion(this._q).add(this._p);
      this.caps.setMatrixAt(i, this._m.compose(this._t, this._q, this._s.set(tine.width, tine.width, o.thick)));
      this.glow.setMatrixAt(i, this._m.compose(this._p, this._q, this._s.set(tine.width * 0.7, tine.length * 0.5, 1)));
      const { pulse, track } = tineState(m, tine, t);
      if (pulse > 0.003 && track >= 0) {
        this._c.copy(this.trackColors[track]).multiplyScalar(2.2 * pulse);
        this._lit = this.trackColors[track];
      } else this._c.setRGB(0, 0, 0);
      this.glow.setColorAt(i, this._c);
      energy += pulse;
      if (this.mallets[i]) this.mallets[i].rotation.x = malletAngle(m, tine, t);
    });
    this.free.instanceMatrix.needsUpdate = true;
    this.caps.instanceMatrix.needsUpdate = true;
    this.glow.instanceMatrix.needsUpdate = true;
    // Grelots : ils tournent un peu autour de leur tige à chaque note, et s'apaisent.
    const shake = springSum(this.allHits, t, { omega: 23, zeta: 0.12, amp: (h) => 0.25 * (0.4 + 0.6 * (h.velocity ?? 1)) });
    const [by, bz] = this.buzzAt;
    this.buzzRings.forEach((r, k) => {
      const a = shake * Math.sin(r.phase + 1.3) + 0.08 * shake * Math.sin(t * 31 + r.phase);
      this._q2.setFromEuler(this._e.set(a, 0, 0));
      // L'anneau pend sous la tige, qui passe dans son trou : il tourne autour d'elle.
      const d = 0.03 - 0.005 - 0.004; // rayon de l'anneau, moins son jonc et le rayon de la tige
      this._t.set(r.x, by - d * Math.cos(a), bz - d * Math.sin(a));
      this.buzz.setMatrixAt(k, this._m.compose(this._t, this._q2, this._s.set(1, 1, 1)));
    });
    this.buzz.instanceMatrix.needsUpdate = true;
    this.glow.instanceColor.needsUpdate = true;
    if (this._lit) {
      this.lamp.color.copy(this._lit);
      this.led.emissive.copy(this._lit);
    }
    energy = Math.min(1, energy / 2);
    this.lamp.intensity = 7 * energy;
    this.led.emissiveIntensity = 0.25 + 3 * energy;
  }
}
