import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { barDip, barState, malletAngle } from '../models/marimba.js';
import { mat, instanceGlow } from '../render/materials.js';
import { LUTHIER_WOODS, lathe, rod, roundedBox, V } from './parts.js';
import { Kit, rod as bar, softCylinder, toX, turn } from './machineKit.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const OFF = [0, 0, 0];

/** Lame accordée : dessus à peine bombé, arêtes abattues, dessous creusé en arche entre les deux nœuds. Dessus à y = 0. */
function carvedBar(w, h, l) {
  const half = [[l / 2 - 0.004, 0], [l / 2, -0.004], [l / 2, -h + 0.003], [l / 2 - 0.003, -h], [l * 0.27, -h]];
  for (let k = 1; k <= 9; k++) half.push([l * 0.27 * (1 - k / 9), -h + h * 0.52 * Math.sin((Math.PI / 2) * (k / 9)) ** 1.3]);
  const s = new THREE.Shape([...half, ...half.slice(0, -1).reverse().map(([z, y]) => [-z, y])].map(([z, y]) => new THREE.Vector2(z, y)));
  const b = 0.0045;
  const g = new THREE.ExtrudeGeometry(s, { depth: w - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: 0.0035, bevelOffset: -0.0035, bevelSegments: 3 });
  g.userData.carved = true;
  return g.translate(0, 0, -w / 2 + b).rotateY(-Math.PI / 2);
}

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
    const barGeo = carvedBar(ref.w, o.thick, ref.l);
    barGeo.setAttribute('instanceGlow', new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3));
    this.bars = new THREE.InstancedMesh(barGeo, instanceGlow(mat.wood(finish === 2 ? 0xa8552c : 0x8a3a1e)), n);
    this.ref = ref;

    // Résonateurs : même tube de laiton, étiré à la longueur de chacun, sous le milieu de sa lame.
    const r = Math.min(...bars.map((b) => b.width)) * 0.4;
    const tubeGeo = lathe([[0, 0], [r * 0.4, 0.003], [r * 0.8, 0.016], [r * 0.98, 0.045], [r, 0.07], [r * 1.07, 0.075], [r * 1.07, 0.1], [r, 0.105], [r, 0.86], [r * 1.06, 0.865], [r * 1.06, 0.885], [r, 0.89], [r, 0.955], [r * 1.12, 0.99], [r * 1.12, 1], [r * 0.9, 1], [r * 0.86, 0.9]], 28, brass).geometry;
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

    // Cordons : ils traversent les lames aux nœuds de vibration ; entre deux lames, une fourche de laiton
    // gainée de feutre les porte.
    const kit = new Kit();
    const cord = mat.felt(0xe6dcc6);
    for (const rank of [false, true]) {
      const list = bars.filter((b) => Boolean(b.sharp) === rank);
      list.slice(1).forEach((b, i) => {
        const a = list[i];
        const wide = b.x - a.x > o.spacing * 1.6;
        for (const s of [-1, 1]) {
          const at = (q) => [q.x, q.top - o.thick * 0.5, q.z + s * q.length * 0.279];
          const [p, q] = [at(a), at(b)];
          const [pa, qa] = [a.width / 2 + 0.0005, b.width / 2 + 0.0005];
          kit.add(cord, bar([p[0] + pa, p[1], p[2]], [q[0] - qa, q[1], q[2]], 0.0023, 8));
          for (const x of wide ? [p[0] + pa + 0.012, q[0] - qa - 0.012] : [(p[0] + pa + q[0] - qa) / 2]) {
            const u = (x - p[0]) / (q[0] - p[0]);
            const z = p[2] + (q[2] - p[2]) * u;
            kit.add(brass, bar([x, p[1] - o.thick - 0.004, z], [x, p[1] - 0.003, z], 0.0018, 8));
            kit.add(brass, new THREE.TorusGeometry(0.0046, 0.0016, 6, 14, Math.PI).rotateY(Math.PI / 2).rotateX(Math.PI).translate(x, p[1] + 0.001, z));
          }
        }
      });
    }
    // Joues chantournées : une console enroulée aux deux bouts, un filet de laiton, une rosace.
    const cheekOf = (s) => {
      const x = s * (half - 0.035);
      const mid = o.barTop - 0.09;
      const side = new THREE.Shape();
      side.moveTo(-0.33, 0.02);
      side.bezierCurveTo(-0.37, 0.09, -0.27, 0.125, -0.2, 0.1);
      side.bezierCurveTo(-0.1, 0.07, 0.1, 0.07, 0.2, 0.075);
      side.bezierCurveTo(0.29, 0.09, 0.37, 0.07, 0.33, 0);
      side.bezierCurveTo(0.31, -0.05, 0.25, -0.03, 0.25, -0.095);
      side.lineTo(-0.25, -0.095);
      side.bezierCurveTo(-0.25, -0.03, -0.31, -0.04, -0.33, 0.02);
      const geo = new THREE.ExtrudeGeometry(side, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 3, curveSegments: 14 });
      geo.userData.carved = true;
      kit.add(cheekMat, geo.translate(0, 0, -0.025).rotateY(-Math.PI / 2).translate(x, mid, 0));
      const line = side.getSpacedPoints(90).map((p) => new THREE.Vector3(x + s * 0.0355, mid + p.y * 0.8, p.x * 0.9));
      kit.add(brass, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(line, true), 120, 0.0024, 6, true));
      for (const z of [-0.265, 0.27]) kit.add(brass, toX(turn([[0, -0.006], [0.028, -0.006], [0.03, 0], [0.024, 0.005], [0.018, 0.003], [0.012, 0.009], [0, 0.011]], { segments: 26 })).scale(s, 1, 1).translate(x + s * 0.036, mid + 0.028, z));
    };
    // Joues, pieds et entretoises.
    for (const s of [-1, 1]) {
      cheekOf(s);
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

    for (const m of kit.build(g, 'marimba')) m.userData.mergeable = true;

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
