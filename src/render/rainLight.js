// La lumière des billes qui tombent : à la toute fin, elles sont des milliers, et seules à éclairer la machine.
//
// Une lampe par bille est hors de portée. Leur lumière est versée dans une grille en volume (idée reprise du « voxel
// radiance sweeping ») : dès lors, le coût ne dépend plus de leur nombre. Six grilles, chacune deux fois plus grosse que la
// précédente ; chaque pixel y lance six cônes autour de sa normale, et un dans la direction de son reflet. Un cône s'élargit
// en s'éloignant : à chaque pas, il lit la grille dont les cases ont sa largeur. La même grille sait ce que la machine
// arrête : la lumière d'un étage ne traverse pas le plancher.

import { ClampToEdgeWrapping, Data3DTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat, Vector3 } from 'three/webgpu';
import { Fn, If, abs, cross, dot, exp, float, max, mix, normalize, select, step, texture3D, uniform, vec3 } from 'three/tsl';

/** La machine unique ; l'orchestre, plus étalé, et la roue loin derrière lui. */
export const VOLUMES = { machine: { min: [-19.2, -0.4, -8.4], cell: 0.4, size: [96, 52, 52] }, orchestra: { min: [-28.6, -0.4, -30], cell: 0.55, size: [104, 40, 104] } };
const LEVELS = 6;
const TAN = Math.tan(Math.PI / 6); // cônes de 60°
const half = DataUtils.toHalfFloat;

const levelsOf = (VOLUME) => Array.from({ length: LEVELS }, (_, l) => {
  const size = VOLUME.size.map((n) => Math.max(2, Math.ceil(n / 2 ** l)));
  const data = new Uint16Array(size[0] * size[1] * size[2] * 4);
  const map = new Data3DTexture(data, ...size);
  Object.assign(map, { format: RGBAFormat, type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, wrapR: ClampToEdgeWrapping, unpackAlignment: 8 });
  map.needsUpdate = true;
  return { cell: VOLUME.cell * 2 ** l, size, data, map, sum: new Float32Array(size[0] * size[1] * size[2] * 3), used: [] };
});
let VOLUME = VOLUMES.machine;
let levels = levelsOf(VOLUME);

const u = { on: uniform(0), diffuse: uniform(1), shine: uniform(1) };
export const rainGain = u;

export const rainLight = {
  /** Ce que la machine arrête (models/cascade.js, thickness), pour toute la chute, dans la grille `volume`. */
  setMachine(dense, volume) {
    if (volume !== VOLUME) {
      for (const l of levels) l.map.dispose();
      VOLUME = volume;
      levels = levelsOf(volume);
      levels.forEach((l, k) => (maps[k].value = l.map));
      place();
    }
    let from = { size: VOLUME.size, values: dense };
    levels.forEach((level, l) => {
      const { size, data } = level;
      if (l) {
        const values = new Float32Array(size[0] * size[1] * size[2]);
        const s = from.size;
        for (let z = 0; z < s[2]; z++) for (let y = 0; y < s[1]; y++) for (let x = 0; x < s[0]; x++) values[(x >> 1) + size[0] * ((y >> 1) + size[1] * (z >> 1))] += from.values[x + s[0] * (y + s[1] * z)] / 8;
        from = { size, values };
      }
      for (let i = 0; i < from.values.length; i++) data[i * 4 + 3] = half(Math.min(60, from.values[i]));
      level.map.needsUpdate = true;
    });
  },

  begin() {
    for (const { sum, data, used } of levels) {
      for (const i of used) {
        sum[i * 3] = sum[i * 3 + 1] = sum[i * 3 + 2] = 0;
        data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = 0;
      }
      used.length = 0;
    }
  },

  /** Une bille : place (m), lumière (r, v, b). */
  add(x, y, z, r, g, b) {
    for (const { cell, size, sum, used } of levels) {
      const px = (x - VOLUME.min[0]) / cell - 0.5;
      const py = (y - VOLUME.min[1]) / cell - 0.5;
      const pz = (z - VOLUME.min[2]) / cell - 0.5;
      const ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
      const fx = px - ix, fy = py - iy, fz = pz - iz;
      const k = 1 / (cell * cell * cell);
      for (let c = 0; c < 8; c++) {
        const cx = ix + (c & 1), cy = iy + ((c >> 1) & 1), cz = iz + (c >> 2);
        if (cx < 0 || cy < 0 || cz < 0 || cx >= size[0] || cy >= size[1] || cz >= size[2]) continue;
        const w = (c & 1 ? fx : 1 - fx) * (c & 2 ? fy : 1 - fy) * (c & 4 ? fz : 1 - fz) * k;
        const i = cx + size[0] * (cy + size[1] * cz);
        if (!(sum[i * 3] + sum[i * 3 + 1] + sum[i * 3 + 2])) used.push(i);
        sum[i * 3] += r * w;
        sum[i * 3 + 1] += g * w;
        sum[i * 3 + 2] += b * w;
      }
    }
  },

  end() {
    for (const { sum, data, used, map } of levels) {
      for (const i of used) for (let k = 0; k < 3; k++) data[i * 4 + k] = half(Math.min(6e4, sum[i * 3 + k]));
      map.needsUpdate = true;
    }
  },
};

