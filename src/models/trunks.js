// Réseau : une seule machine. Module pur (sans Three.js), en coordonnées de la scène.
//
// Derrière la tourelle du marimba part un réseau de tuyaux de verre posés au sol, tracé
// sur une grille comme un circuit imprimé : de longs tronçons droits, parallèles ou
// perpendiculaires au bord de scène, des coudes à angle droit, des faisceaux. Ils passent
// sous les billes du marimba, entre ses pieds, suivent les allées entre les estrades et
// plongent dans le sol au pied de celle de leur instrument (ou au plus près, si le
// passage est pris). Le tuyau en ressort par une colonne de verre plantée dans l'estrade, qui
// monte jusqu'à la rampe (alimentation) ou descend du collecteur (retour). Les billes y
// roulent à vitesse constante, en avance sur la musique : chacune arrive au bout de sa
// rampe juste à temps pour être tirée, si bien que le rythme d'un instrument se lit
// d'avance dans son tuyau.

import { barFrame } from './choreography.js';
import { polyline, fillet } from './ballistics.js';
import { lowerBound, upperBound, drain } from '../core/util.js';
import { frameOf } from './passes.js';
import { rowRun } from './ballRow.js';
import { TRENCH } from './trench.js';
import { digger } from './trench.js';
import { RESERVOIR_TOP, reservoirInlet } from './circuits.js';
import { scheduleExchanges } from './exchange.js';


export const TRUNK_DEFAULTS = {
  speed: 2, // vitesse des tapis (m/s)
  riserSpeed: 1.2, // vitesse de montée dans les colonnes de verre des estrades (vis d'Archimède)
  radius: 0.058, // demi-largeur du bâti d'un tapis
  beltWidth: 0.1, // largeur de la bande
  beltY: 0.13, // hauteur du dessus de la bande
  slack: 0.6, // avance (s) d'une bille sur sa porte : elle attend dans la file au bout du tapis
  gateSetback: 0.16, // la porte d'échappement est à cette distance du bout du tapis
  spacing: 2.4, // écart d'axe en axe de deux billes dans la file, en rayons (de la marge pour les virages)
  paintAt: 0.9, // abscisse de la cabine de peinture le long d'un tapis d'alimentation
  paintLength: 0.26, // longueur de la cabine, avant agrandissement (voir boothScale)
  boothScale: 1.6, // cabines de peinture agrandies (même facteur que les calibreuses : un seul gabarit pour les carters du réseau)
  grindAt: 0.32, // abscisse de la calibreuse (avant la peinture)
  grinderScale: 1.6, // calibreuses agrandies autour du point où la meule touche la bille
  rawScale: 1.15, // une bille brute est un peu trop grosse : la calibreuse la ramène à la bonne taille
  tankAhead: 0.07, // le bac de décapage est devant le bout du tapis de retour, sous l'arbre
  liftZ: 0.12, // colonne de la vis qui sort les billes du bac (en avant du bout du tapis)
  liftTop: 0.78, // haut de cette colonne
  stackBase: 0.26, // bas de la colonne de réserve, au-dessus du distributeur
  stackTop: 0.66,
  cell: 0.16, // pas de la grille au sol : deux tapis voisins sont à 16 cm d'axe en axe
  margin: 0.11, // distance minimale de l'axe d'un tuyau à un obstacle
  // Salles des machines : deux bancs de départs, de part et d'autre du marimba (les lignes
  // de la moitié gauche de la scène partent du banc de gauche, et inversement), chacun avec
  // son arbre de transmission et sa machine à vapeur, bien en vue au lieu d'être cachés
  // derrière la tourelle.
  bankGap: 2.2, // (m) écart minimal entre le bout de l'arc de lames et le banc
  pitch: 3, // écart entre deux départs, en cases
  shaftAhead: 0.2, // l'arbre de transmission court à cette distance devant la rangée des départs
  shaftY: 0.4, // hauteur de l'arbre
  engineScale: 2, // machine à vapeur agrandie (volant de 1,25 m) : la pièce maîtresse de chaque salle, sans écraser les carters
  engineAhead: 1.3, // (m) l'arbre de la machine est en avant de l'arbre des tapis, une courroie les relie
  shaftSpin: 2, // tours par seconde de l'arbre et du volant
  lead: 9, // longueur (en cases) du tronçon droit de départ (distributeur, calibreuse, cabine de peinture)
  turnCost: 14, // coût d'un coude, en cases : de longs tronçons droits, peu de coudes
  bundle: 0.3, // rabais d'une case le long d'un tuyau déjà posé : les lignes se rangent en faisceaux
  rounds: 2, // essais de tracé par ordre de départ : le second trace d'abord les lignes restées en route
  missing: 0, // lignes qu'on accepte de laisser en route avant d'épuiser les essais
  negotiate: 25, // tours de négociation au plus (voir layoutSteps)
  pressure: 2, // surcoût d'une case partagée, au premier tour…
  pressureGrowth: 1.5, // … multiplié à chaque tour
  memory: 1, // surcoût durable d'une case disputée, à chaque tour où elle l'est
  mendings: 40, // lignes dégagées au plus, quand une au moins reste en route (voir layoutSteps)…
  tenacity: 12, // … et tours sans progrès avant d'y renoncer
  mended: 6, // essais repris ainsi : une seule vague de fils
  patience: 4, // tours sans progrès avant d'arrêter la négociation
  greed: 1.5, // majoration de l'estimation de l'A* pendant la négociation
  stepCost: 0.7, // poids de la distance restante (inférieur au coût minimal d'une case)
  reach: 0.25, // la ligne plonge à cette distance du bord de l'estrade
  near: 1.2, // (m) une ligne arrivée plus loin de son pied est retracée, si possible, pour plonger à cette distance au plus
  wait: 1.8, // (s) avance des billes dans le réservoir d'une alimentation sur leur montée
  budget: 4000, // (ms) temps de calcul au-delà duquel le tracé garde le meilleur essai (un morceau dont une ligne n'arrive jamais l'épuise : le meilleur essai vient en général bien avant)
  hidden: 0.6, // durée (s) minimale du trajet sous le sol, entre le labyrinthe et l'estrade (ligne sans rigole)
  reservoirRun: 0.8, // (m) au plus, tube du haut au-dessus du plateau jusqu'à la réserve (sinon : par la face)
  cornerIn: 0.9, // (m) écart entre une colonne de montée et le coin de l'emprise
  portDrop: 0.07, // (m) sous le dessus du plateau : axe de l'entrée de la rigole dans l'estrade
  columnGap: 0.3, // (m) d'axe à axe entre deux colonnes de rigole
  standReach: 1, // (m) portée d'une colonne debout autour du bout de son tapis
  standClear: 0.32, // (m) au-dessus de la bande : le tube du haut d'une colonne debout passe sur les capots
  channelMax: 4, // (m) longueur au sol au-delà de laquelle une ligne n'a pas de rigole…
  trenchMax: 14, // (m) … mais une tranchée vitrée dans le plancher, sous les tapis (voir trench.js)
  trenchFar: 34, // … et pour une ligne dont le tapis n'a pas pu approcher
  climbGap: 0.06, // (m) jour entre la colonne de montée et la face de l'estrade
  ramp: 7, // cases de chaque rampe d'un pont en dos d'âne (les deux premières à plat)
  bridgeRise: 0.34, // (m) hauteur du tablier d'un pont au-dessus de la bande
  bridgeCost: 40, // surcoût d'un pont, en cases : seulement quand il n'y a pas d'autre passage
  drumHidden: 0.5,
  stem: 0.35, // (s) du sommier à la trompe, dans la tige
};

/** Pseudo-aléatoire déterministe (0..1) : le même labyrinthe à chaque fois. */
const hash = (a, b) => {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * Lignes de l'ensemble : pour chaque instrument à rangée, une alimentation et un retour
 * (avec leurs colonnes, tracées par la rangée dans son repère) ; pour la batterie, une
 * alimentation par fût, dont le tuyau repose déjà au sol.
 */
function ports(ensemble, o) {
  const out = [];
  // La note que joue chaque bille : c'est elle qui relie une bille d'alimentation à sa bille de retour (voir tour.js).
  const note = (s) => ({ strike: s.time, station: s.station, hold: s.hold, hops: s.hops });
  ensemble.instruments.forEach((ins, k) => {
    const f = frameOf(ins);
    const g = ins.footprint;
    const row = ins.model.row;
    // Pied de l'estrade, au droit du point local (x, z) : sur le bord avant, ou arrière si le point est derrière.
    const footOf = (x, z) => {
      const c = Math.cos(g.yaw);
      const s = Math.sin(g.yaw);
      const [wx, , wz] = f.toWorld([x, 0, z]);
      const lx = c * (wx - g.center[0]) - s * (wz - g.center[1]);
      // Un instrument d'un gradin du fond (ins.footSide = −1) est servi par l'arrière : son bord
      // avant donne sur l'allée qui le sépare du gradin de devant, trop étroite pour un faisceau.
      const lz = (ins.footSide ?? (z >= 0 ? 1 : -1)) * (g.halfD + o.reach);
      return [g.center[0] + c * lx + s * lz, g.center[1] - s * lx + c * lz];
    };
    // Pied d'une ligne au droit du bas de sa colonne (point de la scène) : la bille plonge là où
    // elle reparaît, au lieu de traverser l'estrade à couvert.
    const footAt = (p) => {
      const [x, , z] = f.toLocal(p);
      return footOf(x, z);
    };
    // Colonne d'une ligne (repère de la scène) : elle part du plateau ; la bille y arrive (ou en
    // repart) par une rigole vitrée et une colonne à vis plaquée contre l'estrade (voir climbOf).
    const lifted = (points, times = null) => ({ riser: timedPath(points.map(f.toWorld), times, o.riserSpeed) });
    if (row && g) {
      // Bouts de la rangée : l'alimentation entre par la rampe côté loop[0], le retour sort du collecteur côté backAt.
      const W0 = row.loop[0][0];
      // Trajet de chaque bille dans le tuyau de verre de la rangée, col de la buse ou du cornet
      // compris (repère de la scène). Une station de passe est déjà en coordonnées de la scène.
      const runs = new Map();
      const runOf = (kind, s) => {
        const st = s.station;
        const key = kind === 'feed' ? st.feed : st.drain;
        if (!runs.has(key)) {
          const n = key.length;
          const neck = kind === 'feed' ? key.pointAt(Math.max(0, n - st.hideIn)) : key.pointAt(Math.min(n, st.hideOut));
          const base = kind === 'feed' ? key.points[0] : key.points[key.points.length - 1];
          const [q, p] = [neck, base].map((v) => (battery ? [...v] : f.toWorld(v)));
          const pipe = rowRun(row, kind, f.toLocal(p)).map(f.toWorld);
          runs.set(key, polyline(kind === 'feed' ? [...pipe, q] : [q, ...pipe]));
        }
        return runs.get(key);
      };
      const along = (s) => runOf('feed', s).length / o.speed;
      const alongBack = (s) => runOf('back', s).length / o.speed;
      const base = { instrument: k, ballRadius: row.ballRadius, rect: g, runOf };
      // Les deux lignes plongent côte à côte près du bout de la rampe, du côté de l'alimentation ;
      // sous l'estrade, la bille rejoint à couvert le pied de sa machine (l'élévateur
      // d'alimentation, ou, pour le retour, l'autre bout de la rangée). Leurs départs restent
      // voisins dans la salle des machines, où le retour recycle ses billes dans la réserve de
      // l'alimentation.
      const d = row.dir ?? 1;
      // Rangée jouée de loin (voir passes.js) : l'alimentation aboutit sous sa batterie, et le
      // retour emporte les billes que la batterie lui a lancées.
      const battery = ins.battery !== undefined ? ensemble.passes?.batteries[ins.battery] : null;
      if (battery) {
        const tubes = battery.launchers.map((i) => ensemble.passes.cannons[i]);
        const shots = () => tubes.flatMap((c) => c.shots);
        const note = (s) => ({ strike: s.time, station: s.station, hold: s.hold, hops: s.hops, world: true }); // (stations en coordonnées de la scène)
        const rect = { center: battery.center, yaw: battery.yaw, halfW: battery.halfW, halfD: battery.halfD };
        out.push({ ...base, kind: 'feed', foot: battery.center, zone: rect, reservoir: null, riser: null, shots: () => shots().map((s) => ({ time: s.time - s.station.before - o.drumHidden, track: s.track, ...note(s) })) });
        const back = lifted(row.risers.back, row.machines?.back.times);
        out.push({ ...base, kind: 'back', foot: footOf(W0 - d * 0.25, row.loop[0][2]), dive: footAt(back.riser.points[back.riser.points.length - 1]), ...back, shots: () => shots().map((s) => ({ time: s.time + (s.hold ?? 0) + s.station.after + alongBack(s) + 0.03, track: s.track, ...note(s) })) });
        return;
      }
      // Réservoir de l'alimentation (voir circuits.js) : colonne où les billes attendent leur montée.
      const res = row.machines?.feed.reservoir;
      const reservoir = res && { at: f.toWorld(res.at), inlet: f.toWorld(reservoirInlet(res, row.ballRadius)), height: res.height, pitch: 2.04 * row.ballRadius, capacity: Math.max(1, Math.floor((res.height - 0.08) / (2.04 * row.ballRadius))) };
      // Pied visé par le tracé : les deux lignes côte à côte près du bout de la rampe (leurs départs
      // restent voisins) ; `dive` : au droit du bas de la colonne, où la retouche les amène si elle peut.
      const zf = row.risers.feed[0][2];
      const feed = lifted(row.risers.feed);
      const back = lifted(row.risers.back, row.machines?.back.times);
      out.push({ ...base, kind: 'feed', foot: footOf(W0 - d * 0.5, zf), dive: footAt(feed.riser.points[0]), reservoir, ...feed, shots: () => row.shots.map((s) => ({ time: s.time - s.station.before - along(s) - 0.03, track: s.track, ...note(s) })) });
      out.push({ ...base, kind: 'back', foot: footOf(W0 - d * 0.25, row.loop[0][2]), dive: footAt(back.riser.points[back.riser.points.length - 1]), ...back, shots: () => row.shots.map((s) => ({ time: s.time + (s.hold ?? 0) + s.station.after + alongBack(s) + 0.03, track: s.track, ...note(s) })) });
    } else if (ins.kind === 'drums' && g) {
      // Batterie : une seule ligne pour tout le kit (les tuyaux des fûts reposent déjà sur l'estrade),
      // où passent les billes de tous les fûts.
      const kit = ins.model;
      // Elles dévalent d'abord le grand huit du kit, puis passent sous l'estrade jusqu'à leur tuyau.
      const ride = lifted(kit.ride.points, kit.ride.times);
      const p = ride.riser.points[0];
      // Au bas du grand huit, un caniveau du plateau mène chaque bille au sommier qui la relance.
      const sink = (ins.riser ?? 0) > 0.25 ? kitSink(kit, f.toWorld) : null;
      out.push({ sink, instrument: k, kit: true, kind: 'feed', foot: footAt(p), dive: footAt(p), rect: g, crest: kit.ride.crest, ballRadius: kit.options.ballRadius, ...ride, shots: () => kit.shots.map((s) => ({ time: s.time - s.station.before - (sink ? sink.span + o.stem : o.drumHidden), track: s.track, ...note(s) })) });
    }
  });
  // Points de passage posés à la main (voir edits.js).
  for (const l of out) {
    const via = ensemble.edits?.vias?.[`${ensemble.instruments[l.instrument].key}/${l.kind}`];
    if (via?.length) l.via = via;
  }
  return out;
}

export const PIT = 0.2; // (m) profondeur d'un puits du plateau, là où une bille n'a pas de caniveau

/**
 * Caniveau du plateau de la batterie, du bas de son grand huit au sommier du bouquet : d'équerre, par le
 * couloir le plus loin des pieds, des cuvettes et des mâts.
 */
function kitSink(kit, toWorld) {
  const e = kit.ride.points[kit.ride.points.length - 1];
  const root = kit.jets ? [kit.jets.x, 0, kit.jets.z] : kit.pieces[0].station.feed.points[0];
  const feet = [
    ...(kit.ride.parts ?? []).filter((q) => q.type === 'foot' || q.type === 'mast').map((q) => q.at),
    kit.ride.points[0],
    ...kit.pieces.map((q) => q.position),
    ...kit.pieces.filter((q) => q.station.well).map((q) => [q.station.port[0], 0, q.station.port[1]]),
  ].map((q) => [q[0], q[2]]);
  const y = -TRENCH.depth;
  let best = null;
  for (let i = 0; i <= 12; i++) {
    const z = e[2] + ((root[2] - e[2]) * i) / 12;
    const way = [[e[0], z], [root[0], z], [root[0], root[2]]];
    const flat = [[e[0], e[2]], ...way].filter((q, j, all) => !j || Math.hypot(q[0] - all[j - 1][0], q[1] - all[j - 1][1]) > 0.02);
    const room = Math.min(...feet.map((q) => (Math.hypot(q[0] - e[0], q[1] - e[2]) < 0.25 ? 9 : Math.min(...flat.slice(1).map((b, j) => segDist(flat[j], b, q))))));
    const score = Math.min(room, 0.22);
    if (!best || score > best.score + 0.005) best = { score, flat };
  }
  const flat = best.flat.map(([x, z]) => [x, y, z]);
  return Object.assign(timedPath([[e[0], 0, e[2]], ...flat].map(toWorld), null, TRENCH.speed), { flat: flat.map(toWorld) });
}

/** Obstacles au sol de l'ensemble, peints sur une grille : estrades, tourelle, pieds et tubes du marimba. */
export function floorGrid(ensemble, o) {
  const cell = o.cell;
  // Pas plus loin que l'estrade la plus éloignée (et jamais hors de la scène).
  // Estrades et coulisses posées sur le plateau (voir placeProps dans arranger.js).
  // Batteries de tubes (voir passes.js) : posées avant le réseau, il les contourne.
  // Une platine par tube et la rampe d'air qui les relie (voir passes.js).
  const batteries = (ensemble.passes?.batteries ?? []).flatMap((b) => (b.blocks ?? [b]).map((g) => ({ footprint: { center: g.center, yaw: g.yaw, halfW: g.halfW, halfD: g.halfD } })));
  // Blocs de soupapes du réseau d'air (voir air.js) : posés avant le réseau, il les contourne aussi.
  const tanks = (ensemble.air?.consumers ?? []).filter((c) => c.block).map((c) => ({ footprint: c.block }));
  const seated = [...ensemble.instruments, ...(ensemble.props ?? []).map((footprint) => ({ footprint })), ...batteries, ...tanks];
  const reach = Math.max(8, ...seated.filter((i) => i.footprint).map((i) => Math.hypot(...i.footprint.center) + Math.hypot(i.footprint.halfW, i.footprint.halfD) + 1.5));
  const half = Math.ceil(Math.min(ensemble.stageRadius - 0.6, reach) / cell);
  const size = 2 * half + 1;
  const blocked = new Uint8Array(size * size);
  const index = (i, j) => (j + half) * size + (i + half);
  const inside = (i, j) => Math.abs(i) <= half && Math.abs(j) <= half && i * i + j * j <= half * half;
  const toCell = (x, z) => [Math.round(x / cell), Math.round(z / cell)];
  // Cases libres au sol mais où un pont en dos d'âne accrocherait ce qui passe au-dessus.
  const low = new Uint8Array(size * size);
  const bridgeTop = o.beltY + o.bridgeRise + 0.25;
  const disc = (x, z, r, map = blocked) => {
    const [ci, cj] = toCell(x, z);
    const n = Math.ceil(r / cell) + 1;
    for (let i = ci - n; i <= ci + n; i++) for (let j = cj - n; j <= cj + n; j++) if (inside(i, j) && Math.hypot(i * cell - x, j * cell - z) <= r) map[index(i, j)] = 1;
  };
  for (const ins of seated) {
    const g = ins.footprint;
    if (g) {
      // Estrade (ou coulisse) : tout son encombrement déclaré, et une marge d'un demi-tuyau.
      const c = Math.cos(g.yaw);
      const s = Math.sin(g.yaw);
      const reach = Math.ceil((Math.hypot(g.halfW, g.halfD) + 0.3) / cell);
      const [ci, cj] = toCell(g.center[0], g.center[1]);
      for (let i = ci - reach; i <= ci + reach; i++)
        for (let j = cj - reach; j <= cj + reach; j++) {
          const dx = i * cell - g.center[0];
          const dz = j * cell - g.center[1];
          if (inside(i, j) && Math.abs(c * dx - s * dz) <= g.halfW + o.margin && Math.abs(s * dx + c * dz) <= g.halfD + o.margin) blocked[index(i, j)] = 1;
        }
    } else if (ins.kind === 'balls') {
      const ch = ins.model;
      const co = ch.options;
      disc(0, 0, co.launcherRadius + 0.62 + 0.2); // plateau de la tourelle
      if (ch.bars.length) {
        // Pieds du châssis des lames, sur ses deux rails.
        const { radii, legs } = barFrame(ch);
        for (const a of legs) for (const r of radii) disc(Math.sin(a) * r, -Math.cos(a) * r, 0.1 + o.margin);
        // Résonateurs des lames graves : ils descendent presque jusqu'au sol.
        for (const bar of ch.bars) if (0.028 + 0.65 * bar.u < o.beltY + 0.15) disc(bar.position[0], bar.position[2], bar.width * 0.37 + o.margin);
        // Les autres laissent passer un tapis, pas un pont.
        for (const bar of ch.bars) if (0.028 + 0.65 * bar.u < bridgeTop) disc(bar.position[0], bar.position[2], bar.width * 0.37 + o.margin, low);
      }
      for (const path of ch.returns ?? []) {
        if (!ch.balls.length) break;
        // Pieds de la gouttière, grand huit de retour (coaster.js), chargeur.
        for (let i = 0; i <= path.troughSteps - 3; i += Math.max(4, Math.round(path.troughSteps / 6))) disc(path.points[i][0], path.points[i][2], 0.08 + o.margin);
        // Vasque, appuis du grand huit (les rails passent au-dessus des tapis, sauf leurs creux).
        disc(path.vasque.x, path.vasque.z, 0.62 + o.margin);
        disc(path.mast.x, path.mast.z, 0.08 + o.margin);
        disc(path.fan.x, path.fan.z, 0.17 + o.margin);
        for (const q of path.bents) for (const [x, z] of q.feet) disc(x, z, 0.08 + o.margin);
        // Tube et creux des rails : leur rayon, le demi-bâti d'un tapis, et de quoi couvrir un tracé
        // qui coupe en biais entre deux centres de cases (à 0,12 m seulement, un tapis passé à
        // 27 cm de l'axe accrochait le tube).
        const tubeBlock = 0.2 + o.margin;
        for (let k = path.tube[0]; k < path.points.length; k++) {
          const [a, b] = [path.points[k - 1], path.points[k]];
          const y = Math.min(a[1], b[1]) - 0.25; // sous la voie, poutre comprise
          if (y > bridgeTop) continue;
          const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / (cell / 2)));
          for (let q = 0; q <= n; q++) disc(a[0] + ((b[0] - a[0]) * q) / n, a[2] + ((b[2] - a[2]) * q) / n, tubeBlock, y > o.beltY + 0.3 ? low : blocked);
        }
        disc(path.loader.x, path.loader.z, path.loader.radius + 0.1 + o.margin);
      }
    }
  }
  // Hors de la scène : bloqué aussi, pour que le tracé n'ait qu'à tester les bords de la grille.
  for (let j = -half; j <= half; j++) for (let i = -half; i <= half; i++) if (!inside(i, j)) blocked[index(i, j)] = 1;
  return { cell, half, size, blocked, low, index, inside, toCell };
}

