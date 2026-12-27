// Machine unique : tous les instruments d'un morceau dans un même châssis de bois, mus par un seul moteur et
// servis par un seul circuit de billes. Module pur (sans Three.js), en coordonnées de la scène.
//
// Au centre, le cœur : la batterie au pied, au-dessus d'elle le cylindre à picots qui porte la partition, et
// derrière eux l'élévateur, une chaîne à godets par instrument ; quelques petits instruments se logent encore
// au-dessus du cylindre. De part et d'autre, des colonnes d'instruments emboîtés d'après leur volume réel (l'un
// descend devant la goulotte de l'autre). Les voies courent derrière eux, entre les engrenages et leur dos, si
// bien que les colonnes se touchent. Chaque instrument a sa voie :
//
//   cuve → godet de l'élévateur → crête → lacets d'un puits → sa goulotte → sa trappe → la note
//   cuve ← gouttière du socle ← lacets du bord de la colonne ← son collecteur
//
// Pour que deux voies ne se croisent jamais : d'un même côté, elles sont numérotées de la colonne la plus
// lointaine à la plus proche, et de bas en haut dans chacune. Une voie de rang plus petit a sa chaîne plus
// près du centre, sa crête plus haute (elle passe au-dessus des autres) et sa gouttière plus en avant.
// Dans un puits, chacune a son plan (z constant). Rien n'est simulé : la place d'une bille ne dépend que de t.

import { fillet, polyline, lastHop, HOP, GRAVITY } from './ballistics.js';
import { bareRow, gateRow } from './bareRow.js';
import { rowRun } from './ballRow.js';
import { timedPath } from './trunks.js';
import { wellsOf } from './tour.js';
import { frameOf } from './passes.js';
import { MINT, mintOf } from './mint.js';
import { layTrain, spin } from './geartrain.js';
import { laneSpan } from './kitLane.js';
import { duosOf } from './duo.js';
import { sorterOf } from './sorter.js';
import { crownOf, escapementOf } from './escapement.js';
import { clearanceOf } from './clearance.js';
import { commandOf } from './command.js';
import { bridgesOf, staysOf } from './stays.js';
import { segment } from './figures.js';
import { heirs } from '../core/edits.js';
import { lowerBound, upperBound } from '../core/util.js';

export const TOWER = {
  most: 24, // instruments, au plus (au-delà, l'orchestre)
  base: 1.3, // (m) sol du premier étage, au-dessus de la gouttière du socle
  kitBase: 0.98, // … et de l'estrade de la batterie
  air: 0.15, // jour entre deux instruments emboîtés
  back: -0.8, // plan du dos des instruments : derrière, les voies
  heartHalf: 2.1, // demi-largeur d'un instrument logé dans le cœur, au plus
  core: 2.45, // demi-largeur du cœur
  gap: 0.5, // passage entre deux colonnes : les voies y changent de plan
  turn: 0.14, // … à cette distance de la colonne
  beside: 0.36, // du bord du cœur à sa première descente : le grand huit de la batterie en déborde un peu
  drop: 0.17, // écart entre deux descentes du cœur
  shaft: 1.1, // largeur d'un puits, derrière le bord intérieur d'une colonne
  outer: 0.9, // largeur de la descente de retour, derrière son bord extérieur
  narrow: 3, // largeur d'une colonne, au moins : ses deux puits
  deepest: 5, // instruments par colonne, au plus : un plan chacun
  plane: 0.235, // écart entre deux plans de voies
  front: -0.95, // plan le plus en avant des puits
  rail: 0.45, // voie la plus en avant de la gouttière
  pin: 0.2, // rayon d'une épingle
  slope: 0.1, // pente d'un lacet
  storey: 0.82, // (m) hauteur moyenne d'un lacet et de son épingle : moins, la descente s'éternise
  crest: 0.45, // de l'instrument le plus haut à la crête la plus basse
  crestStep: 0.3, // écart de hauteur entre deux crêtes
  chains: 0.2, // écart entre deux chaînes de l'élévateur
  under: 0.55, // sous le cylindre : l'auge où roulent les billes qu'il frappe (voir mint.js)
  vat: { top: 0.76, front: 0.5, back: 0.55 }, // cuve commune, au pied de l'élévateur
  wall: -2.2, // plan des montants du châssis
  liftZ: -1.5, // plan des godets (plus en arrière si la batterie le demande)
  sling: { r: 0.055, run: 0.24 }, // lanceur : deux volants qui pincent la bille ; longueur de sa rampe (voir slingTo)
  leap: { base: 0.6, slope: 0.16, most: 2.3 }, // grands sauts du sommet : flèche (m), et ce qu'elle gagne par mètre franchi
  hops: { high: 0.58, keep: 0.8, last: 0.3, near: 2.95 }, // rebonds du socle : flèche du premier, part gardée d'un rebond au suivant, où ils finissent
  plunge: 1.7, // (m) chute libre la plus haute, dans un puits
  gutter: { y: 0.3, step: 0.15 }, // gouttière du socle : hauteur des voies, écart entre deux
  lift: 1.9, // (m/s) vitesse des godets
  pitch: 0.14, // (m) d'un godet au suivant
  sprocket: 0.09, // rayon des pignons de l'élévateur
  roll: 1.8, // (m/s) vitesse d'une bille à l'entrée d'un lacet
  grip: 0.35, // part de la hauteur perdue qui devient de la vitesse
  low: 2.2, // (m/s) dans la gouttière du socle
  run: 2, // (m/s) dans la goulotte et le collecteur d'un instrument
  drum: { r: 0.92, half: 2.05, read: 1.48, time: 11 }, // cylindre : rayon, demi-longueur, angle de lecture (depuis le haut, vers l'avant : presque à l'horizontale, pour que ce qui y fond tombe droit), durée d'un tour (s, environ)
  module: 0.085, // engrenages : diamètre = module × dents
};

/** Ce qui déborde de la rampe et du collecteur, de chaque côté (bâti des lasers, châssis des cloches…). */
const EAVES = { laser: 0.4, bells: 0.43, glass: 0.4 };

/** Presque tout entre dans la machine : ce qui joue avec des billes (rangée, batterie). */
export const fitsTower = (others, most = TOWER.most) => others.length > 1 && others.length <= most && others.every((it) => it.kind === 'drums' || it.model?.row);

/** Volume plein de chaque instrument vu de profil : z du dos, z du devant, et ce qui manque à son corps pour atteindre sa goulotte. */
const BODY = {
  bells: [-1.1, 1.04, 0],
  marimba: [-0.46, 1.46, 2.1],
  steelpan: [-0.5, 1.11, 0.1],
  laser: [-1.43, 2.08, 0],
  kalimba: [-0.5, 1.1, 0],
  keys: [-0.95, 1.58, 0.8],
  bass: [-0.56, 0.72, -0.2],
  plucked: [-0.56, 0.75, -0.06],
  bowed: [-0.34, 1.0, 0],
  pads: [-0.42, 1.46, 0],
  winds: [-1.41, 1.23, 0.95],
  choir: [-1.61, 0.56, 0.2],
  foley: [-1.56, 0.46, 0.85],
  tesla: [-1.56, 0.51, 0],
  glass: [-1.37, 0.56, 0.75],
};
const LOW = { laser: 0.041, bells: 0.041 }; // (m) leurs patins descendent d'autant sous leur sol
const TIERS = [-0.95, 2, 0];

/** Profil d'un instrument : des rectangles [z0, z1, haut] posés sur son sol (corps, chute des billes, collecteur). */
function profileOf({ kind, model }, height) {
  const { row } = model;
  const [z0, z1, low] = (model.tiers ? TIERS : BODY[kind]) ?? [row.extent.minZ, row.extent.frontZ, 0];
  const boxes = [[z0, z1, height - low]];
  const zone = (points, top) => {
    const zs = points.map((p) => p[2]);
    boxes.push([Math.min(...zs) - 0.12, Math.max(...zs) + 0.12, top]);
  };
  zone(row.stations.flatMap((st) => [st.feed.points[0], st.mouth, st.hit]), height);
  zone([row.ports.back, ...row.stations.flatMap((st) => [st.catch, ...st.drain.points])], Math.max(row.ports.back[1], ...row.stations.map((st) => st.catch[1])) + 0.1);
  return boxes;
}

/** Empile des instruments : chacun descend aussi bas que son profil le permet, quitte à s'avancer devant celui du dessous. */
function stack(list, o, y0, back) {
  const put = [];
  let top = y0;
  for (const r of list) {
    const rear = Math.min(...r.boxes.map((b) => b[0]));
    let best = null;
    for (const shift of put.length ? [0, 0.25, 0.5, 0.75, 1] : [0]) {
      const z = back - rear + shift;
      let y = y0;
      for (const [a, b, h] of put.boxes ?? []) if (r.boxes.some((q) => q[0] + z < b && q[1] + z > a)) y = Math.max(y, h + o.air);
      if (!best || y + 0.25 * shift < best.cost) best = { cost: y + 0.25 * shift, y, z };
    }
    put.push({ r, y: best.y, z: best.z });
    put.boxes = [...(put.boxes ?? []), ...r.boxes.map(([a, b, h]) => [a + best.z, b + best.z, best.y + h])];
    top = Math.max(top, best.y + r.height);
  }
  return { put, top };
}

/** Le meilleur ordre d'une pile : la plus basse, sans instrument large au-dessus d'un bien plus étroit. */
function bestStack(list, o, y0, back) {
  let best = null;
  const visit = (done, rest) => {
    if (!rest.length) {
      const s = stack(done, o, y0, back);
      if (!best || s.top < best.top - 1e-6) best = s;
      return;
    }
    rest.forEach((r, i) => {
      if (rest.some((q) => q.half > r.half + 0.8)) return;
      visit([...done, r], rest.filter((_, k) => k !== i));
    });
  };
  visit([], list);
  return best;
}

/**
 * Compose la façade : quelques petits instruments au cœur, au-dessus du cylindre, les autres en colonnes ; la
 * composition retenue est celle qui remplit le mieux un cadre 16:9.
 */
function compose(rows, o, floor) {
  let best = null;
  const small = rows.filter((r) => r.half <= o.heartHalf).sort((a, b) => b.half - a.half);
  for (let n = 0; n <= Math.min(3, small.length, Math.max(0, rows.length - 2)); n++) {
    // (Les plus larges d'entre eux : le cœur se remplit d'un bord à l'autre.)
    const heart = small.slice(0, n);
    const others = rows.filter((r) => !heart.includes(r));
    const inside = n ? stack(heart, o, floor, o.liftZ + 0.38) : { put: [], top: 0 };
    const start = o.core + 0.4 + (n ? o.beside - 0.2 + n * o.drop : 0);
    for (let rings = 1; rings <= 6 && 2 * rings <= Math.max(2, others.length); rings++) {
      const sides = fillColumns(others, o, rings);
      if (sides.flat().some((c) => c.length > o.deepest)) continue;
      const width = 2 * (start + Math.max(...sides.map((cols) => cols.reduce((x, c) => x + wide(c, o) + o.gap, 0))));
      const tops = sides.flat().map((c) => stack(c, o, o.base, o.back).top);
      const height = Math.max(floor + 0.6, inside.top, ...tops);
      // (Une colonne bien plus basse que les autres, ou un cœur vide, et la machine se défait.)
      const holes = tops.reduce((q, y) => q + height - y, 0) / tops.length;
      const size = Math.max(width, (height + 1.4) * 1.85) + 0.7 * holes + (n || !small.length ? 0 : 2);
      if (!best || size < best.size) best = { size, heart: inside, start, sides };
    }
  }
  return best;
}

/** Un instrument trop large pour le cœur, ou une pile trop haute pour ses voies, n'y tient pas. */
export const heartFits = (half, o = TOWER) => half <= o.heartHalf;

/**
 * Composition voulue par l'utilisateur (voir edits.js) : le cœur et les colonnes dans l'ordre donné, de
 * bas en haut. Un instrument absent du plan (piste ajoutée depuis) va sur la colonne la plus basse ; ce qui
 * ne tient pas où on l'a mis (trop large pour le cœur, colonne pleine) en ouvre une au bord.
 */
function arranged(rows, wanted, o, floor) {
  if (!wanted) return null;
  const from = heirs([...wanted.heart, ...wanted.left.flat(), ...wanted.right.flat()], rows.map((r) => r.it.key));
  const left = new Set(rows);
  const take = (keys) =>
    keys.flatMap((key) => {
      const r = [...left].find((q) => from.get(q.it.key) === key);
      return r && left.delete(r) ? [r] : [];
    });
  const heart = take(wanted.heart);
  const sides = [wanted.left, wanted.right].map((cols) => cols.map(take).filter((c) => c.length));
  const homeless = [...heart.splice(3), ...heart.filter((r) => !heartFits(r.half, o)), ...left];
  const inHeart = heart.filter((r) => heartFits(r.half, o));
  for (const side of sides) for (const c of side) homeless.push(...c.splice(o.deepest));
  for (const r of homeless) {
    const top = (c) => c.reduce((s, q) => s + q.height, 0);
    const low = sides.flat().filter((c) => c.length < o.deepest).sort((a, b) => top(a) - top(b))[0];
    const highest = Math.max(0, ...sides.flat().map(top));
    if (low && top(low) + r.height <= highest + 0.5) low.push(r);
    else sides[sides[0].length <= sides[1].length ? 0 : 1].push([r]);
  }
  if (!sides.flat().length && !inHeart.length) return null;
  return {
    byHand: true,
    heart: inHeart.length ? stack(inHeart, o, floor, o.liftZ + 0.38) : { put: [], top: 0 },
    start: o.core + 0.4 + (inHeart.length ? o.beside - 0.2 + inHeart.length * o.drop : 0),
    sides,
  };
}
const wide = (list, o) => Math.max(o.narrow, 2 * Math.max(...list.map((r) => r.half)));

