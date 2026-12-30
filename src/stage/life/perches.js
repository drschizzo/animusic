// Où se poser : le bord des consoles de la machine unique, celui des estrades de l'orchestre, et le haut des instruments
// eux-mêmes (la crosse d'une harpe, un chapiteau), là où aucune bille ne passe. La hauteur est lue sur les pièces
// montées elles-mêmes : des pattes posées touchent vraiment le bois.

const STEP = 0.23; // (m) entre deux places
const BUCKET = 0.5;

/** Lignes où chercher : { a: [x, z], b: [x, z], y, out: [x, z] } */
function railsOf({ ensemble }) {
  const { tower } = ensemble;
  if (tower) {
    const bays = tower.bays.filter((b) => !b.deck.kit);
    // (Le longeron de devant n'est pas partout au même ras : plusieurs lignes, la première qui porte est la bonne.)
    const front = bays.flatMap(({ deck: d, y, instrument }, line) => [-0.01, 0.02, -0.045, -0.08].map((e) => ({ line, of: instrument, a: [d.x0 + 0.15, d.z1 + e], b: [d.x1 - 0.15, d.z1 + e], y, out: [0, 1] })));
    // Les planches de la charpente, quand leur chant avant est dégagé.
    const boards = tower.frame.boards
      .filter(({ c, size }) => size[0] > 0.8 && c[2] + size[2] / 2 > 0.3 && c[1] > 1)
      .map(({ c, size }) => ({ a: [c[0] - size[0] / 2 + 0.12, c[2] + size[2] / 2 - 0.05], b: [c[0] + size[0] / 2 - 0.12, c[2] + size[2] / 2 - 0.05], y: c[1] + size[1] / 2, out: [0, 1] }));
    return [...front, ...boards];
  }
  return ensemble.instruments
    .flatMap((i, of) => {
      if (!(i.footprint && i.riser > 0.25)) return [];
      const { center, yaw, halfW, halfD } = i.footprint;
      const [f, r] = [[Math.sin(yaw), Math.cos(yaw)], [Math.cos(yaw), -Math.sin(yaw)]];
      const p = (u, v) => [center[0] + r[0] * u + f[0] * v, center[1] + r[1] * u + f[1] * v];
      // (Le plateau s'arrête 20 cm en retrait de la place réservée.)
      return [0.26, 0.34, 0.45].map((e) => ({ line: i.key, of, a: p(-halfW + 0.35, halfD - e), b: p(halfW - 0.35, halfD - e), y: i.riser, out: f }));
    });
}

/** Le dessus des instruments, à l'aplomb : une trame serrée en profondeur (les pièces y sont fines). */
function crownsOf({ ensemble }) {
  const out = [];
  const sow = (of, rail, y, high, halfW, d0, d1, place, front) => {
    const n = Math.floor((halfW * 2) / 0.21);
    for (let i = 0; i <= n; i++)
      for (let d = d1; d >= d0; d -= 0.045) {
        const [x, z] = place(-halfW + (i / n) * halfW * 2, d);
        out.push({ x, z, y, out: front, rail, of, low: 0.45, high, slope: 0.02, tops: [-Infinity, -Infinity, -Infinity] });
      }
  };
  if (ensemble.tower) {
    ensemble.tower.bays.forEach((b, k) => {
      if (b.deck.kit) return;
      const mid = (b.x0 + b.x1) / 2;
      sow(b.instrument, 200 + k, b.y, b.height + 0.1, (b.x1 - b.x0) / 2 - 0.1, -1, b.deck.z1 - 0.15, (u, v) => [mid + u, v], [0, 1]);
    });
    return out;
  }
  ensemble.instruments.forEach((i, of) => {
    if (!i.footprint || i.percussion || i.key === 'drums') return;
    const { center, yaw, halfW, halfD } = i.footprint;
    const [sin, cos] = [Math.sin(yaw), Math.cos(yaw)];
    sow(of, 200 + of, i.riser, 3.6, halfW - 0.1, -halfD, halfD - 0.3, (u, v) => [center[0] + cos * u + sin * v, center[1] - sin * u + cos * v], [sin, cos]);
  });
  return out;
}