/** Case libre la plus proche de (x, z), dans un rayon de quelques cases. */
function freeCell(grid, x, z) {
  const [ci, cj] = grid.toCell(x, z);
  // Le pied peut être loin sous une grande estrade (machine fusionnée) : on élargit la
  // recherche jusqu'à trouver une case libre.
  for (const r of [6, 12, 24]) {
    let best = null;
    for (let i = ci - r; i <= ci + r; i++)
      for (let j = cj - r; j <= cj + r; j++) {
        if (!grid.inside(i, j) || grid.blocked[grid.index(i, j)]) continue;
        const d = Math.hypot(i * grid.cell - x, j * grid.cell - z);
        if (!best || d < best.d) best = { i, j, d };
      }
    if (best) return best;
  }
  return null;
}

/**
 * Tour de l'estrade d'un instrument : les cases libres juste au-delà de son encombrement (une
 * bande de `band` cases). La ligne peut y plonger n'importe où : sous l'estrade, la bille
 * rejoint à couvert le pied de sa colonne (voir `hidden`), d'où qu'elle vienne.
 */
function zoneOf(grid, g, o, band = 2) {
  const zone = new Set();
  if (!g) return zone;
  const { cell } = grid;
  const c = Math.cos(g.yaw);
  const s = Math.sin(g.yaw);
  const w = g.halfW + o.margin;
  const d = g.halfD + o.margin;
  const reach = Math.ceil((Math.hypot(w, d) + (band + 1) * cell) / cell);
  const [ci, cj] = grid.toCell(g.center[0], g.center[1]);
  for (let i = ci - reach; i <= ci + reach; i++)
    for (let j = cj - reach; j <= cj + reach; j++) {
      if (!grid.inside(i, j) || grid.blocked[grid.index(i, j)]) continue;
      const dx = i * cell - g.center[0];
      const dz = j * cell - g.center[1];
      const lx = Math.abs(c * dx - s * dz);
      const lz = Math.abs(s * dx + c * dz);
      if (lx <= w + band * cell && lz <= d + band * cell) zone.add(grid.index(i, j));
    }
  return zone;
}

/**
 * Places candidates (de la meilleure à la moins bonne) de la colonne de montée d'une ligne
 * arrivée près de son estrade : une colonne de verre à vis, plaquée contre une face de
 * l'estrade (ou debout près du bout du tapis, quand un faisceau de tapis longe la face). La
 * bille y arrive du bout du tapis par une rigole vitrée au sol. En haut, elle entre dans
 * l'estrade par une bague de la face, juste sous le plateau, et passe à couvert jusqu'au pied
 * de la colonne de sa rangée (ou jusqu'à sa réserve, où elle tombe par le haut) ; une réserve
 * proche du bord est servie par un tube au-dessus du plateau. Le retour fait le chemin inverse.
 * @yields { C : [x, z] axe de la colonne, n : normale de la face (null : colonne debout),
 *   top : [x, y, z] haut de la colonne, port : entrée dans l'estrade et cover : trajet à
 *   couvert (m), ou overDeck, mid : coude du tube du haut et T : son bout }
 */
function* climbOf(l, grid, o, taken = [], others = [], risers = [], pipes = null) {
  const g = l.rect;
  if (!l.riser || !g) return;
  const r = l.riser.points;
  const foot = l.kind === 'feed' ? r[0] : r[r.length - 1];
  const res = l.kind === 'feed' ? l.reservoir : null;
  // Réserve : le tube du haut passe au-dessus du plateau et la remplit par le haut. Sinon, la
  // colonne monte jusque sous le bord du plateau et la bille entre dans l'estrade par la face :
  // à couvert sous le plancher jusqu'au pied de la colonne de la rangée (`cover`, en m).
  const T = res ? [res.at[0], res.at[1] + res.height + 0.1, res.at[2]] : [foot[0], foot[1] - o.portDrop, foot[2]];
  // Entrée par la face, à hauteur du plateau (aussi pour une réserve loin du bord : un long tube
  // au-dessus du plateau croiserait l'instrument ; la bille tombe alors dans la réserve par le haut).
  const portY = foot[1] - o.portDrop;
  // Sous le plateau, la rigole file de la face jusqu'au droit du but (pied de la colonne de la
  // rangée, ou réserve) : la vue ne dessine le verre que jusqu'à la face réelle de l'estrade
  // (l'emprise de l'instrument la déborde) et y cache la bille.
  const goal = res ? [res.inlet[0], res.inlet[2]] : [foot[0], foot[2]];
  // … d'où, pour une réserve, un tuyau de verre la monte et la verse par le haut (voir buildReservoir, circuitView.js).
  const high = res && res.at[1] + res.height + RESERVOIR_TOP;
  const last = res ? { up: [[res.inlet[0], high, res.inlet[2]], [res.at[0], high, res.at[2]], [res.at[0], res.at[1] + res.height - res.pitch / 2, res.at[2]]], cover: 0 } : { cover: o.portDrop };
  // (Droit vers le but : l'emprise déborde parfois l'estrade sur le côté ; un tube qui longerait
  // la face resterait dehors.)
  const inside = () => [[goal[0], portY, goal[1]]];

  const c = Math.cos(g.yaw);
  const s = Math.sin(g.yaw);
  const local = (x, z) => [c * (x - g.center[0]) - s * (z - g.center[1]), s * (x - g.center[0]) + c * (z - g.center[1])];
  const world = (lx, lz) => [g.center[0] + c * lx + s * lz, g.center[1] - s * lx + c * lz];
  const [tx, tz] = local(T[0], T[2]);
  const off = o.radius + o.climbGap; // axe de la colonne, hors de la face
  const faces = [
    { axis: 0, sign: 1, depth: g.halfW - tx },
    { axis: 0, sign: -1, depth: g.halfW + tx },
    { axis: 1, sign: 1, depth: g.halfD - tz },
    { axis: 1, sign: -1, depth: g.halfD + tz },
  ].sort((a, b) => a.depth - b.depth);
  const free = (x, z, rad, own = () => false) => {
    const [ci, cj] = grid.toCell(x, z);
    const n = Math.ceil(rad / grid.cell);
    for (let i = ci - n; i <= ci + n; i++)
      for (let j = cj - n; j <= cj + n; j++) {
        if (Math.hypot(i * grid.cell - x, j * grid.cell - z) > rad) continue;
        if (!grid.inside(i, j) || (grid.blocked[grid.index(i, j)] && !own(i * grid.cell, j * grid.cell))) return false;
      }
    return true;
  };
  // Pas de tapis à moins de `reach` de l'axe de la colonne : ses capots et ses boîtes de
  // renvoi débordent de sa case.
  const nearPipe = (x, z, reach = 0.17) => {
    if (!pipes) return false;
    const [ci, cj] = grid.toCell(x, z);
    for (let i = ci - 2; i <= ci + 2; i++)
      for (let j = cj - 2; j <= cj + 2; j++) if (grid.inside(i, j) && pipes[grid.index(i, j)] && Math.hypot(i * grid.cell - x, j * grid.cell - z) < reach) return true;
    return false;
  };
  // Le tube du haut (de la colonne au-dessus du but) ne croise pas les colonnes de la rangée
  // à sa hauteur (hors du coude d'arrivée).
  const crosses = (run) =>
    risers.some((pts) =>
      pts.some((q) => {
        if (Math.abs(q[1] - T[1]) > 0.2 || Math.hypot(q[0] - T[0], q[2] - T[2]) < 0.3) return false;
        return [0, 1].some((k) => segDist(run[k], run[k + 1], [q[0], q[2]]) < 0.2);
      }),
    );
  // Places candidates le long de chaque face : au droit du bout du tapis et au droit du but,
  // et de part et d'autre (deux colonnes voisines ne se touchent pas). D'abord celles qui font
  // la rigole au sol la plus courte et le tube du haut le moins long (il passe sur l'estrade).
  const m = l.maze?.points;
  const tip = m ? (l.kind === 'feed' ? m[m.length - 1] : m[0]) : T;
  const [px, pz] = local(tip[0], tip[2]);
  // Loin des coins : l'estrade réelle est plus étroite que l'encombrement (jusqu'à 85 cm de chaque
  // côté) ; près d'un coin, le tube passerait à côté d'elle au lieu d'y entrer.
  const keepIn = (v, half) => {
    const most = half - Math.min(o.cornerIn, half * 0.5);
    return Math.max(-most, Math.min(most, v));
  };
  const tries = [];
  for (const f of faces) {
    const half = f.axis === 0 ? [g.halfW, g.halfD] : [g.halfD, g.halfW]; // [normale, tangente]
    for (const base of f.axis === 0 ? [pz, tz] : [px, tx])
      for (const shift of [0, 0.35, -0.35, 0.7, -0.7, 1.3, -1.3]) {
        const along = keepIn(base + shift, half[1]);
        const at = (depth) => (f.axis === 0 ? world(f.sign * depth, along) : world(along, f.sign * depth));
        const C = at(half[0] + off);
        const run = Math.abs(along - (f.axis === 0 ? tz : tx)) + f.depth;
        tries.push({ f, half, at, C, cost: Math.abs(C[0] - tip[0]) + Math.abs(C[1] - tip[2]) + (res ? 1.5 : 0.3) * run });
      }
  }
  tries.sort((a, b) => a.cost - b.cost);
  const seen = new Set();
  for (const { f, half, at, C } of tries) {
    const key = `${Math.round(C[0] / grid.cell)},${Math.round(C[1] / grid.cell)}`;
    if (seen.has(key) || Math.abs(C[0] - tip[0]) + Math.abs(C[1] - tip[2]) > o.channelMax) continue;
    seen.add(key);
    if (taken.some(([x, z]) => Math.hypot(x - C[0], z - C[1]) < o.columnGap)) continue;
    // Place libre au-dehors, là où la rigole arrive (la marge de sa propre estrade, côté face, ne compte pas).
    const out = at(half[0] + off + 0.14);
    if (!free(out[0], out[1], 0.1)) continue;
    // La colonne elle-même : rien que la marge de sa propre estrade (ni une estrade voisine, ni un tapis).
    if (!free(C[0], C[1], 0.1, (x, z) => insideRect(g, x, z, o.margin + 0.01))) continue;
    if (others.some((h) => insideRect(h, C[0], C[1], 0.2)) || nearPipe(C[0], C[1])) continue;
    const n = [C[0] - at(half[0])[0], C[1] - at(half[0])[1]].map((v) => v / off);
    const [cx, cz] = local(C[0], C[1]);
    const mid = f.axis === 0 ? world(tx, cz) : world(cx, tz);
    const run = [[C[0], C[1]], mid, [T[0], T[2]]];
    const long = Math.hypot(mid[0] - C[0], mid[1] - C[1]) + Math.hypot(T[0] - mid[0], T[2] - mid[1]) > o.reservoirRun;
    if (!res || long) {
      const port = at(half[0]);
      // D'équerre jusqu'à la profondeur du but, puis de côté : la bille roule dans un caniveau vitré du
      // plateau (voir trench.js).
      const bend = at(half[0] - f.depth);
      yield { C, n, top: [C[0], portY, C[1]], port: [port[0], portY, port[1]], inside: [[bend[0], portY, bend[1]], ...inside()], ...last, overDeck: false, foot };
      continue;
    }
    if (crosses(run)) continue;
    // (Coude du tube du haut, `mid` : au droit de la colonne, à la profondeur du bout.)
    yield { C, n, top: [C[0], T[1], C[1]], mid: [mid[0], T[1], mid[1]], T, overDeck: true, foot };
  }
  // Faute de place contre la face (un faisceau de tapis longe l'estrade) : colonne debout près
  // du bout du tapis, son tube du haut enjambe les tapis voisins jusqu'au but, assez haut pour
  // passer au-dessus de leurs capots.
  if (portY < o.beltY + o.standClear || !m) return;
  const [ti, tj] = grid.toCell(tip[0], tip[2]);
  const n = Math.ceil(o.standReach / grid.cell);
  const spots = [];
  for (let i = ti - n; i <= ti + n; i++)
    for (let j = tj - n; j <= tj + n; j++) {
      const C = [i * grid.cell, j * grid.cell];
      const d = Math.hypot(C[0] - tip[0], C[1] - tip[2]);
      if (d > o.standReach || d < 0.3) continue; // un bout de rigole au sol entre le capot et la colonne
      spots.push({ C, cost: d + 0.3 * Math.hypot(C[0] - T[0], C[1] - T[2]) });
    }
  spots.sort((a, b) => a.cost - b.cost);
  // Le tube du haut entre franchement par une face : en biais, il en raserait l'arête sur des
  // décimètres. Ces places-là ne servent qu'en dernier.
  const late = [];
  const places = (function* () {
    yield* spots;
    yield* late;
  })();
  for (const { C, slant } of places) {
    if (taken.some(([x, z]) => Math.hypot(x - C[0], z - C[1]) < o.columnGap)) continue;
    if (!free(C[0], C[1], 0.1) || others.some((h) => insideRect(h, C[0], C[1], 0.2)) || nearPipe(C[0], C[1])) continue;
    // Le tube du haut ne passe au-dessus d'aucune autre estrade ; sans réserve, il s'arrête à
    // la face de la sienne (l'entrée dans l'estrade).
    let over = false;
    let port = null;
    for (let f = 0; f <= 1 && !over && !port; f += 0.02) {
      const q = [C[0] + (T[0] - C[0]) * f, C[1] + (T[2] - C[1]) * f];
      over = others.some((h) => insideRect(h, q[0], q[1], 0.1));
      if (insideRect(g, q[0], q[1])) port = q;
    }
    if (over || !port) continue;
    if (!slant) {
      const [ux, uz] = local(port[0], port[1]);
      const [cx, cz] = local(C[0], C[1]);
      const side = g.halfW - Math.abs(ux) < g.halfD - Math.abs(uz);
      const through = side ? Math.abs(tx - cx) : Math.abs(tz - cz);
      const [along, half] = side ? [uz, g.halfD] : [ux, g.halfW];
      // (Ni par un coin : elle longerait ensuite le bord du plateau, sous ce qui en déborde.)
      if (through < 0.4 * Math.hypot(tx - cx, tz - cz) || keepIn(along, half) !== along) {
        late.push({ C, slant: true });
        continue;
      }
    }
    if (slant) {
      // Rasant malgré tout : le tube entre au plus court, presque d'équerre, et file à couvert.
      const [ux, uz] = local(port[0], port[1]);
      const [cx, cz] = local(C[0], C[1]);
      const bySide = g.halfW - Math.abs(ux) < g.halfD - Math.abs(uz);
      const [along, from] = bySide ? [keepIn(cz, g.halfD), ux] : [keepIn(cx, g.halfW), uz];
      port = bySide ? world(from, along) : world(along, from);
    }
    // Dans le plateau, d'équerre : droit jusqu'à la profondeur du but, puis de côté.
    const [ux, uz] = local(port[0], port[1]);
    const bend = g.halfW - Math.abs(ux) < g.halfD - Math.abs(uz) ? world(tx, uz) : world(ux, tz);
    const entry = [[bend[0], portY, bend[1]]];
    yield { C, n: null, top: [C[0], portY, C[1]], port: [port[0], portY, port[1]], inside: [...entry, ...inside()], ...last, overDeck: false, foot };
  }
}

