// Ce qui tient les voies de la machine unique (voir tower.js) : goulottes, collecteurs et longues chutes de verre sont
// attachés au châssis. Chaque point à tenir cherche son chemin jusqu'à un montant, là où ne passe ni une bille, ni un
// instrument, ni une roue ; à défaut, il descend sur les consoles de son instrument ou jusqu'au sol. Module pur.

export const STAYS = {
  radius: 0.016,
  reach: 2.6, // (m) portée d'une lisse, le long du châssis
  every: 1.5, // (m) entre deux colliers d'une longue chute
};

/** Poutre d'une goulotte, derrière ses rails (repère de l'instrument) : { x0, x1, y, z, high, deep, back }. */
export function beamOf(row, y, z) {
  const st = row.stations.find((q) => Math.abs(q.feed.points[0][1] - y) < 1e-3 && Math.abs(q.feed.points[0][2] - z) < 1e-3);
  const back = Math.sign(z - (st?.mouth[2] ?? 0)) || 1;
  const [a, b] = [row.ports.feed[0], row.ports.back[0]].sort((p, q) => p - q);
  return { x0: a - 0.1, x1: b + 0.1, y: y - 0.05, z: z + back * (row.ballRadius + 0.075), high: 0.09, deep: 0.035, back };
}

const same = (a, b) => Math.hypot(...a.map((v, k) => v - b[k])) < 1e-6;

/**
 * Pose les attaches dans `tower.frame.bars`, et ce qui les termine dans `tower.frame.clamps` :
 * { at, axis, r, kind } (`collar` : bride autour d'une voie ; `plate` : platine sur un montant ; `foot` : au sol).
 */