/** Dessus des pièces à l'aplomb de chaque sonde { s, k, x, z } : écrit s.tops[k] (entre s.y + low et s.y + high). */
function probe(T, probes) {
  const buckets = new Map();
  for (const p of probes) {
    const key = Math.floor(p.x / BUCKET) * 4096 + Math.floor(p.z / BUCKET);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(p);
  }
  const minZ = probes.reduce((m, p) => Math.min(m, p.z), Infinity);
  for (let i = 0; i + 8 < T.length; i += 9) {
    const [az, bz, cz] = [T[i + 2], T[i + 5], T[i + 8]];
    if (az < minZ && bz < minZ && cz < minZ) continue;
    const [ax, bx, cx] = [T[i], T[i + 3], T[i + 6]];
    const [x0, x1, z0, z1] = [Math.min(ax, bx, cx), Math.max(ax, bx, cx), Math.min(az, bz, cz), Math.max(az, bz, cz)];
    if (!(x1 - x0 < 60 && z1 - z0 < 60)) continue;
    const den = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(den) < 1e-10) continue;
    for (let u = Math.floor(x0 / BUCKET); u <= Math.floor(x1 / BUCKET); u++)
      for (let w = Math.floor(z0 / BUCKET); w <= Math.floor(z1 / BUCKET); w++) {
        const list = buckets.get(u * 4096 + w);
        if (!list) continue;
        for (const p of list) {
          if (p.x < x0 || p.x > x1 || p.z < z0 || p.z > z1) continue;
          const g = ((p.x - ax) * (cz - az) - (cx - ax) * (p.z - az)) / den;
          const h = ((bx - ax) * (p.z - az) - (p.x - ax) * (bz - az)) / den;
          if (g < -1e-6 || h < -1e-6 || g + h > 1 + 1e-6) continue;
          const y = T[i + 1] + g * (T[i + 4] - T[i + 1]) + h * (T[i + 7] - T[i + 1]);
          if (y > p.s.y + (p.s.low ?? -0.12) && y < p.s.y + (p.s.high ?? 0.4) && y > p.s.tops[p.k]) p.s.tops[p.k] = y;
        }
      }
  }
}

/** @returns [{ at: [x, y, z], out, rail }] : places dégagées, avec de l'air au-dessus et devant */
export function findPerches(o) {
  const spots = o.crowns ? crownsOf(o) : [];
  railsOf(o).forEach((r, k) => {
    const rail = r.line ?? 100 + k;
    const long = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]);
    const n = Math.floor(long / STEP);
    for (let i = 0; i <= n; i++) {
      const s = n ? i / n : 0.5;
      const [x, z] = [r.a[0] + (r.b[0] - r.a[0]) * s, r.a[1] + (r.b[1] - r.a[1]) * s];
      spots.push({ x, z, y: r.y, out: r.out, rail, of: r.of, tops: [-Infinity, -Infinity, -Infinity] });
    }
  });
  // Trois sondes par place (au milieu et de part et d'autre) : le dessus des pièces, à l'aplomb.
  const probes = spots.flatMap((s) => [-0.045, 0, 0.045].map((d, k) => ({ s, k, x: s.x + s.out[1] * d, z: s.z - s.out[0] * d })));
  probe(o.triangles, probes);
  const kept = [];
  return spots
    .filter(({ x, z, out, tops, slope = 0.006 }) => {
      const y = tops[1];
      if (!Number.isFinite(y) || tops.some((v) => Math.abs(v - y) > slope)) return false;
      if (!o.air.clear(x, y + 0.08, z, 0.25, 2)) return false; // (une file de billes au ras des pattes)
      if (o.room && ![-1, 0, 1].every((k) => o.air.clear(x + out[1] * k * o.room, y + o.room + 0.03, z - out[0] * k * o.room, o.room * 0.8))) return false;
      return o.air.clear(x + out[0] * 0.03, y + 0.21, z + out[1] * 0.03, 0.1) && o.air.clear(x + out[0] * 0.4, y + 0.25, z + out[1] * 0.4, 0.1);
    })
    .map(({ x, z, out, rail, of, tops, low }) => ({ at: [x, tops[1], z], out, rail, of, crown: low !== undefined }))
    .filter((p) => kept.every((q) => Math.hypot(q.at[0] - p.at[0], q.at[1] - p.at[1], q.at[2] - p.at[2]) > STEP * 0.8) && kept.push(p));
}

