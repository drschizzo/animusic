// Plans de scène : où se pose chaque instrument (module pur).
//
// Aucun instrument n'occupe d'office le milieu : chaque morceau a son plan, tiré d'après ses
// notes, et ce plan décide de la silhouette de toute la machine. Un plan ne fait que proposer une
// place, une hauteur et une orientation à chacun ; `settle` recule ensuite ceux qui se gênent,
// si bien qu'un plan n'a pas à connaître les tailles exactes. Les deux salles des machines du
// réseau (trunks.js) font partie du plan : leur place est réservée comme celle d'un instrument.
//
// Repère : x vers la droite, z vers le public ; lacet 0 = face au public.

const TAU = 2 * Math.PI;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const PLAN_DEFAULTS = {
  aisle: 1.3, // allée entre deux rangs : des tapis y passent, des lanceurs s'y plantent
  gap: 0.45, // entre deux voisins d'un même rang
  near: 0.3, // … et au plus serré, une fois tournés (voir settle)
  step: 0.15, // pas du recul de settle
};

/** Coins et axes d'un rectangle au sol { center, yaw, halfW, halfD }. */
const axesOf = (r) => [
  [Math.cos(r.yaw), -Math.sin(r.yaw)],
  [Math.sin(r.yaw), Math.cos(r.yaw)],
];

/** Deux rectangles orientés se chevauchent-ils, à `gap` près ? */
export function overlaps(a, b, gap = 0) {
  const [A, B] = [axesOf(a), axesOf(b)];
  const reach = (r, [ux, uz], [ax, az]) => Math.abs(ux[0] * ax + ux[1] * az) * r.halfW + Math.abs(uz[0] * ax + uz[1] * az) * r.halfD;
  const [dx, dz] = [b.center[0] - a.center[0], b.center[1] - a.center[1]];
  return [...A, ...B].every((x) => Math.abs(dx * x[0] + dz * x[1]) < reach(a, A, x) + reach(b, B, x) + gap);
}

/** Direction vers laquelle un point tourné de `yaw` regarde. */
const facingDir = (yaw) => [Math.sin(yaw), Math.cos(yaw)];
/** Lacet pour regarder de (x, z) vers (tx, tz). */
const lookAt = (x, z, tx, tz) => Math.atan2(tx - x, tz - z);

/**
 * Hauteur que l'œil donne à un instrument : les bas devant, les hauts derrière.
 * (Rang de la table SEATS de l'arrangeur, puis hauteur du meuble.)
 */
const stature = (it) => it.tier * 10 + it.height;
const width = (list, gap) => list.reduce((s, it) => s + it.seatW + gap, -gap);

/** Range une liste du milieu vers les bords : le premier au centre. */
function centered(list) {
  const out = [];
  list.forEach((it, k) => (k % 2 ? out.push(it) : out.unshift(it)));
  return out;
}

/** Coupe une liste en `n` rangs dont les largeurs suivent `shares`. */
function split(list, shares, gap) {
  const total = width(list, gap);
  const sum = shares.reduce((a, b) => a + b, 0);
  const rows = shares.map(() => []);
  let k = 0;
  let used = 0;
  let goal = (shares[0] / sum) * total;
  for (const it of list) {
    const w = it.seatW + gap;
    while (k < shares.length - 1 && rows[k].length && used + w / 2 > goal) goal += (shares[++k] / sum) * total;
    rows[k].push(it);
    used += w;
  }
  return rows.filter((r) => r.length);
}

/**
 * Pose un rang droit : bords avant alignés sur le point `at`, le rang court dans la direction
 * perpendiculaire à `yaw`. `bend` : les bouts s'avancent et se tournent vers le milieu.
 */
function row(list, { at, yaw = 0, y, rise = 0, bend = 0, o }) {
  const total = width(list, o.gap);
  const [fx, fz] = facingDir(yaw);
  let s = -total / 2;
  return list.map((it) => {
    const c = s + it.seatW / 2;
    s += it.seatW + o.gap;
    const u = total ? (2 * c) / total : 0;
    const back = it.seatD / 2 - Math.abs(bend) * c * c * 0.05;
    return { it, x: at[0] + fz * c - fx * back, z: at[1] - fx * c - fz * back, yaw: yaw - bend * u, y: y + rise * u, away: [-fx, -fz] };
  });
}

/**
 * Pose une suite le long d'une courbe autour du centre : chacun prend l'angle que sa largeur
 * demande. Angle 0 au fond, positif à droite. `radius(f)`, `height(f)` : selon l'avancée 0..1.
 */
