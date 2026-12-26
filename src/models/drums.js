// Batterie : module pur (sans Three.js), comme choreography.js.
//
// Chaque élément de batterie utilisé par le morceau est joué par des billes : une trompe du
// bouquet, derrière la grosse caisse, lance la sienne pile pour l'instant de la note (voir
// plantJets), et la bille rebondie rentre au bouquet par la collerette (kitLane.js).

export const DRUM_DEFAULTS = {
  pulseDecay: 7,
  // Taille du kit, rapportée à PIECES : un peu plus grand que nature (grosse caisse
  // de 80 cm). Rien ne l'entoure plus : il doit tenir son estrade et se lire de loin.
  ballKitScale: 0.9,
  ballRadius: 0.043, // au-delà, l'écart minimal entre deux frappes dépasse 80 ms (doubles de grosse caisse perdus)
  ballBounce: 0.55, // restitution du rebond (grosse caisse ; ailleurs, voir JETS)
  // Bouquet de trompes, derrière la grosse caisse, à la place du batteur : une trompe par élément,
  // rangées de gauche à droite comme leurs cibles (deux jets ne se croisent jamais).
  jetZ: -1.48, // ligne des pavillons
  jetPitch: 0.185, // écart entre deux pavillons
  jetStem: 0.118, // écart entre deux tiges, à la sortie du sommier
  jetTop: 1.34, // hauteur du pavillon du milieu ; les autres descendent vers les bords, en crête
  jetFall: 0.7,
  chestTop: 0.27, // dessus du sommier
  pipeRadius: 0.052, // rayon extérieur des tiges
  portRadius: 0.115, // cuvette au ras du plancher, où tombent les billes de la grosse caisse et du bloc
  portY: 0.05, // hauteur du centre de la bille quand la cuvette l'avale
};

// Disposition (repère local du kit : +z vers la caméra).
export const PIECES = {
  kick: { kind: 'kick', radius: 0.45, depth: 0.4, y: 0.5, pos: [0, -0.75] },
  snare: { kind: 'drum', radius: 0.3, depth: 0.16, y: 0.72, pos: [-0.85, 0.25] },
  hihat: { kind: 'cymbal', radius: 0.32, y: 1.0, pos: [-1.65, -0.05] },
  tomHigh: { kind: 'drum', radius: 0.24, depth: 0.22, y: 0.98, pos: [-0.45, -0.25] },
  tomMid: { kind: 'drum', radius: 0.27, depth: 0.24, y: 1.0, pos: [0.4, -0.25] },
  tomLow: { kind: 'drum', radius: 0.36, depth: 0.4, y: 0.62, pos: [1.05, 0.3] },
  crash: { kind: 'cymbal', radius: 0.45, y: 1.65, pos: [-1.45, -1.0] },
  ride: { kind: 'cymbal', radius: 0.52, y: 1.4, pos: [1.75, -0.35] },
  perc: { kind: 'block', radius: 0.18, depth: 0.12, y: 0.85, pos: [0, 0.75] },
};

/**
 * Jets. `speed` : vitesse horizontale (m/s) ; deux billes d'un même élément se croisent à cette
 * vitesse × l'écart de leurs notes : lente pour les éléments proches du bouquet (leur jet monte plus
 * haut), vive pour ceux qui jouent serré. `out` : distance du rebond, de la frappe au cornet de la
 * collerette (la restitution s'en déduit).
 */
const JETS = {
  snare: { speed: 1.62, out: 1.1 },
  hihat: { speed: 1.68, out: 1.0 },
  tomHigh: { speed: 1.35, out: 1.12 },
  tomMid: { speed: 1.35, out: 1.12 },
  tomLow: { speed: 1.62, out: 1.0 },
  crash: { speed: 1.15, out: 0.9 },
  ride: { speed: 1.65, out: 0.98 },
  perc: { speed: 1.8, out: 1.12 },
};

/** Fin de chaque branche de la collerette, derrière le kit (à gauche ; à droite, en miroir), avant le sommier. */
const LANE_BACK = [[-2.12, -0.75], [-1.62, -1.5]];