/** Distance (à plat) du point q au segment [a, b]. */
function segDist(a, b, q) {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
  const L2 = dx * dx + dz * dz || 1e-12;
  const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dz) / L2));
  return Math.hypot(a[0] + dx * t - q[0], a[1] + dz * t - q[1]);
}

/**
 * Rigole d'une ligne arrivée près de sa colonne de montée : du bout du tapis au pied de la
 * colonne, sur la grille (entre les autres lignes), puis la colonne et le tube du haut.
 * Points dans le sens de la bille ; `times` : instant de passage à chaque point (s), au pas du
 * tapis à plat et de la vis dans la colonne.
 */
function channelOf(l, grid, pipes, o) {
  const k = l.climb;
  if (!k || !l.arrived) return null;
  const end = l.cells[l.cells.length - 1];
  const goal = { i: grid.toCell(k.C[0], k.C[1])[0], j: grid.toCell(k.C[0], k.C[1])[1] };
  // La colonne n'est pas au centre de sa case : elle ne mord pas sur la boîte de renvoi d'un
  // tapis de la case voisine (8 cm de demi-côté).
  const own = new Set(l.cells.map(([i, j]) => grid.index(i, j)));
  for (let i = goal.i - 2; i <= goal.i + 2; i++)
    for (let j = goal.j - 2; j <= goal.j + 2; j++) {
      if (!grid.inside(i, j) || !pipes[grid.index(i, j)] || own.has(grid.index(i, j))) continue;
      const gapX = Math.max(0, Math.abs(k.C[0] - i * grid.cell) - 0.08);
      const gapZ = Math.max(0, Math.abs(k.C[1] - j * grid.cell) - 0.08);
      if (Math.hypot(gapX, gapZ) < l.ballRadius + 0.02) return null;
    }
  // Abords de la colonne : la marge de l'estrade y est franchissable (pas les autres tapis).
  const opened = [];
  for (let i = goal.i - 3; i <= goal.i + 3; i++)
    for (let j = goal.j - 3; j <= goal.j + 3; j++) {
      if (!grid.inside(i, j) || Math.hypot(i - goal.i, j - goal.j) * grid.cell > 0.4) continue;
      const q = grid.index(i, j);
      if (grid.blocked[q] && !pipes[q] && !insideRect(l.rect, i * grid.cell, j * grid.cell, o.radius)) (grid.blocked[q] = 0), opened.push(q);
    }
  const free = (i, j) => grid.inside(i, j) && (!grid.blocked[grid.index(i, j)] || (i === goal.i && j === goal.j));
  // Rigole courte (voir channelMax) : la recherche s'arrête au-delà.
  const cells = route(grid, { i: end[0], j: end[1] }, goal, -1, pipes, { ...o, costCap: (o.channelMax / grid.cell) * o.stepCost + 6 * o.turnCost });
  const ok = cells?.slice(1).every(([i, j]) => free(i, j)) && cells.length * grid.cell < o.channelMax + 2 * grid.cell;
  for (const q of opened) grid.blocked[q] = 1;
  const last = cells?.[cells.length - 1];
  if (!last || last[0] !== goal.i || last[1] !== goal.j || !ok) {
    return null;
  }
  for (const [i, j] of cells.slice(1, -1)) grid.blocked[grid.index(i, j)] = pipes[grid.index(i, j)] = 1;
  const y = o.beltY + l.ballRadius;
  const m = l.maze.points;
  const tip = l.kind === 'feed' ? m[m.length - 1] : m[0];
  const floor = [[tip[0], y, tip[2]], ...cells.slice(1, -1).map(([i, j]) => [i * grid.cell, y, j * grid.cell]), [k.C[0], y, k.C[1]]];
  // Points utiles seulement (les coudes).
  const corners = floor.filter((p, i) => {
    if (i === 0 || i === floor.length - 1) return true;
    const [a, b] = [floor[i - 1], floor[i + 1]];
    return Math.abs((p[0] - a[0]) * (b[2] - p[2]) - (p[2] - a[2]) * (b[0] - p[0])) > 1e-9;
  });
  return finishChannel(l, k, corners, cells.slice(1, -1), o);
}

/** Rigole complète d'après son tracé au sol `corners` : montée, entrée dans l'estrade, horaire. */
function finishChannel(l, k, corners, cells, o) {
  let path = k.overDeck ? [...corners, k.top, k.mid, k.T] : [...corners, k.top, k.port, ...k.inside, ...(k.up ?? [])];
  path = path.filter((p, i) => i === 0 || Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1], p[2] - path[i - 1][2]) > 1e-6);
  if (l.kind !== 'feed') path.reverse();
  const points = fillet(path, 0.1);
  const times = [0];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const flat = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const rise = Math.abs(b[1] - a[1]);
    times.push(times[i - 1] + (rise > flat ? Math.hypot(flat, rise) / o.riserSpeed : Math.hypot(flat, rise) / o.speed));
  }
  // `span` : à découvert ; `cover` : sous le plancher de l'estrade (après pour l'alimentation,
  // avant pour le retour) ; `total` : les deux.
  const span = times[times.length - 1];
  const cover = (k.cover ?? 0) / o.speed;
  return { points, times, span, cover, total: span + cover, cells, climb: k, fork: forkOf(points, times, k.C, o.beltY + l.ballRadius) };
}

/** Point d'une rigole juste au-dessus du pied de sa colonne : les échanges (exchange.js) l'y rejoignent par le bas. */
function forkOf(points, times, C, y0) {
  let best = 0;
  points.forEach((p, i) => {
    const d = (q) => Math.hypot(q[0] - C[0], q[2] - C[1]) * 10 + Math.abs(q[1] - y0 - 0.1);
    if (d(p) < d(points[best])) best = i;
  });
  return { u: times[best], at: points[best] };
}

/**
 * Ligne sans rigole possible au sol (trop loin, ou des tapis en travers) : la bille plonge au bout de son
 * tapis dans une tranchée vitrée, passe sous les autres et ressort au pied de sa colonne.
 */
function plungeOf(l, clear) {
  const m = l.maze.points;
  const tip = l.kind === 'feed' ? m[m.length - 1] : m[0];
  const from = l.kind === 'feed' ? m[m.length - 2] : m[1];
  // Elle quitte la bande dans son élan, passé le capot.
  const len = Math.hypot(tip[0] - from[0], tip[2] - from[2]) || 1;
  const [ux, uz] = [(tip[0] - from[0]) / len, (tip[2] - from[2]) / len];
  // Tout droit si possible ; sinon un peu plus loin, ou d'équerre, entre les tapis voisins.
  const ways = [0.2, 0.26, 0.32, 0.45, 0.6].map((d) => [[d, 0]]);
  for (const d of [0.2, 0.28, 0.4]) for (const w of [0.2, -0.2, 0.34, -0.34, 0.5, -0.5]) ways.push([[d, 0], [d, w]]);
  const way = ways.map((w) => w.map(([d, a]) => [tip[0] + ux * d - uz * a, tip[2] + uz * d + ux * a])).find((w) => {
    // (Près du bout de sa bande, les voisines sont à leur place : seule la suite compte.)
    const run = [[tip[0], tip[2]], ...w];
    return clear(w[w.length - 1]) && run.every((q, i) => !i || [0.25, 0.5, 0.75, 1].every((f) => {
      const p = q.map((v, c) => run[i - 1][c] + (v - run[i - 1][c]) * f);
      return Math.hypot(p[0] - tip[0], p[1] - tip[2]) < 0.19 || clear(p);
    }));
  });
  return way && { tip, way };
}

/** Rigole de cette ligne-là, de ce plongeon (`plungeOf`) à la colonne `l.climb`. */
function trenchOf(l, { tip, way }, ditches, o) {
  const k = l.climb;
  const drop = way[way.length - 1];
  const ditch = ditches.dig(drop, k.C);
  if (!ditch) return null;
  const y = o.beltY + l.ballRadius;
  const ch = finishChannel(l, k, [[tip[0], y, tip[2]], ...way.map(([x, z]) => [x, y, z]), ...ditch.path.map(([x, z]) => [x, ditch.y, z])], [], o);
  ch.ditch = { flat: ditch.path.map(([x, z]) => [x, ditch.y, z]), y: ditch.y, ball: l.ballRadius };
  return ch;
}

/** Vrai si (x, z) est dans l'emprise orientée g, élargie de `pad`. */
function insideRect(g, x, z, pad = 0) {
  const c = Math.cos(g.yaw);
  const s = Math.sin(g.yaw);
  const dx = x - g.center[0];
  const dz = z - g.center[1];
  return Math.abs(c * dx - s * dz) < g.halfW + pad && Math.abs(s * dx + c * dz) < g.halfD + pad;
}

/** Position (et vitesse) de la bille dans la rigole, `u` secondes après son entrée. */
export function channelAt(ch, u, p, vel) {
  const { points, times } = ch;
  const i = Math.max(1, Math.min(times.length - 1, upperBound(times, u, (x) => x)));
  const [a, b] = [points[i - 1], points[i]];
  const dt = times[i] - times[i - 1] || 1;
  const f = Math.max(0, Math.min(1, (u - times[i - 1]) / dt));
  for (let c = 0; c < 3; c++) {
    p[c] = a[c] + (b[c] - a[c]) * f;
    vel[c] = (b[c] - a[c]) / dt;
  }
}

/**
 * Chemin d'une case à une autre sur la grille, par pas d'une case le long de x ou de z
 * (A* sur les états case × direction). Un coude coûte cher : le chemin est fait de longs
 * tronçons droits. Longer un tuyau déjà posé coûte un peu moins : les lignes qui vont au
 * même endroit se rangent en faisceau, comme les pistes d'un circuit imprimé.
 * @param heading direction imposée au départ (indice dans STEPS), ou −1
 */
const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1]]; // vers la droite, la gauche, le public, le fond de scène

// Tableaux de travail de l'A*, réutilisés d'un tracé à l'autre : un tampon de génération dit
// si une entrée date du tracé en cours (sans quoi il faudrait tout remettre à l'infini).
let work = null;
function workspace(states) {
  if (!work || work.cost.length < states) work = { accept: new Uint32Array(states >> 2), cost: new Float32Array(states), prev: new Int32Array(states), stamp: new Uint32Array(states), jump: new Uint8Array(states), gen: 0, keys: new Float64Array(1 << 16), vals: new Int32Array(1 << 16) };
  work.gen++;
  return work;
}

/**
 * @param jam congestion (négociation, voir layoutSteps) : { usage, history, pressure } ; une
 *   case déjà prise par d'autres lignes coûte (1 + history) × (1 + pressure × usage) au lieu de 1
 * @param zone autres arrivées acceptées (indices de cases) : le tour de l'estrade, où la ligne
 *   peut aussi plonger si le pied visé est hors d'atteinte (`to` guide seulement la recherche)
 */
