// Une troupe ailée, posée sur la machine : elle s'envole aux accents, tourne dans l'air libre et revient (core/roost.js).

import { planRoost, roostAt } from '../../core/roost.js';
import { dice } from '../places/kit.js';
import { Herd } from './herd.js';
import { findPerches } from './perches.js';

export class Roost {
  /** `species` : { count, seed, bend, options (ROOST), dress(herd), pose(one, i, s, ctx) } */
  constructor(species) {
    this.species = species;
    this.herd = new Herd(species.count, species.bend);
    species.dress(this.herd);
  }

  settle(o) {
    const { count, seed, options } = this.species;
    const d = dice(seed);
    this.perches = findPerches(o);
    this.all = planRoost(this.perches, count, o.plan.frights, o.span, d.next, (x, y, z, r) => o.air.clear(x, y, z, r), options);
    this.all.forEach((one) => Object.assign(one, { r: Array.from({ length: 8 }, () => d.next()), yaw: null, state: {} }));
    // (Moins de places que d'êtres : les autres restent invisibles.)
    for (let i = 0; i < count; i++) if (!this.all[i]) this.herd.now[i * 4].set(0, -50, 0, 0);
  }

  update(t, clock, dt, heard) {
    this.all.forEach((one, i) => this.species.pose(this.herd, one, i, roostAt(one, this.perches, t, one.state), { t, clock, dt, heard, perch: this.perches }));
  }
}