/** Élément de batterie correspondant à une note General MIDI (canal 10). */
export function pieceForNote(midi) {
  if (midi === 35 || midi === 36) return 'kick';
  if (midi >= 37 && midi <= 40) return 'snare';
  if (midi === 42 || midi === 44 || midi === 46) return 'hihat';
  if (midi === 41 || midi === 43) return 'tomLow';
  if (midi === 45 || midi === 47) return 'tomMid';
  if (midi === 48 || midi === 50) return 'tomHigh';
  if (midi === 49 || midi === 52 || midi === 55 || midi === 57) return 'crash';
  if (midi === 51 || midi === 53 || midi === 59) return 'ride';
  return 'perc';
}

const norm2 = ([x, z]) => {
  const l = Math.hypot(x, z) || 1;
  return [x / l, z / l];
};

function upperBound(arr, value) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].time <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

import { planKitRide } from './ride.js';
import { LANE, planLane, spoutPath, scheduleLane, laneCrowd } from './kitLane.js';
import { planStrike, buildStation, stationBall, assignShots, maxConcurrent, fallTime, GRAVITY } from './ballistics.js';

/**
 * @param {Array<{midi:number,time:number,velocity:number,track:number}>} notes notes de percussion
 * @param {{center?: number[]}} options center = position du kit dans la scène
 */
export function buildDrumKit(notes, options = {}) {
  const o = { ...DRUM_DEFAULTS, ...options };
  const center = o.center ?? [0, 0, 0];
  const byPiece = new Map();
  for (const n of [...notes].sort((a, b) => a.time - b.time)) {
    const name = pieceForNote(n.midi);
    if (!byPiece.has(name)) byPiece.set(name, []);
    byPiece.get(name).push({ time: n.time, velocity: n.velocity, track: n.track, midi: n.midi });
  }

  const pieces = Object.keys(PIECES)
    .filter((name) => byPiece.has(name))
    .map((name) => {
      const k = o.ballKitScale;
      const ref = PIECES[name];
      const def = { ...ref, radius: ref.radius * k, depth: ref.depth === undefined ? undefined : ref.depth * k, y: ref.y * k, pos: [ref.pos[0] * k, ref.pos[1] * k] };
      const pos = [center[0] + def.pos[0], def.y, center[2] + def.pos[1]];
      return { name, ...def, position: pos, hits: byPiece.get(name) };
    });

  const jets = plantJets(pieces, center, o);
  // Toutes les billes du kit, triées par instant de frappe (réservoir de rendu).
  const shots = pieces.flatMap((p, i) => p.shots.map((h) => ({ time: h.time, track: h.track, velocity: h.velocity, hold: h.hold, hops: h.hops, piece: i, station: p.station }))).sort((a, b) => a.time - b.time);
  // Collerette : les billes rebondies font le tour du kit et rentrent au bouquet (voir kitLane.js).
  const lanes = jets?.lanes ?? [];
  for (const lane of lanes) {
    const caught = lane.taps.flatMap((tap) => tap.piece.shots.map((h) => ({ time: h.time + (h.hold ?? 0) + tap.piece.station.flightOut, track: h.track, tap, shot: h }))).sort((a, b) => a.time - b.time);
    lane.balls = scheduleLane(lane, caught, o.ballRadius);
  }
  const before = Math.max(...pieces.map((p) => p.station.before));
  const extent = extentOf(pieces, center, o, lanes);
  // Grand huit au-dessus et derrière le kit (voir ride.js) : l'estrade le porte aussi.
  const ride = planKitRide(extent, center, o.ballRadius);
  const w = ride.zone;
  extent.minX = Math.min(extent.minX, w.x0 - center[0]);
  extent.maxX = Math.max(extent.maxX, w.x1 - center[0]);
  extent.minZ = Math.min(extent.minZ, w.z0 - center[2]);
  return {
    options: o,
    center,
    pieces,
    shots,
    jets,
    lanes,
    maxBalls: maxConcurrent(shots) + lanes.reduce((n, lane) => n + laneCrowd(lane), 0),
    before,
    after: Math.max(...pieces.map((p) => p.station.after)) + Math.max(0, ...shots.map((h) => h.hold ?? 0)),
    lead: before,
    extent,
    ride,
  };
}

const unit3 = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const len3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const along = (p, d, s) => [p[0] + d[0] * s, p[1] + d[1] * s, p[2] + d[2] * s];

/**
 * Plante les trompes et donne sa station à chaque élément. Rend le sommier du bouquet
 * ({ x0, x1, z, top }), ou null s'il n'y a que la grosse caisse.
 */
