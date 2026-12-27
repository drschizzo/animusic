// Essais de tracé du réseau de tapis, menés de front par plusieurs fils (Web Workers).
//
// Chaque essai (ordre de départ, réglage) est indépendant et prend de 0,3 à 1,5 s ; l'un après
// l'autre, ils occupaient quatre secondes du chargement, et le tracé retenu dépendait du nombre
// d'essais que la machine avait eu le temps de faire.

export class TrunkPool {
  constructor({ size = Math.max(2, Math.min(8, (navigator.hardwareConcurrency ?? 4) - 2)) } = {}) {
    this.size = size;
    this.workers = [];
    this.ticket = 0;
    /** Abandonne la recherche en cours (elle rend null). */
    this.cancel = () => {};
  }

  /**
   * Meilleur essai parmi `candidates` ; s'arrête dès que `target` lignes arrivent. Seulement
   * les départs au réglage ordinaire (ti = 0) et l'essai déjà retenu une fois (le premier) : sur
   * tous les morceaux d'essai, les autres réglages ne placent qu'une ligne de plus, rarement.
   * @param any le premier fini à atteindre `target` l'emporte, sans attendre ceux d'avant lui dans la liste
   * @returns l'essai, ou null si les fils ne marchent pas (le tracé se cherche alors sur place)
   */
  search(job, candidates, target, { any = false } = {}) {
    const plain = strip(job);
    const ticket = ++this.ticket;
    const queue = candidates.filter((c, k) => c.ti === 0 || k === 0);
    return new Promise((resolve) => {
      let best = null; // [rang, essai]
      let winner = null; // le même, s'il atteint `target`
      let running = 0;
      const finish = (value) => {
        this.cancel = () => {};
        // Essais encore en route devenus inutiles : leurs fils sont arrêtés, d'autres prendront leur place.
        for (const w of this.workers) if (w.busy) w.terminate();
        this.workers = this.workers.filter((w) => !w.busy);
        resolve(value);
      };
      this.cancel = () => finish(null);
      const next = (w) => {
        if (!queue.length || winner) return false;
        const c = queue.shift();
        w.rank = candidates.indexOf(c);
        w.busy = true;
        running++;
        w.postMessage({ ticket, ti: c.ti, oi: c.oi });
        return true;
      };
      try {
        while (this.workers.length < Math.min(this.size, queue.length)) this.workers.push(new Worker(new URL('../models/trunkWorker.js', import.meta.url), { type: 'module' }));
        for (const w of this.workers) {
          w.busy = false;
          w.onerror = () => finish(best?.[1] ?? null);
          w.onmessage = ({ data }) => {
            if (data.ticket !== ticket) return;
            w.busy = false;
            running--;
            const { attempt } = data;
            // À égalité, l'essai de plus petit rang : le résultat ne dépend pas de l'ordre d'arrivée.
            if (!best || attempt.score > best[1].score || (attempt.score === best[1].score && w.rank < best[0])) best = [w.rank, attempt];
            // Assez de lignes arrivent : le premier essai de la liste à y parvenir l'emporte, comme sur
            // un seul fil ; on n'attend plus que ceux d'avant lui.
            if (attempt.arrived >= target && (!winner || w.rank < winner[0])) winner = [w.rank, attempt];
            if (winner && (any || !this.workers.some((x) => x.busy && x.rank < winner[0]))) return finish(winner[1]);
            if (!next(w) && !running) finish((winner ?? best)[1]);
          };
          w.postMessage({ job: plain });
        }
        for (const w of this.workers) if (!next(w)) break;
      } catch (err) {
        console.warn('Tracé sur un seul fil :', err.message);
        finish(null);
      }
    });
  }
}

/** Ce qui passe d'un fil à l'autre : données seulement, sans les fonctions des lignes, de la grille et des réglages. */
function strip({ floor, lines, footprints, orders, options }) {
  const data = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v !== 'function' && !(v && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v) && Object.getPrototypeOf(v) !== Object.prototype)));
  const { memo, pool, given, ...rest } = options;
  const { memo: _m, pool: _p, ...asked } = given;
  void memo, pool, _m, _p;
  const ports = lines.map(({ instrument, kind, foot, dive, zone, via }) => ({ instrument, kind, foot, dive, zone: zone ?? null, via: via ?? null }));
  return {
    floor: data(floor),
    lines: ports,
    footprints: footprints.map((g) => g && { center: g.center, yaw: g.yaw, halfW: g.halfW, halfD: g.halfD }),
    orders: orders.map(({ banks, sort }) => ({ sort, banks: banks.map((b) => ({ ...b, lines: b.lines.map((l) => ports[lines.indexOf(l)]) })) })),
    options: { ...data(rest), given: data(asked) },
  };
}