/** Répartit les instruments en colonnes de hauteurs voisines : les plus larges près du cœur, et en bas. */
function fillColumns(rows, o, rings) {
  const tall = (c) => c.reduce((s, r) => s + r.height, 0);
  const target = tall(rows) / (2 * rings);
  const flat = [...rows].sort((a, b) => b.half - a.half);
  const cols = Array.from({ length: 2 * rings }, () => []);
  for (let ring = 0; ring < rings; ring++) {
    const pair = [cols[2 * ring], cols[2 * ring + 1]];
    const last = ring === rings - 1;
    while (flat.length) {
      const c = tall(pair[0]) <= tall(pair[1]) ? pair[0] : pair[1];
      if (!last && tall(c) + flat[0].height / 2 > target * 1.08) break;
      c.push(flat.shift());
    }
  }
  for (const c of cols) c.sort((a, b) => b.half - a.half);
  return [cols.filter((_, i) => i % 2 === 0), cols.filter((_, i) => i % 2 === 1)].map((side) => side.filter((c) => c.length));
}

/**
 * Place les instruments dans le châssis : pose `origin`, `yaw` et `riser` de chacun, retire les machines des
 * rangées et fait tomber leurs billes d'en haut. @returns le plan à compléter par `planTower`, ou null.
 */
export function placeOnTower(others, seatOf, options = {}) {
  if (!fitsTower(others)) return null;
  const o = { ...TOWER, ...options };
  const drums = others.find((it) => it.kind === 'drums');
  const rows = others.filter((it) => it !== drums).map((it) => {
    it.model.mounted = true; // ni pieds ni socle à soi : le châssis le porte
    const { row } = it.model;
    const half = Math.max(...[row.loop[0][0], row.backAt].map(Math.abs)) + 0.15 + (EAVES[it.kind] ?? 0);
    bareRow(row, -1);
    // (Une machine à étages garde ses rampes : ses tablettes barreraient la chute.)
    const gated = !it.model.tiers && gateRow(row);
    const height = Math.max(seatOf(it).height, gated ? row.extent.gateTop : row.extent.top);
    return { it, half, height, boxes: profileOf(it, height) };
  });
  const kitHeight = drums ? Math.max(seatOf(drums).height, drums.rideTop ?? 0) : 0;
  const floor = (drums ? o.kitBase + kitHeight : 1.2) + o.under + 2 * o.drum.r + 0.45; // au-dessus du cylindre
  const plan = arranged(rows, options.edits?.tower, o, floor) ?? compose(rows, o, floor);
  if (!plan) return null;
  const bays = [];
  const columns = [];
  const column = (side, ring, col, { put }) => {
    put.forEach(({ r, y, z }, level) => {
      // Un instrument étroit se place entre les deux puits, contre le bord intérieur s'il peut les couvrir.
      const mid = (col.shaft1 + col.outIn) / 2;
      const cx = side * (ring < 0 ? 0 : col.inner + 2 * r.half < mid + 0.35 ? mid : col.inner + r.half);
      if (r.it.model.row) turnRow(r.it.model.row, -side);
      Object.assign(r.it, { origin: [cx, 0, z], yaw: 0, riser: y });
      const bay = { it: r.it, side, ring, level, y, x0: cx - r.half, x1: cx + r.half, z, height: r.height, boxes: r.boxes.map(([a, b, h]) => [a + z, b + z, y + h]) };
      col.bays.push(bay);
      bays.push(bay);
    });
    columns.push(col);
  };
  plan.sides.forEach((cols, k) => {
    const side = k ? 1 : -1;
    let x = plan.start;
    cols.forEach((list, ring) => {
      const inner = x;
      const far = inner + wide(list, o);
      const out = far - 0.2 - (list.length - 1) * 0.15; // bord extérieur des lacets de retour ; au-delà, leurs coudes
      column(side, ring, { side, ring, inner, far, shaft0: inner, shaft1: inner + o.shaft, out, outIn: out - o.outer, edge: far + 0.2, bays: [] }, (plan.byHand ? stack : bestStack)(list, o, o.base, o.back));
      x = far + o.gap;
    });
  });
  if (plan.heart.put.length) column(1, -1, { side: 1, ring: -1, inner: -o.core, far: o.core, edge: o.core, bays: [] }, plan.heart);
  if (drums) {
    Object.assign(drums, { origin: [0, 0, 1.35], yaw: 0, riser: o.kitBase });
    bays.push({ it: drums, side: 0, ring: -1, level: 0, y: o.kitBase, x0: -o.core, x1: o.core, z: 1.35, height: kitHeight });
  }
  return { bays, columns, options: o, byHand: Boolean(options.edits?.tower), lanes: options.edits?.lanes ?? {} };
}

/** Choisit le côté par lequel une rangée dépouillée est servie (−1 : x négatifs). */
function turnRow(row, side) {
  if (Math.sign(row.ports.feed[0] - row.ports.back[0]) === side) return;
  if (!row.gated) return bareRow(row, side);
  const [In, Out] = [row.ports.feed[0], row.ports.back[0]];
  const swap = (p) => (near(p[0], In) ? [Out, p[1], p[2]] : near(p[0], Out) ? [In, p[1], p[2]] : p);
  row.loop = row.loop.map(swap);
  row.pipes = row.pipes.map((seg) => seg.map(swap));
  row.posts = row.posts.map(swap);
  row.backAt = In;
  row.dir = -row.dir;
  row.ports = { feed: swap(row.ports.feed), back: swap(row.ports.back) };
  row.risers = { feed: [row.ports.feed], back: [row.ports.back] };
}
const near = (a, b) => Math.abs(a - b) < 1e-6;

/** Trace toutes les voies, une fois les instruments construits à leur place ; par étapes (voir `sliced` dans util.js). */
export function* planTowerSteps(ensemble, plan) {
  const o = plan.options;
  const base = o;
  const inst = ensemble.instruments;
  const of = new Map();
  const bays = plan.bays.map(({ it, ...b }) => {
    const bay = { ...b, instrument: it.index };
    of.set(it, bay);
    return bay;
  });
  const columns = plan.columns.map((c) => ({ ...c, bays: c.bays.map((b) => of.get(b.it)) }));
  const kitBay = bays.find((b) => inst[b.instrument].kind === 'drums');
  const kitTop = kitBay ? kitBay.y + kitBay.height : 1.2;
  const drum = { ...o.drum, x: 0, y: kitTop + o.under + o.drum.r, z: 0 };
  const zl = Math.min(o.liftZ, ...(kitBay ? [inst[kitBay.instrument].model.ride.zone.z0 - 0.55] : []));
  drum.z = Math.max(-0.35, zl + o.drum.r + 0.32);
  const top = Math.max(drum.y + o.drum.r + 0.3, ...bays.map((b) => b.y + b.height));
  const ranks = [-1, 1].map((side) => columns.filter((c) => c.side === side).sort((a, b) => b.ring - a.ring).flatMap((c) => c.bays.map((bay) => ({ c, bay }))));
  const most = Math.max(...ranks.map((r) => r.length));
  drum.half = Math.min(2.12, Math.max(drum.half, most * o.chains + 0.12)); // (ses flasques passent hors des chaînes)
  const vat = { half: Math.max(drum.half, (most + 0.75) * o.chains + 0.12), top: o.vat.top, z0: zl - o.vat.back, z1: zl + o.vat.front };
  const zb = Math.max(zl + 0.26, o.front + 0.14); // plan des crêtes, devant les chaînes et devant les mâts des puits
  const lanes = [];
  const heart = columns.find((c) => c.ring < 0);
  const inHeart = heart?.bays.length ?? 0;
  for (const [k, list] of ranks.entries()) {
    const side = k ? 1 : -1;
    const s = (q) => side * q;
    const leaps = [];
    // Mâts des puits : une bille qui vole vers une colonne plus lointaine passe au-dessus.
    const masts = Math.max(...ranks.map((r, i) => top + o.crest + (r.length - 1 + (i ? 0 : inHeart)) * o.crestStep)) + 0.16;
    for (const [m, { c, bay }] of list.entries()) {
      const ins = inst[bay.instrument];
      const { row, ride } = ins.model;
      const f = frameOf(ins);
      const pace = paceOf(row.shots.map((q) => q.time - q.station.before), base, row);
      const own = plan.lanes?.[ins.key] ?? {}; // voie retouchée à la main (voir edits.js)
      const o = swift(base, pace);
      const r = row.ballRadius;
      const j = c.bays.indexOf(bay);
      const z = o.front - j * o.plane;
      // (Les voies du cœur traversent d'un côté à l'autre : elles passent sous toutes les autres.)
      const H = top + o.crest + (list.length - 1 - m + (side < 0 ? inHeart : 0)) * o.crestStep;
      const t = s((m + 0.95) * o.chains);
      const zc = o.rail - m * o.gutter.step;
      // --- Aller : godet, crête, puits, goulotte
      const T = track(r, o);
      const kind = liftOf(pace, m + (side > 0 ? 2 : 0));
      const stars = liftTo(T, t, H, zl, vat, o, kind);
      const E = row ? f.toWorld(row.ports.feed) : add(f.toWorld(ride.points[0]), [0, ride.points[ride.crest][1] + 0.34, 0]);
      let turn;
      if (c === heart) {
        // Au cœur : une chute droite, de l'autre côté de l'élévateur ; la plus lointaine sert l'instrument du bas.
        turn = -s(o.core + o.beside + (inHeart - 1 - j) * o.drop);
        T.add('rails', fillet([T.last(), [t, H, zb], [turn + side * 0.2, H - 0.05, zb]], 0.1, 0.02), 1.7 * pace);
        T.tube([T.last(), [turn, H - 0.05, zb], [turn, E[1] + 0.03, zb], [turn, E[1] + 0.02, E[2]], E], 2.4 * pace, 0.1);
      } else {
        // Le grand saut : lancée du sommet, elle passe par-dessus la machine et plonge dans l'entonnoir de son puits.
        // (Celle qui va le plus loin part la première et vole le plus haut : les paraboles s'emboîtent.)
        const inlet = [s(c.shaft0 + 0.1), H - 0.06, z];
        const far = Math.abs(c.shaft0) - Math.abs(t);
        leapTo(T, [t, H, zb], (v) => [inlet[0] - s(0.2) - s(0.36 * Math.abs(v[0] / v[1])), H + 0.3, z], own.high ?? Math.min(o.leap.most, o.leap.base + o.leap.slope * far), 1.7 * pace, o, Object.assign(leaps, { masts: plan.byHand || Object.keys(plan.lanes ?? {}).length ? masts : null }));
        T.land([[inlet[0] - s(0.2), H - 0.06, z], inlet], 1.7 * pace, 0.13, 0.05);
        descend(T, { x0: s(c.shaft0), x1: s(c.shaft1), y1: E[1] + 0.05, z, legs: 0, seed: m + (side > 0 ? 3 : 0), run: own.run, via: own.via?.map(([x, y]) => [Math.sign(x) === side ? x : -x, y]), limit: s(c.outIn - 0.08) }, o);
        turn = s(c.shaft0 - o.turn);
      }
      const bend = [[turn, E[1] + 0.03, z], [turn, E[1] + 0.02, E[2]]];
      if (c === heart) turn = null;
      else if (row) T.tube([T.last(), ...bend, E], 1.6 * pace, 0.1);
      else {
        const world = ride.points.map(f.toWorld);
        T.tube([T.last(), ...bend, E, [E[0], world[ride.crest][1], E[2]], world[ride.crest]], 1.6 * pace, 0.1);
        T.follow(world.slice(ride.crest), ride.times.slice(ride.crest));
        dropColumn(ride);
      }
      const feed = T.done({ to: row ? o.run : null });
      // --- Retour : collecteur, bord de la colonne, gouttière du socle, cuve
      const B = track(r, o);
      let Q = row ? f.toWorld(row.ports.back) : f.toWorld(ride.points[ride.points.length - 1]);
      const lead = [Q];
      if (!row) lead.push((Q = [Q[0], bay.y - 0.2, Q[2]]));
      const g = o.gutter.y;
      if (c === heart) {
        const x = s(o.core + o.beside + j * o.drop);
        // (Plans trop proches pour deux coudes : elle change de plan en tombant.)
        const near = Math.abs(Q[2] - zc) < 0.3;
        B.tube([...lead, [x, Q[1] - 0.03, Q[2]], [x, Q[1] - (near ? 0.9 : 0.05), zc], [x, g, zc], [x - side * 0.3, g, zc]], 2.4 * pace, 0.1);
      } else {
        const away = s(c.far + o.turn);
        B.tube([...lead, [away, Q[1] - 0.03, Q[2]], [away, Q[1] - 0.05, z], [s(c.out - 0.1), Q[1] - 0.07, z]], 1.6 * pace, 0.1);
        const low = Math.min(g + 0.25 + j * 0.14, Q[1] - 0.2);
        descend(B, { x0: s(c.out), x1: s(c.outIn), y1: low + 0.04, z, legs: 0, seed: m + (side > 0 ? 5 : 1) }, o);
        const corner = s(c.out + 0.14 + j * 0.15); // chacune tourne à sa place : elles ne se croisent pas en descendant
        B.tube([B.last(), [corner, low, z], [corner, low - 0.01, zc], [corner, g, zc], [s(c.out), g, zc]], o.low, 0.075); // (au-delà des coudes de sa colonne)
        hopTo(B, side, side * (o.hops.near + (m % 2) * 0.16), o);
      }
      B.add('rails', fillet([B.last(), [t, g, zc], [t, g, vat.z1]], 0.075, 0.02), o.low);
      const ret = B.done({ from: row ? o.run : null });
      lanes.push({
        instrument: bay.instrument,
        side,
        wing: side,
        column: columns.indexOf(c),
        crest: c === heart ? null : H + 0.3, // d'où se compte la flèche du grand saut (au cœur : une chute droite)
        plane: z,
        pace,
        chain: { x: t, top: H, kind, stars },
        ballRadius: r,
        tube: row ? row.options.pipeRadius : 0.058,
        slings: [...T.slings, ...B.slings],
        feed,
        back: ret,
        row,
        ...rowBalls(row, f, o),
      });
      yield;
    }
  }
  if (kitBay) lanes.push(kitLaneOf(inst[kitBay.instrument], kitBay, { zl, zb: zl + 0.26, vat, ensemble }, o));
  const crest = Math.max(top + o.crest, ...lanes.map((l) => l.chain.top));
  const leap = Math.max(...lanes.flatMap((l) => l.feed.points.map((p) => p[1])));
  const half = Math.max(o.core, ...columns.map((c) => c.edge));
  const tower = { options: o, bays, columns, lanes, vat, zl, back: zl, top, crest, drum, half };
  yield;
  drivetrain(tower, ensemble);
  drum.turn = tower.bar * Math.max(1, Math.round(o.drum.time / tower.bar));
  tower.summit = Math.max(tower.summit, leap + 0.15);
  tower.leap = leap;
  yield;
  tower.frame = yield* frameOfTower(tower, inst);
  yield;
  scheduleTower(tower);
  yield;
  drum.play = Math.min(drum.half, clearWidth(tower) + 0.05);
  tower.score = scoreOf(drum, plan.bays.map(({ it }) => ({ kind: it.kind, notes: it.notes ?? it.line })));
  yield;
  tower.mint = mintOf(tower, tower.score.attacks, tower.score.step, NOTE);
  yield;
  tower.sorter = sorterOf(tower, inst);
  yield;
  const clear = clearanceOf(tower);
  if (tower.sorter) hangPlates(tower, clear);
  yield;
  tower.duos = duosOf(tower, { clear, track, lineUp, blocked: (l) => blockers(l, l.run) });
  yield;
  tower.command = commandOf(tower, inst, clear);
  yield;
  tower.stays = yield* staysOf(tower, inst, clear);
  yield;
  tower.bridges = bridgesOf(tower, clear);
  return tower;
}

