// Playlist de fichiers MIDI : les morceaux s'enchaînent ; « Lecture en boucle » reprend au
// premier une fois le dernier terminé. La liste s'affiche dans le panneau des morceaux.

import { $ } from './shell.js';

export const isMidi = (f) => /\.midi?$/i.test(f.name);

export class Playlist {
  /**
   * @param onPlay(i, autoplay) charger le morceau n° i (et le lancer si `autoplay`)
   * @param loop() « Lecture en boucle » est-elle cochée ?
   */
  constructor({ onPlay, loop }) {
    this.files = [];
    this.index = -1;
    this.onPlay = onPlay;
    this.loop = loop;
    $('addFiles').addEventListener('change', (e) => {
      this.add([...e.target.files].filter(isMidi));
      e.target.value = '';
    });
    $('prevSong').addEventListener('click', () => this.onPlay(this.next(-1), true));
    $('nextSong').addEventListener('click', () => this.onPlay(this.next(1), true));
    $('clearPlaylist').addEventListener('click', () => {
      this.files = [];
      this.index = -1;
      this.render();
    });
  }

  /** Ajoute des fichiers ; si rien de la playlist n'est chargé, le premier ajouté l'est (prêt à jouer). */
  add(files) {
    if (!files.length) return;
    const start = this.files.length;
    this.files.push(...files);
    this.render();
    if (this.index < 0) this.onPlay(start, false);
  }

  /** Morceau suivant (−1 en fin de playlist, sauf en boucle). */
  next(step = 1) {
    const n = this.files.length;
    if (this.index < 0 || !n) return -1;
    const i = this.index + step;
    if (i >= 0 && i < n) return i;
    return this.loop() ? (i + n) % n : -1;
  }

  /** Morceau en cours (−1 : aucun de la playlist). */
  select(i) {
    this.index = i;
    this.render();
  }

  render() {
    const n = this.files.length;
    $('playlist').hidden = !n;
    $('playlistSummary').textContent = `Playlist · ${n} morceau${n > 1 ? 'x' : ''}`;
    const list = $('playlistItems');
    list.innerHTML = '';
    this.files.forEach((file, i) => {
      const li = document.createElement('li');
      li.className = i === this.index ? 'current' : '';
      li.innerHTML = '<span class="name"></span><button class="remove" title="Retirer de la playlist">×</button>';
      li.querySelector('.name').textContent = file.name.replace(/\.midi?$/i, '');
      li.title = file.name;
      li.addEventListener('click', () => this.onPlay(i, true));
      li.querySelector('.remove').addEventListener('click', (e) => {
        e.stopPropagation();
        this.files.splice(i, 1);
        if (this.index > i) this.index--;
        else if (this.index === i) this.index = -1; // le morceau chargé reste à l'écran
        this.render();
      });
      list.appendChild(li);
    });
    $('prevSong').hidden = $('nextSong').hidden = n < 2;
    $('prevSong').disabled = this.next(-1) < 0;
    $('nextSong').disabled = this.next(1) < 0;
  }
}
