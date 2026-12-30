// L'atelier : le lieu où l'on filme la machine unique. Une halle de béton banché, haute de vingt
// mètres, une grande verrière à jardin et un bandeau de verre au-dessus de la machine. Le jour qui
// entre par là éclaire vraiment la scène : la sonde de reflets filme la halle, les métaux en renvoient
// les verrières, et l'ambiance vient du bon côté. Le fond est calme et froid, la machine est chaude.

import * as THREE from 'three';
import { mergeGeometries } from '../views/merge.js';
import { base, mat } from '../render/materials.js';
import { concrete } from '../render/bakery.js';
import { nodes, shared } from '../render/gpu.js';
import { softBox, softCylinder } from '../views/machineKit.js';
import { trainMap } from './train.js';

export const HALL = { half: 25, back: -6.2, front: 46, sill: 1.6 };
/** Travées de la verrière à jardin : un trumeau de béton tous les six mètres et demi. */
export const BAYS = 8;
const PANE = [0.82, 0.98]; // un carreau de la verrière (m)

/** Profilé en H, debout, de hauteur 1 (axe y). */
function beam(w, d, web = 0.02, flange = 0.03) {
  const parts = [new THREE.BoxGeometry(w, 1, flange).translate(0, 0, d / 2), new THREE.BoxGeometry(w, 1, flange).translate(0, 0, -d / 2), new THREE.BoxGeometry(web, 1, d)];
  return mergeGeometries(parts);
}

