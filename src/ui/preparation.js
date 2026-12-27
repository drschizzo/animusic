// Préparation d'avance : pendant que l'accueil est affiché, le morceau coché est déjà composé et monté
// derrière lui. Le lancer ne demande plus que ce qui reste à faire. Un autre choix abandonne la
// préparation en cours, dont les programmes compilés servent quand même au suivant.

/** Erreur levée au cœur d'une construction abandonnée. */
class Abandoned extends Error {}

export class Preparation {
  /** @param onAbandon() appelé quand une construction en cours est abandonnée */
  constructor({ onAbandon = () => {} } = {}) {
    this.onAbandon = onAbandon;
    this.job = null; // { key, result, listen, progress, dropped }
    this.timer = 0;
  }

  /**
   * Prépare la scène `key` d'ici `delay` ms, sauf si un autre choix arrive entre-temps.
   * @param make(report, check) construit la scène ; `report(fraction, étape)` donne l'avancement,
   *   `check()` lève une erreur si la construction est abandonnée
   */
  soon(key, make, delay = 400) {
    clearTimeout(this.timer);
    if (this.job?.key === key) return;
    this.drop();
    this.timer = setTimeout(() => this.start(key, make), delay);
  }

  start(key, make) {
    const before = this.job?.result;
    const job = { key, listen: null, progress: [0, 'model'], dropped: false };
    const report = (...p) => {
      job.progress = p;
      job.listen?.(...p);
    };
    const check = () => {
      if (job.dropped) throw new Abandoned();
    };
    job.result = (async () => {
      await before; // une seule construction à la fois
      try {
        check();
        return await make(report, check);
      } catch (err) {
        // Un échec n'est pas annoncé ici : la vraie demande recommencera, et le dira.
        if (!(err instanceof Abandoned)) console.warn('Préparation du morceau :', err);
        return null;
      }
    })();
    this.job = job;
  }

  /** Abandonne la préparation en cours. */
  drop() {
    if (!this.job || this.job.dropped) return;
    this.job.dropped = true;
    this.job.key = null;
    this.onAbandon();
  }

  /**
   * Scène `key`, si c'est elle qu'on prépare : attend la fin et la rend. Sinon rend null, une fois
   * la préparation en cours arrêtée : la place est libre.
   */
  async take(key, onProgress) {
    clearTimeout(this.timer);
    const { job } = this;
    if (!job) return null;
    if (key === null || job.key !== key) this.drop();
    else {
      onProgress(...job.progress);
      job.listen = onProgress;
    }
    const result = await job.result;
    this.job = null;
    return job.dropped ? null : result;
  }
}