function route(grid, from, to, heading, pipes, o, jam = null, zone = null, noCross = null, via = null) {
  if (via?.length) return routeVia(grid, from, to, heading, pipes, o, jam, zone, noCross, via);
  const { size, half, blocked, index } = grid;
  const goal = index(to.i, to.j);
  const W = workspace(size * size * 4);
  const { cost, prev, stamp, jump, gen } = W;
  const costAt = (s) => (stamp[s] === gen ? cost[s] : Infinity);
  // Arrivées acceptées, en table : testées à chaque case visitée.
  const { accept } = W;
  if (zone) for (const k of zone) accept[k] = gen;
  const { stepCost, turnCost, bundle } = o;
  const costCap = o.costCap ?? Infinity;
  const [ti, tj] = [to.i, to.j];
  // Tas binaire sur tableaux typés (clé, état), agrandi au besoin.
  let keys = W.keys;
  let vals = W.vals;
  let count = 0;
  const push = (f, state) => {
    if (count === keys.length) {
      const k2 = new Float64Array(keys.length * 2);
      const v2 = new Int32Array(keys.length * 2);
      k2.set(keys);
      v2.set(vals);
      keys = W.keys = k2;
      vals = W.vals = v2;
    }
    let q = count++;
    while (q > 0) {
      const parent = (q - 1) >> 1;
      if (keys[parent] <= f) break;
      keys[q] = keys[parent];
      vals[q] = vals[parent];
      q = parent;
    }
    keys[q] = f;
    vals[q] = state;
  };
  let topKey = 0;
  const pop = () => {
    topKey = keys[0];
    const top = vals[0];
    const f = keys[--count];
    const v = vals[count];
    let q = 0;
    for (;;) {
      let c = 2 * q + 1;
      if (c >= count) break;
      if (c + 1 < count && keys[c + 1] < keys[c]) c++;
      if (keys[c] >= f) break;
      keys[q] = keys[c];
      vals[q] = vals[c];
      q = c;
    }
    keys[q] = f;
    vals[q] = v;
    return top;
  };
  // Reste à parcourir, sans surestimer : la distance, et un coude si l'arrivée n'est pas dans l'alignement.
  // Pendant la négociation, l'estimation est majorée (A* pondéré) : un tracé un peu moins court,
  // trouvé bien plus vite, suffit tant que les lignes se cherchent encore.
  const greed = jam || o.hurry ? o.greed : 1;
  const ahead = (i, j) => greed * ((Math.abs(i - ti) + Math.abs(j - tj)) * stepCost + (i !== ti && j !== tj ? turnCost : 0));
  const start = index(from.i, from.j);
  for (let d = 0; d < 4; d++) {
    if (heading >= 0 && d !== heading) continue;
    const s0 = start * 4 + d;
    cost[s0] = 0;
    prev[s0] = -1;
    stamp[s0] = gen;
    push(ahead(from.i, from.j), s0);
  }
  let end = -1;
  let nearest = Infinity;
  let fallback = -1;
  while (count) {
    const state = pop();
    const f = topKey;
    const at = state >> 2;
    const dir = state & 3;
    const i = (at % size) - half;
    const j = Math.floor(at / size) - half;
    const here = costAt(state);
    if (f > here + ahead(i, j) + 1e-4) continue; // entrée périmée
    if (f > costCap) break; // au-delà du coût admis : pas de chemin
    if (at === goal || accept[at] === gen) {
      end = state;
      break;
    }
    // Arrivée hors d'atteinte : on retiendra la case atteinte la plus proche de l'instrument.
    const away = (i - ti) * (i - ti) + (j - tj) * (j - tj);
    if (away < nearest) {
      nearest = away;
      fallback = state;
    }
    for (let d = 0; d < 4; d++) {
      if ((d ^ 1) === dir) continue; // pas de demi-tour sur place
      const ni = i + STEPS[d][0];
      const nj = j + STEPS[d][1];
      if (ni < -half || ni > half || nj < -half || nj > half) continue;
      const next = (nj + half) * size + ni + half;
      if (blocked[next] && next !== goal) continue;
      // Voisine d'un tuyau, de part ou d'autre du sens de marche : pas moins cher (hors de la
      // scène, il n'y a pas de tuyau : les voisines hors grille comptent pour vides).
      const beside = (d < 2 ? (nj < half && pipes[next + size]) || (nj > -half && pipes[next - size]) : (ni < half && pipes[next + 1]) || (ni > -half && pipes[next - 1])) ? bundle : 0;
      const step = jam ? (1 + jam.history[next]) * (1 + jam.pressure * jam.usage[next]) : 1;
      const c = here + step - beside + (d !== dir ? turnCost : 0);
      const ns = next * 4 + d;
      if (c >= costAt(ns)) continue;
      cost[ns] = c;
      prev[ns] = state;
      stamp[ns] = gen;
      jump[ns] = 1;
      push(c + ahead(ni, nj), ns);
    }
    // Pont en dos d'âne (voir bridgeAt) : par-dessus un faisceau de tapis droits, perpendiculaires.
    if (noCross)
      for (let d = 0; d < 4; d++) {
        if ((d ^ 1) === dir) continue;
        const n = bridgeAt(grid, pipes, noCross, i, j, d, o);
        if (!n) continue;
        const ni = i + STEPS[d][0] * n;
        const nj = j + STEPS[d][1] * n;
        const c = here + n + o.bridgeCost + (d !== dir ? o.turnCost : 0);
        const ns = index(ni, nj) * 4 + d;
        if (c >= costAt(ns)) continue;
        cost[ns] = c;
        prev[ns] = state;
        stamp[ns] = gen;
        jump[ns] = n;
        push(c + ahead(ni, nj), ns);
      }
  }
  if (end < 0) end = fallback;
  if (end < 0) return null;
  const cells = [];
  const spans = []; // ponts : [indice (depuis la fin) de la case d'arrivée, longueur du saut]
  for (let state = end; state >= 0; state = stamp[state] === gen ? prev[state] : -1) {
    const ci = ((state >> 2) % size) - half;
    const cj = Math.floor((state >> 2) / size) - half;
    const n = stamp[state] === gen ? jump[state] : 1;
    if (n > 1 && prev[state] >= 0) {
      const [dx, dy] = STEPS[state & 3];
      spans.push([cells.length, n]);
      for (let q = 0; q < n; q++) cells.push([ci - dx * q, cj - dy * q]);
    } else cells.push([ci, cj]);
  }
  cells.reverse();
  // Ponts : première case de la rampe de montée, longueur totale (rampes et tablier).
  cells.bridges = spans.map(([k, n]) => ({ start: cells.length - 1 - k - (n - 1), length: n }));
  return cells;
}

/**
 * Tracé par des points de passage, l'un après l'autre. La ligne ne repasse pas sur ses propres cases ;
 * un point hors d'atteinte est sauté (la vue le signale, voir `missed` dans planTrunkSteps).
 */
function routeVia(grid, from, to, heading, pipes, o, jam, zone, noCross, via) {
  const own = [];
  const cells = [];
  const bridges = [];
  let at = from;
  let dir = heading;
  let cut = false;
  const legs = [...via.map(([x, z]) => freeCell(grid, x, z)).filter(Boolean), null];
  for (const goal of legs) {
    if (goal && goal.i === at.i && goal.j === at.j) continue;
    const leg = goal ? route(grid, at, goal, dir, pipes, o, jam, null, noCross) : route(grid, at, to, dir, pipes, o, jam, zone, noCross);
    if (!leg || leg.length < 2) {
      if (goal) continue;
      cut = true;
      break;
    }
    const end = leg[leg.length - 1];
    if (goal && (end[0] !== goal.i || end[1] !== goal.j)) continue;
    const shift = Math.max(0, cells.length - 1);
    for (const b of leg.bridges) bridges.push({ start: b.start + shift, length: b.length });
    cells.push(...(cells.length ? leg.slice(1) : leg));
    if (!goal) break;
    // (La dernière case reste libre : la suite en repart.)
    for (const [i, j] of leg.slice(0, -1)) {
      const k = grid.index(i, j);
      if (!grid.blocked[k]) (grid.blocked[k] = 1), own.push(k);
    }
    at = { i: end[0], j: end[1] };
    dir = -1; // (pas de demi-tour sur place : la case d'où l'on vient est prise)
  }
  for (const k of own) grid.blocked[k] = 0;
  // Le détour enferme la ligne : arriver compte plus que passer par là (la vue signale les points manqués).
  const tip = cells[cells.length - 1];
  const there = tip && ((tip[0] === to.i && tip[1] === to.j) || zone?.has(grid.index(tip[0], tip[1])));
  if (cut || cells.length < 2 || !there) {
    const direct = route(grid, from, to, heading, pipes, o, jam, zone, noCross);
    if (direct || cells.length < 2) return direct;
  }
  cells.bridges = bridges;
  return cells;
}

/**
 * Pont en dos d'âne d'un tapis par-dessus d'autres, depuis la case (i, j) dans la direction d :
 * `o.ramp` cases de montée, libres ; le tablier, au-dessus d'un à trois tapis voisins et
 * parallèles, tous perpendiculaires et droits à cet endroit (pas un coude, ni la machine d'un
 * bout ou un autre pont : `noCross`) ; `o.ramp` cases de descente, libres.
 * @returns le nombre de cases du saut (0 si impossible)
 */
function bridgeAt(grid, pipes, noCross, i, j, d, o) {
  const [dx, dy] = STEPS[d];
  const [px, py] = [dy, dx]; // de part et d'autre du tablier, le long des tapis franchis
  const k = o.ramp;
  const cellAt = (q) => {
    const ci = i + dx * q;
    const cj = j + dy * q;
    return grid.inside(ci, cj) ? grid.index(ci, cj) : -1;
  };
  // (Sans tapis juste après la rampe, rien à franchir : le cas de presque toutes les cases.)
  const first = cellAt(k + 1);
  if (first < 0 || !pipes[first]) return 0;
  for (let q = 1; q <= k; q++) {
    const c = cellAt(q);
    if (c < 0 || grid.blocked[c] || (q > 2 && grid.low[c])) return 0;
  }
  let m = 0;
  for (let q = k + 1; q <= k + 3; q++) {
    const c = cellAt(q);
    if (c < 0 || !pipes[c]) break;
    const ci = i + dx * q;
    const cj = j + dy * q;
    const side = (s) => grid.inside(ci + px * s, cj + py * s) && pipes[grid.index(ci + px * s, cj + py * s)];
    if (noCross[c] || !side(1) || !side(-1)) return 0;
    m++;
  }
  if (!m) return 0;
  for (let q = k + m + 1; q <= 2 * k + m; q++) {
    const c = cellAt(q);
    if (c < 0 || grid.blocked[c] || (q < 2 * k + m - 1 && grid.low[c])) return 0;
  }
  return 2 * k + m;
}

/** Cases d'une ligne, avec ses ponts décalés de `shift` (voir route). */
function withBridges(cells, bridges, shift) {
  cells.bridges = (bridges ?? []).map((b) => ({ start: b.start + shift, length: b.length }));
  return cells;
}

/** Empreinte d'une scène pour la mémoire des tracés : plateau, départs et pieds des lignes. */
function signature(ensemble, all, orders) {
  const text = JSON.stringify([ensemble.stageRadius.toFixed(3), orders, all.map((l) => [l.instrument, l.kind, l.foot.map((v) => v.toFixed(3)), ...(l.via ?? [])])]);
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36) + all.length;
}

/** Tracé d'une ligne : ses tronçons droits, de la tourelle au pied de l'estrade, à hauteur de la bande. */
function trace(cells, grid, o) {
  // Ponts en dos d'âne : pied de la rampe, haut de la rampe, de part et d'autre du tablier.
  const lift = new Map();
  for (const b of cells.bridges ?? []) {
    const m = b.length - 2 * o.ramp;
    const top = o.beltY + o.bridgeRise;
    // Les deux premières et les deux dernières cases de la rampe restent à plat : un coude
    // juste avant le pont garde sa boîte de renvoi au sol (l'arrondi du pied de rampe déborde).
    lift.set(b.start + 1, o.beltY);
    lift.set(b.start + o.ramp - 1, top);
    lift.set(b.start + o.ramp + m, top);
    lift.set(Math.min(cells.length - 1, b.start + b.length - 2), o.beltY);
  }
  // Seuls les coins comptent : les cases alignées forment un tronçon droit.
  const turn = (c, q) => q > 0 && q < cells.length - 1 && (c[0] - cells[q - 1][0]) * (cells[q + 1][1] - c[1]) !== (c[1] - cells[q - 1][1]) * (cells[q + 1][0] - c[0]);
  const corners = cells.map((c, q) => [c, q]).filter(([c, q]) => q === 0 || q === cells.length - 1 || lift.has(q) || turn(c, q));
  const at = ([i, j], q) => [i * grid.cell, lift.get(q) ?? o.beltY, j * grid.cell];
  const pts = corners.map(([c, q]) => at(c, q));
  const bends = corners.filter(([c, q]) => turn(c, q)).map(([c, q]) => at(c, q));
  return { points: smoothJoints(pts, Math.min(0.07, o.cell * 0.42)), turns: bends.length, corners: bends };
}

/**
 * Coudes d'un tapis : sommet du coin, abscisse du milieu de l'arrondi, directions d'entrée et
 * de sortie (dans le sens de la bande). La vue les couvre d'une boîte de renvoi d'angle.
 */
function bendsOf(path, corners) {
  return corners.map((at) => {
    let best = 0;
    let d = Infinity;
    path.points.forEach((p, i) => {
      const e = Math.hypot(p[0] - at[0], p[2] - at[2]);
      if (e < d) [d, best] = [e, i];
    });
    const s = path.cum[best];
    return { at, s, in: path.tangentAt(Math.max(0, s - 0.1)), out: path.tangentAt(Math.min(path.length, s + 0.1)) };
  });
}

/** Raccourcit de `cut` le bout d'un tapis, côté instrument (faux s'il tomberait dans un coude ou une pente). */
function shorten(l, { maze, bends }, cut) {
  const end = l.kind === 'feed' ? maze.length - cut : cut;
  const [a, b] = l.kind === 'feed' ? [end - 0.3, end + 0.02] : [end - 0.02, end + 0.3];
  if (maze.length - cut < 1.4 || a < 0 || b > maze.length || bends.some((q) => Math.abs(q.s - end) < 0.34)) return false;
  const [p, q, r] = [maze.pointAt(a), maze.pointAt(end), maze.pointAt(b)];
  if (Math.abs(p[1] - r[1]) > 1e-3 || Math.abs((q[0] - p[0]) * (r[2] - q[2]) - (q[2] - p[2]) * (r[0] - q[0])) > 1e-6) return false;
  const inner = maze.points.filter((_, i) => (l.kind === 'feed' ? maze.cum[i] < end - 1e-3 : maze.cum[i] > end + 1e-3));
  l.maze = polyline(l.kind === 'feed' ? [...inner, q] : [q, ...inner]);
  const shift = l.kind === 'feed' ? 0 : cut;
  l.bends = bends.map((x) => ({ ...x, s: x.s - shift })).filter((x) => x.s > 0 && x.s < l.maze.length);
  return true;
}

/** Arrondit les coudes d'une polyligne. */
function smoothJoints(points, radius) {
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [A, B, C] = [out[out.length - 1], points[i], points[i + 1]];
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
    const w = [C[0] - B[0], C[1] - B[1], C[2] - B[2]];
    const cos = (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (Math.hypot(...u) * Math.hypot(...w) || 1);
    // Dos d'âne : les changements de pente s'arrondissent largement.
    if (Math.abs(u[1]) > 1e-6 || Math.abs(w[1]) > 1e-6) out.push(...fillet([A, B, C], 0.35, 0.025).slice(1, -1));
    else if (cos > 0.9) out.push(B);
    else out.push(...fillet([A, B, C], radius, 0.025).slice(1, -1));
  }
  out.push(points[points.length - 1]);
  return out;
}

/**
 * Un essai de tracé, dans l'ordre donné. Chaque ligne commence par un tronçon droit vers
 * le fond de scène, réservé d'avance : aucune ne peut boucher la sortie de sa voisine.
 * @returns les lignes tracées (avec leurs cases), et une note : le nombre de lignes
 *   arrivées au pied de leur estrade, puis la brièveté de l'ensemble
 */
