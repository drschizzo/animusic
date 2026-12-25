import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { WindsView } from './windsView.js';
import { BLADE_V, blade, swell, curve } from './luthier.js';
import { lathe, plinth } from './parts.js';
import { mat } from '../render/materials.js';
import { Kit, rbox, ring, rod, toX, softTorus } from './machineKit.js';
import { TOWER } from '../models/windTower.js';
import { WIND_DECK } from '../models/winds.js';

const BLADE_AT = -0.2; // (m) axe des montants, repère d'un étage : derrière les pavillons, devant la nourrice

/**
 * Tour des vents (voir windTower.js) : deux montants de lutherie inclinés portent une tablette
 * par étage ; chaque étage est une rangée de vents ordinaire (WindsView), avec son filet
 * lumineux à la couleur de son instrument. Rampes et collecteurs sont repris par les montants.
 */
export class WindTowerView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const g = this.group;
    const { half, places } = model;
    const riser = model.origin[1];
    const wood = mat.wood(0x3a2012);
    const gold = mat.brass();
    const dark = mat.gunmetal();
    this.tiers = model.tiers.map((t) => new WindsView(t, trackColors, g));

    // Étage du bas : un socle, comme les autres vents. Il recule jusque sous le pied des montants.
    const base = plinth(2 * half + 0.3, 1.1, riser + WIND_DECK, { bottom: -riser, mounted: model.mounted });
    base.group.position.z = places[0][2];
    g.add(base.group);
    this.leds = [base.led];
    // Tablettes : une planche mince au chant doré, filet lumineux dessous.
    const kit = new Kit();
    const { back, front } = TOWER.shelf;
    const depth = front - back;
    const thick = WIND_DECK - TOWER.shelf.under;
    for (const [, y, z] of places.slice(1)) {
      const zc = z + (front + back) / 2;
      const top = y + WIND_DECK;
      kit.add(wood, rbox(2 * half - 0.05, thick - 0.012, depth, 0.01).translate(0, top - thick / 2 + 0.006, zc));
      kit.add(gold, rod([-half + 0.03, top - 0.012, z + front], [half - 0.03, top - 0.012, z + front], 0.007, 10));
      const led = mat.glow(0xffc46b, 0.3);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(2 * half - 0.12, 0.012, 0.012), led);
      strip.position.set(0, top - thick + 0.01, z + front - 0.02);
      g.add(strip);
      this.leds.push(led);
    }

    // Montants : une lame moulurée de chaque côté, inclinée comme les étages, volute en haut.
    const slope = (places[1][2] - places[0][2]) / places[1][1];
    const zAt = (y) => places[0][2] + BLADE_AT + slope * y;
    const summit = model.crown;
    const path = Array.from({ length: 60 }, (_, i) => {
      const y = WIND_DECK + (summit - WIND_DECK) * (i / 59);
      return [zAt(y), y, 1.25 - 0.35 * (i / 59)];
    });
    for (const s of [-1, 1]) {
      const side = new THREE.Group();
      side.rotation.y = -Math.PI / 2; // le plan du tracé (x, y) devient le profil (z, y)
      side.position.x = s * half;
      side.add(...blade(path, { wood, gold }));
      g.add(side);
      // Dé de bois et bague au pied.
      kit.add(wood, rbox(0.12, 0.07, 0.24, 0.012).translate(s * half, WIND_DECK + 0.055, zAt(WIND_DECK + 0.05)));
      // Consoles sous chaque tablette.
      for (const [, y, z] of places.slice(1)) kit.add(gold, rod([s * (half - 0.02), y - 0.12, zAt(y - 0.12)], [s * (half - 0.05), y + TOWER.shelf.under + 0.004, z + front - 0.08], 0.011));
    }
    // Couronnement : une console de harpe d'un montant à l'autre, en arc, volutes au-dehors, et un
    // fleuron doré à la clef.
    const rise = TOWER.crown;
    const arch = curve([[-half - 0.04, summit], [-half * 0.72, summit + rise * 0.3], [-half * 0.3, summit + rise * 0.86], [0, summit + rise], [half * 0.3, summit + rise * 0.86], [half * 0.72, summit + rise * 0.3], [half + 0.04, summit]], 80);
    const crown = new THREE.Group();
    crown.position.z = zAt(summit);
    crown.add(...blade(swell(arch, [0.3, 0.3]), { wood, gold, from: { turn: -1, R: 0.09 }, to: { turn: 1, R: 0.09 } }));
    const finial = lathe([[0.001, 0], [0.045, 0], [0.05, 0.012], [0.03, 0.026], [0.022, 0.05], [0.042, 0.085], [0.046, 0.11], [0.03, 0.145], [0.012, 0.17], [0.001, 0.19]], 28, gold);
    finial.position.y = summit + rise + BLADE_V * 0.9;
    crown.add(finial);
    g.add(crown);
    // Bras : du montant à la rampe et au collecteur de chaque étage, serrés par un collier.
    const R = model.row.options.pipeRadius;
    for (const pipe of [model.row.columns[0], model.row.columns[1]])
      pipe.forEach(([, y, z], k) => {
        if (k === 0) return; // l'étage du bas a ses pieds
        for (const s of [-1, 1]) {
          const x = s * half;
          kit.add(dark, rod([x, y, zAt(y) - BLADE_V], [x, y, z + R], 0.012));
          kit.add(dark, toX(ring(R + 0.014, R - 0.002, 0.045, 0.004)).translate(x, y, z));
        }
      });
    // Raccords des colonnes montantes : une bague dorée à chaque rampe et à chaque collecteur.
    for (const col of model.row.columns)
      for (const [x, y, z] of col) kit.add(gold, softTorus(R + 0.006, 0.012, 10, 28).rotateY(Math.PI / 2).translate(x + (x > 0 ? -1 : 1) * 0.07, y, z));
    for (const mesh of kit.build(g, 'bâti des vents')) mesh.userData.mergeable = true;

    this.attachRow({ pipe: 'gunmetal', horn: 'gunmetal' });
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
