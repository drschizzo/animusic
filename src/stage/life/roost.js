// Une troupe ailée, posée sur la machine : elle s'envole aux accents, tourne dans l'air libre et revient (core/roost.js).

import { covers, FILMING, framing } from '../../core/filming.js';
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
    this.o = o;
    this.perches = this.found = findPerches({ ...o, crowns: true, room: this.species.room });
    this.all = [];
    for (let i = 0; i < this.species.count; i++) this.herd.now[i * 4].set(0, -50, 0, 0);
  }

  /** La troupe connaît les plans du réalisateur : il y a presque toujours quelqu'un à l'image, jamais devant l'instrument. */
  film(shots, see, taken = []) {
    this.perches = this.found.filter(({ at: p }) => taken.every((q) => Math.hypot(p[0] - q[0], p[2] - q[2]) > 0.42 || Math.abs(p[1] - q[1]) > 0.8));
    const { count, seed, options } = this.species;
    const { plan, span, air, cast, spots, drum } = this.o;
    const subjects = drum ? [...spots, { face: drum }] : spots;
    const always = drum ? [spots.length] : [];
    const scenes = shots.filter((s) => s.end - s.start > 0.8).map(({ start, end }) => {
      const cams = [0.1, 0.5, 0.9].map((x) => framing(see(start + (end - start) * x), FILMING.aspect));
      const seen = new Map();
      this.perches.forEach(({ at: [x, y, z], crown, of }, i) => {
        const p = [x, y + 0.09, z];
        let near = 99;
        const kept = cams.filter((c) => {
          const [u, v, d] = c.project(p);
          if (!(d > 1.6 && Math.abs(u) < 0.92 && Math.abs(v) < 0.88)) return false;
          near = Math.min(near, d);
          return true;
        });
        if (kept.length < 2 || near > 15 || kept.some((c) => covers(c, p, subjects, 0.12, [...c.featured.filter((k) => !(crown && k === of)), ...always]))) return;
        seen.set(i, Math.min(1, (crown ? 6 : 4) / near));
      });
      return { start, end, seen };
    });
    this.scenes = scenes;
    const d = dice(seed);
    this.all = planRoost(this.perches, count, plan.frights, span, d.next, (x, y, z, r) => air.clear(x, y, z, r), options, cast, scenes);
    this.all.forEach((one) => Object.assign(one, { r: Array.from({ length: 8 }, () => d.next()), yaw: null, state: {} }));
  }

  update(t, clock, dt, heard) {
    this.all.forEach((one, i) => {
      const s = roostAt(one, this.perches, t, one.state);
      if (s.gone) this.herd.now[i * 4].set(0, -50, 0, 0);
      else this.species.pose(this.herd, one, i, s, { t, clock, dt, heard, perch: this.perches });
    });
  }
}