function* layoutSteps(footprints, floor, banks, sequence, o) {
  const grid = { ...floor, blocked: floor.blocked.slice(), low: floor.low.slice() };
  const pipes = new Uint8Array(grid.blocked.length); // cases occupées par un tuyau
  const mark = (cells) => {
    for (const [i, j] of cells) grid.blocked[grid.index(i, j)] = pipes[grid.index(i, j)] = 1;
  };
  // Départs : alignés sur la rangée de chaque banc, dans l'ordre des arrivées (de gauche à droite).
  // La machine du banc est au bout extérieur de sa rangée (côté coulisse), si la place le permet.
  const stubs = new Map();
  const engines = [];
  for (const { order, i0, j0, side } of banks) {
    const hubs = order.map((_, k) => i0 + Math.round((k - (order.length - 1) / 2) * o.pitch));
    const engine = hubs.length ? placeEngine(grid, Math.min(...hubs), Math.max(...hubs), j0, o, side) : null;
    if (engine) engines.push(engine);
    order.forEach((l, k) => {
      const i = hubs[k];
      const stub = Array.from({ length: o.lead + 1 }, (_, q) => [i, j0 - q]);
      // (Les machines du départ dépassent 80 cm : pas sous une lame ni sous le grand huit.)
      if (stub.every(([a, b]) => grid.inside(a, b) && !grid.blocked[grid.index(a, b)] && !grid.low[grid.index(a, b)])) stubs.set(l, stub);
      else o.debug?.(`départ bouché : #${l.instrument} ${l.kind}`);
    });
  }
  for (const stub of stubs.values()) mark(stub);

  // Négociation (comme pour les pistes d'un circuit imprimé) : toutes les lignes sont d'abord
  // tracées en ayant le droit de partager une case, puis celles qui en partagent une sont
  // retracées, encore et encore, en rendant les cases disputées de plus en plus chères (et
  // durablement plus chères celles qui l'ont souvent été). Les lignes finissent par se
  // répartir l'espace d'elles-mêmes, sans que l'ordre de tracé décide de qui passe.
  const n = grid.blocked.length;
  const usage = new Uint8Array(n);
  const jam = { usage, history: new Float32Array(n), pressure: o.pressure };
  const at = ([i, j]) => grid.index(i, j);
  const todo = sequence.filter((l) => stubs.has(l));
  const taken = new Set();
  const goals = new Map();
  for (const l of todo) {
    // Deux lignes n'arrivent pas sur la même case.
    const to = freeCell(grid, l.foot[0], l.foot[1], taken);
    if (to) taken.add(grid.index(to.i, to.j));
    goals.set(l, to);
  }
  // Arrivées acceptées de chaque ligne : tout le tour de son estrade (voir zoneOf), et la part
  // de ce tour proche de son pied (voir la retouche après la pose).
  const zones = new Map();
  const nearZones = new Map();
  // Cases accessibles depuis les départs (sans les autres lignes) : une estrade cernée par
  // d'autres gradins n'a pas de tour libre ; on élargit alors son tour jusqu'à en atteindre
  // un bord libre, et la bille file à couvert sous l'estrade voisine.
  const open = new Uint8Array(n);
  const flood = [];
  for (const stub of stubs.values()) {
    const [i, j] = stub[stub.length - 1];
    for (const [di, dj] of STEPS) if (grid.inside(i + di, j + dj) && !grid.blocked[grid.index(i + di, j + dj)]) flood.push(grid.index(i + di, j + dj));
  }
  for (const k of flood) open[k] = 1;
  while (flood.length) {
    const k = flood.pop();
    const i = k % grid.size;
    const j = (k - i) / grid.size;
    for (const [di, dj] of STEPS) {
      const ni = i + di;
      const nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= grid.size || nj >= grid.size) continue;
      const q = nj * grid.size + ni;
      if (!open[q] && !grid.blocked[q]) (open[q] = 1), flood.push(q);
    }
  }
  const reachable = (zone) => [...zone].some((k) => open[k]);
  for (const l of todo) {
    const rect = l.zone ?? footprints[l.instrument];
    let full = zoneOf(grid, rect, o);
    for (let band = 4; rect && !reachable(full) && band <= 64; band *= 2) full = zoneOf(grid, rect, o, band);
    zones.set(l, full);
    const dive = l.dive ? grid.toCell(l.dive[0], l.dive[1]) : null;
    const near = new Set();
    if (dive) for (const k of full) if (Math.hypot((k % grid.size) - grid.half - dive[0], Math.floor(k / grid.size) - grid.half - dive[1]) * grid.cell <= o.near) near.add(k);
    nearZones.set(l, near);
    // Pied cerné loin à l'intérieur d'un massif d'estrades : la case visée est la plus proche
    // du pied sur le bord accessible de son tour élargi.
    if (!goals.get(l)) {
      let to = null;
      for (const k of full) {
        if (!open[k]) continue;
        const i = (k % grid.size) - grid.half;
        const j = Math.floor(k / grid.size) - grid.half;
        const d = Math.hypot(i * grid.cell - l.foot[0], j * grid.cell - l.foot[1]);
        if (!to || d < to.d) to = { i, j, d };
      }
      goals.set(l, to);
    }
  }
  const reaches = (l, r, zone) => {
    const to = goals.get(l);
    const end = r?.[r.length - 1];
    return !!end && ((end[0] === to.i && end[1] === to.j) || zone.has(at(end)));
  };
  const tipOf = (l) => {
    const stub = stubs.get(l);
    return { i: stub[stub.length - 1][0], j: stub[stub.length - 1][1] };
  };
  const paths = new Map();
  const touch = (cells, d) => {
    for (const c of cells) usage[at(c)] += d;
  };
  const lay = (l) => {
    const old = paths.get(l);
    if (old) touch(old.slice(1), -1);
    const to = goals.get(l);
    const r = to && route(grid, tipOf(l), to, 3, usage, o, jam, zones.get(l), null, l.via);
    paths.set(l, r);
    if (r) touch(r.slice(1), 1);
  };
  for (const l of todo) {
    lay(l);
    yield;
  }
  let fewest = Infinity;
  let stale = 0;
  for (let round = 0; round < o.negotiate; round++) {
    const clash = todo.filter((l) => paths.get(l)?.some((c, k) => k > 0 && usage[at(c)] > 1));
    if (!clash.length) break;
    // Plus de progrès depuis quelques tours : les conflits restants ne se régleront pas (deux
    // lignes qui doivent se croiser) ; la pose définitive les départage.
    if (clash.length < fewest) [fewest, stale] = [clash.length, 0];
    else if (++stale >= o.patience) break;
    for (const l of clash) for (const c of paths.get(l)) if (usage[at(c)] > 1) jam.history[at(c)] += o.memory;
    jam.pressure *= o.pressureGrowth;
    for (const l of clash) {
      lay(l);
      yield;
    }
  }

  // Pose définitive, dans l'ordre de priorité : une ligne garde son tracé négocié s'il est libre ;
  // sinon (rare) elle est retracée entre celles déjà posées, et s'arrête au plus près si la place manque.
  const lines = [];
  let arrived = 0;
  let length = 0;
  let turns = 0; // tours de dégagement qui ont servi
  // Cases qu'aucun pont ne franchit : dessous trop bas (floorGrid), départs (leurs machines), bouts de ligne, ponts.
  const noCross = Uint8Array.from(grid.low);
  for (const stub of stubs.values()) for (const c of stub) noCross[at(c)] = 1;
  const seal = (cells) => {
    for (const c of cells.slice(-4)) noCross[at(c)] = 1;
    for (const b of cells.bridges ?? []) for (let q = b.start - 1; q <= b.start + b.length; q++) if (cells[q]) noCross[at(cells[q])] = 1;
  };
  const bridged = (l, fn) => fn(noCross);
  const bare = o.mend ? { blocked: grid.blocked.slice(), pipes: pipes.slice(), noCross: noCross.slice() } : null; // avant la pose
  for (const l of todo) {
    const stub = stubs.get(l);
    const to = goals.get(l);
    let rest = paths.get(l);
    rest = !rest || rest.slice(1).some((c) => grid.blocked[at(c)] && !(c[0] === to.i && c[1] === to.j)) ? to && bridged(l, (nc) => route(grid, tipOf(l), to, 3, pipes, o, null, zones.get(l), nc, l.via)) : rest;
    if (!rest || rest.length < 2) {
      o.debug?.(`sans tracé : #${l.instrument} ${l.kind}, départ ${JSON.stringify(tipOf(l))}, arrivée ${JSON.stringify(to)}`);
      continue;
    }
    mark(rest);
    seal(rest);
    const end = rest[rest.length - 1];
    const ok = (end[0] === to.i && end[1] === to.j) || zones.get(l).has(at(end));
    if (ok) arrived++;
    length += rest.length + (rest.bridges?.length ?? 0) * o.bridgeCost;
    lines.push({ ...l, port: l, cells: withBridges([...stub.slice(0, -1), ...rest], rest.bridges, stub.length - 1), rest, arrived: ok });
    yield;
  }
  if (bare && arrived < todo.length) {
    const count = (list) => list.filter((q) => q.arrived).length;
    /** Remet le sol à nu, puis y repose ces lignes. */
    const relay = (list) => {
      grid.blocked.set(bare.blocked);
      pipes.set(bare.pipes);
      noCross.set(bare.noCross);
      for (const q of list) mark(q.rest), seal(q.rest);
    };
    const laid = (l, rest) => {
      const stub = stubs.get(l);
      return { ...l, port: l, cells: withBridges([...stub.slice(0, -1), ...rest], rest.bridges, stub.length - 1), rest, arrived: reaches(l, rest, zones.get(l)) };
    };
    // Croiser une voisine coûte cher, sans être interdit, et de plus en plus là où l'on se dispute.
    const spite = { usage: new Uint8Array(n), history: new Float32Array(n), pressure: 6 };
    const quick = { ...o, hurry: true };
    const swap = (a, b) => {
      const mine = stubs.get(a);
      stubs.set(a, stubs.get(b));
      stubs.set(b, mine);
    };
    /** Trace `l` comme si elle était presque seule, puis les lignes qu'elle dérange (et `also`) autour d'elle. */
    const push = function* (from, l, also = null) {
      const others = from.filter((q) => q.port !== l && q.port !== also);
      relay([]);
      spite.usage.fill(0);
      for (const q of others) for (const c of q.rest.slice(1)) spite.usage[at(c)] = 1;
      const way = route(grid, tipOf(l), goals.get(l), 3, spite.usage, o, spite, zones.get(l), null, l.via);
      yield;
      if (!way || way.length < 2 || !reaches(l, way, zones.get(l))) return null;
      const mine = new Set(way.map(at));
      const kept = others.filter((q) => !q.rest.some((c, k) => k > 0 && mine.has(at(c))));
      const moved = others.filter((q) => !kept.includes(q)).map((q) => q.port);
      const list = [...kept, laid(l, way)];
      relay(list);
      for (const m of also ? [also, ...moved] : moved) {
        const r = bridged(m, (nc) => route(grid, tipOf(m), goals.get(m), 3, pipes, quick, null, zones.get(m), nc, m.via));
        yield;
        if (!r || r.length < 2) continue;
        list.push(laid(m, r));
        mark(r);
        seal(r);
      }
      return { list, moved, way, score: count(list) * 100 + list.length };
    };
    let now = [...lines];
    let bestNow = { list: now, score: count(now) * 100 + now.length, stubs: new Map(stubs) };
    // (Un nombre de tours fixe, et non un temps : le tracé ne dépend pas de la vitesse de l'ordinateur.)
    for (let turn = 0; turn < o.mendings && turn - turns < o.tenacity && count(bestNow.list) < todo.length; turn++) {
      const waiting = todo.filter((l) => goals.get(l) && !now.some((q) => q.port === l && q.arrived));
      if (!waiting.length) break;
      const l = waiting[turn % waiting.length];
      let pick = yield* push(now, l);
      if (!pick) continue;
      const disputed = pick;
      // Deux départs dans le mauvais ordre se croisent forcément : on essaie aussi de les échanger.
      const here = stubs.get(l)[0][0];
      const near = todo.filter((m) => m !== l && Math.abs(stubs.get(m)[0][0] - here) <= 2 * o.pitch && stubs.get(m)[0][1] === stubs.get(l)[0][1]);
      for (const m of new Set([...disputed.moved.slice(0, 4), ...near])) {
        if (count(pick.list) > count(now)) break;
        swap(l, m);
        const other = yield* push(now, l, m);
        swap(l, m);
        if (other && other.score > pick.score) pick = { ...other, m };
      }
      if (pick.m) swap(l, pick.m);
      for (const q of now) if (disputed.moved.includes(q.port)) for (const c of q.rest) if (disputed.way.some((w) => w[0] === c[0] && w[1] === c[1])) spite.history[at(c)] += 1.5;
      now = pick.list;
      if (pick.score > bestNow.score) (turns = turn + 1), bestNow = { list: now, score: pick.score, stubs: new Map(stubs) };
    }
    for (const [l, stub] of bestNow.stubs) stubs.set(l, stub);
    bestNow = bestNow.list;
    relay(bestNow);
    lines.splice(0, lines.length, ...bestNow);
    arrived = count(lines);
    length = lines.reduce((s, q) => s + q.rest.length + (q.rest.bridges?.length ?? 0) * o.bridgeCost, 0);
  }
  // Retouche : une ligne arrivée loin du pied de sa colonne (la bille passerait à couvert sous
  // l'estrade sur des mètres) est retracée entre les autres jusqu'aux abords du pied ; le nouveau
  // tracé n'est gardé que s'il y arrive.
  for (const line of lines) {
    const l = line.port;
    const near = nearZones.get(l);
    if (!line.arrived || !l.dive || !near.size) continue;
    const end = line.rest[line.rest.length - 1];
    if (near.has(at(end))) continue;
    // Ses cases, sauf celles des tapis qu'elle franchit par un pont.
    const over = new Set();
    for (const b of line.rest.bridges ?? []) for (let q = b.start + o.ramp; q < b.start + b.length - o.ramp; q++) over.add(q);
    const own = line.rest.filter((_, q) => q > 0 && !over.has(q));
    for (const [i, j] of own) grid.blocked[at([i, j])] = pipes[at([i, j])] = 0;
    const [di, dj] = grid.toCell(l.dive[0], l.dive[1]);
    const r = bridged(l, (nc) => route(grid, tipOf(l), { i: di, j: dj }, 3, pipes, o, null, near, nc, l.via));
    const ok = r && near.has(at(r[r.length - 1])) && r.slice(1).every((c) => !grid.blocked[at(c)]);
    if (ok) {
      mark(r);
      seal(r);
      length += r.length - line.rest.length + ((r.bridges?.length ?? 0) - (line.rest.bridges?.length ?? 0)) * o.bridgeCost;
      line.rest = r;
      line.cells = withBridges([...stubs.get(l).slice(0, -1), ...r], r.bridges, stubs.get(l).length - 1);
    } else {
      mark(line.rest);
      seal(line.rest);
    }
    yield;
  }
  for (const line of lines) delete line.rest;
  return { lines, grid, pipes, engines, banks, turns, score: arrived * 1e6 - length };
}

/**
 * Salle des machines : un arbre de transmission court le long de la rangée des départs,
 * côté tourelle, et entraîne par courroie la tête de chaque tapis ; à l'un de ses bouts,
 * une machine à vapeur (volant, bielle, cylindre, régulateur à boules) le fait tourner.
 * Les cases occupées sont réservées avant le tracé des lignes.
 * @returns null si la place manque (les tapis tournent alors sans arbre visible)
 */
function placeEngine(grid, iMin, iMax, j0, o, prefer = 1) {
  const cell = o.cell;
  const cells = (x0, x1, z0, z1) => {
    const out = [];
    for (let i = Math.floor(x0 / cell); i <= Math.ceil(x1 / cell); i++)
      for (let j = Math.floor(z0 / cell); j <= Math.ceil(z1 / cell); j++) if (Math.abs(i * cell - (x0 + x1) / 2) <= (x1 - x0) / 2 + cell / 2 && Math.abs(j * cell - (z0 + z1) / 2) <= (z1 - z0) / 2 + cell / 2) out.push([i, j]);
    return out;
  };
  const free = (list) => list.every(([i, j]) => grid.inside(i, j) && !grid.blocked[grid.index(i, j)]);
  const z0 = j0 * cell;
  const z = z0 + o.shaftAhead;
  // L'arbre couvre juste la rangée (les poulies sont du côté +x de chaque tapis) ; ses chevalets se
  // logent entre deux départs, au bout de la rangée.
  const xa = iMin * cell - 0.06;
  const xb = iMax * cell + 0.12;
  const wide = iMax - iMin >= 2 * o.pitch;
  const supports = wide ? [(iMin + o.pitch / 2) * cell, (iMax - o.pitch / 2) * cell] : [xa - 0.05, xb + 0.05];
  // Bande de l'arbre (entre la rangée des départs et la tourelle) et ses deux chevalets.
  const strip = [];
  for (let i = wide ? iMin : iMin - 1; i <= iMax + (wide ? 0 : 1); i++) for (let j = j0 + 1; j <= j0 + 2; j++) strip.push([i, j]);
  if (!free(strip)) {
    o.debug?.('arbre de transmission : pas de place');
    return null;
  }
  // Machine à vapeur agrandie (`engineScale`), au bout de la rangée, en avant de l'arbre des
  // tapis (`engineAhead`) : son arbre est à la hauteur où la porte son bâti agrandi, une grande
  // courroie descend de son volant à une poulie au bout de l'arbre des tapis. Côté préféré d'abord.
  const S = o.engineScale;
  for (const side of [prefer, -prefer])
    for (const dir of [1, -1]) {
      const xe = side > 0 ? xb : xa;
      const ax = xe + side * 0.2; // pied de la machine, au bout de l'arbre des tapis
      const az = z + dir * o.engineAhead;
      const us = [ax - side * 0.06 * S, ax + side * 0.6 * S];
      const zs = [z, az + dir * 1.15 * S, az - dir * 0.45 * S];
      const room = cells(Math.min(...us), Math.max(...us), Math.min(...zs), Math.max(...zs));
      if (!free(room)) {
        o.debug?.(`machine : pas de place (côté ${side}, sens ${dir})`);
        continue;
      }
      for (const [i, j] of [...strip, ...room]) grid.blocked[grid.index(i, j)] = 1;
      const drive = ax + side * 0.16 * S; // plan du volant et de la poulie motrice
      return {
        kind: 'steam',
        y: o.shaftY,
        z,
        z0,
        xa,
        xb,
        xe,
        side,
        dir,
        supports,
        scale: S,
        anchor: [ax, az],
        drive,
        // Encombrement au sol (réalisateur : plans d'insert, caméra qui ne traverse pas).
        box: { x0: Math.min(...us), x1: Math.max(...us), z0: Math.min(...zs), z1: Math.max(...zs), top: 0.62 * S },
        center: [ax + side * 0.3 * S, 0.45 * S, az + dir * 0.45 * S],
      };
    }
  // Sinon un moteur électrique, posé devant l'arbre (côté tourelle) et relié à lui par une courroie.
  for (const di of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
    const i = Math.round((iMin + iMax) / 2) + di;
    const room = [[i, j0 + 3], [i + 1, j0 + 3]];
    if (i + 1 > iMax || !free(room)) continue;
    for (const [a, b] of [...strip, ...room]) grid.blocked[grid.index(a, b)] = 1;
    return { kind: 'motor', y: o.shaftY, z, z0, xa, xb, xe: xb, side: 1, dir: 1, supports, motor: [(i + 0.5) * cell, (j0 + 3) * cell] };
  }
  o.debug?.('moteur : pas de place');
  return null;
}