const maps = levels.map((l) => texture3D(l.map));
const span = levels.map(() => uniform(new Vector3()));
const [low, high, unit] = [uniform(new Vector3()), uniform(new Vector3()), uniform(1)];
const place = () => {
  const { min, cell, size } = VOLUME;
  low.value.set(...min);
  high.value.set(...min.map((v, k) => v + size[k] * cell));
  unit.value = cell / 0.4; // (les pas des cônes suivent la taille des cases)
  levels.forEach((l, k) => span[k].value.set(...l.size.map((n) => 1 / (n * l.cell))));
};
place();
const read = (l, p) => maps[l].sample(p.sub(low).mul(span[l])).level(0);
/** Part dans la grille : au-delà de ses bords, rien. */
const within = (p) => {
  return step(low, p).mul(step(p, high)).toVar();
};

/** Lumière reçue le long d'un cône de 60° : un pas par grille. */
const wideCone = (p, dir) => {
  const got = vec3(0).toVar();
  const clear = float(1).toVar();
  let before = 0;
  for (let l = 0; l < LEVELS; l++) {
    const d = (0.4 * 2 ** l) / (2 * TAN); // le cône y a la largeur d'une case
    const next = d * 1.5;
    const at = p.add(dir.mul(unit.mul(d))).toVar();
    const inn = within(at);
    const v = read(l, at).mul(inn.x.mul(inn.y).mul(inn.z)).toVar();
    const long = unit.mul(next - before);
    got.addAssign(v.rgb.mul(clear).mul(long));
    clear.mulAssign(exp(v.a.mul(long).negate()));
    before = next;
  }
  return got;
};

/** Reflet : un cône plus étroit, qui s'ouvre avec la rugosité. */
const thinCone = (p, dir, rough) => {
  const got = vec3(0).toVar();
  const clear = float(1).toVar();
  let [d, before] = [0.32, 0];
  for (let k = 0; k < 9; k++) {
    const next = d * 1.26;
    const at = p.add(dir.mul(d)).toVar();
    const inn = within(at);
    const l = Math.min(2, Math.floor(k / 3));
    const v = mix(read(l, at), read(l + 1, at), rough.clamp(0, 1)).mul(inn.x.mul(inn.y).mul(inn.z)).toVar();
    got.addAssign(v.rgb.mul(clear).mul(next - before));
    clear.mulAssign(exp(v.a.mul(-(next - before))));
    before = next;
    d *= 1.55;
  }
  return got;
};

/** Lumière ajoutée à un pixel : `p`, `n` place et normale (monde), `eye` vers l'œil, `albedo`, `gloss` (reflet, rugosité). */
export const rainOn = ({ p, n, eye, albedo, gloss }) =>
  Fn(() => {
    const out = vec3(0).toVar();
    If(u.on.greaterThan(0), () => {
      const start = p.add(n.mul(0.05)).toVar();
      const side = normalize(cross(n, select(abs(n.y).greaterThan(0.9), vec3(1, 0, 0), vec3(0, 1, 0)))).toVar();
      const other = cross(n, side).toVar();
      const sum = wideCone(start, n).mul(0.25).toVar();
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const dir = n.mul(0.5).add(side.mul(Math.cos(a) * 0.866)).add(other.mul(Math.sin(a) * 0.866));
        sum.addAssign(wideCone(start, dir).mul(0.15));
      }
      const r = n.mul(dot(n, eye).mul(2)).sub(eye).toVar();
      const shine = thinCone(start, r, gloss.a).mul(gloss.rgb).mul(max(dot(n, r), 0).mul(0.8).add(0.2));
      // (Un métal ne renvoie que des reflets : sa couleur de base ne diffuse rien. Les rouages en devenaient de plâtre.)
      const matte = albedo.mul(max(gloss.r, max(gloss.g, gloss.b)).oneMinus().max(0).pow(2));
      out.assign(sum.mul(matte).mul(u.diffuse).add(shine.mul(u.shine)).mul(u.on));
    });
    return out;
  })();