function curve(list, { from, to, radius, height, look = [0, 0], o }) {
  const span = to - from;
  // L'angle total qu'occuperait la suite dit s'il faut élargir la courbe pour qu'elle tienne.
  const need = list.reduce((s, it, k) => s + (it.seatW + o.gap) / radius((k + 0.5) / list.length), 0);
  const k = Math.max(1, need / Math.abs(span));
  let a = from + (Math.sign(span) * Math.max(0, Math.abs(span) - need / k)) / 2;
  return list.map((it, i) => {
    const f = (i + 0.5) / list.length;
    const r = radius(f) * k + it.seatD / 2;
    const w = (it.seatW + o.gap) / (radius(f) * k);
    const c = a + (Math.sign(span) * w) / 2;
    a += Math.sign(span) * w;
    const [x, z] = [Math.sin(c) * r, -Math.cos(c) * r];
    return { it, x, z, yaw: lookAt(x, z, look[0], look[1]), y: height(f), away: [Math.sin(c), -Math.cos(c)] };
  });
}

/**
 * Les plans. Chacun reçoit les instruments triés du plus bas au plus haut (`list`), la batterie à
 * part (`drums`, ou null), la voix principale (`star`), et la taille d'une salle des machines
 * (`hall`) ; il rend { halls: [[x, z], [x, z]], seats: [{ it, x, z, yaw, y, away }] }. Les
 * premiers posés gardent leur place, les suivants reculent (voir settle).
 */