const FEET = [[0, 0], [0.13, 0.12], [-0.13, 0.12], [0.13, -0.15], [-0.13, -0.15]];

/** (m) Tablette : largeur, profondeur, épaisseur. */
export const SHELF = { wide: 0.44, deep: 0.4, thick: 0.022 };

/** Où s'asseoir, pour un être de `tall` (m) : un plancher plat sous tout son corps, de l'air autour, et aucune bille. @returns [{ at, out, of }] */
export function findSeats({ ensemble, triangles, air, film, front, half, stageR }, { tall = 0.5, wide = 0.23, perches = [] } = {}) {
  const spots = [];
  const add = (x, z, y, out, of) => spots.push({ x, z, y, out, of, low: -0.12, high: 0.3, tops: FEET.map(() => -Infinity) });
  if (ensemble.tower) {
    for (let x = -half; x <= half; x += 0.45) for (const z of [0.4, 0.75, 1.2, 1.8, 2.6]) add(x, front + z, 0, [0, 1], -1);
  } else {
    ensemble.instruments.forEach((i, of) => {
      if (!i.footprint || !(i.riser > 0.2)) return;
      const { center, yaw, halfW, halfD } = i.footprint;
      const [sin, cos] = [Math.sin(yaw), Math.cos(yaw)];
      for (let u = -halfW + 0.4; u < halfW - 0.38; u += 0.24) for (let v = halfD - 0.45; v > -halfD + 0.4; v -= 0.24) add(center[0] + cos * u + sin * v, center[1] - sin * u + cos * v, i.riser, [sin, cos], of);
    });
    for (let x = -stageR; x <= stageR; x += 0.8) for (let z = -stageR; z <= stageR; z += 0.8) if (Math.hypot(x, z) < stageR) add(x, z, 0, [0, 1], -1);
  }
  probe(triangles, spots.flatMap((s) => FEET.map(([u, v], k) => ({ s, k, x: s.x + s.out[1] * u + s.out[0] * v, z: s.z - s.out[0] * u + s.out[1] * v }))));
  // Les étages de la machine unique sont ajourés : une tablette à équerres, fixée contre le longeron, porte celui qui s'y tient.
  const hung = perches
    .filter((p) => !p.crown && p.at[1] > 0.5)
    .map(({ at: [x, y, z], out, of }) => ({ at: [x, y + 0.012, z + SHELF.deep / 2 + 0.03], out, of, shelf: true }))
    .filter(({ at: [x, y, z] }) => {
      for (let h = wide + 0.04; h <= tall; h += 0.12) if (!air.clear(x, y + h, z, wide)) return false;
      return air.clear(x - 0.12, y - 0.12, z + 0.05, 0.1) && air.clear(x + 0.12, y - 0.12, z + 0.05, 0.1);
    });
  return spots
    .filter((s) => {
      // (Le sol du lieu n'est pas une pièce montée : rien dessous veut dire qu'on est par terre.)
      if (s.of === -1 && s.tops.every((v) => v === -Infinity)) s.tops.fill(0);
      const y = Math.max(...s.tops);
      if (!Number.isFinite(y) || s.tops.some((v) => Math.abs(v - y) > 0.012)) return false;
      s.top = y;
      for (let h = wide + 0.06; h <= tall; h += 0.12) if (!air.clear(s.x, y + h, s.z, wide)) return false;
      return true;
    })
    .map(({ x, z, top, out, of }) => ({ at: [x, top, z], out, of }))
    .concat(hung);
}