/** La barre des palettes (voir sorter.js) : portée à chaque bout par les montants du cœur, là où aucune voie ne passe. */
function hangPlates(tower, clear) {
  const s = tower.sorter;
  const wide = Math.max(...s.plates.map((p) => Math.abs(p.x))) + 0.12;
  const [y, z] = [s.y - 0.04, s.z - 0.075];
  s.bar = { wide, y, z };
  s.arms = [-1, 1].flatMap((q) => {
    const x = q * (tower.options.core - 0.05);
    for (const dy of [0, 0.25, -0.25, 0.5, -0.5, 0.75, -0.75]) {
      const line = [[q * wide, y, z], [q * (wide + 0.03), y + dy, z - 0.1], [x, y + dy, tower.options.wall + 0.19]];
      if (clear(line.slice(1), 0.011)) return clear.add(line, 0.011), [line];
    }
    return [];
  });
}

/** La même machine, `k` fois plus vive : toutes les vitesses d'une voie. */
const swift = (o, k) => ({ ...o, lift: o.lift * k, roll: o.roll * k, low: o.low * k, run: o.run * k });

/** Allure d'une voie : la plus lente dont les godets suffisent sans que les billes s'entassent derrière les trappes. */
function paceOf(times, o, row = null) {
  const list = [...times].sort((a, b) => a - b);
  let best = null;
  for (const k of [1, 1.25, 1.5, 1.75, 2, 2.3, ...(row ? [2.6, 3] : [])]) {
    const tau = o.pitch / (o.lift * k);
    let at = Infinity;
    let late = 0;
    for (let i = list.length - 1; i >= 0; i--) late = Math.max(late, list[i] - (at = Math.min(list[i], at - tau)));
    const lost = row ? jamsOf(row, tau, o.run * k) : 0;
    // (Presser une voie se voit : il faut que des notes y gagnent leur bille.)
    const cost = lost + 0.004 * list.length * (k - 1) + (late < 0.6 ? 0 : 1e6 * late);
    if (!best || cost < best.cost) best = { k, cost };
    if (!lost && late < 0.6) break;
  }
  return best.k;
}

/**
 * Billes qui, à cette allure, ne pourraient pas partir : au collecteur, celle d'avant serait encore dans son cornet ;
 * à la trappe, trop d'autres attendraient déjà. Compte approché, avant que la voie soit tracée (voir unclog, thinOut).
 */
function jamsOf(row, tau, run) {
  const [In, Out] = [row.ports.feed[0], row.ports.back[0]];
  let lost = 0;
  const back = row.shots.map((q) => ({ st: q.station, freed: q.time + (q.hold ?? 0) + q.station.after, far: Math.abs(q.station.hit[0] - Out) / run })).sort((a, b) => a.freed + a.far - b.freed - b.far);
  const held = new Map();
  let next = -Infinity;
  for (const b of back) {
    const before = held.get(b.st);
    if (before && b.freed - before.freed - before.late < 0.12 / run + 0.025) {
      lost++;
      continue;
    }
    const time = Math.max(b.freed + b.far, next);
    next = time + tau;
    held.set(b.st, { freed: b.freed, late: time - b.freed - b.far });
  }
  const feed = row.shots.map((q) => ({ st: q.station, fired: q.time - q.station.before, far: Math.abs(q.station.hit[0] - In) / run })).sort((a, b) => a.fired - a.far - b.fired + b.far);
  const after = new Map(); // ouvertures de la trappe déjà vues, plus tard dans le morceau
  let prev = Infinity;
  for (let i = feed.length - 1; i >= 0; i--) {
    const b = feed[i];
    const time = Math.min(b.fired - b.far, prev - tau) - tau;
    const fired = after.get(b.st) ?? [];
    const room = Math.max(1, Math.floor((b.st.feed.length - b.st.hideIn - 2 * b.st.ballRadius) / (2.12 * b.st.ballRadius)) + 1);
    fired.push(b.fired);
    after.set(b.st, fired);
    b.ready = time + b.far;
    b.room = room;
    prev = time + tau;
  }
  // (Une bille attend avec celles qui la précèdent à sa trappe et ne sont pas encore parties.)
  for (const f of after.values()) f.reverse();
  const rank = new Map();
  for (const b of [...feed].sort((p, q) => p.fired - q.fired)) {
    const f = after.get(b.st);
    const i = rank.get(b.st) ?? 0;
    rank.set(b.st, i + 1);
    let waiting = 0;
    for (let j = i - 1; j >= 0 && f[j] > b.ready; j--) waiting++;
    if (waiting >= b.room) lost++;
  }
  return lost;
}

const add = (a, b) => a.map((v, k) => v + b[k]);

/**
 * Les élévateurs : chaque voie a le sien, et deux voisines n'ont pas le même. Tous portent une bille par cran, au
 * même pas et à la même allure moyenne : godets, vis d'Archimède, chapelet (des disques dans un tube de verre),
 * courroies jumelles qui la pincent, étoiles qui se la passent de l'une à l'autre. Une voie très vive (elle monte
 * de deux à quatre mètres par seconde) garde un mouvement que l'œil suit : godets, chapelet ou courroies.
 */
export const LIFTS = ['stars', 'screw', 'belts', 'discs', 'cups'];
const BRISK = ['belts', 'cups', 'discs'];
export const STAR = { r: 0.14, notches: 4, back: -0.03 }; // rayon où roule la bille, crans, plan des axes (depuis celui des chaînes)
/** De quel côté l'étoile k (sur n, de bas en haut) porte la bille. La dernière la prend par derrière : elle la rend vers l'avant, dans le sens de la crête. */
export const starWay = (n, k) => ((n - k) % 2 ? -1 : 1);
const liftOf = (pace, k) => (pace > 1.3 ? BRISK[k % BRISK.length] : LIFTS[k % LIFTS.length]);

/** De la cuve à la crête ; en haut, la bille bascule vers l'avant. */
function liftTo(T, x, H, zl, vat, o, kind = 'cups') {
  const z = zl + 0.075;
  if (kind === 'stars') {
    // Un demi-tour sur chaque étoile, tantôt devant, tantôt derrière ; à vitesse constante le long de l'arc.
    const a = zl + STAR.back;
    const end = H - 0.09;
    const n = Math.ceil((end - vat.top) / (2 * STAR.r));
    const arc = Array.from({ length: n }, (_, k) => Array.from({ length: 13 }, (_, i) => {
      const q = (Math.PI * i) / 12;
      return [x, end - 2 * STAR.r * (n - k - 0.5) - STAR.r * Math.cos(q), a + starWay(n, k) * STAR.r * Math.sin(q)];
    })).flat();
    T.add('lift', arc, (o.lift * Math.PI) / 2);
    T.add('lift', fillet([[x, end, a], [x, H, a], [x, H, z + 0.1]], 0.08, 0.012), o.lift);
    return n;
  }
  T.add('lift', [[x, vat.top, z], [x, H - 0.09, z]], o.lift);
  T.add('lift', fillet([[x, H - 0.09, z], [x, H, z], [x, H, z + 0.1]], 0.08, 0.012), o.lift);
}

/** Billes d'une rangée : de la goulotte à leur trappe, où elles attendent leur tour ; du cornet au collecteur. */
function rowBalls(row, f, o) {
  const runs = new Map();
  const runOf = (kind, st) => {
    const key = kind === 'feed' ? st.feed : st.drain;
    if (!runs.has(key)) {
      const pts = [];
      if (kind === 'feed') {
        const neck = Math.max(0, key.length - st.hideIn);
        const base = key.points[0];
        const E = row.ports.feed;
        if (!row.gated) pts.push(...rowRun(row, kind, base));
        else pts.push(E, ...(near(base[1], E[1]) && near(base[2], E[2]) ? [] : [[E[0], base[1], base[2]]]), base);
        for (let s = 0.03; s < neck - 0.01; s += 0.03) pts.push(key.pointAt(s));
        pts.push(key.pointAt(neck));
      } else pts.push(key.pointAt(Math.min(key.length, st.hideOut)), ...rowRun(row, kind, key.points[key.points.length - 1]));
      const line = polyline(fillet(pts.map(f.toWorld).filter((q, i, all) => !i || Math.hypot(...q.map((v, k) => v - all[i - 1][k])) > 1e-6), 0.055, 0.012));
      // La descente du cornet au collecteur n'est qu'à elle : elle y règle son allure avant de rejoindre les autres.
      line.own = kind === 'back' ? Math.min(line.length, Math.max(0.02, key.length - st.hideOut - 3.4 * st.ballRadius)) : 0;
      runs.set(key, line);
    }
    return runs.get(key);
  };
  return {
    runOf,
    feeds: () => row.shots.map((q) => ({ track: q.track, strike: q.time, station: q.station, fired: q.time - q.station.before, run: runOf('feed', q.station), time: q.time - q.station.before - runOf('feed', q.station).length / o.run - SETTLE / o.run })),
    backs: () => row.shots.map((q) => ({ track: q.track, strike: q.time, station: q.station, freed: q.time + (q.hold ?? 0) + q.station.after, speed: q.station.speedOut, run: runOf('back', q.station), time: q.time + (q.hold ?? 0) + q.station.after + runOf('back', q.station).length / o.run + 0.03 })),
  };
}

/** La machine monte la bille : la colonne soufflée d'un grand huit n'a plus lieu d'être. */
function dropColumn(ride) {
  ride.pieces = ride.pieces.slice(1);
  ride.parts = ride.parts.filter((p, i) => i > 0 && !p.upright && !(p.type === 'rod' && p.radius === 0.007));
}

