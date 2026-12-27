// Carte des tempos d'un morceau : secondes ↔ ticks, et grille de l'éditeur de notes. Module pur.
// `timing` est l'en-tête du fichier MIDI d'origine ({ ppq, tempos: [{ ticks, bpm }], timeSignatures }).

const PLAIN = { ppq: 480, tempos: [{ ticks: 0, bpm: 120 }], timeSignatures: [{ ticks: 0, timeSignature: [4, 4] }] };

export class TempoMap {
  constructor(timing = null) {
    const t = timing?.ppq ? timing : PLAIN;
    this.ppq = t.ppq;
    const tempos = [...(t.tempos ?? [])].filter((q) => q.bpm > 0).sort((a, b) => a.ticks - b.ticks);
    if (!tempos.length || tempos[0].ticks > 0) tempos.unshift({ ticks: 0, bpm: 120 });
    let at = 0;
    this.tempos = tempos.map((q, i) => {
      if (i) at += ((q.ticks - tempos[i - 1].ticks) / this.ppq) * (60 / tempos[i - 1].bpm);
      return { ticks: q.ticks, bpm: q.bpm, time: at };
    });
    this.signatures = t.timeSignatures?.length ? [...t.timeSignatures].sort((a, b) => a.ticks - b.ticks) : PLAIN.timeSignatures;
  }

  segment(field, v) {
    let k = this.tempos.length - 1;
    while (k > 0 && this.tempos[k][field] > v) k--;
    return this.tempos[k];
  }

  toTicks(time) {
    const s = this.segment('time', time);
    return s.ticks + ((time - s.time) * s.bpm * this.ppq) / 60;
  }

  toSeconds(ticks) {
    const s = this.segment('ticks', ticks);
    return s.time + ((ticks - s.ticks) * 60) / (s.bpm * this.ppq);
  }

  /** Instant le plus proche sur la grille ; `step` en noires (0,25 : double croche), 0 : sans grille. */
  snap(time, step) {
    if (!step) return Math.max(0, time);
    const g = step * this.ppq;
    return Math.max(0, this.toSeconds(Math.round(this.toTicks(time) / g) * g));
  }

  /** Avance d'un pas de grille depuis `time`. */
  add(time, quarters) {
    return this.toSeconds(this.toTicks(time) + quarters * this.ppq);
  }

  /** Mesures et temps entre t0 et t1 : [{ time, bar: numéro ou 0 }]. */
  beats(t0, t1) {
    const out = [];
    let number = 1;
    for (const [i, s] of this.signatures.entries()) {
      const [n, d] = s.timeSignature;
      const beat = (this.ppq * 4) / d;
      const start = i ? s.ticks : 0;
      const next = this.signatures[i + 1]?.ticks ?? Infinity;
      const from = Math.max(0, Math.floor((this.toTicks(Math.max(0, t0)) - start) / beat));
      for (let k = from; start + k * beat < next; k++) {
        const time = this.toSeconds(start + k * beat);
        if (time > t1 || out.length > 4000) break;
        out.push({ time, bar: k % n === 0 ? number + k / n : 0 });
      }
      if (next < Infinity) number += Math.ceil((next - start) / (beat * n));
    }
    return out;
  }
}
