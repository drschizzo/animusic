// Les habitants d'un lieu, ceux qu'on voit de près : devant la machine, entre elle et l'objectif, ou posés dessus. Ils vivent leur
// vie, et la musique les surprend (core/stir.js). Une espèce par monde ; chacune a son fichier.
//
// Rien ne traverse rien : leurs places et leurs trajets sont cherchés dans l'air libre de la scène montée (core/openAir.js).

import * as THREE from 'three';
import { planCast } from '../../core/cast.js';
import { OpenAir } from '../../core/openAir.js';
import { soakAt } from '../../core/traces.js';
import { nodes } from '../../render/gpu.js';
import { Cranes } from './crane.js';
import { Drips } from './drips.js';
import { Drones } from './drone.js';
import { MORPHO } from './morpho.js';
import { Motes } from './motes.js';
import { Omen } from './omen.js';
import { Roost } from './roost.js';
import { Shoal } from './shoal.js';
import { SPARROW } from './sparrow.js';

const KINDS = { abysses: () => new Shoal(), temple: () => new Roost(MORPHO), papier: () => new Cranes(), neon: () => new Drones(), atelier: () => new Roost(SPARROW) };

export class Life {
  constructor(world) {
    this.group = new THREE.Group();
    this.group.name = 'habitants';
    this.kind = KINDS[world] ? KINDS[world]() : null;
    /** Une espèce peut avoir plusieurs troupes (une grue et son fil). */
    this.herds = this.kind ? (this.kind.herds ?? [this.kind.herd]) : [];
    /** Ce que les notes font sauter de la matière. */
    this.motes = this.kind ? new Motes(world) : null;
    if (this.motes) this.herds = [...this.herds, this.motes.herd];
    /** Ce qui passe une seule fois, plus grand que la machine (core/event.js). */
    this.omen = this.kind ? new Omen(world) : null;
    if (this.omen) this.herds = [...this.herds, ...this.omen.herds];
    /** L'eau s'égoutte des consoles : après l'averse, ou sous la pluie de la ville. */
    this.drips = world === 'temple' || world === 'neon' ? new Drips(world) : null;
    if (this.drips) this.group.add(this.drips.fall.mesh);
    this.world = world;
    for (const h of this.herds) this.group.add(h.group);
    for (const f of this.omen?.falls ?? []) this.group.add(f.mesh);
  }

  /**
   * Installe la troupe dans une scène montée.
   * @param o { triangles (stage/solids.js), film, half, crest, front, stageR, rails, plan (planStir), span, balls(mark) : signale chaque endroit où passe une bille }
   */
  settle(o) {
    if (!this.kind) return;
    const wide = (o.film ? o.half : o.stageR) + 3;
    const low = [-wide, 0, o.film ? Math.min(o.front - 0.6, -1.2) : -wide];
    const high = [wide, o.crest + 4, o.film ? o.front + 5 : wide];
    const air = new OpenAir(o.triangles, low, high);
    o.balls((x, y, z) => air.mark(x, y, z));
    this.cast = planCast(o.ensemble.instruments, o.plan.frights, o.last);
    this.kind.settle({ ...o, air, cast: this.cast });
    this.motes.settle(o);
    this.omen.settle({ ...o, air });
    this.drips?.settle({ ...o, air });
    this.ready = true;
  }

  /** Les plans du réalisateur : ceux qui filment le concert s'y placent. @param see (t) → pose de la caméra ; event : le plan du grand événement */
  film(shots, see, event = null) {
    if (!this.ready) return;
    this.kind.film?.(shots, see);
    this.omen.stage(event, see);
  }

  /** @param t temps du morceau ; wall : temps réel ; heard { plan, stir, spots } */
  update(t, wall, heard) {
    if (!this.ready) return;
    const dt = wall - (this.wall ?? wall);
    const jump = Math.abs(t - (this.t ?? t)) > 0.25 || dt > 0.25 || dt < 0;
    [this.wall, this.t] = [wall, t];
    heard.hush = this.cast.hush(t);
    for (const h of this.herds) h.begin();
    heard.omen = this.omen;
    this.kind.update(t, wall, jump ? 0 : dt, heard);
    this.motes.update(t, heard);
    this.omen.update(t);
    const soak = this.world === 'temple' ? soakAt(this.omen.event, t) : 0;
    nodes.realism.uWet.value = soak;
    nodes.realism.uRain.value = this.world === 'temple' ? this.omen.light.rain : 0;
    this.drips?.update(t, this.world === 'neon' ? 0.9 * (heard.hours?.rain ?? 1) : soak);
    for (const h of this.herds) h.end(jump);
  }

  dispose() {
    this.group.removeFromParent();
    for (const h of this.herds) h.dispose();
    this.omen?.dispose();
    this.drips?.fall.dispose();
    nodes.realism.uWet.value = nodes.realism.uRain.value = 0;
  }
}
