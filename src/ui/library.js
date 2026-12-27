// Morceaux fournis avec l'application (public/morceaux), et l'accueil où l'on choisit au
// démarrage le morceau, l'ambiance et l'organisation des instruments.

import { $ } from './shell.js';
import { load, save } from './settings.js';
import { THEMES } from '../core/theme.js';

/** Œuvres du domaine public. `seconds` : durée affichée. */
export const LIBRARY = [
  { id: '01-grieg-roi-de-la-montagne', title: 'Dans l’antre du roi de la montagne', composer: 'Grieg', seconds: 151 },
  { id: '02-fee-dragee', title: 'Danse de la fée Dragée', composer: 'Tchaïkovski', seconds: 102 },
  { id: '04-danse-macabre', title: 'Danse macabre', composer: 'Saint-Saëns', seconds: 435 },
  { id: '05-aquarium', title: 'Aquarium', composer: 'Saint-Saëns', seconds: 123 },
  { id: '11-grieg-danse-anitra', title: 'Danse d’Anitra', composer: 'Grieg', seconds: 211 },
  { id: '12-danse-des-mirlitons', title: 'Danse des mirlitons', composer: 'Tchaïkovski', seconds: 123 },
  { id: '14-lac-des-cygnes', title: 'Le Lac des cygnes', composer: 'Tchaïkovski', seconds: 181 },
  { id: '15-faure-sicilienne', title: 'Sicilienne', composer: 'Fauré', seconds: 229 },
  { id: '16-barcarolle', title: 'Barcarolle', composer: 'Offenbach', seconds: 192 },
  { id: '17-nuit-sur-le-mont-chauve', title: 'Une nuit sur le mont Chauve', composer: 'Moussorgski', seconds: 717 },
  { id: '18-apprenti-sorcier', title: 'L’Apprenti sorcier (extrait)', composer: 'Dukas', seconds: 124 },
];

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const buffers = new Map();

/** Contenu MIDI d'un morceau fourni (gardé en mémoire : on peut le relancer hors ligne). */
export async function fetchPiece(piece) {
  if (!buffers.has(piece.id)) {
    const res = await fetch(`${import.meta.env?.BASE_URL ?? './'}morceaux/${piece.id}.mid`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    buffers.set(piece.id, await res.arrayBuffer());
  }
  return buffers.get(piece.id);
}

const rowOf = (p) => `<span class="name">${p.title}</span><span class="by">${p.composer}</span><span class="len">${clock(p.seconds)}</span>`;

export class Library {
  /**
   * @param onPlay(piece) charger ce morceau et le lancer
   * @param onConsider() un choix de l'accueil a changé
   */
  constructor({ onPlay, onConsider = () => {} }) {
    this.onPlay = onPlay;
    this.onConsider = onConsider;
    $('library').innerHTML = LIBRARY.map((p) => `<li><button type="button" data-piece="${p.id}">${rowOf(p)}</button></li>`).join('');
    $('library').addEventListener('click', (e) => {
      const id = e.target.closest('[data-piece]')?.dataset.piece;
      if (id) onPlay(LIBRARY.find((p) => p.id === id));
    });
  }

  /** Morceau à l'écran (null : aucun de la bibliothèque). */
  select(piece) {
    if (piece) save('piece', piece.id);
    for (const b of $('library').querySelectorAll('[data-piece]')) {
      if (b.dataset.piece === piece?.id) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    }
  }

  /** Morceau coché à l'accueil. */
  get considered() {
    return LIBRARY.find((p) => p.id === $('welcome').elements.piece.value);
  }

  /**
   * Accueil. Ambiance et organisation y sont des raccourcis vers les réglages du même nom :
   * eux seuls appliquent et mémorisent le choix. À appeler une fois ces réglages initialisés.
   */
  initWelcome() {
    const form = $('welcome');
    const last = load('piece');
    const first = LIBRARY.some((p) => p.id === last) ? last : LIBRARY[0].id;
    $('welcomePieces').innerHTML = LIBRARY.map(
      (p) => `<label class="pick"><input type="radio" name="piece" value="${p.id}"${p.id === first ? ' checked' : ''} />${rowOf(p)}</label>`,
    ).join('');
    $('welcomeThemes').innerHTML = Object.entries(THEMES)
      .map(
        ([key, t]) => `<label class="pick" title="${t.about}"><input type="radio" name="theme" value="${key}" />
          <span class="tints" aria-hidden="true">${t.notes.slice(0, 3).map((c) => `<i style="background:${c}"></i>`).join('')}</span>
          <span class="name">${t.name}</span></label>`,
      )
      .join('');
    $('welcomePlan').innerHTML = $('plan').innerHTML;

    for (const name of ['theme', 'presentation', 'plan']) form.elements[name].value = $(name).value;
    // La disposition ne concerne que l'orchestre : la machine unique a son propre bâti.
    // (Sa place reste réservée : rien ne bouge quand on passe de l'un à l'autre.)
    const showPlan = () => $('welcomePlanRow').classList.toggle('off', form.elements.presentation.value !== 'orchestra');
    showPlan();
    form.addEventListener('change', (e) => {
      const { name, value } = e.target;
      this.onConsider();
      if (!['theme', 'presentation', 'plan'].includes(name)) return;
      $(name).value = value;
      $(name).dispatchEvent(new Event('change'));
      showPlan();
    });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.onPlay(this.considered);
    });
    $('welcomePieces').addEventListener('dblclick', (e) => e.target.closest('.pick') && form.requestSubmit());
  }
}
