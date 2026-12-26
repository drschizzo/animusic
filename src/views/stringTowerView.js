import { InstrumentView } from './instrumentView.js';
import { harpFeet, StringsView } from './stringsView.js';
import { harpColumn } from './luthier.js';
import { LUTHIER_WOODS, plinth } from './parts.js';
import * as THREE from 'three';
import { mat } from '../render/materials.js';
import { Kit, rbox, ring, rod, toX, softTorus } from './machineKit.js';
import { STRING_TOWER } from '../models/stringTower.js';

/**
 * Harpes en gradins (voir stringTower.js) : chaque gradin est une harpe ordinaire (StringsView) ;
 * ceux du dessus sont posés sur une tablette que portent des colonnes cannelées. Rampes et
 * collecteurs du haut sont repris par des bras fixés aux tablettes.
 */
export class StringTowerView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const g = this.group;
    const { half, places } = model;
    const { shelf } = STRING_TOWER;
    const wood = mat.wood(LUTHIER_WOODS.honey);
    const gold = mat.brass();
    const dark = mat.gunmetal();
    if (model.mounted) for (const t of model.tiers) t.mounted = true;
    this.tiers = model.tiers.map((t) => new StringsView(t, trackColors, g));

    // Socle d'un seul tenant, sous la rampe du bas et les colonnes du fond.
    const front = Math.max(...model.row.stations.filter((st) => st.tier === 0).map((st) => st.feed.points[0][2])) + 0.2;
    const back = places.at(-1)[2] - 0.35;
    const mid = (front + back) / 2;
    const seats = harpFeet(model.tiers[0]).map((f) => ({ ...f, x: f.x + places[0][0], z: places[0][2] - mid }));
    for (const [, , z] of places.slice(1)) for (const s of [-1, 1]) seats.push({ x: s * (half - 0.2), z: z + (shelf.front + shelf.back) / 2 - mid, y: shelf.top - 0.02, half: 0.095 });
    const base = plinth(2 * half - 0.12, front - back, shelf.top, { seats, mounted: model.mounted });
    base.group.position.z = (front + back) / 2;
    g.add(base.group);
    this.leds = [base.led];

    const kit = new Kit();
    const R = model.row.options.pipeRadius;
    const depth = shelf.front - shelf.back;
    const legX = half - 0.2;
    places.slice(1).forEach(([, y, z], i) => {
      const k = i + 1;
      const top = y + shelf.top;
      const zc = z + (shelf.front + shelf.back) / 2;
      kit.add(wood, rbox(2 * half - 0.1, shelf.thick, depth, 0.012).translate(0, top - shelf.thick / 2, zc));
      kit.add(gold, rod([-half + 0.08, top - 0.012, z + shelf.front], [half - 0.08, top - 0.012, z + shelf.front], 0.007, 10));
      const led = mat.glow(0xffc46b, 0.3);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(2 * half - 0.2, 0.012, 0.012), led);
      strip.position.set(0, top - shelf.thick - 0.004, z + shelf.front - 0.03);
      g.add(strip);
      this.leds.push(led);
      for (const s of [-1, 1]) {
        const leg = new THREE.Group();
        leg.position.z = zc;
        leg.add(...harpColumn(s * legX, shelf.top - 0.02, top - shelf.thick + 0.056, { wood, gold, r: 0.046 }));
        g.add(leg);
      }
      // Bras : de la tablette au collecteur et à la rampe, qui passent devant elle.
      for (const [, py, pz] of model.row.columns.map((c) => c[k]))
        for (const s of [-1, 1]) {
          const x = s * (half - 0.12);
          kit.add(dark, rod([x, top - shelf.thick / 2, z + shelf.front - 0.02], [x, py, pz - R], 0.013));
          kit.add(dark, toX(ring(R + 0.014, R - 0.002, 0.045, 0.004)).translate(x, py, pz));
        }
    });
    for (const col of model.row.columns)
      for (const [x, y, z] of col) kit.add(gold, softTorus(R + 0.006, 0.012, 10, 28).rotateY(Math.PI / 2).translate(x + (x > 0 ? -1 : 1) * 0.07, y, z));
    for (const mesh of kit.build(g, 'bâti des cordes')) mesh.userData.mergeable = true;

    this.attachRow({ pipe: 'gunmetal', horn: 'brass' });
  }

  update(t) {
    this.rowView.update(t);
    this.tiers.forEach((v, k) => {
      v.update(t);
      if (v._lit) this.leds[k].emissive.copy(v._lit);
      this.leds[k].emissiveIntensity = 0.25 + 3 * v.energy;
    });
  }
}