/** La batterie : sa chaîne monte à la crête de son grand huit ; au bas du parcours, la bille gagne le sommier du kit sous le plancher. */
function kitLaneOf(ins, bay, { zl, zb, vat, ensemble }, base) {
  const kit = ins.model;
  const pace = Math.min(1.5, paceOf(kit.shots.map((q) => q.time), base));
  const o = swift(base, pace);
  const f = frameOf(ins);
  const r = kit.options.ballRadius;
  const ride = kit.ride;
  const world = ride.points.map(f.toWorld);
  const Q = world[0];
  const c = world[ride.crest];
  const T = track(r, o);
  liftTo(T, 0, c[1] + 0.05, zl, vat, o);
  T.tube([T.last(), [0, c[1] + 0.05, zb], [Q[0], c[1] + 0.01, zb], [Q[0], c[1], c[2]], c], 1.7 * pace, 0.1);
  dropColumn(ride);
  T.follow(world.slice(ride.crest), ride.times.slice(ride.crest));
  // Le caniveau, du bas du grand huit au sommier.
  const e = world[world.length - 1];
  const chest = f.toWorld([kit.jets.x, 0, kit.jets.z]);
  const y = bay.y - 0.17;
  T.tube([e, [e[0], y, e[2]], [e[0], y, chest[2] + 0.12], [chest[0] - 0.12, y, chest[2] + 0.12], [chest[0] - 0.12, bay.y, chest[2] + 0.12]], 2.2 * pace, 0.09);
  const feed = T.done();
  const B = track(r, o);
  const q = [chest[0] + 0.12, bay.y, chest[2]];
  B.tube([q, [q[0], y - 0.17, q[2]], [q[0], y - 0.19, vat.z1]], 2.2 * pace, 0.09);
  const well = wellsOf(ensemble).find((w) => ensemble.instruments[w.instrument] === ins);
  return {
    instrument: bay.instrument,
    side: 0,
    kit: true,
    pace,
    chain: { x: 0, top: c[1] + 0.05, kind: 'cups' },
    ballRadius: r,
    tube: 0.066,
    feed,
    back: B.done(),
    feeds: () => kit.shots.map((s) => ({ track: s.track, strike: s.time, time: s.time - s.station.before - 0.35 })),
    backs: () => well.shots().map((s) => ({ track: s.track, strike: s.strike, time: s.time })),
  };
}

/**
 * Le moteur : une grande roue derrière le cœur ; de chaque côté, un train d'engrenages monte et descend dans
 * chaque puits ; des volants occupent les creux de la façade. Tout avance d'un cran à chaque temps (voir
 * escapement.js) : la grande roue fait un tour en un nombre entier de mesures. L'angle d'une roue à l'instant t est
 * phase + omega × tower.clock(t). gears : { x, y, z, r, teeth, omega, phase, kind }.
 */
function drivetrain(tower, { meter = [], instruments }) {
  const o = tower.options;
  const bars = meter.filter((m) => m.bar).map((m) => m.time);
  const bar = bars.length > 2 ? (bars[bars.length - 1] - bars[0]) / (bars.length - 1) : 2;
  tower.bar = bar;
  const turn = bar * Math.max(1, Math.round(14 / bar));
  const z = o.wall - 0.42;
  const teethOf = (r) => Math.max(8, Math.round((2 * r) / o.module));
  const gear = (x, y, r, extra = {}) => {
    const teeth = teethOf(r);
    return { x, y, z, teeth, r: (teeth * o.module) / 2, omega: 0, phase: 0, kind: 'gear', ...extra };
  };
  const gears = [];
  const belts = [];
  // `b` engrène avec `a` : même vitesse à la jante, sens contraire, une dent dans un creux.
  const mesh = (a, b) => {
    const th = Math.atan2(b.y - a.y, b.x - a.x);
    const pa = ((th - a.phase) * a.teeth) / (2 * Math.PI);
    b.omega = (-a.omega * a.teeth) / b.teeth;
    b.phase = th + Math.PI - (2 * Math.PI * (0.5 - pa)) / b.teeth;
    gears.push(b);
    return b;
  };
  // La grande roue du cœur tourne avec le cylindre, sans à-coup ; derrière chaque instrument, son propre train
  // (voir geartrain.js), qui ne tourne que quand il joue.
  const inner = Math.min(...tower.columns.filter((c) => c.ring >= 0).map((c) => (c.shaft0 + c.shaft1) / 2));
  const main = gear(0, 0, inner - gear(0, 0, 0.86).r, { omega: (2 * Math.PI) / turn, kind: 'main', train: -1 });
  main.y = Math.max(main.r + 0.5, Math.min(tower.drum.y + 1.1, tower.crest - main.r * 0.62));
  gears.push(main);
  const trains = [];
  tower.columns.filter((c) => c.ring >= 0).forEach((c) => {
    c.bays.forEach((b, i) => {
      const above = c.bays[i + 1];
      const y1 = above ? above.y + 0.15 : b.y + b.height + 0.5;
      const zone = { side: c.side, x0: c.inner - 0.3, x1: Math.max(c.inner + 2.2, Math.min(c.far, Math.max(Math.abs(b.x0), Math.abs(b.x1)))), y0: Math.max(0.6, b.y - 0.1), y1, train: trains.length };
      layTrain(zone, { gear, mesh, gears });
      trains.push({ instrument: b.instrument, ...spin(instruments[b.instrument].onsets) });
    });
    // Volants dans les creux : au-dessus d'un instrument plus large que celui qui le surmonte.
    let edge = c.far;
    c.bays.forEach((b, i) => {
      const out = Math.max(Math.abs(b.x0), Math.abs(b.x1));
      const room = edge - out;
      if (i && room > 1.3) {
        const above = c.bays[i - 1];
        const floor = above.y + above.height + 0.25;
        const r = Math.min(room / 2 - 0.08, 1.5);
        const w = { ...gear(c.side * (edge - r - 0.04), floor + r, r), kind: 'flywheel', z: o.wall + 0.16 };
        w.r = r;
        // (Mené par la roue la plus proche, au bout d'une courroie : même sens, même train.)
        const by = nearestGear(gears, w);
        Object.assign(w, { omega: by.omega, train: by.train });
        gears.push(w);
        belts.push({ a: { ...w, side: 1 }, b: by, r: 0.16, z: o.wall - 0.24 });
        edge = Math.max(out, edge - 2 * r - 0.3);
      }
      edge = Math.min(edge, Math.max(out, i ? 0 : edge));
    });
  });
  // Au sommet, l'échappement bat les temps, seul (voir escapement.js) : une demi-dent par battement.
  const escape = escapementOf(meter, bar);
  const crown = crownOf(tower.crest + 0.5, o.wall + 0.12);
  const omega = Math.PI / crown.options.teeth / escape.beat;
  /** Angle d'une roue à l'instant t. */
  const angle = (g, t) => g.phase + g.omega * (g.train < 0 ? t : trains[g.train].turn(t));
  Object.assign(tower, { gears, belts, trains, angle, turn, escape, crown: { ...crown, omega }, summit: crown.top, clock: (t) => escape.count(t) * escape.beat });
}
const nearestGear = (gears, w) => gears.filter((g) => g.kind === 'gear' && Math.sign(g.x) === Math.sign(w.x)).reduce((a, b) => (Math.hypot(b.x - w.x, b.y - w.y) < Math.hypot(a.x - w.x, a.y - w.y) ? b : a));

/**
 * Le châssis : des montants de contreplaqué derrière les instruments, des goussets sous chacun, un socle continu
 * qui porte la gouttière. Barres { a, b, r, look } et planches { c, size, look, gusset } : la vue les dessine,
 * le contrôle vérifie qu'aucune voie ne les traverse.
 */