export function* staysOf(tower, inst, clear, options = {}) {
  const o = { ...STAYS, ...options };
  const { bars, boards } = tower.frame;
  const clamps = (tower.frame.clamps = []);
  const r = o.radius;
  const T = tower.options;
  const ribs = boards.filter((b) => b.rib).map((b) => ({ x: b.c[0], high: b.c[1] + b.size[1] / 2 }));
  const front = T.wall + 0.15 + r + 0.006; // devant les montants
  const lay = (points, look = 'steel') => {
    points.slice(1).forEach((p, i) => same(p, points[i]) || bars.push({ a: points[i], b: p, r, look }));
    clear.add(points, r);
  };
  /** Du point P au montant le plus proche : une jambe vers le châssis, puis une lisse le long de celui-ci. */
  const toRib = (P, allow) => {
    const leg = [P, [P[0], P[1], front]];
    if (P[2] < front + 0.05 || !clear(leg, r, allow)) return null;
    const near = ribs.filter((q) => q.high > P[1] + 0.03 && Math.abs(q.x - P[0]) < o.reach).sort((a, b) => Math.abs(a.x - P[0]) - Math.abs(b.x - P[0]));
    for (const q of near.slice(0, 4)) {
      if (Math.abs(q.x - P[0]) < 0.045) return { line: leg, plate: [q.x, P[1], front] };
      const rail = [leg[1], [q.x, P[1], front]];
      if (clear(rail, r, allow)) return { line: [...leg, rail[1]], plate: rail[1] };
    }
    return null;
  };
  const fix = (found) => {
    lay(found.line);
    clamps.push({ at: found.plate, kind: 'plate' });
  };
  /** Une attache qui a le droit d'approcher une voie ne doit pas pour autant la traverser. */
  const apart = (l) => {
    const own = [l.feed, l.back].flatMap((w) => Array.from({ length: Math.floor(w.length / 0.015) + 1 }, (_, i) => w.pointAt(i * 0.015)));
    return (line) => line.slice(1).every((e, k) => own.every((w) => away(w, line[k], e) > l.tube + r + 0.002));
  };
  const held = [];
  for (const bay of tower.bays) {
    const { model } = inst[bay.instrument];
    const { row } = model;
    const lane = tower.lanes.find((l) => l.instrument === bay.instrument);
    if (!row || lane.kit) continue;
    yield;
    const allow = { bay };
    // Carillon : une jambe peut passer entre deux tubes, pas à travers l'un d'eux ni une colonne du portique.
    const through = ({ line }) => {
      if (!model.bells) return true;
      const c = (bay.x0 + bay.x1) / 2;
      const { cord, top } = model.options;
      const solids = [
        ...model.bells.map((b) => ({ x: c + b.x, w: model.radius + 0.02, low: top - cord - b.length - 0.03, high: top })),
        ...[-1, 1].map((q) => ({ x: c + (q * model.width) / 2, w: 0.1, low: 0, high: top + 0.5 })),
        { x: c, w: model.width / 2 + 0.15, low: top - 0.06, high: top + 0.5 }, // le couronnement : traverses, balustres et fronton
      ];
      return line.slice(1).every((q, i) => {
        const p = line[i];
        const [a, b] = [Math.min(p[0], q[0]) - r, Math.max(p[0], q[0]) + r];
        const [far, close] = [Math.min(p[2], q[2]), Math.max(p[2], q[2])];
        if (far > bay.z + 0.15 || close < bay.z - 0.5) return true;
        const y = p[1] - bay.y;
        return solids.every((k) => b < k.x - k.w || a > k.x + k.w || y > k.high + r || y < k.low - r);
      });
    };
    // Goulottes : à chaque bout de leur poutre, un poteau, tenu par une jambe.
    for (const [k, [y, z]] of (row.gated ? row.ramps : []).entries()) {
      const beam = beamOf(row, y, z);
      const B = [bay.y + beam.y, bay.z + beam.z];
      const sole = B[0] - beam.high / 2;
      const mid = (bay.x0 + bay.x1) / 2;
      for (const side of [0, 1]) {
        const way = side ? 1 : -1;
        const end = mid + (side ? beam.x1 : beam.x0);
        // Sous la poutre si la place est libre, sinon au bout d'une patte qui la prolonge.
        const posts = [0.03, -0.06, -0.12, -0.19, -0.27, -0.36, -0.46, 0.09].map((dx) => (dx > 0 ? [[end - way * dx, sole, B[1]]] : [[end - way * 0.02, B[0], B[1]], [end - way * dx, B[0], B[1]]]));
        let done = false;
        // (D'abord une jambe qui contourne l'instrument ; sinon, une qui passe entre ses pièces.)
        for (const [head, past] of [{}, allow].flatMap((q) => posts.map((h) => [h, q]))) {
          const [x, top] = head.at(-1);
          for (let low = top - 0.02; low > bay.y + 0.1 && !done; low -= 0.07) {
            const post = [...head, [x, low, B[1]]];
            if (!clear(post, r, allow)) break;
            const found = toRib([x, low, B[1]], past);
            if (!found || !through(found)) continue;
            lay(post);
            fix(found);
            done = true;
          }
          if (done) break;
        }
        // Aucun montant à portée : un pied jusqu'au sol.
        if (!done)
          for (const head of posts) {
            const [x] = head.at(-1);
            const leg = [...head, [x, 0.012, B[1]]];
            if (!clear(leg, r, allow)) continue;
            lay(leg);
            clamps.push({ at: [x, 0, B[1]], kind: 'foot' });
            done = true;
            break;
          }
        held.push({ instrument: bay.instrument, what: `goulotte ${k}`, side, done });
      }
    }
    // Collecteur : une bride à chaque bout, et une patte qui contourne l'instrument pour rejoindre le châssis.
    const [[xa, yc, zc], [xb]] = row.loop;
    const R = row.options.pipeRadius;
    const mid = (bay.x0 + bay.x1) / 2;
    const under = bay.y + yc - R - 0.012;
    const z = bay.z + zc;
    const free = apart(lane);
    let n = 0;
    for (const side of [0, 1]) {
      const way = side ? 1 : -1;
      const x = mid + (side ? Math.max(xa, xb) : Math.min(xa, xb)) - way * 0.05;
      const out = side ? bay.x1 : bay.x0;
      search: for (const dy of [0.03, 0.06, 0.1, 0.15])
        for (const dx of [0.05, 0.1, 0.16, 0.24, 0.34, 0.45]) {
          const X = out + way * dx;
          for (const drop of [0, -0.12, -0.25, -0.4, 0.15, 0.3, 0.5, 0.75]) {
            const y = under - dy;
            const post = [[x, under + 0.006, z], [x, y, z], [X, y, z], ...(drop ? [[X, y + drop, z]] : [])];
            if (!clear(post, r, { bay, lane })) continue;
            const found = toRib([X, y + drop, z], { bay, lane });
            if (!found || !through(found) || !free([...post, ...found.line.slice(1)])) continue;
            lay(post);
            fix(found);
            clamps.push({ at: [x, bay.y + yc, z], axis: [1, 0, 0], r: R, kind: 'collar' });
            n++;
            break search;
          }
        }
    }
    // (Un bout sans passage : une chandelle sur une console.)
    const span = [Math.min(xa, xb) + mid + 0.06, Math.max(xa, xb) + mid - 0.06];
    for (const b of n > 1 ? [] : boards) {
      if (n > 1 || !b.gusset || b.c[0] < span[0] || b.c[0] > span[1] || Math.abs(b.c[1] + b.size[1] / 2 - bay.y) > 0.09 || Math.abs(z - b.c[2]) > b.size[2] / 2 - 0.02) continue;
      bars.push({ a: [b.c[0], b.c[1] + b.size[1] / 2 - 0.01, z], b: [b.c[0], under + 0.01, z], r, look: 'steel' });
      clamps.push({ at: [b.c[0], bay.y + yc, z], axis: [1, 0, 0], r: R, kind: 'collar' });
      n++;
    }
    held.push({ instrument: bay.instrument, what: 'collecteur', done: n > 1 });
  }
  // Longues chutes de verre : un collier tous les mètres et demi, au bout d'une jambe.
  for (const l of tower.lanes) {
    if (l.kit) continue;
    const free = apart(l);
    for (const path of [l.feed, l.back])
      for (const piece of path.pieces) {
        if (piece.look !== 'glass' || piece.pin) continue;
        const pts = piece.points;
        let since = o.every * 0.6;
        for (let i = 1; i < pts.length - 1; i++) {
          const [p, q] = [pts[i - 1], pts[i]];
          const d = Math.hypot(...q.map((v, k) => v - p[k]));
          since += d;
          if (since < o.every || p[1] - q[1] < 0.98 * d) continue;
          const at = [q[0], q[1], q[2] - l.tube - r - 0.004];
          const found = toRib(at, { lane: l });
          if (!found) continue;
          if (!free(found.line)) continue;
          fix(found);
          clamps.push({ at: q, axis: [0, 1, 0], r: l.tube, kind: 'collar' });
          since = 0;
        }
      }
  }
  return held;
}

