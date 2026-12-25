import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { barDip, barState, malletAngle } from '../models/marimba.js';
import { mat, instanceGlow } from '../render/materials.js';
import { LUTHIER_WOODS, lathe, rod, roundedBox, V } from './parts.js';
import { softCylinder } from './machineKit.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const OFF = [0, 0, 0];

/**
 * Rendu du marimba de concert (voir marimba.js) : lames de palissandre en deux rangs, posées
 * sur des longerons entre deux joues de bois, résonateurs de laiton dont les pieds dessinent une
 * courbe, piètement d'acier. Lames et résonateurs sont instanciés (un appel de rendu chacun).
 */
export class MarimbaView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const g = this.group;
    const o = model.options;
    const { bars } = model;
    const n = bars.length;
    const half = model.width / 2;
    const brass = mat.brass();
    const steel = mat.steel();
    const dark = mat.gunmetal();
    const finish = model.variant % 3;
    const cheekMat = finish === 1 ? mat.lacquer(0x0a0a0d, 0.2) : mat.wood(finish === 2 ? 0x9a6a3a : 0x4a2414);

    // Lames : une boîte aux arêtes cassées, à la taille de la plus grande, mise à l'échelle.
    const ref = { w: Math.max(...bars.map((b) => b.width)), l: o.lenLow };
    const barGeo = roundedBox(ref.w, o.thick, ref.l, 0.006).geometry.clone().translate(0, -o.thick / 2, 0);
    barGeo.setAttribute('instanceGlow', new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3));
    this.bars = new THREE.InstancedMesh(barGeo, instanceGlow(mat.wood(finish === 2 ? 0xa8552c : 0x8a3a1e)), n);
    this.ref = ref;

    // Résonateurs : même tube de laiton, étiré à la longueur de chacun, sous le milieu de sa lame.
    const r = Math.min(...bars.map((b) => b.width)) * 0.4;
    const tubeGeo = lathe([[r * 0.7, 0], [r, 0.012], [r, 0.985], [r * 0.86, 1], [r * 0.86, 0.9]], 20, brass).geometry;
    const tubes = new THREE.InstancedMesh(tubeGeo, brass, n);
    for (const mesh of [this.bars, tubes]) {
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.userData.unfold = true; // pièces solides : l'export et le contrôle des collisions les déplient
      g.add(mesh);
    }
    const under = o.barTop - o.thick - 0.055; // haut des tubes, sous les longerons
    const tubeZ = (b) => (b.sharp ? -0.13 : 0.12);
    bars.forEach((b, i) => tubes.setMatrixAt(i, _m.compose(_p.set(b.x, under - b.tube, tubeZ(b)), _q.identity(), _s.set(1, b.tube, 1))));

    // Longerons : deux sous chaque rang ; ceux des altérations sont plus hauts.
    const railX = half - 0.07;
    const rails = [
      [o.barTop - o.thick - 0.014, 0.25],
      [o.barTop - o.thick - 0.014, 0.02],
      [o.barTop + o.sharpRise - o.thick - 0.014, -0.02],
      [o.barTop + o.sharpRise - o.thick - 0.014, -0.23],
    ];
    for (const [y, z] of rails) g.add(rod(V(-railX, y, z), V(railX, y, z), 0.011, steel, 10, { exact: true }));
    // Barres qui portent les résonateurs, derrière chaque rang de tubes.
    for (const z of [0.12 + r + 0.008, -0.13 - r - 0.008]) g.add(rod(V(-railX, under - 0.06, z), V(railX, under - 0.06, z), 0.007, dark, 8, { exact: true }));

    // Joues, pieds et entretoises.
    for (const s of [-1, 1]) {
      const cheek = roundedBox(0.07, 0.2, 0.66, 0.03, cheekMat);
      cheek.position.set(s * (half - 0.035), o.barTop - 0.09, 0);
      g.add(cheek);
      if (model.mounted) {
        // Dans la machine unique : les joues descendent jusqu'au châssis, sans pieds.
        const panel = roundedBox(0.06, o.barTop - 0.18, 0.56, 0.015, mat.wood(LUTHIER_WOODS.walnut));
        panel.position.set(s * (half - 0.035), (o.barTop - 0.18) / 2, 0);
        g.add(panel);
        continue;
      }
      for (const z of [-0.24, 0.24]) {
        g.add(rod(V(s * (half - 0.035), 0.03, z), V(s * (half - 0.035), o.barTop - 0.18, z), 0.022, dark, 12));
        const shoe = new THREE.Mesh(softCylinder(0.045, 0.055, 0.03, 16), mat.rubber());
        shoe.position.set(s * (half - 0.035), 0.015, z);
        g.add(shoe);
      }
      g.add(rod(V(s * (half - 0.035), 0.2, -0.24), V(s * (half - 0.035), 0.2, 0.24), 0.014, steel, 10));
    }
    if (model.mounted) {
      const sole = roundedBox(2 * half, 0.1, 0.6, 0.015, mat.wood(LUTHIER_WOODS.walnut));
      sole.position.set(0, 0.05, 0);
      g.add(sole);
    } else g.add(rod(V(-half + 0.035, 0.12, -0.24), V(half - 0.035, 0.12, -0.24), 0.016, steel, 10));

    // Sans billes : une mailloche par lame jouée, articulée derrière le châssis.
    this.mallets = [];
    if (model.row) this.attachRow();
    else {
      const [py, pz] = [o.barTop + 0.16, -0.5];
      g.add(rod(V(-railX, py, pz), V(railX, py, pz), 0.012, dark, 10));
      for (const s of [-1, 1]) g.add(rod(V(s * railX, py, pz), V(s * railX, o.barTop - 0.05, -0.3), 0.014, dark, 10));
      const head = new THREE.SphereGeometry(0.03, 18, 12);
      for (const b of bars.filter((x) => x.hits.length)) {
        const arm = new THREE.Group();
        arm.position.set(b.x, py, pz);
        const tip = V(0, b.top + 0.03 - py, (b.sharp ? o.sharpHit : o.hit) - 0.12 - pz);
        const ball = new THREE.Mesh(head, mat.rubber());
        ball.position.copy(tip);
        arm.add(rod(V(0, 0, 0), tip, 0.006, mat.paleWood(), 8), ball);
        g.add(arm);
        this.mallets.push({ arm, bar: b });
      }
    }
    this.update(-100);
  }

  update(t) {
    const m = this.model;
    this.rowView?.update(t);
    const glow = this.bars.geometry.attributes.instanceGlow;
    m.bars.forEach((b, i) => {
      this.bars.setMatrixAt(i, _m.compose(_p.set(b.x, b.top - Math.max(0, barDip(m, b, t)), b.z), _q.identity(), _s.set(b.width / this.ref.w, 1, b.length / this.ref.l)));
      const { pulse, track } = barState(m, b, t);
      const c = pulse > 0.003 && track >= 0 ? this.trackColors[track] : null;
      glow.setXYZ(i, ...(c ? [c.r, c.g, c.b].map((v) => v * 1.3 * pulse) : OFF));
    });
    this.bars.instanceMatrix.needsUpdate = true;
    glow.needsUpdate = true;
    for (const { arm, bar } of this.mallets) arm.rotation.x = -malletAngle(m, bar, t);
  }
}