function* frameOfTower(tower, inst) {
  const o = tower.options;
  const w = o.wall;
  const bars = [];
  const boards = [];
  const decks = [];
  const bar = (a, b, r = 0.045, look = 'steel') => bars.push({ a, b, r, look });
  const board = (x0, x1, y0, y1, z0, z1, extra = {}) => boards.push({ c: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], size: [Math.abs(x1 - x0), y1 - y0, z1 - z0], ...extra });
  const rib = (x, high) => high > 0.3 && board(x - 0.045, x + 0.045, 0, high, w - 0.17, w + 0.15, { rib: true });
  const head = tower.crest + 0.3;
  const ledger = (x0, x1, y0, y1) => board(x0, x1, y0, y1, w + 0.145, w + 0.205);
  for (const bay of tower.bays) {
    const ins = inst[bay.instrument];
    const kit = ins.kind === 'drums';
    if (!kit) {
      const e = ins.model.row.extent;
      bay.deck = { x0: bay.x0, x1: bay.x1, z0: w, z1: bay.z + Math.max(0.5, Math.min(1, e.frontZ - 0.1)), y: bay.y, kit: false };
      continue;
    }
    const zone = ins.model.ride.zone;
    const g = ins.footprint;
    // Le plancher porte tous les pieds de la voie, même là où elle déborde la travée. (Deux cornets étaient plantés dans le vide.)
    const [left, right] = laneSpan(ins.model);
    const deck = { x0: Math.min(bay.x0, left - 0.07), x1: Math.max(bay.x1, right + 0.07), z0: Math.max(Math.min(zone.z0, g.center[1] - g.halfD), tower.vat.z1 + 0.03), z1: g.center[1] + g.halfD, y: bay.y, instrument: bay.instrument, kit, wells: ins.model.pieces.filter((p) => p.station.well).map((p) => [...p.station.port, 0.12]) };
    bay.deck = deck;
    decks.push(deck);
    for (const x of [deck.x0 + 0.1, deck.x1 - 0.1]) for (const z of [o.rail + 0.35, deck.z1 - 0.1]) board(x - 0.05, x + 0.05, 0, bay.y - 0.1, z - 0.05, z + 0.05);
  }
  const carry = supports(tower);
  for (const c of tower.columns) {
    const s = (q) => c.side * q;
    const posts = c.ring < 0 ? [-(o.core - 0.05), o.core - 0.05] : [s(c.inner - 0.1)]; // abscisses des montants qui bordent la colonne
    if (c.ring >= 0) {
      // Montants : au bord intérieur, puis tous les deux mètres environ, aussi hauts que ce qu'ils portent.
      const highAt = (x) => Math.max(0, ...c.bays.filter((b) => Math.max(Math.abs(b.x0), Math.abs(b.x1)) >= x - 0.05).map((b) => b.y + b.height * 0.92));
      rib(s(c.inner - 0.1), head);
      const n = Math.max(1, Math.round((c.far - c.inner) / 2));
      for (let i = 1; i <= n; i++) {
        const x = c.inner + ((c.far - c.inner - 0.1) * i) / n;
        rib(s(x), Math.max(highAt(x), i === n ? 0 : 1));
        posts.push(s(x));
      }
    }
    for (const b of c.bays) {
      yield;
      const { row } = inst[b.instrument].model;
      const e = row.extent;
      const kind = inst[b.instrument].kind;
      // (Un meuble posé devant sa rangée : la console va jusque sous lui. Arrêtée avant, elle le laissait dans le vide.)
      const [, ahead, low] = BODY[kind] ?? [];
      const deepest = Math.max(b.z + Math.min(0.5, e.frontZ - 0.15), low > 0 || kind === 'tesla' ? b.z + ahead - 0.1 : -Infinity);
      // Consoles sous l'instrument, du châssis vers l'avant, là où ni une voie ni un voisin ne passe.
      const under = carry(b, (x) => [[x, b.y - 0.07, w + 0.1], [x, b.y - 0.07, deepest]], 0.05);
      if (under.length > 1) for (const x of under) board(x - 0.035, x + 0.035, b.y - o.air + 0.02, b.y - (LOW[kind] ?? 0.003), w + 0.1, deepest, { gusset: true });
      if (under.length > 1) {
        // Une console ne tient que par son talon : une lisse court d'un montant à l'autre et les reçoit toutes.
        const sole = b.y - (LOW[kind] ?? 0.003);
        const [left, right] = [Math.min(...under), Math.max(...under)];
        const from = Math.max(...posts.filter((x) => x <= left), -Infinity);
        const to = Math.min(...posts.filter((x) => x >= right), Infinity);
        const [a, z] = [Number.isFinite(from) ? from : Math.min(...posts), Number.isFinite(to) ? to : Math.max(...posts)];
        ledger(Math.min(a, left), Math.max(z, right), b.y - o.air - 0.05, sole - 0.004);
        // Dans l'axe de chaque montant, une console et sa jambe de force : on voit où va le poids.
        for (const x of posts) {
          if (x < b.x0 + 0.06 || x > b.x1 - 0.06) continue;
          if (under.every((q) => Math.abs(q - x) > 0.09)) {
            if (!carry.clear(b, [x, b.y - 0.07, w + 0.1], [x, b.y - 0.07, deepest], 0.05)) continue;
            board(x - 0.035, x + 0.035, b.y - o.air + 0.02, sole, w + 0.1, deepest, { gusset: true });
          }
          brace: for (const share of [0.62, 0.5, 0.4, 0.32, 0.25]) {
            const out = w + 0.15 + (deepest - w - 0.15) * share;
            for (const drop of [1.15, 0.9, 0.7, 0.5]) {
              if (drop > (out - w) * 1.4) continue; // plus raide, elle ne porterait que le mur
              const [foot, top] = [[x, b.y - o.air - drop, w + 0.13], [x, b.y - o.air + 0.06, out]];
              if (foot[1] < 0.6 || !carry.clear(b, foot, top, 0.03)) continue;
              bar(foot, top, 0.036, 'pale');
              break brace;
            }
          }
        }
      }
      if (under.length < 2) {
        // Trop avancé au-dessus de son voisin : deux équerres le tiennent par le dos, plus haut que la goulotte d'en dessous.
        const rear = Math.min(...b.boxes.map((q) => q[0]));
        const sole = b.y - (LOW[kind] ?? 0.004);
        let hung = false;
        for (let y = b.y + 0.15; y < b.y + b.height; y += 0.12) {
          const held = carry(b, () => [[0, y, w + 0.1], [0, y, rear - 0.07]], 0.05);
          if (held.length < 2) continue;
          ledger(Math.min(...posts, held[0]), Math.max(...posts, held[held.length - 1]), y - 0.06, y + 0.06);
          for (const x of [held[0], held[held.length - 1]]) {
            board(x - 0.035, x + 0.035, y - 0.05, y + 0.05, w + 0.1, rear - 0.07);
            board(x - 0.035, x + 0.035, sole - 0.065, y + 0.05, rear - 0.07, rear - 0.01);
            board(x - 0.035, x + 0.035, sole - 0.065, sole, rear - 0.01, deepest);
          }
          hung = true;
          break;
        }
        if (!hung && c.ring < 0) {
          // Étroit et juste devant les chaînes : une traverse entre les deux montants du cœur, et deux semelles dessus.
          const z = Math.max(rear, o.liftZ + 0.4);
          for (const q of [-1, 1]) board(q * (o.core - 0.09) - 0.04, q * (o.core - 0.09) + 0.04, sole - 0.165, sole - 0.065, w + 0.1, z + 0.07);
          board(-o.core + 0.13, o.core - 0.13, sole - 0.165, sole - 0.065, z, z + 0.07);
          for (const x of [b.x0 + 0.15, b.x1 - 0.15]) board(x - 0.035, x + 0.035, sole - 0.065, sole, z, Math.max(deepest, z + 0.2));
        }
      }
    }
  }
  const G = o.gutter;
  const most = Math.max(...[-1, 1].map((side) => tower.lanes.filter((l) => l.side === side).length));
  const z0 = Math.min(o.rail - (most - 1) * G.step, o.front - (o.deepest - 1) * o.plane) - 0.12;
  const z1 = o.rail + 0.17;
  tower.tray = { x: tower.half + 0.12, z0, z1, y: G.y - 0.13 };
  board(-tower.half - 0.12, tower.half + 0.12, G.y - 0.17, G.y - 0.12, z0, z1);
  board(-tower.half - 0.12, tower.half + 0.12, 0.02, G.y - 0.02, z1, z1 + 0.06, { front: true });
  for (const c of tower.columns.filter((q) => q.ring >= 0)) for (const x of [c.inner, c.far]) {
    board(c.side * x - 0.05, c.side * x + 0.05, 0, o.base - 0.18, z1 + 0.07, z1 + 0.19);
  }
  for (const side of [-1, 1]) {
    const list = tower.columns.filter((c) => c.side === side && c.ring >= 0);
    if (list.length) board(side * (o.core + 0.12), side * list[list.length - 1].far, o.base - 0.18, o.base - 0.08, z1 + 0.07, z1 + 0.19);
  }
  // Le cœur : deux montants jusqu'à la crête, un linteau, et les flasques du cylindre.
  for (const s of [-1, 1]) {
    rib(s * (o.core - 0.05), head);
    const d = tower.drum;
    board(s * (d.half + 0.1) - 0.04, s * (d.half + 0.1) + 0.04, d.y - 0.16, d.y + 0.16, w + 0.1, d.z + 0.2, { arm: true });
    bar([s * (d.half + 0.1), d.y, w], [s * (o.core - 0.05), d.y, w], 0.05);
    // Une jambe de force du bras au montant : de loin, c'est elle qui dit que le cylindre est porté.
    for (const drop of [1.5, 1.2, 0.95, 0.7]) {
      const [foot, head] = [[s * (o.core - 0.05), d.y - 0.12 - drop, w + 0.13], [s * (d.half + 0.1), d.y - 0.12, d.z + 0.02]];
      if (!carry.clear(null, foot, head, 0.045)) continue;
      bar(foot, head, 0.045, 'pale');
      break;
    }
  }
  // Peigne de lecture du cylindre, tenu par ses deux flasques.
  const d = tower.drum;
  const comb = combAt(d);
  for (const s of [-1, 1]) bar([s * (d.half + 0.1), d.y, d.z], [s * (d.half + 0.1), comb[0], comb[1]], 0.02);
  bar([-d.half - 0.1, ...comb], [d.half + 0.1, ...comb], 0.018);
  const span = Math.max(o.core, ...tower.columns.filter((c) => c.ring === 0).map((c) => Math.abs(c.shaft1)));
  board(-span - 0.1, span + 0.1, head, head + 0.2, w - 0.2, w + 0.18, { lintel: true });
  for (const c of tower.columns) if (c.ring > 0) board(c.side * (c.shaft0 - o.gap), c.side * (c.shaft1 + 0.1), head, head + 0.2, w - 0.2, w + 0.18, { lintel: true });
  // Chaque volant a son montant.
  for (const g of tower.gears) if (g.kind === 'flywheel') rib(g.x, g.y + 0.2);
  // Puits : deux montants par plan, derrière la voie ; chaque lacet s'y accroche.
  for (const l of tower.lanes) {
    if (l.kit || tower.columns[l.column].ring < 0) continue;
    for (const [path, up] of [[l.feed, true], [l.back, false]]) {
      const legs = path.pieces.filter((p) => p.leg || p.bounce);
      if (!legs.length) continue;
      const xs = legs.flatMap((p) => p.points.map((q) => q[0]));
      const [a, b] = [Math.min(...xs), Math.max(...xs)];
      const z = l.plane - 0.13;
      const mates = tower.lanes.filter((q) => q.column === l.column && !q.kit);
      const high = up ? tower.crest + 0.16 : Math.max(...mates.map((q) => q.back.points[0][1])) + 0.25;
      const foot = up ? Math.min(...legs.flatMap((p) => p.points.map((q) => q[1]))) - 0.12 : G.y + 0.3 + 0.16 * mates.indexOf(l);
      for (const x of [a + (b - a) * 0.2, a + (b - a) * 0.8]) {
        bar([x, foot, z], [x, high, z], 0.011, 'mast');
        bar([x, high, z], [x, high, w], 0.014, 'mast');
        if (up) bar([x, high, w], [x, head + 0.02, w], 0.014, 'mast');
        for (const p of legs) {
          if (p.bounce) continue;
          // (Le pas du lacet qui passe à cette abscisse : un toboggan n'est pas droit.)
          const k = Math.max(1, p.points.findIndex((w, i) => i && (w[0] - x) * (p.points[i - 1][0] - x) <= 0));
          const [q, r] = [p.points[k - 1], p.points[k]];
          const steep = Math.abs((r[1] - q[1]) / (r[0] - q[0]));
          const y = q[1] + ((r[1] - q[1]) * (x - q[0])) / (r[0] - q[0]) - (steep > 0.3 ? l.tube + 0.012 : l.ballRadius + 0.02) * Math.hypot(1, steep);
          bar([x, y, z], [x, y, l.plane + 0.035], 0.0065, 'brace');
        }
      }
      for (const p of legs) {
        if (!p.bounce) continue;
        const [q, r] = [p.points[0], p.points[p.points.length - 1]];
        bar([q[0], q[1] - 0.1, z], [r[0], r[1] - 0.1, z], 0.009, 'brace');
      }
    }
  }
  for (const l of tower.lanes) {
    for (const [i, g] of (l.slings ?? []).entries()) {
      const n = [-g.u[1] * Math.sign(g.u[0]), Math.abs(g.u[0])]; // en travers du jet, vers le haut
      const reach = l.ballRadius + g.r;
      g.axles = [1, -1].map((q) => [g.at[0] + q * n[0] * reach, g.at[1] + q * n[1] * reach, g.at[2]]);
      const [zp, high] = [g.at[2] - 0.08, i === 0 && g.at[1] > G.y + 1];
      // Au sommet, leur flasque pend au linteau ; au socle, elle est posée sur le plateau.
      if (high) {
        bar([g.at[0], g.at[1], zp], [g.at[0], g.at[1], w + 0.1], 0.011, 'mast');
        bar([g.at[0], g.at[1], w + 0.1], [g.at[0], head + 0.02, w + 0.1], 0.014, 'mast');
      } else bar([g.at[0], g.at[1], zp], [g.at[0], G.y - 0.12, zp], 0.009, 'mast');
    }
    if (l.kit || !l.slings?.length || tower.columns[l.column].ring < 0) continue;
    const cup = l.feed.pieces.find((p) => p.horn);
    const e = cup?.points.at(-1);
    if (e) {
      const [x, y] = [e[0] - l.side * 0.1, e[1] - l.tube - 0.016];
      bar([x, y, e[2]], [x, y, w + 0.1], 0.011, 'mast');
      bar([x, y, w + 0.1], [x, head + 0.02, w + 0.1], 0.014, 'mast');
    }
  }
  // Les montants des descentes de retour reviennent à deux poteaux, et ceux-ci au châssis.
  for (const c of tower.columns.filter((q) => q.ring >= 0)) {
    const high = Math.max(...tower.lanes.filter((l) => tower.columns[l.column] === c).map((l) => l.back.points[0][1])) + 0.25;
    for (const x of [c.outIn, c.out]) rib(c.side * x, high + 0.1);
    board(c.side * c.outIn, c.side * c.out, high - 0.06, high + 0.06, w - 0.05, w + 0.06);
  }
  return { bars, boards, decks };
}

/**
 * Où passer une pièce qui va du châssis à un instrument : aux deux abscisses les plus écartées, sous lui, où elle ne
 * croise ni voie ni autre instrument (ni ses voisins de pile, ni leurs goulottes).
 */