/**
 * Ponts des roues : elles tournent juste derrière les montants, et leur arbre finit dans un palier que deux bras plats
 * tiennent, boulonnés chacun au dos d'un montant. Rend [{ gear, at, arms: [[x, y, z], …] }] ; un bras qui ne trouve pas de
 * passage n'est pas construit. (Avant eux, leur arbre s'arrêtait dans le vide.)
 */
export function bridgesOf(tower, clear) {
  const T = tower.options;
  const r = 0.024;
  const wheels = tower.gears.filter((g) => g.kind !== 'flywheel'); // (un volant a son montant derrière lui)
  if (!wheels.length) return [];
  const ribs = tower.frame.boards.filter((b) => b.rib).map((b) => ({ x: b.c[0], high: b.c[1] + b.size[1] / 2, back: b.c[2] - b.size[2] / 2 }));
  const z = Math.min(...ribs.map((q) => q.back)) - r - 0.01;
  const bridges = [];
  for (const g of [...wheels].sort((a, b) => b.r - a.r)) {
    const at = [g.x, g.y, z];
    const ways = [];
    for (const q of ribs) {
      const dx = Math.abs(q.x - g.x);
      if (dx > 3.2) continue;
      for (const dy of [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8, 1.2, -1.2, 1.7, -1.7]) {
        const y = g.y + dy;
        if (y > q.high - 0.06 || y < 0.3) continue;
        const end = [q.x, y, z];
        const long = Math.hypot(dx, dy);
        if (long < 0.12) {
          ways.push({ q, end, long: 0 });
          continue;
        }
        if (wheels.some((w) => w !== g && away([w.x, w.y, z], at, end) < 0.13)) continue;
        ways.push({ q, end, long });
      }
    }
    ways.sort((a, b) => a.long - b.long);
    const arms = [];
    for (const w of ways) {
      if (arms.length > 1) break;
      const first = arms[0];
      // Le second bras part ailleurs que le premier : deux bras du même côté s'écartent d'au moins trente degrés.
      if (first && (first.q === w.q || (first.long && w.long && ((first.end[0] - g.x) * (w.end[0] - g.x) + (first.end[1] - g.y) * (w.end[1] - g.y)) / (first.long * w.long) > 0.86))) continue;
      if (w.long && !clear([at, w.end], r)) continue;
      arms.push(w);
      if (!w.long) break; // (posé sur le montant même)
    }
    if (!arms.length) continue;
    for (const { end } of arms) clear.add([at, end], r);
    bridges.push({ gear: g, at, arms: arms.map((w) => w.end) });
  }
  // Sans montant à portée : le bras va jusqu'au palier d'une roue voisine, qui, lui, est tenu.
  for (const g of wheels) {
    if (bridges.some((q) => q.gear === g)) continue;
    const at = [g.x, g.y, z];
    const near = bridges.map((q) => ({ q, long: Math.hypot(q.at[0] - g.x, q.at[1] - g.y) })).filter((w) => w.long < 3.2).sort((a, b) => a.long - b.long);
    const arms = [];
    for (const { q, long } of near) {
      const stop = q.at.map((v, k) => v + ((at[k] - v) * 0.16) / long);
      if (arms.length > 1 || wheels.some((w) => w !== g && w !== q.gear && away([w.x, w.y, z], at, q.at) < 0.13)) continue;
      const first = arms[0];
      if (first && ((first[0] - g.x) * (q.at[0] - g.x) + (first[1] - g.y) * (q.at[1] - g.y)) / (Math.hypot(first[0] - g.x, first[1] - g.y) * long) > 0.86) continue;
      if (clear([at, stop], r)) arms.push(q.at);
    }
    for (const end of arms) clear.add([at, end], r);
    if (arms.length) bridges.push({ gear: g, at, arms, shared: true });
  }
  return bridges;
}

/** Distance d'un point au segment [a, b]. */
function away(p, a, b) {
  // (Sans tableaux : appelé des centaines de milliers de fois.)
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [px, py, pz] = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const f = Math.max(0, Math.min(1, (px * ux + py * uy + pz * uz) / (ux * ux + uy * uy + uz * uz || 1)));
  return Math.sqrt((px - f * ux) ** 2 + (py - f * uy) ** 2 + (pz - f * uz) ** 2);
}