function plantJets(pieces, center, o) {
  const aim = (p) => p.position[0] - center[0];
  // Du bouquet, chaque élément est vu sous un azimut : c'est l'ordre des trompes.
  const azimuth = (p) => Math.atan2(aim(p), p.position[2] - center[2] - o.jetZ);
  const fan = pieces.filter((p) => p.kind !== 'kick').sort((a, b) => azimuth(a) - azimuth(b));
  const mid = (fan.length - 1) / 2;
  fan.forEach((p, i) => {
    const x = (i - mid) * o.jetPitch;
    const mouth = [center[0] + x, o.jetTop - o.jetFall * x * x, center[2] + o.jetZ];
    withStation(p, mouth, [center[0] + (i - mid) * o.jetStem, o.chestTop, center[2] + o.jetZ - 0.06], o);
  });
  for (const p of pieces) if (p.kind === 'kick') withStation(p, null, null, o);
  if (!fan.length) return null;
  const chest = { x: center[0], z: center[2] + o.jetZ - 0.06, half: Math.max(0.3, mid * o.jetStem + 0.14), top: o.chestTop };
  chest.lanes = [-1, 1].flatMap((side) => {
    const mine = fan.filter((p) => !p.station.well && Math.sign(aim(p)) === side);
    if (side < 0) mine.reverse(); // dans le sens de la marche : du devant du kit vers l'arrière
    if (!mine.length) return [];
    const drops = mine.map((piece) => ({ piece, at: piece.station.port }));
    const way = [...LANE_BACK.map(([x, z]) => [center[0] - side * x, center[2] + z]), [center[0] + side * (chest.half + 0.25), chest.z], [center[0] + side * (chest.half - 0.1), chest.z]];
    const lane = planLane(drops, way);
    lane.side = side;
    for (const tap of lane.taps) {
      const st = tap.piece.station;
      const neck = spoutPath(lane, tap, st.catch);
      tap.piece.station = buildStation(st, { ballRadius: o.ballRadius, feed: st.feed.points, drain: neck, hide: 0.2, hideOut: 0.13 });
      tap.piece.station.lane = tap;
      tap.piece.shots = assignShots(tap.piece.station, tap.piece.hits);
    }
    return [lane];
  });
  return chest;
}

/** Tige d'une trompe : sort du sommier (ou du plancher) à la verticale, finit dans l'axe du tir. */
function stem(root, mouth, dir, bow, straight) {
  const tip = mouth;
  mouth = along(tip, dir, -straight); // le pavillon coulisse sur ce bout droit
  const L = len3(mouth, root);
  const p1 = [root[0], root[1] + L * bow, root[2]];
  const p2 = along(mouth, dir, -L * bow);
  const n = 28;
  const bend = Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const u = 1 - t;
    return root.map((v, k) => u * u * u * v + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * mouth[k]);
  });
  return [...bend, tip];
}

/**
 * Station de billes d'un élément. Fûts, cymbales et bloc : une trompe du bouquet lance la bille
 * en cloche, par-dessus le kit ; elle tombe de haut sur la peau, rebondit dans le même sens et
 * tombe dans un cornet de la collerette, au ras du plancher (voir kitLane.js).
 * Grosse caisse (peau verticale) : une trompe courte, plantée devant elle, tire presque à
 * l'horizontale ; sa bille retombe dans une cuvette du plancher.
 */
