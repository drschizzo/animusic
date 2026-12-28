// Le rappel : pendant que la lampe rejoue le morceau à travers la rosace (voir core/show.js, `replay`), chaque instrument se
// rallume à la couleur de sa voix quand passent ses propres billes, et ses dernières notes y courent, là où elles ont
// vraiment été frappées. On voit alors que chaque anneau du vitrail est un instrument. Rien n'est inventé : ce sont les
// notes du morceau, en cinq secondes.

import * as THREE from 'three';
import { lowerBound } from '../core/util.js';
import { frameOf } from '../models/passes.js';
import { noteLight } from '../render/noteLight.js';

const SPARKS = 9; // notes visibles à la fois sur un instrument
const HOLD = 0.34; // lumière qui reste sur un instrument une fois rejoué : assez pour le lire, pas assez pour noyer ses notes
const EMBER = 0.4; // ce qu'il en garde sous la rosace seule : la machine s'apaise, elle ne disparaît pas
const SURGE = 0.16; // ce qu'y ajoutent ses notes, au plus dense
const SPARK = 6.5; // éclat d'une note rejouée
const HERE = new THREE.Object3D(); // (positions déjà dans le repère du monde)

const shotsOf = ({ model }) => model.row?.shots ?? model.shots ?? model.kit?.shots ?? [];

export class Encore {
  constructor(ensemble, trackColors) {
    this.lit = ensemble.instruments.map(() => ({ hue: null, glow: 0 })); // ce que la rosace rejoue sur chacun : couleur, force
    this.gain = ensemble.tower ? 1 : 4.5; // (l'orchestre se voit de bien plus loin)
    // Extinction : du bas vers la rosace, un instrument après l'autre.
    const high = ensemble.instruments.map((ins) => ins.focus.center[1] - 0.05 * Math.abs(ins.focus.center[0]));
    const order = high.map((_, k) => k).sort((a, b) => high[a] - high[b]);
    this.rank = high.map((_, k) => order.indexOf(k) / Math.max(1, high.length - 1));
    this.parts = ensemble.instruments.flatMap((ins, k) => {
      const shots = shotsOf(ins).filter((s) => s.station?.hit);
      if (!shots.length) return [];
      const f = frameOf(ins);
      const notes = shots.map((s) => ({ time: s.time, at: f.toWorld(s.station.hit), color: trackColors[s.track], force: 0.5 + 0.5 * (s.velocity ?? 1) })).sort((a, b) => a.time - b.time);
      // L'instrument entier : d'un bout à l'autre de ce qu'il a joué.
      const byX = [...notes].sort((a, b) => a.at[0] - b.at[0]);
      return [{ k, notes, times: notes.map((n) => n.time), from: byX[0].at, to: byX.at(-1).at }];
    });
  }

  /** Ce qui s'est éteint de l'instrument k quand l'extinction en est à `close` (0..1) : tous le sont à mi-chemin, la rosace finit seule. */
  gone(k, close) {
    return THREE.MathUtils.smoothstep(close, this.rank[k] * 0.42, this.rank[k] * 0.42 + 0.16);
  }

  /**
   * @param veil présence du rappel, 0..1
   * @param open (s) où en est, dans le temps du morceau, la lumière qui découvre les billes
   * @param close chemin parcouru par celle qui les éteint, 0..1
   * @param span (s) durée du morceau que l'œil voit d'un coup
   */
  update(veil, open, close, span) {
    for (const l of this.lit) l.glow = 0;
    if (veil < 0.01) return;
    for (const { k: part, notes, times, from, to } of this.parts) {
      const i = lowerBound(times, open);
      if (!i) continue;
      const gone = this.gone(part, close);
      const lately = i - lowerBound(times, open - span);
      const last = notes[i - 1];
      const share = Math.min(1, 2.2 / Math.max(1, Math.min(SPARKS, lately))); // (une batterie frappe vingt fois au même endroit : ses éclats s'y ajoutaient jusqu'au blanc)
      const rise = THREE.MathUtils.clamp((open - times[0]) / span, 0, 1);
      const level = this.gain * veil * rise * (1 - gone * (1 - EMBER)) * (HOLD + SURGE * (lately / (lately + 6)));
      this.lit[part].hue = last.color;
      this.lit[part].glow = veil * rise * (1 - gone);
      noteLight.add(HERE, from, to, 0.05, last.color, level, 0);
      for (let k = i - 1; k >= Math.max(0, i - SPARKS); k--) {
        const age = (open - times[k]) / span;
        if (age > 1) break;
        noteLight.add(HERE, notes[k].at, notes[k].at, 0.09, notes[k].color, this.gain * veil * (1 - gone) * notes[k].force * SPARK * share * (1 - age) ** 3, 0.5);
      }
    }
  }
}