export const STAGE_PLANS = {
  /** Arène : la batterie sur un podium au centre, tout le monde autour d'elle. */
  arena: {
    name: 'Arène',
    fits: ({ drums, list }) => Boolean(drums) && list.length >= 5,
    build: ({ list, drums, hall, o }) => {
      const r = Math.hypot(drums.seatW, drums.seatD) / 2 + o.aisle + 0.6;
      const seats = [{ it: drums, x: 0, z: 0, yaw: 0, y: 1, away: [0, 1] }];
      // Premier cercle : les bas ; second, plus haut, derrière : les grands.
      const room = 1.3 * Math.PI * (r + 1);
      const [inner, outer] = [[], []];
      let used = 0;
      for (const it of list) {
        const first = used + it.seatW <= room && inner.length < Math.ceil(list.length / 2);
        (first ? inner : outer).push(it);
        if (first) used += it.seatW + o.gap;
      }
      const depth = Math.max(...inner.map((it) => it.seatD));
      const half = 0.66 * Math.PI;
      seats.push(...curve(centered(inner), { from: -half, to: half, radius: () => r, height: (f) => 0.5 + 1.3 * (1 - Math.abs(2 * f - 1)), look: [0, 1.5], o }));
      const back = 0.6 * Math.PI;
      if (outer.length) seats.push(...curve(centered(outer), { from: -back, to: back, radius: () => r + depth + o.aisle, height: (f) => 2.6 + 1.2 * (1 - Math.abs(2 * f - 1)), look: [0, 2], o }));
      return { halls: [[-hall.w / 2 - 1, drums.seatD / 2 + o.aisle + hall.d / 2], [hall.w / 2 + 1, drums.seatD / 2 + o.aisle + hall.d / 2]], seats };
    },
  },

  /** Ziggourat : des terrasses de plus en plus étroites, les plus grands au sommet. */
  ziggurat: {
    name: 'Ziggourat',
    fits: ({ list }) => list.length >= 4,
    build: ({ list, drums, hall, o }) => {
      const all = drums ? [...list.slice(0, Math.ceil(list.length * 0.6)), drums, ...list.slice(Math.ceil(list.length * 0.6))] : list;
      const n = clamp(Math.round(width(all, o.gap) / 18), 2, 4);
      const rows = split(all, [[1.2, 1], [0.7, 1.3, 0.9], [0.6, 1.3, 1.05, 0.75]][n - 2], o.gap);
      const seats = [];
      let z = 0;
      rows.forEach((r, k) => {
        seats.push(...row(centered(r), { at: [0, z], y: 0.35 + 1.45 * k, bend: k ? 0.14 : 0, o }));
        z -= Math.max(...r.map((it) => it.seatD)) + o.aisle;
      });
      // Salles de part et d'autre du premier rang : leur fond s'aligne sur le sien.
      const edge = width(rows[0], o.gap) / 2 + 1 + hall.w / 2;
      const front = hall.d / 2 - Math.max(...rows[0].map((it) => it.seatD));
      return { halls: [[-edge, front], [edge, front]], seats };
    },
  },

  /** Canyon : deux falaises à deux étages se font face, la batterie ferme le fond. */
  canyon: {
    name: 'Canyon',
    fits: ({ list }) => list.length >= 6,
    build: ({ list, drums, hall, o }) => {
      const open = 1.12; // (rad) les parois s'ouvrent vers le public
      const seats = [];
      const inner = 2.6; // demi-largeur du défilé, au fond
      const sides = [[], []];
      // Un de chaque côté, en équilibrant les largeurs.
      for (const it of list) sides[width(sides[0], o.gap) <= width(sides[1], o.gap) ? 0 : 1].push(it);
      sides.forEach((own, s) => {
        const sg = s ? 1 : -1;
        const yaw = -sg * open;
        const [low, high] = split(own, [1, 1], o.gap);
        const depth = Math.max(...low.map((it) => it.seatD));
        const [fx, fz] = facingDir(yaw);
        const len = width(low, o.gap);
        // Le bout du fond de la paroi touche presque l'axe, l'autre s'écarte vers le public.
        const c = [sg * (inner + (len / 2) * Math.cos(open)), (len / 2) * Math.sin(open)];
        const order = (l) => (s ? l : [...l].reverse());
        seats.push(...row(order(low), { at: c, yaw, y: 0.5, o }));
        if (high) seats.push(...row(order(high), { at: [c[0] - fx * (depth + o.aisle), c[1] - fz * (depth + o.aisle)], yaw, y: 2.7, o }));
      });
      if (drums) seats.unshift({ it: drums, x: 0, z: -1.5 - drums.seatD / 2, yaw: 0, y: 2.0, away: [0, -1] });
      // Les machines à l'entrée du défilé, là où il s'ouvre.
      const mouth = Math.max(...sides.map((own) => width(split(own, [1, 1], o.gap)[0], o.gap))) * Math.sin(open);
      return { halls: [[-hall.w / 2 - 0.3, mouth * 0.7 + hall.d / 2], [hall.w / 2 + 0.3, mouth * 0.7 + hall.d / 2]], seats };
    },
  },

  /**
   * Spirale : batterie et salles des machines au cœur ; les instruments montent autour en lacets,
   * comme une route de montagne, un premier tour de gauche à droite, le suivant en sens inverse.
   */
  spiral: {
    name: 'Spirale',
    fits: ({ list }) => list.length >= 6,
    build: ({ list, drums, star, hall, o }) => {
      const core = drums ?? star;
      const rest = list.filter((it) => it !== core);
      const r = Math.hypot(core.seatW, core.seatD) / 2 + o.aisle + 0.4;
      const turns = rest.length > 7 ? split(rest, [0.8, 1.2], o.gap) : [rest];
      const seats = [{ it: core, x: 0, z: 0, yaw: 0, y: 0.7, away: [0, 1] }];
      let from = r;
      let done = 0;
      turns.forEach((turn, k) => {
        const s = k % 2 ? -1 : 1;
        const [a, b] = [done, done + turn.length / rest.length];
        const placed = curve(turn, { from: -s * 0.64 * Math.PI, to: s * 0.64 * Math.PI, radius: (f) => from + 1.6 * f, height: (f) => 0.3 + 4.2 * (a + (b - a) * f), look: [0, 2], o });
        seats.push(...placed);
        from = Math.max(...placed.map((p) => Math.hypot(p.x, p.z) + p.it.seatD / 2)) + o.aisle - 1;
        done = b;
      });
      const z = core.seatD / 2 + o.aisle + hall.d / 2;
      return { halls: [[-hall.w / 2 - 0.5, z], [hall.w / 2 + 0.5, z]], seats };
    },
  },

  /** Deux collines, chacune à son étagement, et la vallée des machines entre elles. */
  hills: {
    name: 'Deux collines',
    fits: ({ list }) => list.length >= 7,
    build: ({ list, drums, hall, o }) => {
      const sides = [[], []];
      list.forEach((it, k) => sides[((k + 1) >> 1) % 2].push(it));
      const seats = [];
      if (drums) seats.push({ it: drums, x: 0, z: -2 - drums.seatD / 2, yaw: 0, y: 0.8, away: [0, -1] });
      sides.forEach((own, s) => {
        const sg = s ? 1 : -1;
        const yaw = -sg * 0.2;
        const [fx, fz] = facingDir(yaw);
        // Deux ou trois instruments par palier : la colline monte au lieu de s'étaler.
        const rows = split(own, Array.from({ length: clamp(Math.round(width(own, o.gap) / 9.5), 2, 4) }, (_, k) => 1.1 - 0.1 * k), o.gap);
        const wide = Math.max(...rows.map((r) => width(r, o.gap)));
        let [x, z] = [sg * (2.4 + (wide / 2) * Math.cos(yaw)), 2];
        rows.forEach((r, k) => {
          // Les deux sommets n'ont pas la même hauteur : la scène n'est pas un miroir.
          seats.push(...row(centered(r), { at: [x, z], yaw, y: 0.4 + (s ? 1.5 : 1.25) * k, bend: -0.12, o }));
          const back = Math.max(...r.map((it) => it.seatD)) + o.aisle;
          x -= fx * back;
          z -= fz * back;
        });
      });
      // Les machines remplissent la vallée, l'une derrière l'autre, dans le dos de la batterie.
      const z = -2 - (drums?.seatD ?? 0) - o.aisle - hall.d / 2;
      return { halls: [[0, z], [0, z - hall.d - 0.6]], seats };
    },
  },

  /** Proue : la voix principale à la pointe, les autres en V derrière elle, tournés vers le dehors. */
  prow: {
    name: 'Proue',
    fits: ({ list }) => list.length >= 5,
    build: ({ list, drums, star, hall, o }) => {
      const rest = list.filter((it) => it !== star);
      const seats = [{ it: star, x: 0, z: 0, yaw: 0, y: 0.4, away: [0, -1] }];
      const lean = 0.62;
      const [low, high] = split(rest, rest.length > 5 ? [1, 0.9] : [1], o.gap);
      const wing = (own, z0, y, rise) => {
        for (const sg of [-1, 1]) {
          const mine = own.filter((_, k) => k % 2 === (sg > 0 ? 1 : 0));
          const yaw = sg * lean;
          let along = star.seatW * 0.3 + 0.6;
          mine.forEach((it, k) => {
            const c = along + it.seatW / 2;
            along += it.seatW + o.gap;
            const [fx, fz] = facingDir(yaw);
            seats.push({ it, x: sg * c * Math.cos(lean) - fx * (it.seatD / 2), z: z0 - c * Math.sin(lean) - fz * (it.seatD / 2), yaw, y: y + rise * k, away: [-fx * 0.3, -1] });
          });
        }
      };
      wing(low, 0.8 - star.seatD / 2, 0.6, 0.45);
      const deep = 0.8 - star.seatD / 2 - Math.max(...low.map((it) => it.seatD)) / Math.cos(lean) - o.aisle;
      if (drums) seats.push({ it: drums, x: 0, z: deep - drums.seatD / 2 - 0.5, yaw: 0, y: 2.4, away: [0, -1] });
      if (high) wing(high, drums ? deep - drums.seatD * 0.55 : deep, 3, 0.35);
      const out = star.seatW / 2 + 1.4 + hall.w / 2;
      return { halls: [[-out, hall.d * 0.45], [out, hall.d * 0.45]], seats };
    },
  },

  /** Vague : des rangs en biais qui montent d'un bord de la scène à l'autre. */
  wave: {
    name: 'Vague',
    fits: ({ list }) => list.length >= 5,
    build: ({ list, drums, hall, o }) => {
      const all = drums ? [...list.slice(0, Math.floor(list.length / 2)), drums, ...list.slice(Math.floor(list.length / 2))] : list;
      const n = clamp(Math.round(width(all, o.gap) / 20), 2, 4);
      const rows = split(all, Array.from({ length: n }, (_, k) => 1 + 0.1 * k), o.gap);
      const yaw = 0.48;
      const [fx, fz] = facingDir(yaw);
      const seats = [];
      let [x, z] = [0, 0];
      rows.forEach((r, k) => {
        seats.push(...row(r, { at: [x, z], yaw, y: 1 + 1.35 * k, rise: k % 2 ? 0.45 : -0.45, o }));
        const back = Math.max(...r.map((it) => it.seatD)) + o.aisle;
        // Chaque rang glisse de côté par rapport au précédent : la crête déferle.
        const slip = k % 2 ? -1.6 : 2.2;
        x += -fx * back + fz * slip;
        z += -fz * back - fx * slip;
      });
      // La batterie, qui ne suit pas le biais, garde sa place : ses voisins s'écartent.
      seats.sort((a, b) => (b.it === drums) - (a.it === drums));
      return { halls: [[hall.w * 0.75, hall.d * 0.75 + 1], [-hall.w * 0.35, hall.d + 2.5]], seats };
    },
  },
};

