// Le plateau pendant l'édition : instruments posés ailleurs qu'à leur place construite, réseau
// escamoté sous le plancher, lumières de service. Rien n'est reconstruit : chaque instrument suit son
// élévateur, et une pièce fusionnée lit sa matrice à chaque image (voir freeze.js).

import * as THREE from 'three';
import { clamp, smoothstep } from '../core/util.js';

const HOUSE = { base: 1, rims: 0.85, beams: 0.35, house: 1, flash: 0, tension: 0, surge: 0 }; // lumières de service
const LIFTED = 0.32; // (m) un instrument pris en main se soulève
const SINK = 9; // (m) course du réseau sous le plancher
const UP = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();

/** Écart d'angle le plus court. */
const turn = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

export class StageEdit {
  constructor(stage) {
    this.stage = stage;
    this.on = false;
    this.mix = 0; // 0 : lumières du spectacle, 1 : lumières de service
    this.reset();
  }

  reset() {
    this.moves = new Map(); // clé d'instrument → { at, to, v, held }
    this.up = 1; // réseau : 1 en place, 0 escamoté
    this.wantUp = 1;
    this.pitsOpen = true;
    this.wall = 0;
  }

  /** Place construite d'un instrument : { x, z, yaw, y } ; dans la machine unique, celle de son étage. */
  home(ins) {
    const { tower, instruments } = this.stage.ensemble;
    if (tower) {
      const bay = tower.bays.find((b) => instruments[b.instrument] === ins);
      return bay ? { x: (bay.x0 + bay.x1) / 2, z: 0, yaw: 0, y: bay.y } : { x: 0, z: 0, yaw: 0, y: 0 };
    }
    const f = ins.footprint;
    return f ? { x: f.center[0], z: f.center[1], yaw: f.yaw, y: ins.riser ?? 0 } : { x: 0, z: 0, yaw: 0, y: 0 };
  }

  homeOf(key) {
    const ins = this.stage.ensemble?.instruments.find((i) => i.key === key);
    return ins ? this.home(ins) : null;
  }

  /** Pose un instrument : il y glisse (`now` : tout de suite). */
  move(key, to, { held = false, now = false } = {}) {
    const ins = this.stage.ensemble?.instruments.find((i) => i.key === key);
    if (!ins) return;
    const m = this.moves.get(key) ?? { at: this.home(ins), v: 0, held: false };
    m.to = { ...m.at, ...m.to, ...to };
    m.held = held;
    if (now) m.at = { ...m.to };
    this.moves.set(key, m);
  }

  /** Où l'instrument se trouve à l'écran. */
  at(key) {
    const ins = this.stage.ensemble?.instruments.find((i) => i.key === key);
    return this.moves.get(key)?.at ?? (ins ? this.home(ins) : null);
  }

  /** Places affichées de tous les instruments, pour la scène qui prend la suite. */
  shown() {
    return new Map((this.stage.ensemble?.instruments ?? []).map((i) => [i.key, { ...this.at(i.key) }]));
  }

  /** La scène vient de changer : chacun part d'où on le voyait et rejoint sa place ; le réseau remonte. */
  swapped(shown) {
    this.moves = new Map();
    for (const ins of this.stage.ensemble.instruments) {
      const from = shown.get(ins.key);
      if (!from) {
        // Nouveau venu : il sort du plancher.
        this.moves.set(ins.key, { at: { ...this.home(ins), y: -5 }, to: this.home(ins), v: 0, held: false });
        continue;
      }
      const home = this.home(ins);
      if (Math.hypot(from.x - home.x, from.y - home.y, from.z - home.z) > 0.01 || Math.abs(turn(from.yaw, home.yaw)) > 0.005) this.moves.set(ins.key, { at: from, to: home, v: 0, held: false });
    }
    this.up = 0;
    this.wantUp = 1;
    this.pitsOpen = true;
  }

  /** Réseau escamoté (`false`) ou en place. */
  showNet(up) {
    this.wantUp = up ? 1 : 0;
  }

