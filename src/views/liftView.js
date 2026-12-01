import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mat } from '../render/materials.js';
import { fillet } from '../models/ballistics.js';
import { riserDuty, dutyAt, TRUNK_DEFAULTS } from '../models/trunks.js';
import { sweepGeometry } from './trunksView.js';
import { softCylinder, softTorus } from './machineKit.js';

const PITCH = 0.1; // pas de la vis, comme celle des colonnes des rangées (voir circuitView.js)

/**
 * Monte-billes des estrades hautes (voir trunks.js) : du sol, sous la charpente, jusqu'au
 * pied de la colonne de la rangée, un tube de verre où une vis d'Archimède fait monter (ou
 * descendre) les billes. La vis ne tourne que quand une bille y passe. Les billes sont
 * dessinées par le réseau (le monte-billes fait partie de la colonne de la ligne).
 */
export class LiftView {
  constructor(trunks, parent) {
    this.group = new THREE.Group();
    this.group.name = 'monte-billes';
    parent.add(this.group);
    const R = TRUNK_DEFAULTS.radius;
    const glass = mat.glass();
    const chrome = mat.chrome();
    const dark = mat.gunmetal();
    const glassGeos = [];
    this.screws = [];
    for (const line of trunks.lines) {
      if (!line.lift) continue;
      const path = line.lift.path;
      glassGeos.push(sweepGeometry(fillet(path, 0.12), R, 12));
      // Socle au sol et collier sous le plateau.
      const base = new THREE.Mesh(softCylinder(R + 0.05, R + 0.07, 0.08, 20), dark);
      base.position.set(path[0][0], 0.04, path[0][2]);
      this.group.add(base);
      // Vis dans le tronçon vertical (le premier) : une spirale d'acier.
      const [a, b] = path;
      const h = b[1] - a[1];
      const turns = h / PITCH;
      const helix = Array.from({ length: Math.ceil(turns * 16) + 1 }, (_, i) => {
        const t = (i / 16) * Math.PI * 2;
        return [Math.cos(t) * (R - 0.014), Math.min(h, (t / (Math.PI * 2)) * PITCH), Math.sin(t) * (R - 0.014)];
      });
      const screw = new THREE.Mesh(sweepGeometry(helix, 0.0055, 6), chrome);
      screw.name = 'vis du monte-billes';
      screw.position.set(a[0], a[1], a[2]);
      this.group.add(screw);
      // Brides le long du tube vertical, tous les 1,2 m.
      for (let y = a[1] + 0.6; y < b[1] - 0.2; y += 1.2) {
        const ring = new THREE.Mesh(softTorus(R + 0.008, 0.012, 6, 20), dark);
        ring.rotation.x = Math.PI / 2;
        ring.position.set(a[0], y, a[2]);
        this.group.add(ring);
      }
      this.screws.push({ screw, duty: riserDuty(line) });
    }
    if (glassGeos.length) {
      const tubes = new THREE.Mesh(mergeGeometries(glassGeos), glass);
      tubes.renderOrder = 2;
      tubes.name = 'tubes des monte-billes';
      this.group.add(tubes);
    }
  }

  update(t) {
    const speed = TRUNK_DEFAULTS.riserSpeed;
    for (const s of this.screws) s.screw.rotation.y = ((2 * Math.PI * speed * dutyAt(s.duty, t)) / PITCH) % (2 * Math.PI);
  }
}