/** Emprise (m) d'une salle des machines de `n` lignes : sa rangée de départs, leurs tronçons droits, sa machine à vapeur. */
export function bankSize(n, o = TRUNK_DEFAULTS) {
  const S = o.engineScale;
  return { w: (n - 1) * o.pitch * o.cell + 0.2 + 0.7 * S + 4 * o.cell, d: (o.lead + 4) * o.cell + o.engineAhead + 1.2 * S };
}

/**
 * Bancs de départ : les instruments de la moitié gauche de la scène sont servis par un banc
 * à gauche du marimba, les autres par un banc à droite (les deux lignes d'un instrument
 * restent ensemble). Chaque banc est posé à la place libre la plus proche du bout de l'arc
 * de lames, assez grande pour sa rangée de départs, ses tronçons droits et sa machine.
 * Sans place, un seul banc derrière la tourelle, comme une salle des machines centrale.
 * @returns [{ lines, i0, j0, side }] (i0, j0 : case du milieu de la rangée des départs)
 */
function placeBanks(ensemble, grid, all, o, shift = 0, spread = 0) {
  const cell = o.cell;
  const R = ensemble.radius ?? 6;
  // Répartition : instruments rangés de gauche à droite (abscisse moyenne de leurs pieds).
  const byInst = new Map();
  for (const l of all) byInst.set(l.instrument, [...(byInst.get(l.instrument) ?? []), l]);
  const groups = [...byInst.values()].sort((a, b) => a.reduce((x, l) => x + l.foot[0], 0) / a.length - b.reduce((x, l) => x + l.foot[0], 0) / b.length);
  // Partage au milieu, déplacé de `shift` instruments (autre répartition candidate).
  let split = 0;
  for (let n = 0; split < groups.length && n + groups[split].length <= all.length / 2 + 0.5; split++) n += groups[split].length;
  split = Math.max(0, Math.min(groups.length, split + shift));
  const left = groups.slice(0, split).flat();
  const right = groups.slice(split).flat();
  const free = (i0, i1, j0, j1) => {
    for (let i = Math.min(i0, i1); i <= Math.max(i0, i1); i++) for (let j = Math.min(j0, j1); j <= Math.max(j0, j1); j++) if (!grid.inside(i, j) || grid.blocked[grid.index(i, j)]) return false;
    return true;
  };
  const S = o.engineScale;
  const banks = [];
  // Plan de scène (voir stagePlans.js) : chaque salle est réservée, on s'y pose au plus près de son milieu.
  const halls = ensemble.halls?.length === 2 ? ensemble.halls : null;
  for (const [lines, side] of [[left, -1], [right, 1]]) {
    if (!lines.length) continue;
    const span = Math.round((lines.length - 1) * o.pitch); // largeur de la rangée, en cases
    const engine = Math.ceil((0.2 + 0.7 * S) / cell); // machine, au bout extérieur
    const ahead = Math.ceil((o.engineAhead + 1.2 * S) / cell);
    // `spread` : place libre devant les départs, en rangs par ligne du banc. Un banc posé juste sous
    // une estrade n'a qu'un rang pour que ses lignes s'écartent ; celles du milieu y sont emmurées
    // par leurs voisines.
    const fan = Math.ceil(lines.length * spread);
    let found = null;
    const fits = (i0, j0) => {
      const iIn = i0 - side * (Math.ceil(span / 2) + 1);
      const iOut = i0 + side * (Math.ceil(span / 2) + 1 + engine);
      return free(iIn, iOut, j0 - o.lead - 1 - fan, j0 + 3) && free(i0 + side * Math.ceil(span / 2), iOut, j0, j0 + ahead);
    };
    if (halls) {
      const [hx, hz] = halls[side < 0 ? 0 : 1].center;
      const [ci, cj] = grid.toCell(hx - (side * engine * cell) / 2, hz - ((ahead - o.lead) * cell) / 2);
      for (let r = 0; r < 60 && !found; r++)
        for (let q = 0; q < Math.max(1, 8 * r) && !found; q++) {
          // Le tour du carré de rayon r, case par case.
          const [e, f] = [Math.floor(q / Math.max(1, 2 * r)), q % Math.max(1, 2 * r)];
          const [di, dj] = [[-r + f, -r], [r, -r + f], [r - f, r], [-r, r - f]][e] ?? [0, 0];
          if (fits(ci + di, cj + dj)) found = { lines, i0: ci + di, j0: cj + dj, side };
        }
      if (found) {
        banks.push(found);
        continue;
      }
    }
    // Au plus près du bout de l'arc d'abord (d), à la hauteur la plus favorable ensuite (z) : un
    // banc en avant du bout de l'arc, dans le fer à cheval, vaut mieux qu'un banc rejeté au-dehors.
    for (let d = 0; d < 40 && !found; d++)
      for (const z of [-0.55, -0.4, -0.7, -0.25, -0.85, -0.1, -1.0, 0.05, 0.2, 0.35, 0.5, 0.65, 0.8].map((k) => k * R)) {
        if (found) break;
        const inner = Math.round((R + o.bankGap) / cell) + d * 2; // bord intérieur de la rangée
        const i0 = side * (inner + Math.ceil(span / 2) + 1);
        const j0 = Math.round(z / cell);
        if (fits(i0, j0)) found = { lines, i0, j0, side };
      }
    if (!found) {
      o.debug?.(`banc ${side < 0 ? 'gauche' : 'droit'} : pas de place, salle des machines centrale`);
      return [{ lines: all, i0: 0, j0: -Math.round(2.6 / cell), side: 1 }];
    }
    banks.push(found);
  }
  return banks;
}

/**
 * Ordre des départs, de gauche à droite. Deux lignes posées ne se croisent pas : si une
 * ligne part à droite de sa voisine mais doit passer à sa gauche, l'une barre la route de
 * l'autre dès la sortie. On trace donc d'abord chaque ligne seule (sans les autres), toutes
 * depuis le même point de la rangée des départs : là où deux tracés se séparent, celui qui
 * tourne le plus à gauche (pour qui avance) doit partir le plus à gauche. Les deux lignes
 * d'un instrument restent voisines (le retour recycle ses billes dans la réserve de
 * l'alimentation, voir recycle).
 */
function departureOrder(grid, all, o, i0 = 0, j0 = 0) {
  const none = new Uint8Array(grid.blocked.length);
  const stub = Array.from({ length: o.lead + 1 }, (_, q) => [i0, j0 - q]);
  const tip = { i: i0, j: j0 - o.lead };
  // Repli (tracé impossible) : l'angle du pied, de la gauche vers la droite en passant par le fond.
  const sweep = (l) => {
    const a = Math.atan2(-(l.foot[1] - j0 * o.cell), -(l.foot[0] - i0 * o.cell));
    return a < -Math.PI / 2 ? a + 2 * Math.PI : a;
  };
  const path = new Map();
  for (const l of all) {
    const to = freeCell(grid, l.foot[0], l.foot[1]);
    const r = to && route(grid, tip, to, 3, none, o, null, null, null, l.via);
    path.set(l, r ? [...stub.slice(0, -1), ...r] : null);
  }
  // Virage d'un pas v par rapport au cap d : négatif à gauche (x vers la droite, z vers le public, vu d'en haut).
  const turn = (d, v) => Math.atan2(d[0] * v[1] - d[1] * v[0], d[0] * v[0] + d[1] * v[1]);
  const compare = (a, b) => {
    const A = path.get(a);
    const B = path.get(b);
    if (A && B) {
      let k = 1;
      while (k < A.length && k < B.length && A[k][0] === B[k][0] && A[k][1] === B[k][1]) k++;
      if (k < A.length && k < B.length) {
        const d = [A[k - 1][0] - A[k - 2][0], A[k - 1][1] - A[k - 2][1]];
        const va = [A[k][0] - A[k - 1][0], A[k][1] - A[k - 1][1]];
        const vb = [B[k][0] - B[k - 1][0], B[k][1] - B[k - 1][1]];
        const t = turn(d, va) - turn(d, vb);
        if (t) return t;
      }
    }
    return sweep(a) - sweep(b);
  };
  const sorted = [...all].sort(compare);
  // Les deux lignes d'un instrument côte à côte, à leur place moyenne.
  const rank = new Map();
  sorted.forEach((l, k) => rank.set(l.instrument, [...(rank.get(l.instrument) ?? []), k]));
  const mean = (l) => rank.get(l.instrument).reduce((x, y) => x + y, 0) / rank.get(l.instrument).length;
  return sorted.map((l, k) => [l, k]).sort((p, q) => mean(p[0]) - mean(q[0]) || p[1] - q[1]).map(([l]) => l);
}

/**
 * Trace le réseau : chaque ligne part du pied de la tourelle et rejoint le pied de
 * l'estrade de son instrument, en contournant tout ce qui est posé au sol. Une case de
 * la grille ne sert qu'à une ligne : deux tuyaux ne se croisent ni ne se touchent jamais.
 * Les départs sont rangés pour que les lignes n'aient pas à se croiser (voir departureOrder),
 * puis les lignes se répartissent la place par négociation (voir layoutSteps) ; une ligne sans
 * chemin libre s'arrête au plus près, par une trappe de chute.
 */
export function planTrunks(ensemble, options = {}) {
  return drain(planTrunkSteps(ensemble, options));
}

/** Réglages de négociation candidats (voir planTrunkSteps). */
const TUNINGS = [{}, { greed: 1.2 }, { pressureGrowth: 1.3, negotiate: 40, patience: 8 }];

/** Numéro d'une case, et appartenance à la scène : les fonctions de la grille, perdues par un passage entre fils. */
export function gridOf({ cell, half, size, blocked, low }) {
  return {
    cell,
    half,
    size,
    blocked,
    low,
    index: (i, j) => (j + half) * size + (i + half),
    inside: (i, j) => Math.abs(i) <= half && Math.abs(j) <= half && i * i + j * j <= half * half,
    toCell: (x, z) => [Math.round(x / cell), Math.round(z / cell)],
  };
}

/**
 * Un essai de tracé : un ordre de départ et un réglage. `job` ne contient que des données (ni
 * fonctions ni vues), pour passer d'un fil à l'autre.
 * @param job { floor, lines, footprints, orders: [{ banks, sort }], options }
 * @returns { ti, oi, score, arrived, lines: [{ port, cells, bridges, arrived }], blocked, pipes, engines }
 */
export function* exploreSteps(job, ti, oi) {
  const { floor, lines: all, footprints } = job;
  const { given, ...base } = job.options;
  const { banks, sort } = job.orders[oi];
  const far = (l) => Math.hypot(...l.foot);
  const byFoot = (b) => [...b.lines].sort((p, q) => Math.atan2(p.foot[0] - b.i0 * base.cell, -(p.foot[1] - b.j0 * base.cell)) - Math.atan2(q.foot[0] - b.i0 * base.cell, -(q.foot[1] - b.j0 * base.cell))); // foot = [x, z]
  const order = banks.map((b) => ({ ...b, order: sort === 'angle' ? byFoot(b) : departureOrder(floor, b.lines, base, b.i0, b.j0) }));
  yield;
  // Un tuyau posé ne se franchit pas : l'ordre du tracé décide de qui passe. Tant qu'une ligne n'arrive pas au pied de son estrade, on
  // recommence en la traçant avant les autres, et on garde le meilleur essai.
  // Premier essai, des bords vers le centre : la ligne la plus à droite tourne la première, sa
  // voisine la contourne par l'extérieur, et ainsi de suite (idem à gauche).
  const bankOf = (l) => order.find((b) => b.order.includes(l)).order;
  const edge = (l) => Math.min(bankOf(l).indexOf(l), bankOf(l).length - 1 - bankOf(l).indexOf(l));
  let sequence = [...all].sort((a, b) => edge(a) - edge(b) || far(b) - far(a));
  let best = null;
  for (let round = 0; round < (base.mend ? 1 : base.rounds); round++) {
    const attempt = yield* layoutSteps(footprints, floor, order, sequence, { ...base, ...TUNINGS[ti], ...given });
    if (!best || attempt.score > best.score) best = attempt;
    const done = new Set(attempt.lines.filter((l) => l.arrived).map((l) => l.port));
    if (done.size === all.length) break;
    const late = sequence.filter((l) => !done.has(l));
    const next = [...late, ...sequence.filter((l) => done.has(l))];
    if (next.every((l, k) => l === sequence[k])) break; // même ordre : rien de nouveau à essayer
    sequence = next;
  }
  const { lines, grid, pipes, engines, score, turns } = best;
  return {
    ti,
    oi,
    score,
    arrived: lines.filter((l) => l.arrived).length,
    lines: lines.map((l) => ({ port: all.indexOf(l.port), cells: [...l.cells], bridges: l.cells.bridges, arrived: l.arrived })),
    blocked: grid.blocked,
    pipes,
    engines,
    turns,
  };
}