function supports(tower) {
  const o = tower.options;
  // Points des voies [x, y, z, rayon], rangés par cases de façade (x, y) : seules les voisines comptent.
  const cell = 0.25;
  const cells = new Map();
  const widest = Math.max(0, ...tower.lanes.map((l) => l.tube));
  for (const l of tower.lanes)
    for (const path of [l.feed, l.back])
      for (let s = 0; s <= path.length; s += 0.05) {
        const p = path.pointAt(s);
        const key = Math.floor(p[0] / cell) * 4096 + Math.floor(p[1] / cell);
        (cells.get(key) ?? cells.set(key, []).get(key)).push([...p, l.tube]);
      }
  /** Un point de voie, à moins de `reach` + son rayon de (x, y), répond-il à `hits` ? */
  const road = (x, y, reach, hits) => {
    const R = reach + widest;
    for (let i = Math.floor((x - R) / cell); i <= Math.floor((x + R) / cell); i++)
      for (let k = Math.floor((y - R) / cell); k <= Math.floor((y + R) / cell); k++) for (const p of cells.get(i * 4096 + k) ?? []) if (hits(p)) return true;
    return false;
  };
  const carry = (bay, line, radius) => {
    const free = (x) => {
      const [a, b] = line(x);
      const z0 = Math.min(a[2], b[2]);
      const z1 = Math.max(a[2], b[2]);
      const y = a[1];
      for (const q of tower.bays) if (q !== bay && q.boxes && q.x0 < x + 0.05 && q.x1 > x - 0.05 && q.boxes.some(([p, n, h]) => y > q.y - o.air + 0.03 && y < h + radius && z1 > p && z0 < n)) return false;
      return !road(x, y, radius + 0.03, (p) => Math.abs(p[0] - x) <= radius + p[3] + 0.02 && Math.abs(p[1] - y) <= radius + p[3] + 0.03 && p[2] >= z0 - p[3] && p[2] <= z1 + p[3]);
    };
    const ok = [];
    const n = Math.max(2, Math.round((bay.x1 - bay.x0 - 0.24) / 0.09));
    for (let i = 0; i <= n; i++) {
      const x = bay.x0 + 0.12 + ((bay.x1 - bay.x0 - 0.24) * i) / n;
      if (free(x)) ok.push(x);
    }
    return ok.length > 4 ? [ok[0], ok[ok.length >> 1], ok[ok.length - 1]] : ok.length > 1 ? [ok[0], ok[ok.length - 1]] : ok;
  };
  /** Une pièce droite de a à b, de rayon donné : libre de toute voie et de tout autre instrument ? */
  carry.clear = (bay, a, b, radius) => {
    const n = Math.max(2, Math.ceil(Math.hypot(...a.map((v, k) => b[k] - v)) / 0.04));
    for (let i = 0; i <= n; i++) {
      const [x, y, z] = a.map((v, k) => v + ((b[k] - v) * i) / n);
      for (const q of tower.bays) if (q !== bay && q.boxes && q.x0 < x + 0.05 && q.x1 > x - 0.05 && q.boxes.some(([p, m, h]) => y > q.y - o.air - radius && y < h + radius + 0.02 && z > p - radius && z < m + radius)) return false;
      if (road(x, y, radius + 0.03, (p) => (p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2 < (radius + p[3] + 0.03) ** 2)) return false;
    }
    return true;
  };
  return carry;
}

/** Axe [y, z] de la barre du peigne : juste au-dessus de la ligne de lecture ; ses doigts descendent jusqu'à elle. */
export const combAt = (d) => [d.y + (d.r + 0.15) * Math.cos(d.read - 0.3), d.z + (d.r + 0.15) * Math.sin(d.read - 0.3)];

export const NOTE = 0.026; // (m) relief d'une note sur le cylindre

/** Demi-largeur libre pour les billes que frappe le cylindre : elles tombent entre les tuyaux de la batterie (voir mint.js). */
function clearWidth({ lanes, zl, drum }) {
  const z = zl + MINT.front;
  let free = drum.half;
  for (const l of lanes)
    for (const path of [l.feed, l.back])
      for (let s = 0; s < path.length; s += 0.02) {
        const p = path.pointAt(s);
        if (p[1] < drum.y - drum.r && p[1] > 0.7 && Math.abs(p[2] - z) < l.tube + MINT.most + 0.01) free = Math.min(free, Math.abs(p[0]) - l.tube - MINT.most - 0.02);
      }
  return Math.max(1, free);
}

/** Rangées de la percussion, à gauche des hauteurs. */
const DRUM_ROWS = [[35, 36], [37, 38, 39, 40], [41, 43, 45, 47, 48, 50], [42, 44, 46]];
const drumRow = (midi) => {
  const k = DRUM_ROWS.findIndex((r) => r.includes(midi));
  return k < 0 ? DRUM_ROWS.length : k; // cymbales et accessoires
};

/**
 * La partition sur le cylindre. En travers, la hauteur (du grave à l'aigu ; la percussion à part, à gauche) ;
 * autour, le temps : chaque note est une barre aussi longue qu'elle dure, qui descend vers la ligne de lecture et
 * y passe quand on l'entend. Deux notes au même endroit se partagent la largeur.
 * @returns { pins: [{ time, len, x, w, track, on, off }] triés, comb: [{ x, w, notes: [[on, off]] }], lines: [x] }
 */
export function scoreOf(drum, parts) {
  const { r } = drum;
  const half = drum.play ?? drum.half;
  const speed = (2 * Math.PI * r) / drum.turn; // (m/s) à la surface
  const all = parts.flatMap(({ kind, notes }) => (notes ?? []).map((n) => ({ kit: kind === 'drums', midi: n.midi, time: n.time, end: n.time + (kind === 'drums' ? 0.09 : Math.max(0.09, n.duration)), track: n.track })));
  const tuned = all.filter((n) => !n.kit).map((n) => n.midi);
  const rows = [...new Set(all.filter((n) => n.kit).map((n) => drumRow(n.midi)))].sort((a, b) => a - b);
  const lo = tuned.length ? Math.min(...tuned) : 0;
  const count = tuned.length ? Math.max(...tuned) - lo + 1 : 0;
  const gap = rows.length && count ? 1.5 : 0; // (en colonnes)
  const step = Math.min(0.12, (2 * half - 0.16) / (count + rows.length + gap));
  const x0 = -(step * (count + rows.length + gap)) / 2;
  const columnOf = (n) => (n.kit ? rows.indexOf(drumRow(n.midi)) : rows.length + gap + n.midi - lo);
  const columns = new Map();
  for (const n of all) {
    const c = columnOf(n);
    if (!columns.has(c)) columns.set(c, []);
    columns.get(c).push(n);
  }
  const pins = [];
  const comb = [];
  const chunk = 0.06 * (r / speed); // (s) au-delà, une barre se plie : elle est faite de tronçons
  for (const [c, list] of columns) {
    const x = x0 + step * (c + 0.5);
    list.sort((a, b) => a.time - b.time || a.track - b.track);
    // La même voix qui répète sa note l'interrompt.
    const last = new Map();
    for (const n of list) {
      const q = last.get(n.track);
      if (q) q.end = Math.min(q.end, n.time);
      last.set(n.track, n);
    }
    // Notes simultanées : des groupes, partagés en couloirs.
    let group = [];
    let until = -Infinity;
    const close = () => {
      const ends = [];
      for (const n of group) {
        let k = ends.findIndex((e) => e <= n.time + 1e-6);
        if (k < 0) k = ends.length;
        ends[k] = n.end;
        n.slot = k;
      }
      const w = (step * 0.82) / ends.length;
      for (const n of group) {
        const len = Math.min(n.end - n.time, drum.turn * 0.5) - 0.018 / speed; // un jour entre deux notes liées
        if (len <= 0.005) continue;
        const m = Math.ceil(len / chunk);
        for (let i = 0; i < m; i++) pins.push({ time: n.time + (len * i) / m, len: len / m, x: x + w * (n.slot - (ends.length - 1) / 2), w: w * (ends.length > 1 ? 0.88 : 1), track: n.track, on: n.time, off: n.time + len });
      }
    };
    for (const n of list) {
      if (n.time >= until - 1e-6) {
        close();
        group = [];
        until = -Infinity;
      }
      group.push(n);
      until = Math.max(until, n.end);
    }
    close();
    comb.push({ x, w: step * 0.3, notes: pins.filter((q) => q.time === q.on && Math.abs(q.x - x) < step / 2).map((q) => [q.on, q.off]).sort((a, b) => a[0] - b[0]) });
  }
  // Un filet à chaque do, un autre entre la percussion et les hauteurs.
  const lines = [];
  for (let k = 0; k < count; k++) if ((lo + k) % 12 === 0) lines.push(x0 + step * (rows.length + gap + k));
  if (gap) lines.push(x0 + step * (rows.length + gap / 2));
  // Une par attaque, au milieu de sa colonne (voir mint.js).
  const attacks = [...columns].flatMap(([c, list]) => list.map((n) => ({ time: n.time, x: x0 + step * (c + 0.5), track: n.track })));
  return { pins: pins.sort((a, b) => a.time - b.time), comb, lines, attacks, step };
}

/** Faux si la barre [a, b] passe à moins de `d` de l'axe du tracé. */
export function clearOfPath(path, a, b, d) {
  const u = b.map((v, k) => v - a[k]);
  const L = u[0] ** 2 + u[1] ** 2 + u[2] ** 2;
  for (let s = 0; s <= path.length; s += 0.04) {
    const p = path.pointAt(s);
    const f = Math.min(1, Math.max(0, p.reduce((m, v, k) => m + (v - a[k]) * u[k], 0) / L));
    if (Math.hypot(...p.map((v, k) => v - a[k] - f * u[k])) < d) return false;
  }
  return true;
}

/** Un tracé qu'on prolonge morceau par morceau, avec la durée de chaque pas. */
function track(b, o) {
  const points = [];
  const times = [];
  const pieces = [];
  const pads = [];
  const hoops = [];
  const slings = [];
  const held = new Set(); // pas dont la durée est imposée : godets, vols, grand huit
  const T = {
    b,
    count: () => points.length,
    hold: (from) => { for (let i = from; i < points.length; i++) held.add(i); },
    pieces,
    pads,
    hoops,
    slings,
    last: () => points[points.length - 1],
    add(look, pts, speed, extra = {}) {
      const from = Math.max(0, points.length - 1);
      if (look === 'rails') pts = finely(pts);
      pts.forEach((p, i) => {
        const d = points.length ? Math.hypot(...p.map((v, k) => v - T.last()[k])) : 0;
        if (points.length && d < 1e-6) return;
        times.push(points.length ? d / (typeof speed === 'function' ? speed(p, i / Math.max(1, pts.length - 1)) : speed) : 0);
        if (look === 'lift') held.add(points.length);
        points.push(p);
      });
      pieces.push({ look, points: points.slice(from), ...extra });
    },
    /** Un tube : la bille prend de la vitesse en tombant, puis le verre la ramène à son allure. */
    tube(corners, speed, radius) {
      const pts = finely(fillet(corners, radius, 0.03));
      let v2 = speed * speed;
      let last = null;
      T.add('glass', pts, (p) => {
        if (last) {
          const ds = Math.hypot(...p.map((v, k) => v - last[k]));
          v2 = Math.max(speed * speed, v2 + 2 * GRAVITY * 0.6 * (last[1] - p[1]) - ((v2 - speed * speed) * ds) / 0.8);
        }
        last = p;
        return Math.sqrt(v2);
      });
    },
    /** Réception d'un vol : elle entre dans l'entonnoir à sa vitesse, et le feutre du tube la ramène à son allure. */
    land(corners, speed, radius, horn) {
      const n = points.length - 1;
      const v0 = Math.hypot(...points[n].map((v, k) => v - points[n - 1][k])) / times[n];
      const pts = finely(fillet([T.last(), ...corners], radius, 0.02));
      const L = Math.min(0.75, polyline(pts).length);
      let [s, last] = [0, pts[0]];
      T.add('glass', pts, (p) => {
        s += Math.hypot(...p.map((v, k) => v - last[k]));
        last = p;
        return Math.sqrt(speed ** 2 + Math.max(0, v0 ** 2 - speed ** 2) * Math.max(0, 1 - s / L));
      }, { horn });
      for (let i = n + 1; i < points.length; i++) held.add(i);
    },
    /** Vol libre, de vitesse (vx, vy, vz), pendant `time`. */
    fly(vx, vy, time, vz = 0) {
      const P = T.last();
      const n = Math.max(4, Math.ceil(time / 0.02));
      const from = points.length - 1;
      for (let i = 1; i <= n; i++) {
        const t = (time * i) / n;
        held.add(points.length);
        points.push([P[0] + vx * t, P[1] + vy * t - (GRAVITY * t * t) / 2, P[2] + vz * t]);
        times.push(time / n);
      }
      pieces.push({ look: 'air', points: points.slice(from) });
    },
    follow(pts, dts) {
      pts.forEach((p, i) => {
        if (!i) return;
        held.add(points.length);
        points.push(p);
        times.push(dts[i]);
      });
    },
    /** `from`, `to` : vitesse de la bille qui y entre, et qui en sort. */
    done({ from = null, to = null } = {}) {
      soften(points, times, held, from, to);
      return Object.assign(timedPath(points, times, 1), { pieces, pads, hoops, slowest: slowest(points, times) });
    },
  };
  return T;
}

/**
 * Un lanceur : la bille roule jusqu'à deux volants qui tournent sans arrêt en sens contraire, une bille d'écart entre
 * eux ; ils la pincent et la jettent à la vitesse de leur jante, au bout de sa rampe. (Machine à balles.)
 * @param corner coin de la rampe, sous les volants ; v : vitesse voulue
 */
function slingTo(T, corner, v, speed, o) {
  const V = Math.hypot(...v);
  const u = v.map((q) => q / V);
  const { r, run } = o.sling;
  const ramp = fillet([T.last(), corner, corner.map((q, k) => q + u[k] * run)], 0.09, 0.012);
  // Entre les volants, elle prend sa vitesse en quelques centimètres.
  let left = polyline(ramp).length;
  let last = ramp[0];
  const from = T.count();
  T.add('rails', ramp, (p) => {
    left -= Math.hypot(...p.map((q, k) => q - last[k]));
    last = p;
    const f = Math.max(0, Math.min(1, 1 - (left - 0.05) / 0.07));
    return speed + (V - speed) * f;
  }, { slack: 0.004 }); // (les volants la soulèvent des rails)
  T.hold(from);
  T.slings.push({ at: corner.map((q, k) => q + u[k] * (run - 0.085)), u, v: V, r });
}

/** Le grand saut, de flèche `high` au-dessus du point le plus haut, jusqu'au point target(vitesse d'arrivée). */
function leapTo(T, corner, target, high, speed, o, others) {
  // Machine retouchée à la main : la flèche libre la plus proche de celle demandée, au large des mâts et des autres sauts.
  if (others.masts) {
    const steps = [...Array.from({ length: 40 }, (_, i) => high - 0.1 * i), ...Array.from({ length: 30 }, (_, i) => high + 0.1 * (i + 1))];
    const ok = steps.filter((h) => h > 0.15).sort((a, b) => Math.abs(a - high) - Math.abs(b - high)).find((h) => clearLeap(h));
    if (ok !== undefined) high = ok;
  }
  // Plus bas, s'il le faut, pour rester sous les paraboles déjà tracées.
  for (; ; high -= 0.1) {
    const { v, time, arc } = flight(high);
    const beside = (list) => list.some((q) => arc.some((p) => Math.abs(p[0] - q[0]) < 0.17 && Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 0.17));
    const near = beside(others);
    const barred = beside(others.rails ?? []); // les rails d'une voisine qui roule ne se traversent pas
    // … et pour que deux billes qui se suivent d'un godet ne se touchent pas au sommet, où elles vont le moins vite.
    const slow = Math.hypot(v[0], v[2]) * (o.pitch / o.lift) < 2.14 * T.b;
    if ((near && high > 0.4) || ((slow || barred) && high > 0.15)) continue;
    if (slow || barred) {
      // Pas de saut possible : elle y roule.
      const Q = target([Math.sign(corner[0]), -1, 0]);
      T.add('rails', fillet([T.last(), corner, [Q[0], corner[1], Q[2]]], 0.06, 0.02), speed);
      (others.rails ??= []).push(...segment(corner, [Q[0], corner[1], Q[2]], 0.06));
      return;
    }
    others.push(...arc);
    slingTo(T, corner, v, speed, o);
    T.fly(v[0], v[1], time, v[2]);
    return;
  }
  function flight(h) {
    const { v, time } = leapOf(corner, target, h, o);
    const P = corner.map((q, k) => q + (v[k] / Math.hypot(...v)) * o.sling.run);
    const arc = Array.from({ length: 81 }, (_, i) => {
      const t = (time * i) / 80;
      return [P[0] + v[0] * t, P[1] + v[1] * t - (GRAVITY * t * t) / 2, P[2] + v[2] * t];
    });
    return { v, time, arc };
  }
  function clearLeap(h) {
    const { v, arc } = flight(h);
    if (Math.hypot(v[0], v[2]) * (o.pitch / o.lift) < 2.14 * T.b) return false;
    const land = Math.abs(arc[80][0]) - 0.8;
    if (arc.some((p) => Math.abs(p[0]) > o.core + 0.3 && Math.abs(p[0]) < land && p[1] < others.masts + T.b + 0.04)) return false;
    return ![others, others.rails ?? []].some((list) => list.some((q) => arc.some((p) => Math.abs(p[0] - q[0]) < 0.17 && Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 0.17)));
  }
}
function leapOf(corner, target, high, o) {
  let v = [Math.sign(corner[0]) * 2, 4, 0];
  let time = 1;
  let land = [v[0], -4, 0];
  for (let i = 0; i < 12; i++) {
    const V = Math.hypot(...v);
    const P = corner.map((q, k) => q + (v[k] / V) * o.sling.run);
    const Q = target(land);
    const top = Math.max(P[1], Q[1]) + high;
    const [up, down] = [Math.sqrt(2 * GRAVITY * (top - P[1])), Math.sqrt(2 * GRAVITY * (top - Q[1]))];
    time = (up + down) / GRAVITY;
    v = [(Q[0] - P[0]) / time, up, (Q[2] - P[2]) / time];
    land = [v[0], -down, v[2]];
  }
  return { v, time };
}

/** Le long du socle : jetée en l'air, elle rebondit d'enclume en enclume, chaque fois un peu moins haut, jusqu'à `end`. */
function hopTo(T, side, end, o) {
  const [x, y, z] = T.last();
  const { high, last } = o.hops;
  // (Chaque enclume rend la même part de la hauteur ; le dernier rebond passe encore le bord de l'entonnoir.)
  const keepOf = (m) => Math.max(o.hops.keep, (last / high) ** (1 / Math.max(1, m - 1)));
  const span = Math.abs(x) - Math.abs(end) - 0.3;
  if (span < 0.7) return;
  const lift = (h) => Math.sqrt(2 * GRAVITY * h);
  let n = 1;
  const total = (m) => Array.from({ length: m }, (_, k) => (2 * lift(high * keepOf(m) ** k)) / GRAVITY).reduce((a, b) => a + b, 0);
  while (span / total(n) > 2.7 && n < 9) n++;
  // (Une voie vive saute plus loin : au sommet d'un rebond, deux billes qui se suivent ne se touchent pas.)
  const least = (2.16 * T.b * o.lift) / o.pitch;
  while (n > 1 && span / total(n) < least) n--;
  const vx = (-side * span) / total(n);
  const keep = keepOf(n);
  slingTo(T, [x - side * 0.1, y, z], [vx, lift(high), 0], o.low, o);
  // Du lanceur à la première enclume, puis de l'une à l'autre.
  const P = T.last();
  let vy = lift(high);
  for (let k = 0; k < n; k++) {
    const drop = k ? 0 : P[1] - y;
    // (Le dernier vol finit dans un entonnoir, un peu plus haut.)
    const rise = k === n - 1 ? 0.12 : 0;
    const time = (vy + Math.sqrt(vy * vy + 2 * GRAVITY * (drop - rise))) / GRAVITY;
    T.fly(vx, vy, time);
    if (k === n - 1) {
      const down = Math.sqrt(vy * vy + 2 * GRAVITY * (drop - rise));
      const c = T.last()[0] + (vx * rise) / down;
      T.land([[c, y, z], [c - side * 0.3, y, z]], o.low, 0.07, 0.012);
      break;
    }
    T.pads.push([T.last()[0], y - T.b, z, o.gutter.y - 0.12]);
    vy = lift(high * keep ** (k + 1));
  }
}

/** Les mêmes points, et d'autres entre eux : jamais plus de 5 cm de l'un au suivant. */
const finely = (points) =>
  points.flatMap((p, i) => {
    const q = points[i - 1];
    const n = q ? Math.max(1, Math.ceil(Math.hypot(...p.map((v, k) => v - q[k])) / 0.05)) : 1;
    return Array.from({ length: n }, (_, j) => (j === n - 1 ? p : q.map((v, k) => v + ((p[k] - v) * (j + 1)) / n)));
  });

/** D'un tronçon à l'autre, la bille change d'allure sur une vingtaine de centimètres, jamais d'un coup. */
function soften(points, times, held, from, to, reach = 0.22) {
  const n = points.length;
  const d = points.map((p, i) => (i ? Math.hypot(...p.map((v, k) => v - points[i - 1][k])) : 0));
  const v = d.map((l, i) => (i ? l / Math.max(1e-9, times[i]) : 0));
  const at = [0];
  for (let i = 1; i < n; i++) at.push(at[i - 1] + d[i]);
  const mid = (i) => at[i] - d[i] / 2;
  const L = at[n - 1];
  for (let i = 1; i < n; i++) {
    if (held.has(i)) continue;
    const s = mid(i);
    let [sum, all] = [0, 0];
    const weigh = (dist, speed, long) => {
      const w = Math.max(0, 1 - dist / reach) * long;
      sum += speed * w;
      all += w;
    };
    for (let j = i; j > 0 && s - mid(j) < reach; j--) weigh(s - mid(j), v[j], d[j]);
    for (let j = i + 1; j < n && mid(j) - s < reach; j++) weigh(mid(j) - s, v[j], d[j]);
    // (Au-delà des bouts, l'allure de ce qui précède ou de ce qui suit.)
    for (let e = 0.01; e < reach; e += 0.02) {
      if (from) weigh(s + e, from, 0.02);
      if (to) weigh(L - s + e, to, 0.02);
    }
    if (all) times[i] = d[i] / (sum / all);
  }
}

const slowest = (points, times) => {
  let v = Infinity;
  for (let i = 1; i < points.length; i++) v = Math.min(v, Math.hypot(...points[i].map((c, k) => c - points[i - 1][k])) / Math.max(1e-9, times[i]));
  return v;
};

/**
 * Descente d'un puits, dans un plan : des lacets d'un bord à l'autre, entre lesquels la bille tourne dans une
 * épingle de verre. Certains lacets sont des plots où elle ricoche ; quelques épingles s'allongent en chutes.
 * @param x0 bord d'entrée, x1 l'autre bord ; `legs` 1 : elle sort par x1, 0 : par x0
 * @param run obstacle choisi à la main : 'lacets', 'ricochets', 'chutes' ou 'toboggan' (sinon, un peu de tout)
 * @param via points de passage [x, y] posés à la main : la voie va de l'un à l'autre ; `limit` : bord à ne pas franchir
 */
function descend(T, { x0, x1, y1, z, legs, seed, run = null, via = null, limit = x1 }, o) {
  if (via?.length) return wander(T, { x0, y1, z, via, limit }, o);
  const dir = Math.sign(x1 - x0);
  const r = o.pin;
  const L = Math.abs(x1 - x0) - 2 * r;
  const fall = L * o.slope;
  const top = T.last()[1];
  const total = top - y1;
  // Le jeu qui reste s'ajoute aux épingles : de vraies chutes entre deux lacets.
  let n = Math.min(Math.floor((total + 2 * r) / (fall + 2 * r)), Math.round(total / o.storey));
  if (n % 2 !== legs) n += n + 1 <= Math.floor((total + 2 * r) / (fall + 2 * r)) ? 1 : -1;
  n = Math.max(legs ? 1 : 2, n);
  if (run === 'chutes' || run === 'toboggan') while (n > 2 + legs && total / n < (run === 'chutes' ? 2.2 : 1.5)) n -= 2;
  // (Toboggans : le jeu passe dans la pente, tant qu'elle s'arrondit bien à ses deux bouts ; ailleurs, et ce qui en reste, dans les épingles.)
  const slide = run === 'toboggan' ? Math.max(fall, Math.min((total - (n - 1) * 2 * r) / n, 1.1 * L)) : fall;
  const slack = Math.max(0, total - n * slide - (n - 1) * 2 * r);
  const pins = Array.from({ length: n - 1 }, () => 0);
  const deep = pins.map((_, i) => i).filter((i) => (i + seed) % 3 === 1);
  (deep.length ? deep : pins.map((_, i) => i)).forEach((i, _, all) => (pins[i] = slack / all.length));
  // Tout le jeu en une ou deux grandes chutes libres, d'une buse à un entonnoir.
  const falls = Math.max(1, Math.ceil(slack / o.plunge));
  if (run && run !== 'chutes') pins.fill(slack / Math.max(1, pins.length));
  else if (pins.length >= falls && slack / falls > 0.62) {
    pins.fill(0);
    for (let i = 0; i < falls; i++) pins[(Math.floor(((i + 0.5) * pins.length) / falls) + (seed % 2 && pins.length > falls + 1 ? 1 : 0)) % pins.length] += slack / falls;
  }
  const a = x0 + dir * r;
  const b = x1 - dir * r;
  let y = top;
  // (Une descente sans épingle rattrape tout son jeu en pente.)
  const rest = n === 1 ? total : slide;
  const rolling = (h) => Math.sqrt(o.roll ** 2 + 2 * GRAVITY * o.grip * Math.max(0, h));
  T.add('rails', [T.last(), [a, y, z]], o.roll);
  for (let k = 0; k < n; k++) {
    const [p, q] = k % 2 ? [b, a] : [a, b];
    const s = Math.sign(q - p);
    const y0 = y;
    if (run ? run === 'ricochets' && k > 0 && (k < n - 1 || n === 2) : n > 1 && k > 0 && k < n - 1 && (k + seed) % 3 === 0) bounceLeg(T, p, q, y0, y0 - rest, z, o);
    else {
      // Trop raide pour une pente droite : un toboggan, à plat aux deux bouts.
      const steep = rest > 0.35 * Math.abs(q - p);
      const m = Math.ceil(Math.abs(q - p) / (steep ? 0.02 : 0.06));
      const ease = (u) => (steep ? u * u * (3 - 2 * u) : u);
      T.add(steep ? 'glass' : 'rails', Array.from({ length: m + 1 }, (_, i) => [p + ((q - p) * i) / m, y0 - rest * ease(i / m), z]), (w) => rolling(y0 - w[1]), { leg: true });
    }
    y = y0 - rest;
    if (k === n - 1) break;
    const deepPin = pins[k];
    const arc = (c, from, to) => Array.from({ length: 9 }, (_, i) => {
      const t = from + ((to - from) * i) / 8;
      return [q + s * r * Math.sin(t), c + r * Math.cos(t), z];
    });
    if (deepPin > 0.62) {
      const [xq, high, low] = [q + s * r, y - r - 0.05, y - r - deepPin + 0.24];
      T.add('glass', [...arc(y - r, 0, Math.PI / 2), [xq, high, z]], rolling(rest), { pin: true });
      const v = rolling(rest);
      T.hold(T.count() - 1);
      T.fly(0, -v, (Math.sqrt(v * v + 2 * GRAVITY * (high - low)) - v) / GRAVITY);
      T.land(arc(y - r - deepPin, Math.PI / 2, Math.PI), o.roll, 0, 0.04);
      T.pieces.at(-1).pin = true;
      y -= 2 * r + deepPin;
      continue;
    }
    const pts = [...arc(y - r, 0, Math.PI / 2), ...segment([q + s * r, y - r, z], [q + s * r, y - r - deepPin, z], 0.08), ...arc(y - r - deepPin, Math.PI / 2, Math.PI)];
    const y2 = y;
    const v0 = rolling(rest);
    const h = 2 * r + deepPin;
    T.add('glass', pts, (w) => {
      const d = (y2 - w[1]) / h;
      return (v0 + (o.roll - v0) * d) + Math.min(1.6, deepPin * 1.4) * Math.sin(Math.PI * Math.min(1, Math.max(0, d)));
    }, { pin: true });
    y = y2 - h;
  }
  // Sortie : droit devant, jusqu'au bord du puits.
  T.add('rails', [T.last(), [legs ? x1 : x0, T.last()[1], z]], o.roll);
}

/**
 * Descente par des points de passage : un tube qui traverse à plat, puis tombe d'aplomb sur chaque point. Ses coudes sont
 * tous d'équerre et arrondis : il ne revient jamais sur ses pas, et ne remonte pas.
 */
function wander(T, { x0, y1, z, via, limit }, o) {
  const dir = Math.sign(limit - x0);
  const bend = 0.16;
  const room = 2.4 * bend; // de quoi loger deux coudes l'un après l'autre
  const top = T.last()[1];
  const a = x0 + dir * o.pin;
  // Elle tombe sur deux rails, comme partout ailleurs, avant d'entrer dans son tube.
  T.add('rails', [T.last(), [a, top, z]], o.roll);
  const out = (x) => Math.min(Math.abs(limit - x0) - o.pin, Math.max(o.pin + room, (x - x0) * dir)) * dir + x0; // au large de l'entrée
  const stops = [];
  let y = top - bend;
  for (const [x, want] of [...via].sort((p, q) => q[1] - p[1])) {
    const at = Math.min(y - room, want);
    if (at < y1 + room) break; // plus assez de hauteur pour y passer
    stops.push([out(x), at]);
    y = at;
  }
  if (!stops.length) stops.push([out(limit), (top + y1) / 2]);
  const corners = [[a, top, z], [stops[0][0], top - 0.03, z]];
  stops.forEach(([x, h], k) => {
    const next = stops[k + 1];
    if (!next) return;
    if (Math.abs(next[0] - x) < room) corners.push([x, h, z], [next[0], next[1] + 0.05, z]);
    else {
      const mid = Math.max(next[1] + bend, h - bend);
      corners.push([x, mid + 0.02, z], [next[0], mid - 0.02, z]);
    }
  });
  corners.push([stops.at(-1)[0], y1 + 0.03, z], [a, y1, z]);
  T.tube(corners, o.roll, bend);
}

/** Un lacet en ricochets : la bille saute de plot en plot, chacun un peu plus bas. */
function bounceLeg(T, p, q, y0, y1, z, o) {
  const s = Math.sign(q - p);
  const lead = 0.1;
  T.add('rails', [T.last(), [p + s * lead, y0, z]], o.roll);
  const hops = 3;
  const w = (Math.abs(q - p) - 2 * lead) / hops;
  const v = o.roll;
  const time = w / v;
  const dy = (y0 - y1) / hops;
  const vy = (GRAVITY * time) / 2 - dy / time;
  for (let k = 0; k < hops; k++) {
    // Le premier saut part d'un plot, comme les autres.
    T.pads.push([T.last()[0], T.last()[1] - T.b, z]);
    T.fly(s * v, vy, time);
  }
  T.pads.push([T.last()[0], T.last()[1] - T.b, z]);
  T.pieces.push({ look: 'none', bounce: true, points: [[p, y0, z], [q, y1, z]] });
  T.add('rails', [T.last(), [q, y1, z]], o.roll);
}

/**
 * Horaire de chaque voie. À l'aller, une bille occupe un godet : elle part avec celui qui la mène juste à temps,
 * ou avec un plus tôt s'il est pris, et attend alors son tour derrière sa trappe. Au retour, elle attend.
 */
export function scheduleTower(tower) {
  const o = tower.options;
  for (const l of tower.lanes) {
    const run = (l.run = o.run * l.pace);
    const by = (a, b) => a.time - b.time;
    // (Au retour, chacune débouche dans le flot des autres à un coude, où la corde est plus courte que le chemin.)
    const h = Math.max(headway(l.back, l.ballRadius), (3.1 * l.ballRadius) / run);
    const near = Math.max(headway(l.feed, l.ballRadius), (2.3 * l.ballRadius) / run);
    // Un trajet où deux billes d'un godet à l'autre se toucheraient a des godets plus espacés : une bille sur deux
    // godets, et l'élévateur ne suivrait plus. (Les étoiles ont leurs crans, la vis son filet.)
    const lift = o.lift * l.pace;
    l.pitch = ['stars', 'screw'].includes(l.chain.kind) ? o.pitch : Math.max(o.pitch, lift * near + 1e-6);
    const tau = l.pitch / lift; // d'un godet au suivant
    const g = Math.max(tau, near);
    const cup = (t) => Math.floor((t - l.feed.span) / tau + 1e-6) * tau + l.feed.span;
    if (l.row) {
      unclog(l, h, run);
      thinOut(l, g, run);
    }
    for (let pass = 0; pass < 16; pass++) {
      l.feeding = l.feeds().sort(by);
      for (let i = l.feeding.length - 1; i >= 0; i--) l.feeding[i].time = cup(i === l.feeding.length - 1 ? l.feeding[i].time : Math.min(l.feeding[i].time, l.feeding[i + 1].time - g));
      lineUp(l.feeding);
      if (!l.row || !dropBlocked(l, run)) break;
    }
    l.returning = l.backs().sort(by);
    for (let i = 1; i < l.returning.length; i++) l.returning[i].time = Math.max(l.returning[i].time, l.returning[i - 1].time + h);
    l.late = Math.max(0, ...l.feeding.map((b) => (b.fired ?? b.time) - b.time));
    l.early = Math.max(0, ...l.returning.map((b) => (b.run ? b.time - b.freed : 0)));
  }
}

/** Écart de temps (s) au-delà duquel deux billes d'un même tracé ne se touchent nulle part. */
function headway(path, r) {
  const [p, q, v] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  let gap = 0;
  for (let u = 0; u < path.span; u += 0.012) {
    path.at(u, p, v);
    for (;;) {
      if (u + gap > path.span) break;
      path.at(u + gap, q, v);
      if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) >= 2.08 * r) break;
      gap += 0.002;
    }
  }
  return gap + 0.002;
}

