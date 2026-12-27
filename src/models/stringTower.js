// Cordes en gradins : les instruments à cordes qui jouent la même ligne (module pur).
//
// Comme la tour des vents (windTower.js) : une harpe par instrument, la plus grave en bas et
// devant ; les autres au-dessus et en retrait, chaque note à la même colonne sur toutes. Les
// billes d'un gradin (rampe, palettes, vol, cornets) passent derrière les cordes de celui de
// devant : de face, rien ne masque la frappe. Un seul circuit pour toute la machine.

import { buildBassStrings, STRING_FACE } from './strings.js';
import { buildBallRow, joinRows } from './ballRow.js';
import { recipeFor } from './circuits.js';
import { pitchRow } from '../core/util.js';

export const STRING_TOWER = {
  spacing: 0.32,
  maxWidth: 5.4,
  setback: 1.12, // (m) la rampe d'un gradin passe derrière les chevilles de celui de devant
  dampers: 0.62, // (m) au-dessus de la frappe : tout ce que lèvent les étouffoirs, et la rampe
  shelf: { back: -0.26, front: 0.16, top: 0.12, thick: 0.05 }, // tablette (repère du gradin)
  margin: 0.4,
};

const LENGTHS = { bass: { lenLow: 2.3, lenHigh: 1.5 }, plucked: { lenLow: 1.7, lenHigh: 1.05 } };
const SHOT = { drop: 0.5, spring: true, vIn: [0, -1.2, -1.8], flightIn: 0.45 };

/** @param voices [{ notes, gap, kind: 'bass'|'plucked' }] du plus grave au plus aigu (voir doubledGroups) */
export function buildStringTower(list, options = {}) {
  // Les grosses cordes en bas, quelle que soit la hauteur jouée.
  const voices = [...list].sort((a, b) => (a.kind === 'plucked') - (b.kind === 'plucked'));
  const o = { ...STRING_TOWER, ...options };
  const columns = [...new Set(voices.flatMap((v) => v.notes.map((n) => n.midi - v.gap)))].sort((a, b) => a - b);
  const { spacing, slots } = pitchRow(columns, o);
  const half = slots.at(-1).x + o.margin;
  const tiers = voices.map((v, k) => {
    const used = new Set(v.notes.map((n) => n.midi));
    const L = LENGTHS[v.kind];
    const size = 1 - 0.12 * k;
    const tier = buildBassStrings(v.notes, {
      lenLow: L.lenLow * size,
      lenHigh: L.lenHigh * size,
      spacing,
      slots: slots.map((s) => ({ ...s, midi: s.midi + v.gap })).filter((s) => used.has(s.midi)),
      form: 'harp',
      variant: k,
      tier: k,
    });
    if (v.kind === 'plucked') tier.style = 'plucked';
    return tier;
  });
  const stack = (z0) => {
    const places = [];
    const rows = [];
    let floor = 0; // hauteur sous laquelle la rampe du gradin ne descend pas
    const last = z0 - (tiers.length - 1) * o.setback;
    const common = { ...SHOT, span: [-half, half], recipe: recipeFor('bass', 2), rear: false, ride: { z: last - 1.05 } };
    tiers.forEach((t, k) => {
      const z = z0 - k * o.setback;
      const at = (y) => buildBallRow(t.strings, { y: y + t.strikeY, z: z + STRING_FACE }, spacing, { ...common, floor: y });
      let row = at(0);
      const y = k ? Math.max(0, floor - row.stations[0].feed.points[0][1]) : 0;
      if (y) row = at(y);
      places.push([0, y, z]);
      rows.push(row);
      floor = y + t.strikeY + o.dampers;
    });
    return { places, row: joinRows(rows) };
  };
  const draft = stack(0).row.extent;
  const { places, row } = stack(-(draft.frontZ + draft.minZ) / 2);
  tiers.forEach((t, k) => {
    t.origin = places[k];
    t.row = { ballRadius: row.ballRadius, stations: row.stations.filter((st) => st.tier === k) };
  });
  const height = Math.max(...tiers.flatMap((t, k) => t.strings.map((s) => places[k][1] + s.ends[1][1]))) + 0.3;
  row.extent.top = Math.max(row.extent.top, height);
  return {
    options: { ...tiers[0].options, ...o },
    origin: options.origin ?? [0, 0, 0],
    yaw: options.yaw ?? 0,
    form: 'tower',
    spacing,
    tiers,
    places,
    columns: slots,
    half,
    width: 2 * half,
    strings: tiers.flatMap((t) => t.strings),
    onsets: voices.flatMap((v) => v.notes.map((n) => n.time)).sort((a, b) => a - b),
    row,
    height,
  };
}