/** Le même tracé, par étapes (voir `sliced` dans util.js) : une ligne à la fois. */
export function* planTrunkSteps(ensemble, options = {}) {
  const o = { ...TRUNK_DEFAULTS, ...options };
  const all = ports(ensemble, o).filter((l) => !o.only || o.only(ensemble.instruments[l.instrument], l));
  const floor = floorGrid(ensemble, o); // la même pour tous les essais, qui en prennent une copie
  // Répartitions candidates entre les deux bancs : au milieu, puis l'instrument du milieu passé
  // d'un banc à l'autre (un passage entre estrades saturé d'un côté se libère ainsi). Chacune
  // aussi avec des bancs dégagés devant leurs départs (`spread`, voir placeBanks).
  const orders = [];
  const seen = new Set();
  for (const [shift, spread] of [[0, 0], [0, 1], [1, 0], [1, 1], [-1, 0], [-1, 1]]) {
    const banks = placeBanks(ensemble, floor, all, o, shift, spread);
    const key = banks.map((b) => `${b.i0},${b.j0}:` + b.lines.map((l) => all.indexOf(l)).sort((x, y) => x - y).join(',')).join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    for (const sort of ['tracé', 'angle']) orders.push({ banks, sort });
  }
  // Salle des machines centrale (faute de place sur un côté) : essayée en dernier.
  const central = (banks) => (banks.length === 1 && banks[0].i0 === 0 ? 1 : 0);
  orders.sort((a, b) => central(a.banks) - central(b.banks));
  // Réglages de négociation essayés tour à tour : le résultat en dépend beaucoup, et aucun ne
  // l'emporte sur tous les morceaux. On s'arrête dès que toutes les lignes arrivent (ou qu'il en
  // manque au plus `missing`), ou passé le budget de temps.
  const candidates = TUNINGS.flatMap((_, ti) => orders.map((_, oi) => ({ ti, oi })));
  // Mémoire (`o.memo`, voir main.js) : l'essai gagnant d'un précédent chargement de la même
  // scène est rejoué en premier ; s'il fait aussi bien, la recherche s'arrête là. Sans elle,
  // un morceau dont une ligne n'arrive jamais épuise le budget à chaque chargement.
  const key = o.memo && signature(ensemble, all, orders.length);
  let hint = null;
  try {
    hint = key ? o.memo.get(key) : null;
  } catch {
    hint = null;
  }
  const first = hint && candidates.findIndex((c) => c.ti === hint.ti && c.oi === hint.oi);
  if (first > 0) candidates.unshift(...candidates.splice(first, 1));
  const job = { floor, lines: all, footprints: ensemble.instruments.map((ins) => ins.footprint), orders, options: { ...o, given: options, ...(hint?.mend ? { mend: true, mendings: hint.mend } : {}) } };
  const target = hint ? Math.min(hint.arrived, all.length - (o.missing ?? 0)) : all.length - (o.missing ?? 0);
  // Essais confiés à d'autres fils quand il y en a (voir trunkPool.js), sinon l'un après l'autre ici.
  let best = o.pool ? yield o.pool.search(job, candidates, target) : null;
  if (!best) {
    const started = performance.now();
    for (const { ti, oi } of candidates) {
      if (best && (best.arrived >= target || performance.now() - started > o.budget)) break;
      const attempt = yield* exploreSteps(job, ti, oi);
      if (!best || attempt.score > best.score) best = attempt;
    }
  }
  // Une ligne enfermée par ses voisines : les meilleurs essais sont repris en les dégageant (voir layoutSteps).
  let mend = hint?.mend ?? 0; // tours nécessaires, retenus d'un chargement à l'autre
  if (!mend && best.arrived < all.length - (o.missing ?? 0)) {
    const again = { ...job, options: { ...job.options, mend: true } };
    const list = [{ ti: best.ti, oi: best.oi }, ...candidates.filter((c) => c.ti !== best.ti || c.oi !== best.oi)].slice(0, o.mended);
    let found = o.pool ? yield o.pool.search(again, list, all.length - (o.missing ?? 0)) : null;
    if (!found) {
      const started = performance.now();
      for (const { ti, oi } of list) {
        if (found && (found.arrived >= all.length - (o.missing ?? 0) || performance.now() - started > o.budget)) break;
        const attempt = yield* exploreSteps(again, ti, oi);
        if (!found || attempt.score > found.score) found = attempt;
      }
    }
    if (found.arrived > best.arrived) (best = found), (mend = found.turns);
  }
  const winner = { ti: best.ti, oi: best.oi, arrived: best.arrived, ...(mend ? { mend } : {}) };
  if (key && winner && !(hint && (hint.mend ?? 0) === mend && hint.ti === winner.ti && hint.oi === winner.oi && hint.arrived === winner.arrived))
    try {
      o.memo.set(key, winner);
    } catch {
      /* non mémorisé */
    }
  const { pipes, engines } = best;
  const grid = { ...floor, blocked: best.blocked };
  const lines = best.lines.map(({ port, cells, bridges, arrived }) => ({ ...all[port], cells: withBridges(cells, bridges, 0), arrived }));
  for (const l of lines) {
    const m = trace(l.cells, grid, o);
    // Alimentation : de la tourelle vers l'instrument ; retour : dans l'autre sens. La bande
    // avance toujours dans le sens de l'abscisse.
    l.maze = polyline(l.kind === 'feed' ? m.points : m.points.reverse());
    l.turns = m.turns;
    l.bends = bendsOf(l.maze, l.kind === 'feed' ? m.corners : m.corners.reverse());
    l.balls = [];
    // Points de passage que la ligne n'a pas pu atteindre.
    if (l.via) l.missed = l.via.map(([x, z], k) => (l.maze.points.some((p, i, all) => i && segDist([all[i - 1][0], all[i - 1][2]], [p[0], p[2]], [x, z]) < 0.6) ? -1 : k)).filter((k) => k >= 0);
    yield;
  }
  // Rigoles vitrées, une fois les tapis posés : la colonne de montée de chaque ligne se plaque
  // contre son estrade là où il reste de la place (voir climbOf), la rigole y va au sol, entre
  // les tapis.
  const columns = [];
  const late = [];
  for (const l of lines) {
    if (!l.riser || !l.rect) continue;
    const others = ensemble.instruments.map((ins) => ins.footprint).filter((g) => g && g !== l.rect);
    const risers = lines.filter((m) => m.instrument === l.instrument && m.riser).map((m) => m.riser.points);
    for (const k of climbOf(l, grid, o, columns, others, risers, pipes)) {
      l.climb = k;
      l.channel = channelOf(l, grid, pipes, o);
      if (l.channel) break;
    }
    if (l.channel) columns.push(l.climb.C);
    else {
      l.climb = null;
      late.push([l, others, risers]);
    }
  }
  // Tranchées dans le plancher (voir trench.js), pour celles qui restent.
  const ditches = digger(ensemble.instruments.map((ins) => ins.footprint).filter(Boolean), grid.half * grid.cell);
  for (const [x, z] of columns) ditches.keep(x, z, 0.2);
  for (const [l, others, risers] of late) {
    const rivals = lines.filter((m) => m !== l).flatMap((m) => [m.maze.points, m.channel?.points.filter((p) => p[1] < 0.5) ?? []]);
    const clear = ([x, z]) => rivals.every((pts) => pts.every((p, i) => !i || segDist([pts[i - 1][0], pts[i - 1][2]], [p[0], p[2]], [x, z]) > 0.15)) && columns.every((c) => Math.hypot(c[0] - x, c[1] - z) > 0.2);
    // Bout du tapis pris entre ses voisins : on le raccourcit, d'une case à la fois, jusqu'à trouver où plonger.
    const whole = { maze: l.maze, bends: l.bends };
    const reach = l.arrived ? o.trenchMax : o.trenchFar;
    for (let cut = 0; cut * grid.cell < whole.maze.length - 1.4 && !l.channel; cut++) {
      if (cut && !shorten(l, whole, cut * grid.cell)) continue;
      const plunge = plungeOf(l, clear);
      if (!plunge) continue;
      let tries = 0;
      for (const k of climbOf(l, grid, { ...o, channelMax: reach }, columns, others, risers, pipes)) {
        l.climb = k;
        l.channel = trenchOf(l, plunge, ditches, o);
        if (l.channel || ++tries > 3) break;
      }
      if (!l.channel && cut > 14) break;
    }
    if (!l.channel) Object.assign(l, whole);
    yield;
    if (l.channel) {
      columns.push(l.climb.C);
      ditches.keep(...l.climb.C, 0.2);
    } else {
      l.climb = null;
      o.debug?.(`sans rigole : ${ensemble.instruments[l.instrument].kind}#${l.instrument} ${l.kind}`);
    }
  }
  const segments = [];
  for (const l of lines) {
    if (!l.riser) continue;
    const pts = l.riser.points;
    for (let i = 3; i < pts.length; i += 3) {
      const a = pts[i - 3];
      const b = pts[Math.min(pts.length - 1, i)];
      segments.push({ a, b, min: [0, 1, 2].map((c) => Math.min(a[c], b[c])), max: [0, 1, 2].map((c) => Math.max(a[c], b[c])) });
    }
  }
  /** Vrai si un tuyau du réseau passe au point (x, z), à `r` près. */
  // Distance au tracé, tronçons droits compris (pas seulement à leurs sommets).
  const near = (pts, x, z, d) =>
    pts.some((b, i) => {
      const a = pts[i - 1] ?? b;
      const [ux, uz] = [b[0] - a[0], b[2] - a[2]];
      const L2 = ux * ux + uz * uz;
      const f = L2 ? Math.max(0, Math.min(1, ((x - a[0]) * ux + (z - a[2]) * uz) / L2)) : 0;
      return Math.hypot(a[0] + ux * f - x, a[2] + uz * f - z) <= d;
    });
  const occupied = (x, z, r = 0) => lines.some((l) => near(l.maze.points, x, z, r + 0.12));
  void pipes;
  return { options: o, lines, ditches, engines, engine: engines[0] ?? null, banks: orders[best.oi].banks.map(({ i0, j0, side }) => ({ x: i0 * o.cell, z: j0 * o.cell, side })), dropped: all.length - lines.length, arrived: lines.filter((l) => l.arrived).length, segments, occupied };
}

/**
 * Horaires des billes du réseau, d'après les billes réellement tirées (à appeler après
 * le choix des passes). `ball.time` est l'instant où la bille arrive au bout de la rampe
 * (alimentation) ou quitte le bout du collecteur (retour). Deux billes d'une même ligne
 * ne se touchent pas.
 *
 * Alimentation : la bille, encore brute, tombe du distributeur sur le tapis (`born`), passe
 * dans la cabine de peinture, puis attend dans la file au bout du tapis, contre la porte
 * d'échappement, qui la lâche à l'instant `gate`. Retour : elle tombe du collecteur sur le
 * tapis et roule jusqu'à la tourelle.
 */
export function scheduleTrunks(trunks) {
  scheduleLines(trunks);
  scheduleExchanges(trunks);
  recycle(trunks);
  trunks.gates = trunks.lines.flatMap((l) => (l.kind === 'feed' ? l.balls.filter((b) => !b.from).map((b) => b.gate) : [])).sort((a, b) => a - b);
  return trunks;
}

/** Temps (s) du bout du collecteur au pied de la colonne, d'où la bille peut partir vers un mortier (exchange.js). */
export const exitSpan = (line) => line.riserSpan + (line.channel ? line.channel.cover + line.channel.fork.u : 0);

/** Horaire de chaque ligne prise à part (les échanges de billes entre instruments en dépendent). */
export function scheduleLines(trunks) {
  const o = trunks.options;
  for (const w of trunks.wells ?? []) w.balls = w.shots().map((b) => ({ ...b, due: b.time })).sort((a, b) => a.time - b.time);
  for (const line of trunks.lines) {
    // Écart minimal entre deux billes : à la vitesse la plus lente du trajet (tapis ou machines).
    const gap = (2.4 * line.ballRadius) / Math.min(o.speed, o.riserSpeed);
    const balls = line.shots().sort((a, b) => a.time - b.time);
    for (const b of balls) b.due = b.time; // l'heure de sa note, avant que la file ne la décale
    if (line.kind === 'feed') for (let i = balls.length - 2; i >= 0; i--) balls[i].time = Math.min(balls[i].time, balls[i + 1].time - gap);
    else for (let i = 1; i < balls.length; i++) balls[i].time = Math.max(balls[i].time, balls[i - 1].time + gap);
    line.balls = balls;
    line.riserSpan = line.riser ? line.riser.span : 0;
    line.gateAt = Math.max(0.2, line.maze.length - o.gateSetback);
    // Entre le bout du tapis et la colonne : la rigole vitrée et sa colonne de montée (voir
    // channelOf) ; sans rigole, sous le sol, à la vitesse du tapis.
    if (line.channel) line.hidden = line.channel.total + (line.kind === 'feed' ? (line.maze.length - line.gateAt) / o.speed : 0);
    else if (line.riser) {
      const m = line.maze.points;
      const r = line.riser.points;
      const [a, b] = line.kind === 'feed' ? [m[m.length - 1], r[0]] : [m[0], r[r.length - 1]];
      line.hidden = Math.max(o.hidden, Math.hypot(a[0] - b[0], a[2] - b[2]) / o.speed);
    } else line.hidden = 0;
    line.mazeSpan = line.maze.length / o.speed;
    line.paintAt = Math.min(o.paintAt, line.gateAt / 2);
    line.grindAt = Math.min(o.grindAt, line.paintAt / 2);
    if (line.kind === 'feed') {
      // Réservoir : chaque bille y entre `wait` secondes avant sa montée (leave), dans l'ordre,
      // sans dépasser la contenance de la colonne ni se serrer sur le tapis. Son niveau compte
      // donc les notes des secondes à venir.
      const res = line.reservoir;
      balls.forEach((b, i) => {
        b.leave = b.time - line.riserSpan;
        b.enter = b.leave;
        if (res) {
          b.enter = Math.max(b.leave - o.wait, i >= res.capacity ? balls[i - res.capacity].leave : -Infinity, i > 0 ? balls[i - 1].enter + gap : -Infinity);
          b.enter = Math.min(b.enter, b.leave);
        }
        b.gate = b.enter - line.hidden;
        b.born = b.gate - line.gateAt / o.speed - o.slack;
      });
      line.before = Math.max(line.riserSpan + line.hidden + line.gateAt / o.speed + o.slack, ...balls.map((b) => b.time - b.born));
      // Passé le bout de la rampe : elle y roule jusqu'à sa buse et attend son tir dans le col.
      if (line.riser && line.runOf) for (const b of balls) b.fired = b.strike - b.station.before;
      if (line.sink) for (const b of balls) b.fired = b.time + line.sink.span;
      line.after = Math.max(0, ...balls.map((b) => (b.fired ?? b.time) - b.time));
    } else {
      // (Dans le collecteur de verre, avant le bout duquel elle prend son heure.)
      if (line.runOf) for (const b of balls) b.span = line.runOf('back', b).length / o.speed;
      line.before = Math.max(0, ...balls.map((b) => b.span ?? 0));
      line.after = line.riserSpan + line.hidden + line.mazeSpan;
    }
  }
}

/**
 * Tracé d'une machine, avec son horaire : `times`, durée de chaque pas (parcours de retour, voir
 * ride.js), ou vitesse constante. `at(u, p, vel)` : position et vitesse `u` secondes après l'entrée.
 */
export function timedPath(points, times, speed) {
  const path = polyline(points);
  const clock = [0];
  for (let i = 1; i < points.length; i++) clock.push(clock[i - 1] + (times ? times[i] : (path.cum[i] - path.cum[i - 1]) / speed));
  return Object.assign(path, {
    clock,
    span: clock[clock.length - 1],
    at(u, p, vel) {
      const k = Math.min(points.length - 1, Math.max(1, upperBound(clock, u, (v) => v)));
      const [a, b] = [points[k - 1], points[k]];
      const dt = Math.max(1e-6, clock[k] - clock[k - 1]);
      const f = Math.min(1, Math.max(0, (u - clock[k - 1]) / dt));
      for (let c = 0; c < 3; c++) {
        p[c] = a[c] + (b[c] - a[c]) * f;
        vel[c] = (b[c] - a[c]) / dt;
      }
    },
  });
}

/** Pied d'une ligne à la rangée des départs (début d'une alimentation, bout d'un retour). */
export const hubOf = (line) => (line.kind === 'feed' ? line.maze.pointAt(0) : line.maze.pointAt(line.maze.length));

/**
 * Recyclage : au bout d'un tapis de retour, la bille tombe dans un bac de décapage, y
 * perd sa couleur en coulant, puis une vis la sort du bac et une goulotte de verre la
 * porte jusqu'à la colonne de réserve du distributeur voisin (l'alimentation du même
 * instrument). La réserve se lit dans la colonne : billes rentrées moins billes servies,
 * plus un stock de départ juste suffisant pour ne jamais manquer.
 */
function recycle(trunks) {
  const o = trunks.options;
  for (const back of trunks.lines) {
    if (back.kind !== 'back') continue;
    const [xr, , z0] = hubOf(back);
    const feed = trunks.lines.find((l) => l.kind === 'feed' && l.instrument === back.instrument && Math.abs(hubOf(l)[0] - xr) < o.pitch * o.cell + 0.01 && Math.abs(hubOf(l)[2] - z0) < 0.01);
    if (!feed) continue;
    const r = back.ballRadius;
    const xf = hubOf(feed)[0];
    // Images clés du trajet : [position, durée depuis la précédente].
    const keys = [
      [[xr, o.beltY + r, z0], 0],
      [[xr, 0.1, z0 + o.tankAhead - 0.01], 0.12], // plongeon
      [[xr, 0.008 + r, z0 + o.tankAhead], 0.45], // elle coule en perdant sa couleur
      [[xr, 0.008 + r, z0 + o.liftZ], 0.1],
      [[xr, o.liftTop, z0 + o.liftZ], (o.liftTop - r) / o.riserSpeed], // vis
      [[xf, o.liftTop - 0.06, z0], Math.hypot(xf - xr, o.liftZ) / 1.2 + 0.05], // goulotte
      [[xf, o.stackTop, z0], 0.08],
    ];
    let acc = 0;
    back.recycle = keys.map(([p, d]) => ({ p, t: (acc += d) }));
    back.recycleSpan = acc;
    back.decap = [keys[1][1], keys[1][1] + keys[2][1]];
    back.pair = feed;
    feed.pair = back;
    back.after += acc;
    const tail = back.riserSpan + back.hidden + back.mazeSpan;
    // Réserve : arrivées et départs triés, stock de départ.
    const arrivals = back.balls.filter((b) => !b.to).map((b) => b.time + tail + acc).sort((a, b) => a - b);
    const departures = feed.balls.filter((b) => !b.from).map((b) => b.born);
    let need = 0;
    for (let i = 0, j = 0; i < departures.length; i++) {
      while (j < arrivals.length && arrivals[j] <= departures[i]) j++;
      need = Math.max(need, i + 1 - j);
    }
    feed.stock = { arrivals, departures, initial: need + 2, slots: Math.max(1, Math.floor((o.stackTop - o.stackBase) / (2 * o.rawScale * feed.ballRadius))) };
  }
}

/** Nombre de billes dans la colonne de réserve d'une alimentation à l'instant t. */
export function stockAt(line, t) {
  const s = line.stock;
  return s ? s.initial + upperBound(s.arrivals, t) - upperBound(s.departures, t) : 0;
}

