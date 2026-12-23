// Vents à étages : les vents qui jouent la même ligne, réunis dans un seul bâti (module pur).
//
// Un étage par instrument, du plus grave (en bas) au plus aigu ; une colonne par note de la
// ligne, à l'octave près : la même note est à l'aplomb d'elle-même à tous les étages. Chaque
// étage a ses billes ; quand les instruments se doublent, une volée part de toutes les rampes à
// la fois et frappe la colonne entière. Quand l'un joue seul, son étage seul s'anime.
//
// Chaque étage est en retrait du précédent (SETBACK) : le circuit de billes de l'un passe devant
// celui du suivant, et sous sa tablette. Une alimentation et un retour servent toute la machine :
// deux colonnes montantes, inclinées comme le bâti, relient rampes et collecteurs.

import { buildWinds } from './winds.js';
import { buildTieredRow } from './ballRow.js';
import { recipeFor } from './circuits.js';
import { stationBall } from './ballistics.js';
import { pitchRow } from '../core/util.js';

export const TOWER = {
  spacing: 0.36,
  maxWidth: 5.4,
  setback: 0.3, // (m) retrait d'un étage à l'autre
  shelf: { back: -0.5, front: 0.32, under: 0.085 }, // tablette d'un étage (repère de l'étage) : bords, dessous
  clear: 0.035, // jeu entre les billes d'un étage et la tablette du suivant
  lowest: 1.12, // hauteur des cuvettes de l'étage du bas : son collecteur passe au-dessus du socle
  crown: 0.36, // flèche du couronnement, au-dessus des billes de l'étage du haut
  side: 0.32, // du dernier tuyau au montant
  cupBack: -0.6,
};

/**
 * @param voices [{ notes, gap, style }] du plus grave au plus aigu (voir doubledGroups) :
 *   midi − gap est la hauteur de la colonne, commune à tous les étages
 */
export function buildWindTower(voices, options = {}) {
  const o = { ...TOWER, ...options };
  const columns = [...new Set(voices.flatMap((v) => v.notes.map((n) => n.midi - v.gap)))].sort((a, b) => a - b);
  const { spacing, slots } = pitchRow(columns, o);
  const half = slots.at(-1).x + o.side;
  const finishes = {};
  const tiers = voices.map((v, k) => {
    const used = new Set(v.notes.map((n) => n.midi));
    const finish = (finishes[v.style] = (finishes[v.style] ?? -1) + 1);
    const size = 1 - 0.11 * k; // les plus graves sont les plus grands
    const look = tierLook(v.style, size);
    const build = (lift) => buildWinds(v.notes, {
      ...look,
      lift,
      style: v.style,
      finish: finish % 3,
      spacing,
      slots: slots.map((s) => ({ ...s, midi: s.midi + v.gap })).filter((s) => used.has(s.midi)),
      controls: o.controls,
      player: 'balls',
      tier: k,
      cupBack: o.cupBack,
      halfWidth: half,
    });
    const tier = build(look.lift);
    const low = k ? 0 : o.lowest - tier.targets[0].hit[1];
    if (low <= 0) return tier;
    // (Flûtes : leurs tuyaux partent du plateau, ce sont eux qui s'allongent.)
    if (v.style === 'flute') Object.assign(look, { lenLow: look.lenLow + low / 0.76, lenHigh: look.lenHigh + low / 0.76 });
    return build(look.lift + low);
  });
  // D'abord bâtie sur l'axe de l'étage du bas, puis recentrée sur son estrade.
  const at = (z0) => stack(tiers, z0, spacing, half, o);
  const draft = at(0);
  const front = Math.max(...tiers.flatMap((t, k) => t.pipes.map((p) => (p.horn ? p.horn.base[2] + p.horn.dir[2] * p.horn.L : 0.3) + draft.places[k][2])));
  const { row, places, crown } = at(-(front + row0(draft)) / 2);
  tiers.forEach((t, k) => {
    t.origin = places[k];
    t.row = { ballRadius: row.ballRadius, stations: row.stations.filter((st) => st.tier === k) };
  });
  return {
    options: { ...tiers[0].options, ...o },
    origin: options.origin ?? [0, 0, 0],
    yaw: options.yaw ?? 0,
    style: 'tower',
    spacing,
    tiers,
    places,
    crown,
    columns: slots,
    half,
    width: 2 * half + 0.24,
    pipes: tiers.flatMap((t) => t.pipes),
    controls: o.controls ?? {},
    onsets: voices.flatMap((v) => v.notes.map((n) => n.time)).sort((a, b) => a - b),
    row,
    height: row.extent.top,
  };
}

const row0 = ({ row }) => row.extent.backZ;

/** Vents tassés : tuyaux plus courts et presque à l'horizontale, l'étage tient sous le suivant. */
const tierLook = (style, size) => ({
  lenLow: (style === 'flute' ? 0.95 : 1.25) * size,
  lenHigh: (style === 'flute' ? 0.6 : 0.6) * size,
  lift: 0.2,
  rise: 0.1,
  bellSize: 0.9,
  tilt: 0.07,
  fan: 0,
  cupY: 0,
  mirror: false,
});

/** Empile les étages : chacun juste au-dessus des billes de celui d'en dessous. */
function stack(tiers, z0, spacing, half, o) {
  const places = [];
  const floors = [];
  const p = [0, 0, 0];
  const ride = { z: 0 };
  const span = [-half - 0.12, half + 0.12];
  const common = { sign: -1, slope: 0.5, span, recipe: recipeFor('winds', 1), rear: true, ride };
  let y = 0;
  tiers.forEach((t, k) => {
    const z = z0 - k * o.setback;
    places.push([0, y, z]);
    const floor = { targets: t.targets.map((g) => ({ ...g, hit: [g.hit[0], g.hit[1] + y, g.hit[2] + z] })), y: t.options.cupY + y, z: o.cupBack + z };
    floors.push(floor);
    const { row } = { row: buildTieredRow([floor], spacing, common) };
    const edge = z - o.setback + o.shelf.back - row.ballRadius - o.clear;
    let top = 0;
    for (const st of row.stations) {
      for (let dt = -st.before; dt < 0; dt += 1 / 240) if (stationBall(st, dt, p, 1) && p[2] > edge) top = Math.max(top, p[1]);
      // (éjection : vers l'arrière, plus bas que l'arrivée, mais elle monte d'abord)
      for (let dt = 1; dt < 1 + st.after; dt += 1 / 240) if (stationBall(st, dt, p, 1) && p[2] > edge) top = Math.max(top, p[1]);
    }
    y = top + row.ballRadius + o.clear - o.shelf.under; // (après le dernier étage : naissance du couronnement)
  });
  // Le parcours de retour court derrière l'étage du haut, le plus en retrait.
  const last = floors.at(-1);
  const probe = buildTieredRow([last], spacing, common);
  ride.z = probe.stations[0].drain.points.at(-1)[2] - 0.5;
  const row = buildTieredRow(floors, spacing, common);
  const crown = y + o.shelf.under + 0.08;
  row.extent.top = Math.max(row.extent.top, crown + o.crown + 0.26);
  return { places, crown, row };
}
