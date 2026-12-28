// Le choc : ce qui fait lire, d'un coup d'œil, que c'est la bille qui joue la note.
//
//   - la bille arrive dans la couleur de sa voix, flambe au contact, puis repart d'acier : la note est
//     passée d'elle à l'instrument (dans la machine, ce qui descend a joué, ce qui arrive va jouer) ;
//   - ce flash éclaire vraiment la pièce frappée : une lampe se tient au point de contact ;
//   - la pièce touchée répond dans la même couleur, à pleine force quelle que soit la prise de vue
//     (`struck`) : l'éclairage filmé éteint les veilleuses et les filets, pas les notes.

import * as THREE from 'three';
import { lastHop } from '../models/ballistics.js';
import { realism } from '../render/nodes.js';
import { noteLight, ringing } from '../render/noteLight.js';
import { upperBound } from '../core/util.js';
import { lamp } from './parts.js';

export const RAW = new THREE.Color(0x9ba0a8); // une bille qui a joué : de l'acier

// (Au-delà, la bille sature : un disque blanc, sans volume ni couleur. C'est la lampe qui porte le choc autour d'elle.)
const FLASH = 2.4; // surcroît d'éclat de la bille au contact
const CHORD = 2.6; // cet éclat est multiplié pour les notes d'un accord que la lampe, seule par instrument, n'éclaire pas
const FADE = 12; // (1/s) il s'éteint
const COOL = 0.3; // (s) la bille perd sa couleur en ce temps, au plus tard quand le cornet l'avale
const POWER = 2.6; // lampe du contact
const CONTACT = 1.1; // éclat du point de contact, pour chaque bille
const REACH = 1.3; // (m) sa portée : la pièce frappée ; plus loin, dix cordes voisines semblaient sonner avec elle

/** Gain à donner à la lueur d'une pièce frappée (voir Environment.setPlace). */
export const struck = () => realism.struck;

/** Temps écoulé (s) depuis la dernière de ces notes ([{ start }] ou [{ time }], triées). */
export function sinceNote(notes, t) {
  const n = notes[upperBound(notes, t, (x) => x.start ?? x.time) - 1];
  return n ? t - (n.start ?? n.time) : Infinity;
}

/**
 * La pièce qui sonne devient une source de lumière, de `p` à `r` (repère de `object`), de rayon `radius` (voir
 * render/noteLight.js). `since` : temps depuis l'attaque ; `tint` : part de sa matière qui prend la couleur.
 */
export function sound(object, p, r, radius, color, level, since, tint = 1) {
  if (level > 0.004 && color) noteLight.add(object, p, r, radius, color, ringing(Math.min(1, level), since), tint);
}

/** Âge du dernier contact, dt secondes après la première frappe (sauts sur place compris). */
export function sinceContact(dt, hops) {
  let from = 0;
  if (hops) for (const h of hops) if (h <= dt) from = h;
  return dt - from;
}

/** Couleur d'une bille de station, dt secondes après sa frappe, écrite dans `out`. `flash` : part de l'éclat (sur une peau blanche, il la rendait pâle). */
export function strikeColor(out, color, shot, dt, flash = 1) {
  out.copy(color);
  if (dt < 0) return out;
  const last = lastHop(shot);
  const leaves = Math.max(last, shot.hold ?? 0);
  if (dt > leaves) {
    const u = Math.min(1, (dt - leaves) / Math.min(COOL, shot.station.flightOut));
    out.lerp(RAW, u * u * (3 - 2 * u));
  }
  return out.multiplyScalar(1 + flash * FLASH * (shot.unlit ? CHORD : 1) * realism.flash * (0.5 + 0.5 * (shot.velocity ?? 1)) * Math.exp(-FADE * sinceContact(dt, shot.hops)));
}

/** Marque, dans chaque accord, les frappes que la lampe laisse dans l'ombre : toutes, sauf la plus forte (voir StrikeLamp.update). */
function markUnlit(shots) {
  for (let i = 0; i < shots.length; ) {
    let end = i + 1;
    while (end < shots.length && shots[end].time - shots[i].time < 0.02) end++;
    let lit = end - 1;
    for (let j = end - 2; j >= i; j--) if ((shots[j].velocity ?? 1) > (shots[lit].velocity ?? 1)) lit = j;
    for (let j = i; j < end; j++) shots[j].unlit = j !== lit;
    i = end;
  }
}

/** Lampe d'un instrument, au point où la dernière bille l'a frappé. */
export class StrikeLamp {
  constructor(parent, shots, trackColors, gain = 1) {
    this.gain = gain; // (une peau blanche s'écrête là où un bois se teinte)
    this.shots = shots;
    markUnlit(shots);
    this.trackColors = trackColors;
    this.light = lamp(0xffffff, 0, REACH, 1.4);
    parent.add(this.light);
  }

  update(t) {
    const { shots, light } = this;
    let best = 0;
    for (let i = upperBound(shots, t, (s) => s.time) - 1, n = 0; i >= 0 && n < 8; i--, n++) {
      const shot = shots[i];
      const since = sinceContact(t - shot.time, shot.hops);
      const power = this.gain * POWER * (0.35 + 0.65 * (shot.velocity ?? 1)) * Math.exp(-10 * since);
      // Toutes les frappes éclairent leur point de contact, pas seulement la plus forte : c'est là que l'œil voit la bille jouer.
      if (since < 0.4) noteLight.add(light.parent, shot.station.hit, shot.station.hit, 0.6 * shot.station.ballRadius, this.trackColors[shot.track], CONTACT * (0.5 + 0.5 * (shot.velocity ?? 1)) * Math.exp(-14 * since), 0);
      if (power <= best) continue;
      best = power;
      const { hit, normal } = shot.station;
      const off = 2.5 * shot.station.ballRadius; // du côté de la bille
      light.position.set(hit[0] + normal[0] * off, hit[1] + normal[1] * off, hit[2] + normal[2] * off);
      light.color.copy(this.trackColors[shot.track]).lerp(WHITE, 0.06);
    }
    light.intensity = best > 0.05 ? best : 0;
  }
}
const WHITE = new THREE.Color(1, 1, 1);
