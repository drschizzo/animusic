// Allègement des courbes d'animation cuites image par image (export glTF, scène Blender).

/**
 * Garde les seules images clés nécessaires pour que l'interpolation linéaire entre celles
 * gardées reste à moins de `tol` (sur chaque composante) de toutes les valeurs d'origine.
 * Douglas-Peucker : la clé la plus éloignée de la droite entre deux clés gardées est gardée
 * à son tour, jusqu'à ce que tout tienne dans la tolérance. Un palier se réduit à ses deux
 * bouts, une ligne droite aussi ; un saut (bille qui apparaît) garde ses deux côtés.
 * @param times instants, croissants
 * @param values valeurs, `stride` par instant
 * @returns { times, values } (mêmes types de tableaux)
 */
export function decimate(times, values, stride, tol) {
  const n = times.length;
  if (n <= 2) return { times, values };
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [0, n - 1];
  while (stack.length) {
    const b = stack.pop();
    const a = stack.pop();
    if (b - a < 2) continue;
    const ta = times[a];
    const span = times[b] - ta;
    let worst = 0;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const u = (times[i] - ta) / span;
      for (let c = 0; c < stride; c++) {
        const va = values[a * stride + c];
        const e = Math.abs(va + (values[b * stride + c] - va) * u - values[i * stride + c]);
        if (e > worst) [worst, at] = [e, i];
      }
    }
    if (worst > tol) {
      keep[at] = 1;
      stack.push(a, at, at, b);
    }
  }
  let m = 0;
  for (let i = 0; i < n; i++) m += keep[i];
  const outTimes = new times.constructor(m);
  const outValues = new values.constructor(m * stride);
  for (let i = 0, j = 0; i < n; i++) {
    if (!keep[i]) continue;
    outTimes[j] = times[i];
    for (let c = 0; c < stride; c++) outValues[j * stride + c] = values[i * stride + c];
    j++;
  }
  return { times: outTimes, values: outValues };
}

/** Valeur interpolée linéairement d'une courbe (times, values, stride) à l'instant t. */
export function sample(times, values, stride, t, out = new Array(stride)) {
  let lo = 0;
  let hi = times.length - 1;
  if (t <= times[0]) hi = 0;
  else if (t >= times[hi]) lo = hi;
  else
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= t) lo = mid;
      else hi = mid;
    }
  const u = hi === lo ? 0 : (t - times[lo]) / (times[hi] - times[lo]);
  for (let c = 0; c < stride; c++) out[c] = values[lo * stride + c] + (values[hi * stride + c] - values[lo * stride + c]) * u;
  return out;
}