const rectOf = (p) => ({ center: [p.x, p.z], yaw: p.yaw, halfW: p.it.seatW / 2, halfD: p.it.seatD / 2 });

/** Recule chaque instrument, dans l'ordre, jusqu'à ne plus gêner ceux qui sont déjà posés ni les salles. */
function settle(seats, halls, o) {
  const placed = [];
  for (const p of seats) {
    // Le kit est construit dans le repère de la scène : il regarde toujours le public.
    if (p.it.kind === 'drums') p.yaw = 0;
    const l = Math.hypot(...p.away) || 1;
    // (L'allée ne compte que devant et derrière : deux voisins d'un rang se tiennent plus près.)
    const deep = (r) => ({ ...r, halfD: r.halfD + (o.aisle - o.near) / 2 });
    const free = () => !halls.some((h) => overlaps(h, rectOf(p), o.gap)) && !placed.some((q) => overlaps(deep(rectOf(p)), deep(rectOf(q)), o.near));
    for (let n = 0; n < 400 && !free(); n++) {
      p.x += (p.away[0] / l) * o.step;
      p.z += (p.away[1] / l) * o.step;
    }
    placed.push(p);
  }
  return placed;
}

/** Centre du plus petit cercle (approché) qui contient tous les coins : la scène est ronde. */
function middle(rects) {
  const pts = rects.flatMap((r) => {
    const [ux, uz] = axesOf(r);
    return [-1, 1].flatMap((a) => [-1, 1].map((b) => [r.center[0] + ux[0] * a * r.halfW + uz[0] * b * r.halfD, r.center[1] + ux[1] * a * r.halfW + uz[1] * b * r.halfD]));
  });
  let c = [0, 0];
  for (let k = 1; k <= 400; k++) {
    const far = pts.reduce((m, p) => (Math.hypot(p[0] - c[0], p[1] - c[1]) > Math.hypot(m[0] - c[0], m[1] - c[1]) ? p : m), pts[0]);
    c = [c[0] + (far[0] - c[0]) / (k + 1), c[1] + (far[1] - c[1]) / (k + 1)];
  }
  return c;
}

