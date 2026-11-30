// Tuyauterie murale : module pur (sans Three.js).
//
// Comme dans les salles des films d'Animusic, le mur du fond (la conque) est couvert de
// tuyaux : des conduites de tous calibres, posées sur plusieurs plans devant la paroi, qui
// montent du sol, filent à l'horizontale, tournent à angle droit, avec leurs brides, leurs
// vannes à volant, leurs manomètres et leurs boîtes de jonction ; des poteaux les portent.
// Au milieu, un buffet de colonnes de verre, une par instrument : à chaque note de
// l'instrument, une lueur de sa couleur monte dans sa colonne. Le mur respire ainsi avec la
// musique, instrument par instrument.
//
// Repère du mur : s abscisse curviligne le long de la paroi (0 au milieu du fond de scène,
// positive vers la droite vue du public), y hauteur, d distance à la paroi (vers la scène).

export const WALL_DEFAULTS = {
  span: 0.6, // part de l'ouverture de la conque couverte par la tuyauterie (autour du fond)
  height: 9.5, // (m) hauteur couverte
  cell: 0.3, // (m) pas de la grille du tracé
  layers: [0.38, 0.68, 1.0], // (m) distances des plans de tuyaux à la paroi
  runs: [44, 36, 28], // essais de conduites par plan (certaines ne trouvent pas la place)
  radii: [0.05, 0.07, 0.09, 0.12, 0.16, 0.2], // calibres possibles (m)
  postPitch: 3.6, // (m) entre deux poteaux
  columns: 8, // colonnes de verre au plus
  columnPitch: 0.75, // (m) entre deux colonnes
  columnRadius: 0.09,
  pulseSpeed: 4, // (m/s) montée d'une lueur dans sa colonne
  pulseLength: 0.5, // (m) longueur d'une lueur
};

/** Pseudo-aléatoire déterministe : le même mur pour la même salle. */
function random(seed) {
  let x = seed % 2147483647 || 1;
  return () => (x = (x * 16807) % 2147483647) / 2147483647;
}

/**
 * Tracé du mur.
 * @param wallR rayon de la conque ; columns [{ instrument, track, onsets }] instruments des colonnes de verre
 * @returns { width, height, runs: [{ r, material, layer, d, pts: [[s, y]…] }], valves, gauges, boxes, posts, columns, header }
 */