export class Workshop {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'atelier';
    this.day = new THREE.Color(0x86aee6);
    this.uniforms = shared({ uDay: { value: new THREE.Color(this.day) } });
    this.steel = mat.enamel(0x2a3230);
    this.wallMat = nodes.castWall(base.standard({ color: 0x18212c, roughness: 0.8 }), concrete());
    this.sideMat = nodes.castWall(base.standard({ color: 0x222a35, roughness: 0.8 }), concrete(), true);
    this.floorMat = nodes.trowelFloor(base.standard({ color: 0x3b3a39, roughness: 0.34 }), concrete());
    this.dark = base.standard({ color: 0x2b2c2d, roughness: 0.9 });
    for (const m of [this.wallMat, this.sideMat, this.floorMat, this.dark]) m.noRim = true;
  }

  /** @param height hauteur sous plafond ; crest sommet de la machine (le bandeau de verre passe au-dessus) */
  layout(height, crest) {
    if (this.height === height && this.crest === crest) return;
    Object.assign(this, { height, crest });
    this.group.traverse((o) => o.geometry?.dispose());
    this.group.clear();
    const { half, back, front, sill } = HALL;
    const add = (geometry, material, cast = false) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.receiveShadow = true;
      mesh.castShadow = cast;
      this.group.add(mesh);
      return mesh;
    };
    const wall = (w, h, x, y, z, ry, material) => add(new THREE.PlaneGeometry(w, h).rotateY(ry).translate(x, y, z), material);
    const depth = front - back;
    const zm = (front + back) / 2;
    const floor = add(new THREE.PlaneGeometry(2 * half, depth).rotateX(-Math.PI / 2).translate(0, 0, zm), this.floorMat);
    floor.userData.giAlbedo = 0.1;
    add(new THREE.PlaneGeometry(2 * half, depth).rotateX(Math.PI / 2).translate(0, height, zm), this.dark);
    wall(2 * half, height, 0, height / 2, front, Math.PI, this.dark);
    wall(depth, height, half, height / 2, zm, -Math.PI / 2, this.sideMat);
    // Fond : plein jusqu'au-dessus de la machine, puis le bandeau de verre, puis un linteau.
    const [low, high] = [Math.min(height - 3.2, crest + 1.7), height - 0.9];
    wall(2 * half, low, 0, low / 2, back, 0, this.wallMat);
    wall(2 * half, height - high, 0, (height + high) / 2, back, 0, this.wallMat);
    // Jardin : une allège, des trumeaux de béton tous les six mètres, la verrière entre eux.
    const top = height - 1.6;
    wall(depth, sill, -half, sill / 2, zm, Math.PI / 2, this.sideMat);
    wall(depth, height - top, -half, (height + top) / 2, zm, Math.PI / 2, this.sideMat);
    const glass = [];
    const bars = [];
    const pier = 1.1;
    const bays = BAYS;
    const span = depth / bays;
    const grid = (w, h) => [Math.round(w / PANE[0]), Math.round(h / PANE[1])];
    // Une vitre, dans le plan des fers (prise en feuillure) ; ses UV comptent les carreaux, sur la même division qu'eux :
    // la nuance et la saleté de chacun s'arrêtent au fer, sous tous les angles. `first` : numéro du premier carreau.
    const sheet = (w, y0, y1, first = 0) => {
      const g = new THREE.PlaneGeometry(w, y1 - y0).translate(0, (y0 + y1) / 2, 0);
      const [nx, ny] = grid(w, y1 - y0);
      const { uv } = g.attributes;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, first + uv.getX(i) * nx, uv.getY(i) * ny);
      return g;
    };
    const mullions = (list, x0, x1, y0, y1, place) => {
      const [nx, ny] = grid(x1 - x0, y1 - y0);
      for (let i = 0; i <= nx; i++) list.push(place(new THREE.BoxGeometry(i % 3 ? 0.035 : 0.075, y1 - y0, i % 3 ? 0.05 : 0.11).translate(x0 + ((x1 - x0) * i) / nx, (y0 + y1) / 2, 0)));
      for (let i = 0; i <= ny; i++) list.push(place(new THREE.BoxGeometry(x1 - x0, i % 4 ? 0.035 : 0.075, i % 4 ? 0.05 : 0.11).translate((x0 + x1) / 2, y0 + ((y1 - y0) * i) / ny, 0)));
    };
    for (let k = 0; k < bays; k++) {
      const z = back + span * (k + 0.5);
      const w = span - pier;
      const onSide = (g) => g.rotateY(Math.PI / 2).translate(-half - 0.12, 0, z);
      glass.push(onSide(sheet(w, sill, top, k * 40)));
      mullions(bars, -w / 2, w / 2, sill, top, onSide);
      add(new THREE.BoxGeometry(0.4, top - sill, pier).translate(-half - 0.1, (top + sill) / 2, back + span * k + (k ? 0 : pier / 2)), this.sideMat);
    }
    const uDay = { uDay: this.uniforms.uDay };
    this.glassSide ??= nodes.skylight(uDay, concrete(), true);
    nodes.cookie.train.value = trainMap();
    nodes.cookie.uRail.value.x = this.rail = low + 0.5;
    this.glassBack ??= nodes.skylight(uDay, concrete());
    const panes = [add(mergeGeometries(glass), this.glassSide), add(sheet(2 * half, low, high).translate(0, 0, back - 0.1), this.glassBack)];
    for (const m of panes) m.receiveShadow = false;
    add(mergeGeometries(bars), this.steel);
    // (Au fond, des fers mats : la lampe de la rosace, juste derrière eux à la finale, brûlait leur vernis en taches blanches.)
    const far = [];
    mullions(far, -half, half, low, high, (g) => g.translate(0, 0, back - 0.1));
    add(mergeGeometries(far), (this.matte ??= mat.rubber()));
    // Poteaux d'acier contre le fond, poutres et pannes sous le plafond : l'échelle du lieu.
    const steel = [];
    const col = beam(0.32, 0.34);
    for (let k = 0; k <= 8; k++) {
      const x = -half + 0.4 + ((2 * half - 0.8) * k) / 8;
      steel.push(col.clone().scale(1, height, 1).translate(x, height / 2, back + 0.2));
      steel.push(softBox(0.6, 0.05, 0.6, 0.008).translate(x, 0.025, back + 0.24));
    }
    // Entre les poteaux, des lisses boulonnées sur goussets ; deux travées sont croisillonnées. Le mur n'est plus une toile :
    // la lumière rasante y accroche des ailes d'acier et leurs ombres.
    const gap = (2 * half - 0.8) / 8;
    const rails = [];
    for (let y = 4.9; y < low - 1; y += 3.7) rails.push(y);
    const girt = beam(0.2, 0.2, 0.014, 0.018);
    for (let k = 0; k < 8; k++) {
      const x = -half + 0.4 + gap * (k + 0.5);
      for (const y of rails) {
        steel.push(girt.clone().scale(1, gap - 0.34, 1).rotateZ(Math.PI / 2).translate(x, y, back + 0.2));
        for (const s of [-1, 1]) {
          steel.push(softBox(0.24, 0.3, 0.014, 0.003).translate(x + s * (gap / 2 - 0.29), y, back + 0.317));
          for (const [bx, by] of [[-0.07, -0.1], [0.07, -0.1], [-0.07, 0.1], [0.07, 0.1]]) steel.push(softCylinder(0.016, 0.016, 0.014, 6).rotateX(Math.PI / 2).translate(x + s * (gap / 2 - 0.29) + bx, y + by, back + 0.331));
        }
      }
      if (k !== 2 && k !== 5) continue;
      const levels = [0.25, ...rails.map((y) => y)];
      for (let i = 1; i < levels.length; i++) {
        const [y0, y1] = [levels[i - 1] + 0.16, levels[i] - 0.16];
        const w = gap - 0.5;
        for (const s of [-1, 1]) steel.push(new THREE.BoxGeometry(0.075, Math.hypot(w, y1 - y0), 0.012).rotateZ(s * Math.atan2(w, y1 - y0)).translate(x, (y0 + y1) / 2, back + 0.2 + s * 0.02));
      }
    }
    for (let z = back + 6; z < front; z += 6) steel.push(col.clone().scale(1.1, 2 * half, 1.7).rotateZ(Math.PI / 2).rotateX(Math.PI / 2).translate(0, height - 0.45, z));
    for (let x = -half + 3; x < half; x += 5.5) steel.push(col.clone().scale(0.5, depth, 0.5).rotateX(Math.PI / 2).translate(x, height - 0.1, zm));
    // Une goulotte et deux conduits courent le long du fond ; un coffret par travée sur deux.
    for (const [y, r] of [[3.1, 0.035], [3.24, 0.024], [low - 0.35, 0.05]]) steel.push(softCylinder(r, r, 2 * half - 1, 12).rotateZ(Math.PI / 2).translate(0, y, back + 0.1));
    for (const x of [-15.4, 16.1]) steel.push(softBox(0.62, 0.9, 0.2, 0.012).translate(x, 1.65, back + 0.11), softCylinder(0.024, 0.024, 1.05, 10).translate(x, 2.62, back + 0.1));
    add(mergeGeometries(steel.map((g) => bare(g))), this.steel);
  }

  /** Le jour : couleur et niveau (0..1), et la nuance que lui donne la section. */
  setDay(level, tint, share) {
    this.uniforms.uDay.value.copy(this.day).lerp(tint, share).multiplyScalar(level);
  }
}

/** Position et normale seules, sans index. */
function bare(g) {
  const out = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(out.attributes)) if (k !== 'position' && k !== 'normal') out.deleteAttribute(k);
  return out;
}
