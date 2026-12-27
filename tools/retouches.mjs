// Retouches au hasard, reproductibles, comme en ferait un utilisateur du mode éditeur : instruments
// déplacés, tournés, perchés ou échangés, trajets déviés, obstacles choisis. Pour les contrôles
// (EDITS=graine node tools/collide.mjs …).
import { captureStage, captureTower, DESCENTS, emptyEdits, FIGURES, footprintsAt, freeSpot, LAUNCHERS, swapBays } from '../src/core/edits.js';

export function retouch(ensemble, seed, only = process.env.ONLY) {
  const edits = all(ensemble, seed);
  // ONLY=run : une seule sorte de retouche (places, vias, figures, launchers, run, high, via), pour trouver la fautive.
  if (!only) return edits;
  for (const k of ['vias', 'figures', 'launchers']) if (k !== only) edits[k] = {};
  if (only !== 'places' && edits.tower) edits.tower = null;
  edits.lanes = Object.fromEntries(Object.entries(edits.lanes).filter(([, l]) => only in l).map(([k, l]) => [k, { [only]: l[only] }]));
  return edits;
}

function all(ensemble, seed) {
  let s = seed * 7919 + 17;
  const rnd = () => ((s = (s * 48271) % 2147483647), s / 2147483647);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const edits = emptyEdits();
  const inst = ensemble.instruments;
  if (ensemble.tower) {
    let tower = captureTower(ensemble);
    const keys = [...tower.heart, ...tower.left.flat(), ...tower.right.flat()];
    for (let i = 0; i < 2; i++) tower = swapBays(tower, pick(keys), pick(keys));
    edits.tower = tower;
    for (const key of keys) {
      const lane = {};
      if (rnd() < 0.5) lane.run = pick(Object.keys(DESCENTS));
      if (rnd() < 0.3) lane.high = 0.4 + 3 * rnd();
      const l = ensemble.tower.lanes.find((q) => inst[q.instrument].key === key);
      if (rnd() < 0.3 && l) {
        const p = l.feed.points[Math.floor(l.feed.points.length * (0.55 + 0.3 * rnd()))];
        lane.via = [[p[0] + rnd() - 0.5, p[1]]];
      }
      if (Object.keys(lane).length) edits.lanes[key] = lane;
    }
    return edits;
  }
  const stage = (edits.stage = captureStage(ensemble));
  for (const i of inst.filter((q) => q.footprint && rnd() < 0.4)) {
    const rects = footprintsAt(ensemble, stage);
    const own = rects.find((r) => r.key === i.key);
    const at = freeSpot({ ...own, center: [(rnd() - 0.5) * 24, (rnd() - 0.5) * 24], yaw: i.kind === 'drums' ? 0 : own.yaw + (rnd() - 0.5) * 1.5 }, rects.filter((r) => r !== own));
    if (at) stage.seats[i.key] = [...at.center, at.yaw, rnd() < 0.4 ? 1.3 + 2 * rnd() : i.riser];
    if (rnd() < 0.5) edits.launchers[i.key] = pick(Object.keys(LAUNCHERS));
  }
  for (const l of ensemble.trunks?.lines ?? []) {
    const id = `${inst[l.instrument].key}/${l.kind}`;
    if (rnd() < 0.3) edits.figures[id] = pick(Object.keys(FIGURES));
    if (rnd() < 0.25) edits.vias[id] = [[(rnd() - 0.5) * 20, (rnd() - 0.5) * 20]];
  }
  return edits;
}