/**
 * Un trait trop dense pour le collecteur : les billes d'une même cible s'empileraient dans son cornet. Celle qui
 * trouverait la précédente encore à sa place ne part pas : sa note se joue sans bille.
 */
function unclog(l, h, run) {
  // (Une bille qui ressaute à la place d'une autre reste plus longtemps dans sa coupelle : on revérifie.)
  for (let pass = 0; pass < 8 && unclogOnce(l, h, run); pass++);
}
function unclogOnce(l, h, run) {
  const gone = new Map();
  const last = new Map();
  let next = -Infinity;
  for (const b of l.backs().sort((p, q) => p.time - q.time)) {
    const before = last.get(b.station);
    b.time = Math.max(b.time, next + h);
    if (before && b.freed > before.freed && !follows(before, b, run, l.ballRadius)) {
      gone.set(b.station, (gone.get(b.station) ?? new Set()).add(b.strike));
      continue;
    }
    next = b.time;
    last.set(b.station, b);
  }
  forget(l.row, gone);
  return gone.size;
}

/** Tombée dans le même cornet, une bille y suit-elle la précédente sans la rattraper, jusqu'au collecteur ? */
function follows(before, b, run, r) {
  const st = b.station;
  for (let t = b.freed - st.hideOut / st.speedOut; t < b.time && t < before.time; t += 0.006) {
    const at = t < b.freed ? (t - b.freed) * st.speedOut : returnAt(b, t, run);
    if (returnAt(before, t, run) - at < 2.12 * r) return false;
  }
  return returnAt(before, b.freed, run) >= 2.15 * r;
}

