// Habillage de la page : messages passagers, panneaux (un seul ouvert à la fois),
// barre qui s'efface pendant la lecture, plein écran, glisser-déposer.

export const $ = (id) => document.getElementById(id);

const toastTimers = new Map();
/** Message passager dans l'élément `id` ; `ms` : effacé après ce délai (0 : reste affiché). */
export function toast(id, msg, ms = 0) {
  const el = $(id);
  clearTimeout(toastTimers.get(id));
  el.textContent = msg ?? '';
  el.hidden = !msg;
  if (msg && ms) toastTimers.set(id, setTimeout(() => (el.hidden = true), ms));
}

/** Partie parcourue d'un curseur (dégradé de la piste, voir style.css). */
export function fillRange(input) {
  const min = Number(input.min) || 0;
  const max = Number(input.max) || 1;
  input.style.setProperty('--fill', `${((Number(input.value) - min) / (max - min || 1)) * 100}%`);
}

export function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => {});
}

/**
 * Panneaux et habillage qui s'efface : pendant la lecture, titre et barre disparaissent
 * quand la souris ne bouge plus (sauf panneau ouvert ou souris sur la barre).
 * @param isPlaying() la lecture est-elle en cours ?
 * @param onFiles(files) fichiers déposés sur la page
 */
export class Shell {
  constructor({ isPlaying, onFiles }) {
    this.isPlaying = isPlaying;
    this.openSheet = null;
    this.timer = 0;
    for (const b of document.querySelectorAll('[data-sheet]')) b.addEventListener('click', () => this.toggleSheet(b.dataset.sheet));
    for (const b of document.querySelectorAll('.sheet .close')) b.addEventListener('click', () => this.toggleSheet(null));
    // Un clic hors du panneau le ferme ; sur la scène, il ne prend pas la caméra pour autant.
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (!this.openSheet || e.target.closest('.sheet, [data-sheet]')) return;
        this.toggleSheet(null);
        if (e.target.closest('#stage')) e.stopPropagation();
      },
      true,
    );
    for (const type of ['pointermove', 'pointerdown', 'wheel']) window.addEventListener(type, () => this.poke(), { passive: true });
    document.addEventListener('pointerlockchange', () => this.poke());
    $('fullscreen').addEventListener('click', toggleFullscreen);
    this.dropFiles(onFiles);
  }

  /** Réveille l'habillage, qui s'effacera de nouveau sans mouvement de la souris. */
  poke() {
    // Souris capturée (vue libre) : la barre ne sert à rien, elle ne revient qu'avec le curseur.
    if (document.pointerLockElement) return document.body.classList.add('idle');
    document.body.classList.remove('idle');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.isPlaying() && !this.openSheet && !$('dock').matches(':hover')) document.body.classList.add('idle');
    }, 2800);
  }

  /** Ouvre un panneau (un seul à la fois) ; `id` nul ou déjà ouvert : ferme. */
  toggleSheet(id) {
    const next = id && id !== this.openSheet ? id : null;
    if (this.openSheet) {
      $(this.openSheet).hidden = true;
      document.querySelector(`[data-sheet="${this.openSheet}"]`)?.classList.remove('on');
    }
    this.openSheet = next;
    if (next) {
      $(next).hidden = false;
      document.querySelector(`[data-sheet="${next}"]`)?.classList.add('on');
    }
    this.poke();
  }

  dropFiles(onFiles) {
    let depth = 0;
    window.addEventListener('dragenter', (e) => {
      e.preventDefault();
      depth++;
      $('drop').hidden = false;
    });
    window.addEventListener('dragleave', () => {
      if (--depth <= 0) $('drop').hidden = true;
    });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      depth = 0;
      $('drop').hidden = true;
      const files = [...e.dataTransfer.files];
      if (files.length) onFiles(files);
    });
  }
}