export function planPipeWall(wallR, columns = [], options = {}) {
  const o = { ...WALL_DEFAULTS, ...options };
  const width = 2 * Math.PI * wallR * ((210 / 360) * o.span); // longueur d'arc couverte
  const ns = Math.floor(width / o.cell);
  const ny = Math.floor(o.height / o.cell);
  const s0 = -(ns * o.cell) / 2;
  const S = (i) => s0 + i * o.cell;
  const Y = (j) => j * o.cell;
  const rnd = random(Math.round(wallR * 1000) + 17);
  const pick = (list) => list[Math.floor(rnd() * list.length)];

  // Buffet de colonnes de verre, au milieu, sur le plan de devant : on le garde libre.
  const cols = columns.slice(0, o.columns);
  const colW = cols.length ? (cols.length - 1) * o.columnPitch : 0;
  const colTop = (k) => o.height * 0.62 + 0.45 * Math.abs(k - (cols.length - 1) / 2);
  const outColumns = cols.map((c, k) => ({ ...c, s: -colW / 2 + k * o.columnPitch, y0: 0.35, y1: colTop(k), r: o.columnRadius, d: o.layers[o.layers.length - 1] }));
  const header = cols.length ? { s0: -colW / 2 - 0.4, s1: colW / 2 + 0.4, y: Math.max(...outColumns.map((c) => c.y1)) + 0.35, r: 0.11, d: o.layers[o.layers.length - 1] } : null;
  // Montées des colonnes jusqu'au collecteur, au-dessus de chacune.
  for (const c of outColumns) c.riseTo = header ? header.y : c.y1;

  const runs = [];
  const valves = [];
  const gauges = [];
  const boxes = [];
  o.layers.forEach((d, layer) => {
    const grid = new Uint8Array(ns * ny);
    const at = (i, j) => j * ns + i;
    const inside = (i, j) => i >= 0 && i < ns && j >= 0 && j < ny;
    // Le buffet de verre (et son collecteur) masque une bande : le plan de devant la laisse libre.
    if (layer === o.layers.length - 1 && cols.length) {
      const i0 = Math.floor((-colW / 2 - 0.9 - s0) / o.cell);
      const i1 = Math.ceil((colW / 2 + 0.9 - s0) / o.cell);
      for (let i = Math.max(0, i0); i <= Math.min(ns - 1, i1); i++) for (let j = 0; j < ny; j++) grid[at(i, j)] = 1;
    }
    // Calibre : plus gros près de la paroi, sans que le tuyau touche le plan de derrière.
    const maxR = Math.min(d - 0.2, layer === 0 ? 0.2 : 0.12);
    const radii = o.radii.filter((r) => r <= maxR);
    // Libre : aucune case prise autour de (i, j) (hors du mur, une case ne gêne pas).
    const free = (i, j, w) => {
      if (!inside(i, j)) return false;
      for (let a = -w; a <= w; a++) for (let b = -w; b <= w; b++) if (inside(i + a, j + b) && grid[at(i + a, j + b)]) return false;
      return true;
    };
    // Front d'avancée : la rangée de cases juste au-delà de l'emprise, dans le sens de marche.
    const ahead = (i, j, dir, w) => {
      const [fi, fj] = [i + dir[0] * (w + 1), j + dir[1] * (w + 1)];
      if (!inside(i + dir[0], j + dir[1])) return false;
      for (let l = -w; l <= w; l++) {
        const [ci, cj] = [fi + dir[1] * l, fj + dir[0] * l];
        if (inside(ci, cj) && grid[at(ci, cj)]) return false;
      }
      return true;
    };
    const mark = (i, j, w) => {
      for (let a = -w; a <= w; a++) for (let b = -w; b <= w; b++) if (inside(i + a, j + b)) grid[at(i + a, j + b)] = 1;
    };
    for (let n = 0; n < o.runs[layer]; n++) {
      const r = pick(radii);
      const w = Math.ceil(r / o.cell); // demi-largeur occupée, en cases (marge comprise)
      // Départ : du sol, ou d'un bord du mur.
      let i;
      let j;
      let dir;
      if (rnd() < 0.65) {
        i = Math.floor(rnd() * ns);
        j = 0;
        dir = [0, 1];
      } else {
        const left = rnd() < 0.5;
        i = left ? 0 : ns - 1;
        j = Math.floor((0.15 + rnd() * 0.75) * ny);
        dir = [left ? 1 : -1, 0];
      }
      if (!free(i, j, w)) continue;
      const pts = [[i, j]];
      let segments = 0;
      const want = 2 + Math.floor(rnd() * 4);
      while (segments < want) {
        const len = 3 + Math.floor(rnd() * (dir[0] ? 18 : 12));
        let k = 0;
        while (k < len) {
          const ni = i + dir[0];
          const nj = j + dir[1];
          if (!ahead(i, j, dir, w)) break;
          mark(i, j, w);
          i = ni;
          j = nj;
          k++;
        }
        if (k < 3) break;
        mark(i, j, w);
        pts.push([i, j]);
        segments++;
        // Coude à angle droit : vers le haut ou le bas après un tronçon horizontal, de côté après un vertical.
        dir = dir[0] ? [0, rnd() < 0.75 ? 1 : -1] : [rnd() < 0.5 ? 1 : -1, 0];
      }
      if (pts.length < 2) continue;
      const run = { r, material: Math.floor(rnd() * 5), layer, d, pts: pts.map(([a, b]) => [S(a), Y(b)]) };
      runs.push(run);
      // Accessoires : une vanne à volant, un manomètre, une boîte de jonction, de temps en temps.
      for (let q = 1; q < run.pts.length; q++) {
        const [a, b] = [run.pts[q - 1], run.pts[q]];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L > 1.4 && rnd() < 0.35) {
          const f = 0.3 + rnd() * 0.4;
          valves.push({ s: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, d, r, axis: a[0] === b[0] ? 'y' : 's' });
        } else if (L > 1.2 && a[0] === b[0] && rnd() < 0.25) {
          gauges.push({ s: a[0], y: a[1] + (b[1] - a[1]) * (0.3 + rnd() * 0.4), d, r });
        }
        if (q < run.pts.length - 1 && rnd() < 0.18) boxes.push({ s: b[0], y: b[1], d, size: Math.max(0.22, r * 3) });
      }
    }
  });
  // Poteaux : de fond en comble, contre la paroi.
  const posts = [];
  for (let s = s0 + o.postPitch / 2; s < -s0; s += o.postPitch) posts.push({ s, h: o.height + 0.4 });
  return { width: ns * o.cell, height: o.height, options: o, runs, valves, gauges, boxes, posts, columns: outColumns, header };
}

/**
 * Lueurs en vol dans une colonne de verre à l'instant t : une par note jouée depuis moins
 * que la durée de la montée. Appelle emit(y) avec la hauteur du milieu de chaque lueur.
 */
export function columnPulses(column, t, o, emit) {
  const on = column.onsets;
  const rise = (column.riseTo - column.y0) / o.pulseSpeed;
  // Dernière note avant t (recherche dichotomique), puis on remonte tant que la lueur est en vol.
  let lo = 0;
  let hi = on.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (on[m] <= t) lo = m + 1;
    else hi = m;
  }
  let n = 0;
  for (let i = lo - 1; i >= 0 && t - on[i] < rise && n < 24; i--, n++) emit(column.y0 + (t - on[i]) * o.pulseSpeed);
}
