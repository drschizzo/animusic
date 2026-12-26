// Qualité d'image : « haute » d'origine, et elle ne change que si on le demande (l'ancien mode auto
// baissait d'un cran au moindre ralentissement, et la scène perdait sa profondeur sans prévenir).

import { $ } from './shell.js';
import { load, save } from './settings.js';
import { backendName } from '../render/gpu.js';

const NAMES = { high: 'haute', medium: 'moyenne', low: 'basse' };
const SELECTS = ['quality', 'welcomeQuality'];

export class Quality {
  /** @param refresh(apply) applique un réglage qui recompile les matières (derrière l'écran de chargement) */
  constructor({ stage, refresh }) {
    Object.assign(this, { stage, refresh });
    this.meter = { frames: 0, since: performance.now(), cpu: 0 };
  }

  /** Lit le réglage mémorisé et branche les contrôles (panneau et accueil). */
  init() {
    for (const id of SELECTS) $(id)?.addEventListener('change', (e) => this.set(e.target.value));
    this.set(load('quality', 'high'));
  }

  set(wanted) {
    const level = NAMES[wanted] ? wanted : 'high'; // (un ancien « auto » mémorisé devient « haute »)
    for (const id of SELECTS) if ($(id)) $(id).value = level;
    if (level !== this.stage.quality) this.refresh(() => this.stage.setQuality(level));
    save('quality', level);
  }

  /** À chaque image : `cpu` = temps processeur de stage.render (ms). Compteur du panneau de réglages. */
  frame(cpu) {
    const m = this.meter;
    m.frames++;
    m.cpu += cpu;
    const now = performance.now();
    if (now - m.since < 1000) return;
    const { stage } = this;
    if (!$('settingsSheet').hidden) {
      const fps = Math.round((m.frames * 1000) / (now - m.since));
      $('fps').textContent = `${fps} img/s · ${(m.cpu / m.frames).toFixed(1)} ms · ${backendName(stage.renderer)} · qualité ${NAMES[stage.quality] ?? stage.quality}`;
    }
    Object.assign(m, { frames: 0, cpu: 0, since: now });
  }
}