/**
 * Billes visibles de la colonne de réserve (brutes, empilées) : emit(position). Quand le
 * distributeur en prend une par le bas, la pile descend d'un cran en un dixième de seconde.
 */
export function stackBalls(trunks, line, t, emit) {
  const s = line.stock;
  if (!s) return;
  const o = trunks.options;
  const [x, , z] = hubOf(line);
  const d = 2 * o.rawScale * line.ballRadius;
  const n = Math.min(s.slots, stockAt(line, t));
  const k = upperBound(s.departures, t) - 1;
  const drop = k >= 0 ? Math.max(0, 1 - (t - s.departures[k]) / 0.1) * d : 0;
  const p = [x, 0, z];
  for (let i = 0; i < n; i++) {
    p[1] = o.stackBase + d / 2 + i * d + drop;
    emit(p);
  }
}

/**
 * Pression du réservoir d'air (0..1) qui alimente les canons de la tourelle : chaque tir
 * en prend un peu, le compresseur la refait.
 */
export function airPressure(trunks, t) {
  const shots = trunks.shotTimes ?? [];
  let drawn = 0;
  for (let i = upperBound(shots, t) - 1; i >= 0 && t - shots[i] < 6; i--) drawn += 0.07 * Math.exp(-(t - shots[i]) / 1.5);
  return Math.max(0.15, 1 - drawn);
}

/**
 * Charge de la machine à l'instant t : somme des billes lâchées récemment par les portes,
 * chacune comptant de moins en moins. Le régulateur à boules s'affaisse quand elle monte,
 * puis se relève quand la machine reprend son souffle.
 */
export function engineLoad(trunks, t) {
  const g = trunks.gates ?? [];
  let load = 0;
  for (let i = upperBound(g, t) - 1; i >= 0 && t - g[i] < 3; i--) load += Math.exp(-(t - g[i]) / 0.6);
  return load;
}

/**
 * Billes d'une ligne à l'instant t. Pour chacune, appelle
 * `emit(ball, position, vitesse, peinture, surTapis, échelle)` (peinture : 1 aux couleurs de la
 * piste, 0 brute ; échelle : taille relative, plus grosse avant la calibreuse)
 * (les tableaux sont réutilisés d'un appel à l'autre). Sur un tapis d'alimentation, une
 * bille avance avec la bande tant que rien ne l'arrête ; arrêtée par la porte ou par la
 * bille de devant, elle glisse sur la bande (tapis d'accumulation) : la file se resserre
 * contre la porte, qui lâche ses billes une à une, chacune à son instant. Rien n'est
 * simulé : la position de chaque bille ne dépend que de t et de celle de devant.
 */
export function lineBalls(trunks, line, t, emit) {
  const o = trunks.options;
  const v = o.speed;
  const r = line.ballRadius;
  const balls = line.balls;
  const p = [0, 0, 0];
  const vel = [0, 0, 0];
  const ahead = [0, 0, 0];
  const onBelt = (x, moving) => {
    line.maze.pointAt(x, p);
    // Vitesse vraie : sur une voie aérienne, l'abscisse est du temps (voir skyway.js).
    line.maze.pointAt(x + 0.02, ahead);
    for (let c = 0; c < 3; c++) vel[c] = moving ? ((ahead[c] - p[c]) / 0.02) * v : 0;
    p[1] += r;
  };
  const inRiser = (u) => line.riser.at(u, p, vel);
  // Réservoir : la bille tombe du haut jusqu'à sa place (au-dessus des billes entrées avant
  // elle et pas encore montées), puis descend d'un cran chaque fois que celle du bas s'en va.
  const res = line.reservoir;
  const inReservoir = (i, b) => {
    const first = upperBound(balls, t + line.riserSpan, (x) => x.time); // la plus ancienne encore là
    // (celles qui viennent d'un autre instrument entrent par le bas, à leur tour : elles n'y sont pas encore)
    let slot = i - first;
    for (let j = first; j < i; j++) if (balls[j].from && t < balls[j].from.join) slot--;
    const base = res.at[1] + 0.06 + res.pitch / 2;
    let y = base + slot * res.pitch;
    // Descente d'un cran, en un dixième de seconde, après le départ de la bille du bas.
    const gone = first > 0 && (line.channel || !balls[first - 1].from) ? balls[first - 1].leave : -Infinity;
    y += res.pitch * Math.max(0, 1 - (t - gone) / 0.1);
    // Chute depuis l'entrée, en haut de la colonne.
    const top = res.at[1] + res.height - res.pitch / 2;
    const fall = Math.sqrt((2 * Math.max(0, top - y)) / 9.8);
    const since = t - b.enter;
    if (since < fall) y = top - 4.9 * since * since;
    p[0] = res.at[0];
    p[1] = y;
    p[2] = res.at[2];
    vel[0] = vel[2] = 0;
    vel[1] = since < fall ? -9.8 * since : 0;
  };
  /** Bille dans le tuyau de verre de la rangée, `d` mètres après l'entrée de son trajet. */
  const inRun = (b, d) => {
    const path = line.runOf(line.kind, b);
    path.pointAt(d, p);
    const u = path.tangentAt(Math.max(0, Math.min(path.length, d)));
    const moving = d > 0 && d < path.length;
    for (let c = 0; c < 3; c++) vel[c] = moving ? u[c] * v : 0;
    emit(b, p, vel, 1, false, 1);
  };
  if (line.kind === 'feed') {
    const G = line.gateAt;
    const d = o.spacing * r;
    const lo = upperBound(balls, t, (b) => b.time);
    if (line.after) for (let i = lowerBound(balls, t - line.after, (b) => b.time); i < lo; i++) {
      if (t >= balls[i].fired) continue;
      if (line.sink) {
        line.sink.at(t - balls[i].time, p, vel);
        emit(balls[i], p, vel, 1, false, 1);
      } else inRun(balls[i], v * (t - balls[i].time));
    }
    // La bille de devant (déjà passée) : elle a franchi la porte à vitesse de bande.
    let prevX = lo > 0 ? G + v * (t - balls[lo - 1].gate) : Infinity;
    let prevMoving = true;
    for (let i = lo; i < balls.length; i++) {
      const b = balls[i];
      if (t < b.born) break;
      // Elle vient d'un autre instrument (voir exchange.js) : elle passe sous le plancher jusqu'à la colonne ; sans
      // colonne (le tapis s'arrête avant l'estrade), elle ne reparaît que dans l'instrument.
      if (b.from && (t < b.from.join || !line.riser)) continue;
      let x;
      let moving;
      if (t >= b.gate) {
        x = G + v * (t - b.gate);
        moving = true;
      } else {
        const free = v * (t - b.born);
        x = Math.min(free, G, prevX - d);
        moving = x === free || (x === prevX - d && prevMoving && x < G);
      }
      prevX = x;
      prevMoving = moving;
      if (x <= line.maze.length) {
        onBelt(x, moving);
        emit(b, p, vel, x >= line.paintAt ? 1 : 0, true, x < line.grindAt ? o.rawScale : 1, (x - line.paintAt) / v);
        continue;
      }
      // Passée la porte : la rigole et sa colonne de montée, puis le réservoir et la colonne de
      // son instrument.
      const left = b.time - t;
      const u = t - (b.enter - (line.channel?.total ?? 0));
      if (line.channel && u >= 0 && u < line.channel.span) {
        channelAt(line.channel, u, p, vel);
        emit(b, p, vel, 1, false, 1);
      } else if (line.riser && left <= line.riserSpan) {
        inRiser(line.riserSpan - left);
        // À couvert : traversée du plateau entre le monte-billes et la colonne.
        emit(b, p, vel, 1, false, 1);
      } else if (line.reservoir && t >= b.enter) {
        inReservoir(i, b);
        emit(b, p, vel, 1, false, 1);
      }
    }
    return;
  }
  const lo = lowerBound(balls, t - line.after, (b) => b.time);
  for (let i = lo; i < balls.length; i++) {
    const b = balls[i];
    const since = t - b.time;
    if (since < 0) {
      if (since < -line.before) break;
      // Elle quitte le col du cornet quand vient son tour, et roule dans le collecteur.
      if (b.span && since >= -b.span) inRun(b, v * (b.span + since));
      continue;
    }
    if (b.to?.kind === 'rail' && since >= b.to.crest) continue; // à la crête, elle a pris sa voie directe (link.js)
    if (line.riser && since <= line.riserSpan) {
      inRiser(since);
      emit(b, p, vel, 1, false, 1);
      continue;
    }
    if (b.to && (!line.channel || since >= exitSpan(line))) continue; // partie chez un autre instrument (voir exchange.js)
    const x = v * (since - line.riserSpan - line.hidden);
    if (x < 0) {
      // Sous le plancher de l'estrade, puis dans la rigole.
      const u = since - line.riserSpan - (line.channel?.cover ?? 0);
      if (line.channel && u >= 0) {
        channelAt(line.channel, u, p, vel);
        emit(b, p, vel, 1, false, 1);
      }
      continue;
    }
    if (x <= line.maze.length) {
      onBelt(x, true);
      emit(b, p, vel, 1, true, 1);
      continue;
    }
    // Recyclage : bac de décapage, vis, goulotte (images clés, à vitesse constante entre deux).
    if (!line.recycle) continue;
    const u = since - line.riserSpan - line.hidden - line.mazeSpan;
    const keys = line.recycle;
    if (u >= keys[keys.length - 1].t) continue;
    let k = 1;
    while (keys[k].t < u) k++;
    const [A, B] = [keys[k - 1], keys[k]];
    const f = (u - A.t) / (B.t - A.t);
    for (let c = 0; c < 3; c++) {
      p[c] = A.p[c] + (B.p[c] - A.p[c]) * f;
      vel[c] = (B.p[c] - A.p[c]) / (B.t - A.t);
    }
    const [d0, d1] = line.decap;
    emit(b, p, vel, Math.min(1, Math.max(0, (d1 - u) / (d1 - d0))), false, 1);
  }
}

/** Ouverture (0..1) de la porte d'échappement d'un tapis d'alimentation à l'instant t. */
export function gateOpening(line, t) {
  const i = lowerBound(line.balls, t - 0.12, (b) => b.gate);
  let open = 0;
  for (let k = i; k < line.balls.length; k++) {
    const dt = t - line.balls[k].gate;
    if (dt < -0.05) break;
    if (line.balls[k].from) continue;
    // Le cliquet se lève juste avant le lâcher et retombe aussitôt la bille passée.
    open = Math.max(open, dt < 0 ? 1 + dt / 0.05 : Math.max(0, 1 - dt / 0.12));
  }
  return open;
}

/** Dernière bille peinte à l'instant t sur un tapis d'alimentation, et depuis combien de temps (s). */
export function lastPainted(trunks, line, t) {
  const tPaint = (b) => b.born + line.paintAt / trunks.options.speed;
  let lo = 0;
  let hi = line.balls.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (tPaint(line.balls[m]) <= t) lo = m + 1;
    else hi = m;
  }
  while (lo && line.balls[lo - 1].from) lo--;
  if (!lo) return null;
  const b = line.balls[lo - 1];
  return { ball: b, since: t - tPaint(b) };
}

/**
 * Tronçons des colonnes qui passent à moins de 1 m (sur chaque axe) de p : index au sol par
 * cases de 1 m, construit à la première demande (les passes en font des centaines de milliers).
 * Pour les recherches à courte portée (d ≤ 0,35 m, celles des lobs), un index plus fin : cases
 * de 25 cm, tronçons à moins de 35 cm.
 */
const NO_SEGMENTS = [];
const FINE = { cell: 0.25, pad: 0.35 };
const COARSE = { cell: 1, pad: 1 };
function segmentsNear(trunks, p, d = 1) {
  const grid = d <= FINE.pad ? FINE : COARSE;
  const name = grid === FINE ? 'segmentIndexFine' : 'segmentIndex';
  let index = trunks[name];
  if (!index) {
    index = new Map();
    for (const seg of trunks.segments)
      for (let i = Math.floor((seg.min[0] - grid.pad) / grid.cell); i <= Math.floor((seg.max[0] + grid.pad) / grid.cell); i++)
        for (let k = Math.floor((seg.min[2] - grid.pad) / grid.cell); k <= Math.floor((seg.max[2] + grid.pad) / grid.cell); k++) {
          const key = i * 65536 + k;
          (index.get(key) ?? index.set(key, []).get(key)).push(seg);
        }
    Object.defineProperty(trunks, name, { value: index, enumerable: false });
  }
  return index.get(Math.floor(p[0] / grid.cell) * 65536 + Math.floor(p[2] / grid.cell)) ?? NO_SEGMENTS;
}

/** Vrai si p passe à moins de d (≤ 1 m) d'une colonne : trunkDistance(trunks, p) < d, sans chercher la plus proche. */
export function trunkWithin(trunks, p, d) {
  for (const { a, b, min: lo, max: hi } of segmentsNear(trunks, p, d)) {
    if (p[0] < lo[0] - d || p[0] > hi[0] + d || p[1] < lo[1] - d || p[1] > hi[1] + d || p[2] < lo[2] - d || p[2] > hi[2] + d) continue;
    const d0 = b[0] - a[0];
    const d1 = b[1] - a[1];
    const d2 = b[2] - a[2];
    const u = Math.min(1, Math.max(0, ((p[0] - a[0]) * d0 + (p[1] - a[1]) * d1 + (p[2] - a[2]) * d2) / (d0 * d0 + d1 * d1 + d2 * d2 || 1)));
    const e0 = p[0] - a[0] - d0 * u;
    const e1 = p[1] - a[1] - d1 * u;
    const e2 = p[2] - a[2] - d2 * u;
    if (e0 * e0 + e1 * e1 + e2 * e2 < d * d) return true; // (sans Math.hypot, lent : appelé à chaque point des lobs essayés)
  }
  return false;
}

/** Distance d'un point aux colonnes de verre des instruments (au-delà de 1 m : simplement « loin »). */
export function trunkDistance(trunks, p) {
  let min = Infinity;
  for (const { a, b, min: lo, max: hi } of segmentsNear(trunks, p)) {
    if (p[0] < lo[0] - 1 || p[0] > hi[0] + 1 || p[1] < lo[1] - 1 || p[1] > hi[1] + 1 || p[2] < lo[2] - 1 || p[2] > hi[2] + 1) continue;
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const u = Math.min(1, Math.max(0, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / (d[0] * d[0] + d[1] * d[1] + d[2] * d[2] || 1)));
    min = Math.min(min, Math.hypot(p[0] - a[0] - d[0] * u, p[1] - a[1] - d[1] * u, p[2] - a[2] - d[2] * u));
  }
  return min;
}

/**
 * Marche d'une machine de rangée (élévateur et descente) : les intervalles où une bille de
 * la ligne y circule, fusionnés, avec le temps de marche cumulé au début de chacun. La vis
 * d'Archimède et la roue ne tournent que pendant ces intervalles : elles ne tournent pas à
 * vide, et l'arrêt d'une machine dit que son instrument se tait.
 * @returns { spans: [[a, b]…], before: [cumul au début de chaque intervalle] }
 */
export function riserDuty(line) {
  if (!line?.riser || !line.balls?.length) return { spans: [], before: [] };
  const L = line.riserSpan;
  const raw = line.balls.map((b) => (line.kind === 'feed' ? [b.time - L, b.time] : [b.time, b.time + L])).sort((a, b) => a[0] - b[0]);
  const spans = [];
  for (const [a, b] of raw) {
    const last = spans[spans.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else spans.push([a, b]);
  }
  const before = [];
  let total = 0;
  for (const [a, b] of spans) {
    before.push(total);
    total += b - a;
  }
  return { spans, before };
}

/** Marche de la vis d'une colonne de montée : tant qu'une bille est dans sa rigole (voir riserDuty). */
export function channelDuty(line) {
  const ch = line?.channel;
  if (!ch || !line.balls?.length) return { spans: [], before: [] };
  const raw = line.balls.map((b) => (line.kind === 'feed' ? [b.enter - ch.total, b.enter - ch.total + ch.span] : [b.time + line.riserSpan + ch.cover, b.time + line.riserSpan + ch.total])).sort((a, b) => a[0] - b[0]);
  const spans = [];
  for (const [a, b] of raw) {
    const last = spans[spans.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else spans.push([a, b]);
  }
  const before = [];
  let total = 0;
  for (const [a, b] of spans) {
    before.push(total);
    total += b - a;
  }
  return { spans, before };
}

/** Temps de marche cumulé d'une machine jusqu'à l'instant t (voir riserDuty). */
export function dutyAt(duty, t) {
  const i = upperBound(duty.spans, t, (s) => s[0]) - 1;
  if (i < 0) return 0;
  const [a, b] = duty.spans[i];
  return duty.before[i] + Math.min(t, b) - a;
}