/** Plan d'un morceau : celui qu'on impose (`wanted`), sinon tiré parmi ceux qui conviennent. */
export function choosePlan(context, seed, wanted) {
  if (STAGE_PLANS[wanted]?.fits(context)) return wanted;
  const fit = Object.keys(STAGE_PLANS).filter((k) => STAGE_PLANS[k].fits(context));
  return fit.length ? fit[Math.floor(seed * fit.length) % fit.length] : null;
}

/**
 * Place les instruments.
 * @param items [{ kind, seatW, seatD, tier, height, n }]
 * @param options seed 0..1 (le morceau), mirror, plan (nom imposé), hall { w, d } taille d'une salle des machines (null : sans réseau)
 * @returns { plan, halls: [{ center, yaw, halfW, halfD }], seats: [{ it, x, z, yaw, y }] }
 */
export function planStage(items, { seed = 0, mirror = false, plan = null, hall = null, ...options } = {}) {
  const o = { ...PLAN_DEFAULTS, ...options };
  const drums = items.find((it) => it.kind === 'drums') ?? null;
  const list = items.filter((it) => it !== drums).sort((a, b) => stature(a) - stature(b) || b.n - a.n);
  // Voix principale : la plus fournie de celles qui ne cachent pas les autres.
  const star = [...list].sort((a, b) => (a.height > 3.2) - (b.height > 3.2) || b.n - a.n)[0];
  const size = hall ?? { w: 2, d: 2 };
  const context = { list, drums, star, hall: size, o };
  const name = choosePlan(context, seed, plan);
  // Petite formation : un seul rang en arc, salles des machines devant.
  const raw = name
    ? STAGE_PLANS[name].build(context)
    : { halls: [[-size.w * 0.55, size.d], [size.w * 0.55, size.d]], seats: row(centered(drums ? [drums, ...list] : list), { at: [0, 0], y: 0.4, bend: 0.3, o }) };
  const halls = hall ? raw.halls.map(([x, z]) => ({ center: [x, z], yaw: 0, halfW: hall.w / 2, halfD: hall.d / 2 })) : [];
  const seats = settle(raw.seats, halls, o);
  const [cx, cz] = middle([...halls, ...seats.map(rectOf)]);
  const m = mirror ? -1 : 1;
  for (const h of halls) h.center = [m * (h.center[0] - cx), h.center[1] - cz];
  for (const p of seats) {
    p.x = m * (p.x - cx);
    p.z -= cz;
    p.yaw = m * (((((p.yaw + Math.PI) % TAU) + TAU) % TAU) - Math.PI);
  }
  return { plan: name, halls: halls.sort((a, b) => a.center[0] - b.center[0]), seats };
}