function withStation(piece, mouth, root, o) {
  const r = o.ballRadius;
  const pos = piece.position;
  let hit;
  let normal;
  let T;
  let v0;
  let flightOut;
  let restitution = o.ballBounce;
  // Au milieu, grosse caisse et bloc : une cuvette du plancher, pour laisser le devant du kit ouvert.
  const well = piece.kind === 'kick' || piece.kind === 'block';
  if (piece.kind === 'kick') {
    // Frappe sur la peau avant, côté caméra : par derrière, le fût cachait la bille au
    // moment du coup et la grosse caisse semblait sonner seule. La bille part devant le fût,
    // un peu sur la droite, et frappe le haut de la peau, loin de l'évent (en bas à droite).
    const front = pos[2] + piece.depth / 2;
    hit = [pos[0] - 0.06, pos[1] + 0.12, front + r];
    normal = [0, 0, 1];
    piece.hitPoint = [hit[0], hit[1], front];
    T = 0.26;
    mouth = [hit[0] + 0.3, hit[1] - 0.25, hit[2] + 0.8];
    v0 = [-0.3 / T, (0.25 + 0.5 * GRAVITY * T * T) / T, -0.8 / T];
    root = [mouth[0] + 0.05, 0, mouth[2] + 0.13];
    flightOut = fallTime(v0[1] - GRAVITY * T, hit[1] - o.portY); // une peau verticale garde la vitesse verticale
  } else {
    const d = norm2([pos[0] - mouth[0], pos[2] - mouth[2]]);
    piece.jetDir = d; // sens du jet : le fût penche et le micro s'écarte d'après lui (voir la vue)
    const cymbal = piece.kind === 'cymbal';
    const offset = cymbal ? piece.radius * 0.75 : piece.radius * 0.35;
    // Surface réellement frappée : la peau, le dessus du bloc, ou le bronze (profil de la cymbale).
    const surface = cymbal ? pos[1] - 0.02 + 0.013 * (1 - (0.75 - 0.6) / 0.4) : pos[1];
    piece.hitPoint = [pos[0] + d[0] * offset, surface, pos[2] + d[1] * offset];
    hit = [piece.hitPoint[0], surface + r * 1.004, piece.hitPoint[2]];
    normal = [0, 1, 0];
    T = Math.hypot(hit[0] - mouth[0], hit[2] - mouth[2]) / JETS[piece.name].speed;
    v0 = [(hit[0] - mouth[0]) / T, (hit[1] - mouth[1] + 0.5 * GRAVITY * T * T) / T, (hit[2] - mouth[2]) / T];
    flightOut = JETS[piece.name].out / JETS[piece.name].speed;
    restitution = (0.5 * GRAVITY * flightOut - (hit[1] - (well ? o.portY : LANE.lip)) / flightOut) / (GRAVITY * T - v0[1]);
  }
  const vIn = [v0[0], v0[1] - GRAVITY * T, v0[2]];
  const strike = planStrike({ hit, normal, vIn, flightIn: T, restitution, flightOut });
  const feed = stem(root, mouth, unit3(strike.v0), piece.kind === 'kick' ? 0.42 : 0.38, piece.kind === 'kick' ? 0.13 : 0.25);
  const down = unit3(strike.vCatch);
  const drain = [strike.catch, along(strike.catch, down, 0.2)]; // sous le plancher : cachée par la cuvette
  const st = (piece.station = buildStation(strike, { ballRadius: r, feed, drain, hide: 0.2 }));
  st.well = well;
  // Point de chute : là où la bille passe sous le bord de sa cuvette ; ailleurs, l'axe du col.
  const s = (well ? o.portY - r * 0.4 : LANE.lip - LANE.y - LANE.drop) / -down[1];
  st.port = [strike.catch[0] + down[0] * s, strike.catch[2] + down[2] * s];
  piece.shots = assignShots(st, piece.hits);
  return piece;
}

/** Encombrement du kit autour de son centre (jets, trompes et cuvettes compris). */
function extentOf(pieces, center, o, lanes) {
  const e = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity, top: 0 };
  const grow = (x, y, z, pad) => {
    e.minX = Math.min(e.minX, x - center[0] - pad);
    e.maxX = Math.max(e.maxX, x - center[0] + pad);
    e.minZ = Math.min(e.minZ, z - center[2] - pad);
    e.maxZ = Math.max(e.maxZ, z - center[2] + pad);
    e.top = Math.max(e.top, y + pad);
  };
  for (const lane of lanes) for (const q of lane.path.points) grow(q[0], q[1], q[2], 0.2);
  for (const p of pieces) {
    grow(p.position[0], p.position[1], p.position[2], p.radius + 0.35);
    for (const q of p.station.feed.points) grow(q[0], q[1], q[2], o.pipeRadius + 0.15);
    grow(p.station.port[0], 0, p.station.port[1], o.portRadius + 0.15);
    const q = [0, 0, 0];
    for (let dt = -p.station.flightIn; dt < p.station.flightOut; dt += 0.02) if (stationBall(p.station, dt, q)) grow(q[0], q[1], q[2], o.ballRadius + 0.06);
  }
  return e;
}

/** Éclat / vibration après la dernière frappe. */
export function hitPulse(kit, piece, t) {
  const i = upperBound(piece.hits, t) - 1;
  if (i < 0) return { pulse: 0, since: Infinity, track: -1 };
  const h = piece.hits[i];
  const since = t - h.time;
  return { pulse: h.velocity * Math.exp(-since * kit.options.pulseDecay), since, track: h.track };
}