  /** Avance les gestes d'une image. */
  advance() {
    const wall = performance.now() / 1000;
    const dt = clamp(wall - this.wall, 0, 0.05);
    this.wall = wall;
    this.mix += (Number(this.on) - this.mix) * (1 - Math.exp(-dt * 4));
    for (const [key, m] of this.moves) {
      const k = 1 - Math.exp(-dt * (m.held ? 22 : 9));
      m.at.x += (m.to.x - m.at.x) * k;
      m.at.z += (m.to.z - m.at.z) * k;
      m.at.yaw += turn(m.at.yaw, m.to.yaw) * k;
      // En hauteur, un ressort : l'instrument se pose avec un peu de rebond.
      const y = m.to.y + (m.held ? LIFTED : 0);
      m.v += ((y - m.at.y) * 150 - m.v * 15) * dt;
      m.at.y += m.v * dt;
      const ins = this.stage.ensemble?.instruments.find((i) => i.key === key);
      if (!ins) this.moves.delete(key);
      else if (!m.held && Math.abs(m.v) < 0.01) {
        const h = this.home(ins);
        if (Math.hypot(m.at.x - h.x, m.at.y - h.y, m.at.z - h.z) < 0.002 && Math.abs(turn(m.at.yaw, h.yaw)) < 0.001) this.moves.delete(key);
      }
    }
    const { net, ensemble } = this.stage;
    if (!net || ensemble?.tower) return;
    const step = dt / (this.wantUp ? 1.5 : 0.7);
    // (Arrivé, il n'en bouge plus : un pas de trop en arrière, une image sur deux, faisait vibrer tout le réseau.)
    this.up += clamp(this.wantUp - this.up, -step, step);
    net.visible = this.up > 0;
    net.position.y = -SINK * (1 - smoothstep(this.up));
    // Les tranchées se referment dès que le réseau s'en va.
    const open = this.up === 1 || this.wantUp === 1;
    if (open !== this.pitsOpen) {
      this.pitsOpen = open;
      this.stage.openPits(open);
    }
  }

  /** Applique la place affichée de l'instrument k à son élévateur (déjà placé en hauteur) et à son liseré. */
  pose(k, lift, halo) {
    const ins = this.stage.ensemble.instruments[k];
    const m = this.moves.get(ins.key);
    if (halo) halo.userData.home ??= { p: halo.position.clone(), q: halo.quaternion.clone() };
    if (!m) {
      if (lift.userData.moved) {
        lift.userData.moved = false;
        lift.position.x = lift.position.z = lift.rotation.y = 0;
        if (halo) halo.position.copy(halo.userData.home.p), halo.quaternion.copy(halo.userData.home.q);
      }
      return;
    }
    const h = this.home(ins);
    const yaw = m.at.yaw - h.yaw;
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    lift.userData.moved = true;
    lift.rotation.y = yaw;
    lift.position.x = m.at.x - (c * h.x + s * h.z);
    lift.position.z = m.at.z - (-s * h.x + c * h.z);
    lift.position.y += m.at.y - h.y;
    if (!halo) return;
    const { p, q } = halo.userData.home;
    halo.position.set(m.at.x + c * (p.x - h.x) + s * (p.z - h.z), p.y, m.at.z - s * (p.x - h.x) + c * (p.z - h.z));
    halo.quaternion.copy(q).premultiply(_q.setFromAxisAngle(UP, yaw));
  }

  /** Mêle les lumières de service à celles du spectacle. */
  light(lights) {
    if (this.mix < 0.003 || !lights) return;
    for (const [name, v] of Object.entries(HOUSE)) lights[name] += (v - lights[name]) * this.mix;
  }

  /** Vue d'en haut : la caméra passe au-dessus du gril, qui s'efface avec la conque. */
  roofless() {
    const env = this.stage.environment;
    const open = this.on && !this.stage.ensemble?.tower;
    env.setRoof(!open || this.stage.camera.position.y < env.grilY - 1);
    return open;
  }
}