/**
 * Un trait trop dense pour l'élévateur : les billes arriveraient bien trop tôt et s'entasseraient dans le col de
 * leur trappe, puis au-delà. Celles qui n'y tiendraient pas ne partent pas : leur note se joue sans bille.
 */
function thinOut(l, g, run) {
  const { row } = l;
  const list = l.feeds().sort((a, b) => a.time - b.time);
  const byStation = new Map();
  for (const b of list) byStation.set(b.station, [...(byStation.get(b.station) ?? []), b.fired]);
  for (const f of byStation.values()) f.sort((a, b) => a - b);
  const gone = new Map();
  let next = Infinity;
  for (let i = list.length - 1; i >= 0; i--) {
    const b = list[i];
    const time = Math.min(b.time, next - g) - g; // (un godet de marge)
    const st = b.station;
    const room = Math.max(1, Math.floor((st.feed.length - st.hideIn - 2 * l.ballRadius) / (2.12 * l.ballRadius)) + 1);
    const fired = byStation.get(st);
    const waiting = lowerBound(fired, b.fired, (v) => v) - upperBound(fired, time + b.run.length / run, (v) => v);
    if (waiting < room) next = time + g;
    else gone.set(st, (gone.get(st) ?? new Set()).add(b.strike));
  }
  forget(row, gone);
}

/**
 * Retire des billes d'une rangée ; gone : station → instants de frappe. Sur une cible où l'on peut retomber (lame,
 * touche, coupelle), la bille d'avant joue leur note en ressautant sur place (voir HOP, ballistics.js).
 */
function forget(row, gone) {
  if (!gone.size) return;
  for (const [st, times] of gone) {
    if (st.normal[1] < 0.5) continue;
    let prev = null;
    for (const h of row.shots) {
      if (h.station !== st) continue;
      if (!times.has(h.time)) {
        prev = h;
        continue;
      }
      if (!prev || h.time - prev.time - lastHop(prev) > HOP.reach) continue;
      const dt = h.time - prev.time;
      const hops = [...(prev.hops ?? []), dt, ...(h.hops ?? []).map((q) => q + dt)];
      const own = st.shots.find((q) => q.time === prev.time);
      for (const q of [prev, own]) Object.assign(q, { hops, hold: dt + (h.hold ?? 0) });
    }
  }
  for (const [st, times] of gone) st.shots = st.shots.filter((h) => !times.has(h.time));
  row.shots = row.shots.filter((h) => !gone.get(h.station)?.has(h.time));
}

/** File d'attente : les billes de la même trappe, encore là quand celle-ci arrive. */
function lineUp(feeding) {
  const lines = new Map();
  for (const b of feeding) {
    if (!b.station) continue;
    const line = lines.get(b.station) ?? [];
    b.ahead = line.filter((q) => q.fired > b.time).map((q) => q.fired);
    line.push(b);
    lines.set(b.station, line);
  }
}

/** Billes arrêtées à l'entrée d'un col court, et qui en gênent d'autres roulant vers une autre trappe. */
function blockers(l, run) {
  const r = l.ballRadius;
  const out = new Set();
  const [p, q] = [[0, 0, 0], [0, 0, 0]];
  const near = (a, b, t) => {
    a.run.pointAt(queueAt(a, t, run, r), p);
    b.run.pointAt(queueAt(b, t, run, r), q);
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 2 * r - 0.0005;
  };
  l.feeding.forEach((b, i) => {
    const from = b.time + Math.max(0, b.run.length - 2.2 * r * (1 + b.ahead.length)) / run;
    for (let t = from; t < b.fired; t += 0.004)
      for (let k = i + 1; k < l.feeding.length && l.feeding[k].time < t; k++) {
        const c = l.feeding[k];
        if (t >= c.fired || out.has(c) || !near(b, c, t)) continue;
        out.add(b);
        return;
      }
  });
  return out;
}

/** Une gêneuse ne part pas : sa note se joue sans bille. */
function dropBlocked(l, run) {
  const gone = new Map();
  for (const b of blockers(l, run)) gone.set(b.station, (gone.get(b.station) ?? new Set()).add(b.strike));
  forget(l.row, gone);
  return gone.size;
}

const STEP = 0.07; // (s) le temps qu'une file avance d'un cran quand sa trappe s'ouvre
/** Abscisse d'une bille qui attend sa trappe : au bout de la goulotte, derrière celles qui la précèdent. */
export function queueAt(b, t, v, r) {
  let end = b.run.length;
  for (const f of b.ahead) {
    const u = Math.max(0, Math.min(1, 1 - (t - f) / STEP));
    end -= 2.12 * r * u * u * (3 - 2 * u);
  }
  // Elle ralentit avant de toucher la trappe, ou la bille qui l'y précède.
  const over = v * (t - b.time) - (end - SETTLE);
  return Math.max(0, over <= 0 ? end - SETTLE + over : over < 2 * SETTLE ? end - SETTLE + over - (over * over) / (4 * SETTLE) : end);
}
const SETTLE = 0.04; // (m) freinage devant une trappe

/** Abscisse d'une bille rendue par son cornet : elle y tombe à sa vitesse, et rejoint le flot du collecteur à la sienne. */
export function returnAt(b, t, v) {
  const L = b.run.length;
  const late = L - v * (b.time - t);
  const { own } = b.run;
  const T = b.time - (L - own) / v - b.freed; // durée de sa descente
  if (!own || late >= own || T <= 1e-6) return late;
  const u = Math.max(0, (t - b.freed) / T);
  const [m0, m1] = [Math.min(b.speed * T, 3 * own), Math.min(v * T, 3 * own)];
  return own * u * u * (3 - 2 * u) + m0 * u * (1 - u) ** 2 - m1 * u * u * (1 - u);
}

/** Billes d'une voie à l'instant t : emit(bille, position, vitesse, a-t-elle joué ?) (tableaux réutilisés). */
export function towerBalls(tower, lane, t, emit) {
  const v = lane.run;
  const p = [0, 0, 0];
  const vel = [0, 0, 0];
  const inRun = (b, place, played = false) => {
    const d = place(t);
    b.run.pointAt(d, p);
    const u = b.run.tangentAt(Math.max(0, Math.min(b.run.length, d)));
    const speed = (d - place(t - 1 / 240)) * 240;
    for (let c = 0; c < 3; c++) vel[c] = u[c] * speed;
    emit(b, p, vel, played);
  };
  const { feeding, returning, feed, back } = lane;
  for (let i = lowerBound(feeding, t - lane.late, (b) => b.time), n = upperBound(feeding, t + feed.span, (b) => b.time); i < n; i++) {
    const b = feeding[i];
    if (t <= b.time) {
      // (Venue de l'instrument voisin, voir duo.js, ou de l'élévateur.)
      const path = b.duo ? b.duo.path : feed;
      if (t < b.time - path.span) continue;
      path.at(path.span - (b.time - t), p, vel);
      emit(b, p, vel);
    } else if (b.run && t < b.fired) inRun(b, (u) => queueAt(b, u, v, lane.ballRadius));
  }
  for (let i = lowerBound(returning, t - back.span, (b) => b.time), n = upperBound(returning, t + lane.early, (b) => b.time); i < n; i++) {
    const b = returning[i];
    if (t >= b.time) {
      if (b.duo) continue; // elle joue encore, chez le voisin
      back.at(t - b.time, p, vel);
      emit(b, p, vel, true);
    } else if (b.run && t >= b.freed) inRun(b, (u) => returnAt(b, u, v), true);
  }
}

/** Le plus de billes à la fois dans la machine (toutes voies). */
export function towerCrowd(tower) {
  let sum = 0;
  for (const l of tower.lanes)
    for (const [list, before, after] of [[l.feeding, l.feed.span, l.late], [l.returning, l.early, l.back.span]]) {
      let max = 0;
      for (let i = 0, j = 0; i < list.length; i++) {
        while (list[j].time < list[i].time - before - after) j++;
        max = Math.max(max, i - j + 1);
      }
      sum += max;
    }
  return sum;
}
