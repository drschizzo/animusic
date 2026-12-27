// Plages de cases dans une texture commune (lueurs, poses : voir nodes.js). Deux scènes peuvent s'y
// trouver ensemble, l'ancienne à l'écran et la suivante en préparation (mode éditeur) : une plage
// rendue ressert aussitôt, sans attendre que toute la texture soit libre.
export class Slots {
  constructor(size) {
    this.size = size;
    this.used = []; // [début, fin[, dans l'ordre
  }

  /** Première plage libre de `count` cases : son début, ou null. */
  take(count) {
    let at = 0;
    let k = 0;
    for (; k < this.used.length && this.used[k][0] - at < count; k++) at = this.used[k][1];
    if (at + count > this.size) return null;
    this.used.splice(k, 0, [at, at + count]);
    return at;
  }

  /** Fonction qui rend la plage commençant à `base` (une seule fois). */
  releaser(base) {
    const range = this.used.find((r) => r[0] === base);
    return () => {
      const k = this.used.indexOf(range);
      if (k >= 0) this.used.splice(k, 1);
    };
  }
}
