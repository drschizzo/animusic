// Qualité d'image. En mode auto, on part du niveau que permet le processeur graphique
// (lu sur l'adaptateur WebGPU, quelques ms, sans mesure) et on descend d'un cran si
// l'animation tombe durablement sous ~40 images/s pendant la lecture.

import { $ } from './shell.js';
import { load, save } from './settings.js';
import { RAW, WEBGPU, backendName, gpuRenderer } from '../render/gpu.js';
import { GPUTierDetector } from '../render/vendor/three-advanced-techniques/utils/GPUTierDetector.js';

const LEVELS = ['high', 'medium', 'low'];
// Mesure au démarrage, sur le décor seul (sans instruments) : temps d'une image, processeur
// et GPU compris (ms, médiane). Au-delà, un cran plus bas. Étalonné sur le morceau de démo
// (M-series, 1092×966 à 2×) : la scène complète coûte le décor + 7 à 10 ms ; décor à 15,5 ms
// → 39 img/s, sous le seuil de 40 de la baisse en lecture. 14 ms garde la marge.
const DECOR_BUDGET = 14;
const MEASURED_FRAMES = 24;
const NAMES = { high: 'haute', medium: 'moyenne', low: 'basse' };

/** Niveau de départ du mode auto, d'après l'adaptateur WebGPU. */
async function startingQuality() {
  try {
    const found = await new GPUTierDetector(['low', 'medium', 'high']).detect(gpuRenderer);
    // Sans WebGPU, rien à lire : on part de « haute ».
    if (!found.signals.webgpu) return 'high';
    if (found.tier !== 'high') console.info(`Qualité de départ : ${found.tier} (${found.deviceClass})`, found.reasons);
    return found.tier;
  } catch {
    return 'high';
  }
}

export class Quality {
  /**
   * @param refresh(apply) applique un réglage qui recompile les matières (derrière l'écran de chargement)
   * @param isBuilding() une construction est-elle en cours ?
   */
  constructor({ stage, player, refresh, isBuilding }) {
    Object.assign(this, { stage, player, refresh, isBuilding });
    this.mode = 'auto';
    this.indirect = null;
    this.meter = { frames: 0, since: performance.now(), slow: 0, cpu: 0, playingSince: null };
  }

  /** Lit le réglage mémorisé et branche les contrôles du panneau. */
  async init() {
    this.autoStart = await startingQuality();
    $('quality').addEventListener('change', (e) => this.setMode(e.target.value));
    $('welcomeQuality')?.addEventListener('change', (e) => this.setMode(e.target.value));
    this.showAutoLevel();
    this.setMode(load('quality', 'auto'));
    $('gi').addEventListener('change', (e) => this.setIndirectLight(e.target.checked));
    this.setIndirectLight(load('gi') !== '0');
  }

  /**
   * Niveau du mode auto : mesure, derrière l'écran de chargement, le temps d'une image du
   * décor à chaque niveau, du niveau de départ vers le bas, et garde le premier qui tient le
   * budget. Faite quel que soit le mode : l'accueil affiche ce que donnerait « Auto ».
   * Les matières doivent être compilées (rodage fait) : sinon on mesurerait leur compilation.
   * @param onProgress(fraction) avancement, de 0 à 1
   */
  async measure(onProgress = () => {}) {
    const device = gpuRenderer?.backend?.device;
    if (!WEBGPU || RAW || !device) {
      this.showAutoLevel();
      return onProgress(1);
    }
    const stage = this.stage;
    const tried = [];
    let i = LEVELS.indexOf(this.autoStart);
    for (; i < LEVELS.length; i++) {
      const level = LEVELS[i];
      if (level !== stage.quality) {
        stage.setQuality(level);
        // Vers « basse », les matières changent : rodage, pour ne pas mesurer leur compilation.
        if (level === 'low') await stage.warmUp();
      }
      const times = [];
      for (let f = 0; f < MEASURED_FRAMES + 4; f++) {
        await new Promise((r) => requestAnimationFrame(r));
        const t0 = performance.now();
        stage.render();
        await device.queue.onSubmittedWorkDone();
        // Les premières images ne comptent pas (cibles allouées, caches remplis).
        if (f >= 4) times.push(performance.now() - t0);
      }
      times.sort((a, b) => a - b);
      const ms = times[times.length >> 1];
      tried.push(`${level} ${ms.toFixed(1)} ms`);
      onProgress((i + 1) / LEVELS.length);
      if (ms <= DECOR_BUDGET) break;
    }
    this.autoStart = LEVELS[Math.min(i, LEVELS.length - 1)];
    const level = this.mode === 'auto' ? this.autoStart : this.mode;
    if (stage.quality !== level) stage.setQuality(level);
    this.showAutoLevel();
    console.info(`Qualité mesurée : ${this.autoStart} (${tried.join(', ')})`);
    onProgress(1);
  }

  /** Libellé de l'option « Auto » des deux listes : le niveau qu'elle donnera. */
  showAutoLevel() {
    for (const id of ['quality', 'welcomeQuality']) {
      const option = $(id)?.querySelector('option[value="auto"]');
      if (option) option.textContent = `Auto (${NAMES[this.autoStart]})`;
    }
  }

  setMode(mode) {
    this.mode = mode;
    $('quality').value = mode;
    if ($('welcomeQuality')) $('welcomeQuality').value = mode;
    const level = mode === 'auto' ? this.autoStart : mode;
    if (level !== this.stage.quality) this.refresh(() => this.stage.setQuality(level));
    save('quality', mode);
  }

  /** Lumière indirecte (SSGI) : coûteuse, donc débrayable ; elle n'agit qu'en qualité haute. */
  setIndirectLight(on) {
    $('gi').checked = on;
    // Sans effet hors qualité haute : rien à recompiler, la valeur est retenue pour plus tard.
    if (on !== this.indirect) {
      const changed = this.indirect !== null;
      this.indirect = on;
      if (changed && this.stage.quality === 'high') this.refresh(() => this.stage.setIndirectLight(on));
      else this.stage.setIndirectLight(on);
    }
    save('gi', on ? '1' : '0');
  }

  /** À chaque image : `cpu` = temps processeur de stage.render (ms). Compteur, puis baisse automatique. */
  frame(cpu) {
    const m = this.meter;
    m.frames++;
    m.cpu += cpu;
    const now = performance.now();
    if (now - m.since < 1000) return;
    const fps = (m.frames * 1000) / (now - m.since);
    const cpuAvg = m.cpu / m.frames;
    m.frames = 0;
    m.cpu = 0;
    m.since = now;
    const stage = this.stage;
    if (!$('settingsSheet').hidden) {
      $('fps').textContent = `${Math.round(fps)} img/s · ${cpuAvg.toFixed(1)} ms · ${backendName(stage.renderer)} · qualité ${NAMES[stage.quality] ?? stage.quality}`;
    }
    // Scène brute (?raw) : pas de baisse automatique de qualité, elle fausserait la comparaison.
    if (this.mode !== 'auto' || !this.player.playing || RAW) {
      m.playingSince = null;
      return;
    }
    // Les premières secondes de lecture ne comptent pas : chargement des sons,
    // premières compilations… un à-coup isolé ne doit pas dégrader toute la session.
    m.playingSince ??= now;
    if (now - m.playingSince < 3000) return;
    m.slow = fps < 40 ? m.slow + 1 : 0;
    const i = LEVELS.indexOf(stage.quality);
    if (m.slow >= 3 && i < LEVELS.length - 1 && !this.isBuilding()) {
      const next = LEVELS[i + 1];
      this.refresh(() => stage.setQuality(next));
      m.slow = 0;
    }
  }
}
