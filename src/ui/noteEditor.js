// Éditeur de notes : une grille (temps en largeur, hauteurs en hauteur) sous la scène. Double-clic pour
// poser une note, glisser pour la déplacer, tirer son bord pour la tenir. Les autres pistes restent en filigrane.

import { TempoMap } from '../core/tempo.js';
import { cutTo, setNotes, transposeNotes } from '../core/trackEdits.js';
import { noteColor } from '../core/theme.js';
import { clamp } from '../core/util.js';
import { DRUM_NAMES, pitchName } from './sounds.js';
import { $, fillRange } from './shell.js';

const KEYS = 62; // largeur du clavier (px)
const RULER = 20;
const EDGE = 7; // bord d'une note qu'on tire (px)
const BLACK = new Set([1, 3, 6, 8, 10]);

export class NoteEditor {
  constructor(editor) {
    this.editor = editor;
    this.open = false;
    this.track = -1;
    this.chosen = new Set(); // notes choisies (objets de l'état courant)
    this.view = { t0: 0, span: 12, top: 84, row: 11 };
    this.canvas = $('noteGrid');
    this.ctx = this.canvas.getContext('2d');
    this.drag = null;
    this.cutting = false; // glisser choisit un passage entier
    this.passage = null; // le dernier choisi : { t0, t1 }
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.press(e));
    c.addEventListener('pointermove', (e) => (this.drag ? this.move(e) : this.hover(e)));
    c.addEventListener('pointerup', (e) => this.release(e));
    c.addEventListener('pointercancel', () => ((this.drag = null), this.draw()));
    c.addEventListener('dblclick', (e) => this.create(e));
    c.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    $('noteClose').addEventListener('click', () => this.close());
    $('noteTrack').addEventListener('change', (e) => this.show(Number(e.target.value)));
    $('noteVelocity').addEventListener('input', (e) => {
      fillRange(e.target);
      const v = Number(e.target.value) / 127;
      if (this.chosen.size) this.change((n) => ({ ...n, velocity: v }), 'velocity');
    });
    $('noteTools').addEventListener('click', (e) => {
      const what = e.target.closest('[data-note]')?.dataset.note;
      if (what === 'cut') this.cut(!this.cutting);
      else if (what === 'all') this.chosen = new Set(this.notes);
      else if (what === 'delete') this.erase();
      else if (what === 'keep') this.keep();
      else if (what === 'copy') this.repeat();
      else if (what) this.transpose(Number(what));
      this.draw();
    });
    new ResizeObserver(() => this.draw()).observe(c);
  }

  get notes() {
    return this.editor.state?.tracks[this.track]?.notes ?? [];
  }
  get step() {
    return Number($('noteStep').value);
  }
  get drums() {
    return this.editor.state?.tracks[this.track]?.percussion;
  }

  show(track) {
    if (track === undefined || !this.editor.state.tracks[track]) return;
    const fresh = track !== this.track || !this.open;
    this.open = true;
    this.track = track;
    this.map = new TempoMap(this.editor.song.timing);
    const opening = $('noteEditor').hidden;
    $('noteEditor').hidden = false;
    document.body.classList.add('noting');
    if (opening) this.editor.overview();
    this.force($('noteVelocity').value / 127);
    if (fresh) {
      this.chosen.clear();
      this.cut(false);
      const { notes } = this;
      const now = this.editor.host.time();
      const first = notes.find((n) => n.time + n.duration > now) ?? notes[0];
      this.view.t0 = Math.max(0, (first && Math.abs(first.time - now) > 8 ? first.time : now) - 1);
      const near = notes.filter((n) => n.time > this.view.t0 && n.time < this.view.t0 + this.view.span);
      const list = near.length ? near : notes;
      const mid = list.length ? (Math.min(...list.map((n) => n.midi)) + Math.max(...list.map((n) => n.midi))) / 2 : this.drums ? 44 : 72; // (sans notes : le milieu du clavier, ou les fûts)
      const rows = (this.canvas.clientHeight - RULER) / this.view.row;
      this.view.top = clamp(Math.round(mid + rows / 2), 30, 127);
    }
    this.refresh();
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.track = -1;
    $('noteEditor').hidden = true;
    document.body.classList.remove('noting');
    if (this.editor.on) this.editor.overview();
  }

  /** L'état a changé (retouche, annulation) : la sélection garde ce qui existe encore. */
  refresh() {
    if (!this.open) return;
    const { tracks } = this.editor.state;
    if (!tracks[this.track] || tracks[this.track].gone) return this.close();
    const alive = new Set(this.notes);
    this.chosen = new Set([...this.chosen].filter((n) => alive.has(n)));
    $('noteTrack').innerHTML = tracks.map((t, i) => (t.gone ? '' : `<option value="${i}"${i === this.track ? ' selected' : ''}></option>`)).join('');
    for (const o of $('noteTrack').options) o.textContent = tracks[Number(o.value)].name;
    this.draw();
  }

  // ---- Repères ----

  get width() {
    return this.canvas.clientWidth - KEYS;
  }
  x(time) {
    return KEYS + ((time - this.view.t0) / this.view.span) * this.width;
  }
  y(midi) {
    return RULER + (this.view.top - midi) * this.view.row;
  }
  timeAt(x) {
    return this.view.t0 + ((x - KEYS) / this.width) * this.view.span;
  }
  midiAt(y) {
    return clamp(Math.ceil(this.view.top - (y - RULER) / this.view.row), 0, 127);
  }
  noteAt(x, y) {
    const m = this.midiAt(y);
    const near = this.notes.filter((n) => n.midi === m && x >= this.x(n.time) - 2 && x <= Math.max(this.x(n.time + n.duration), this.x(n.time) + 6) + 2);
    return near[near.length - 1] ?? null;
  }
  /** Fin du morceau, avec de la place pour continuer. */
  get end() {
    return Math.max(16, ...this.editor.state.tracks.flatMap((t) => (t.gone || !t.notes.length ? [] : [t.notes[t.notes.length - 1].time]))) + 30;
  }

  // ---- Gestes ----

  /** Mode « Passage » : glisser n'importe où sur la grille choisit des mesures entières. */
  cut(on) {
    this.cutting = on;
    this.passage = null;
    $('noteTools').querySelector('[data-note=cut]').setAttribute('aria-pressed', on);
  }

  hover(e) {
    const { offsetX: x, offsetY: y } = e;
    if (this.cutting && x > KEYS) return void (this.canvas.style.cursor = 'col-resize');
    const n = x > KEYS && y > RULER ? this.noteAt(x, y) : null;
    this.canvas.style.cursor = y < RULER ? 'col-resize' : x < KEYS ? 'pointer' : !n ? 'crosshair' : x > this.x(n.time + n.duration) - EDGE && !this.drums ? 'ew-resize' : 'grab';
  }

  press(e) {
    if (e.button !== 0) return;
    this.canvas.setPointerCapture(e.pointerId);
    const { offsetX: x, offsetY: y } = e;
    if (y < RULER) {
      // Maj : choisit tout un passage.
      this.drag = e.shiftKey || this.cutting ? { kind: 'span', x } : { kind: 'seek' };
      return this.move(e);
    }
    if (x < KEYS) return this.listen(this.midiAt(y));
    if (this.cutting) return (this.drag = { kind: 'span', x }), this.move(e);
    this.passage = null;
    const n = this.noteAt(x, y);
    if (n) {
      if (e.shiftKey) this.chosen.has(n) ? this.chosen.delete(n) : this.chosen.add(n);
      else if (!this.chosen.has(n)) this.chosen = new Set([n]);
      this.drag = { kind: x > this.x(n.time + n.duration) - EDGE && !this.drums ? 'stretch' : 'move', n, x, y, dt: 0, dm: 0 };
      this.listen(n.midi, n.velocity);
      this.force(n.velocity);
    } else {
      if (!e.shiftKey) this.chosen.clear();
      this.drag = { kind: 'box', x, y, x1: x, y1: y, before: new Set(this.chosen) };
    }
    this.draw();
  }

  move(e) {
    const g = this.drag;
    const { offsetX: x, offsetY: y } = e;
    if (g.kind === 'seek') return this.editor.host.seek(clamp(this.timeAt(x), 0, this.end)), this.draw();
    if (g.kind === 'span') {
      const [t0, t1] = [Math.min(g.x, x), Math.max(g.x, x)].map((q) => this.map.snap(Math.max(0, this.timeAt(q)), e.altKey ? 0 : 1));
      Object.assign(g, { t0, t1 });
      this.passage = t1 > t0 ? { t0, t1 } : null;
      this.chosen = new Set(cutTo(this.notes, t0, t1));
      return this.draw();
    }
    if (g.kind === 'box') {
      [g.x1, g.y1] = [x, y];
      const [t0, t1] = [this.timeAt(Math.min(g.x, x)), this.timeAt(Math.max(g.x, x))];
      const [m0, m1] = [this.midiAt(Math.max(g.y, y)), this.midiAt(Math.min(g.y, y))];
      this.chosen = new Set([...g.before, ...this.notes.filter((n) => n.midi >= m0 && n.midi <= m1 && n.time < t1 && n.time + n.duration > t0)]);
      return this.draw();
    }
    if (Math.hypot(x - g.x, y - g.y) < 3 && !g.on) return;
    g.on = true;
    const free = e.altKey ? 0 : this.step;
    const dt = ((x - g.x) / this.width) * this.view.span;
    if (g.kind === 'stretch') g.dt = Math.max(this.map.snap(g.n.time + g.n.duration + dt, free), g.n.time + 0.03) - (g.n.time + g.n.duration);
    else {
      g.dt = this.map.snap(Math.max(0, g.n.time + dt), free) - g.n.time;
      const dm = this.midiAt(y) - this.midiAt(g.y);
      if (dm !== g.dm) this.listen(g.n.midi + dm, g.n.velocity);
      g.dm = dm;
    }
    this.draw();
  }

  release() {
    const g = this.drag;
    this.drag = null;
    if (g?.on && (g.dt || g.dm)) this.change((n) => this.moved(n, g));
    this.draw();
  }

  moved(n, g) {
    if (g.kind === 'stretch') return { ...n, duration: Math.max(0.03, n.duration + g.dt) };
    return { ...n, time: Math.max(0, n.time + g.dt), midi: clamp(n.midi + g.dm, 0, 127) };
  }

  create(e) {
    const { offsetX: x, offsetY: y } = e;
    if (x < KEYS || y < RULER || this.cutting) return;
    const hit = this.noteAt(x, y);
    if (hit) return (this.chosen = new Set([hit])), this.erase();
    const step = this.step || 0.25;
    // La case sous la souris, pas la ligne la plus proche.
    const tick = Math.floor(this.map.toTicks(Math.max(0, this.timeAt(x))) / (step * this.map.ppq) + 1e-6) * step * this.map.ppq;
    const time = this.map.toSeconds(tick);
    const n = { midi: this.midiAt(y), time, duration: this.map.add(time, step) - time, velocity: Number($('noteVelocity').value) / 127 };
    this.commit([...this.notes, n], [n]);
    this.listen(n.midi, n.velocity);
  }

  wheel(e) {
    e.preventDefault();
    const v = this.view;
    if (e.ctrlKey || e.metaKey) {
      const t = this.timeAt(Math.max(KEYS, e.offsetX));
      const span = clamp(v.span * Math.exp(e.deltaY * 0.01), 1, 120);
      v.t0 = t - ((t - v.t0) * span) / v.span;
      v.span = span;
    } else {
      const flat = Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey;
      if (flat) v.t0 += ((e.deltaX || e.deltaY) / this.width) * v.span;
      else v.top -= e.deltaY / v.row / 2;
    }
    const rows = (this.canvas.clientHeight - RULER) / v.row;
    v.t0 = clamp(v.t0, 0, Math.max(0, this.end - v.span * 0.5));
    v.top = clamp(v.top, Math.min(127, rows + 11), 127);
    this.draw();
  }

  // ---- Retouches ----

  commit(notes, chosen, tag = null) {
    this.chosen = new Set(chosen);
    this.passage = null;
    this.editor.editTracks(setNotes(this.editor.state.tracks, this.track, notes), { tag: tag && `${tag}.${this.track}` });
  }

  /** Remplace chaque note choisie par fn(note). */
  change(fn, tag = null) {
    const chosen = [];
    const notes = this.notes.map((n) => {
      if (!this.chosen.has(n)) return n;
      const m = fn(n);
      chosen.push(m);
      return m;
    });
    if (chosen.length) this.commit(notes, chosen, tag);
  }

  erase() {
    if (this.chosen.size) this.commit(this.notes.filter((n) => !this.chosen.has(n)), []);
  }

  /** Ne garde que les notes choisies : ailleurs, la piste se tait. */
  keep() {
    if (this.chosen.size) this.commit(this.notes.filter((n) => this.chosen.has(n)), this.chosen);
  }

  force(velocity) {
    $('noteVelocity').value = Math.round(velocity * 127);
    fillRange($('noteVelocity'));
  }

  /** Transpose la sélection, ou toute la piste. */
  transpose(step) {
    if (this.drums && Math.abs(step) >= 12) return;
    if (!this.chosen.size) this.chosen = new Set(this.notes);
    this.change((n) => transposeNotes([n], step)[0], 'transpose');
  }

  /** Répète la sélection juste après elle, sur la grille des mesures. */
  repeat() {
    const list = [...this.chosen];
    if (!list.length) return;
    const t0 = Math.min(...list.map((n) => n.time));
    const t1 = Math.max(...list.map((n) => n.time + n.duration));
    const from = this.map.toTicks(t0);
    const beat = this.map.ppq;
    const shift = Math.max(1, Math.ceil((this.map.toTicks(t1) - from) / beat - 0.05)) * beat;
    const copy = list.map((n) => {
      const a = this.map.toSeconds(this.map.toTicks(n.time) + shift);
      return { ...n, time: a, duration: this.map.toSeconds(this.map.toTicks(n.time + n.duration) + shift) - a };
    });
    this.commit([...this.notes, ...copy], copy);
  }

  listen(midi, velocity = 0.7) {
    this.editor.host.sound(this.track, midi, velocity);
  }

  key(e) {
    const meta = e.metaKey || e.ctrlKey;
    if (meta && e.key.toLowerCase() === 'a') return (this.chosen = new Set(this.notes)), this.draw(), true;
    if (meta && e.key.toLowerCase() === 'd') return this.repeat(), true;
    if (this.cutting && !this.chosen.size && e.key === 'Escape') return this.cut(false), this.draw(), true;
    if (!this.chosen.size || meta) return false;
    if (e.key === 'Delete' || e.key === 'Backspace') return this.erase(), true;
    if (e.key === 'Escape') return this.chosen.clear(), this.cut(false), this.draw(), true;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') return this.transpose((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 12 : 1)), true;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const q = (e.key === 'ArrowLeft' ? -1 : 1) * (this.step || 0.125);
      this.change((n) => ({ ...n, time: Math.max(0, this.map.add(n.time, q)) }), 'slide');
      return true;
    }
    return false;
  }

  // ---- Dessin ----

  /** À chaque image : suit la lecture. */
  frame() {
    if (!this.open) return;
    const t = this.editor.host.time();
    if (t === this.drawn) return;
    this.drawn = t;
    if (this.editor.host.playing() && !this.drag && (t > this.view.t0 + this.view.span * 0.9 || t < this.view.t0)) this.view.t0 = Math.max(0, t - this.view.span * 0.1);
    this.draw();
  }

  draw() {
    const c = this.canvas;
    const [w, h] = [c.clientWidth, c.clientHeight];
    if (!this.open || !w || !h) return;
    const k = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * k) || c.height !== Math.round(h * k)) [c.width, c.height] = [Math.round(w * k), Math.round(h * k)];
    const g = this.ctx;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, w, h);
    const v = this.view;
    const { row } = v;
    const t1 = v.t0 + v.span;
    const low = Math.max(0, this.midiAt(h) - 1);
    const high = Math.min(127, this.midiAt(RULER) + 1);
    // Lignes des touches noires, et des do.
    for (let m = low; m <= high; m++) {
      if (BLACK.has(m % 12)) (g.fillStyle = 'rgba(0,0,0,.22)'), g.fillRect(KEYS, this.y(m), w, row);
      if (m % 12 === 0) (g.fillStyle = 'rgba(255,255,255,.1)'), g.fillRect(KEYS, this.y(m) + row - 1, w, 1);
    }
    // Grille : pas, temps, mesures.
    const step = this.step;
    const px = (this.width / v.span) * (this.map.add(v.t0, step || 1) - v.t0);
    if (step && px > 7) {
      g.fillStyle = 'rgba(255,255,255,.045)';
      const a = Math.ceil(this.map.toTicks(v.t0) / (step * this.map.ppq));
      for (let i = a; ; i++) {
        const t = this.map.toSeconds(i * step * this.map.ppq);
        if (t > t1) break;
        g.fillRect(this.x(t), RULER, 1, h);
      }
    }
    g.font = '10px system-ui, sans-serif';
    let last = -100;
    for (const b of this.map.beats(v.t0, t1)) {
      const x = this.x(b.time);
      if (x < KEYS) continue;
      g.fillStyle = b.bar ? 'rgba(255,255,255,.2)' : 'rgba(255,255,255,.08)';
      if (b.bar || this.width / v.span > 14) g.fillRect(x, b.bar ? 0 : RULER, 1, h);
      if (b.bar && x - last > 34) {
        last = x;
        g.fillStyle = 'rgba(236,238,244,.6)';
        g.fillText(String(Math.floor(b.bar)), x + 4, 13);
      }
    }
    const box = (n) => [this.x(n.time), this.y(n.midi), Math.max(3, this.x(n.time + n.duration) - this.x(n.time) - 1), row - 1];
    // Les autres pistes, en filigrane.
    this.editor.state.tracks.forEach((t, i) => {
      if (i === this.track || t.gone || t.percussion || t.role === 'off') return;
      g.fillStyle = noteColor(i);
      g.globalAlpha = 0.16;
      for (const n of t.notes) if (n.time < t1 && n.time + n.duration > v.t0) g.fillRect(...box(n));
    });
    const d = this.drag;
    const color = noteColor(this.track);
    for (const n of this.notes) {
      const mine = this.chosen.has(n);
      const m = mine && d?.on ? this.moved(n, d) : n;
      if (m.time > t1 || m.time + m.duration < v.t0) continue;
      const r = box(m);
      g.globalAlpha = 0.4 + 0.6 * n.velocity;
      g.fillStyle = color;
      g.beginPath();
      g.roundRect(...r, 2.5);
      g.fill();
      g.globalAlpha = 1;
      if (mine) {
        g.strokeStyle = '#fff';
        g.lineWidth = 1.5;
        g.stroke();
      }
    }
    g.globalAlpha = 1;
    if (this.passage) {
      const [a, b] = [this.x(this.passage.t0), this.x(this.passage.t1)];
      g.fillStyle = 'rgba(255,210,122,.12)';
      g.fillRect(a, 0, b - a, h);
      g.fillStyle = 'rgba(255,210,122,.9)';
      g.fillRect(a, 0, 1.5, h);
      g.fillRect(b - 1.5, 0, 1.5, h);
    }
    // Les boutons qui agissent sur un choix ne s'allument que s'il y en a un.
    for (const q of $('noteTools').querySelectorAll('[data-note=copy], [data-note=keep], [data-note=delete]')) q.disabled = !this.chosen.size;
    if (this.cutting && this.notes.length && !this.passage) {
      g.fillStyle = 'rgba(236,238,244,.8)';
      g.font = '13px system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText('Glisse sur les mesures à choisir, puis « Garder » ou « Effacer »', KEYS + this.width / 2, h - 14);
      g.textAlign = 'start';
    }
    if (!this.notes.length) {
      g.fillStyle = 'rgba(236,238,244,.72)';
      g.font = '13px system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText('Double-clique pour poser une note, puis tire son bord pour la tenir', KEYS + this.width / 2, h / 2);
      g.textAlign = 'start';
    }
    if (d?.kind === 'box') {
      g.strokeStyle = 'rgba(255,210,122,.9)';
      g.fillStyle = 'rgba(255,210,122,.1)';
      g.lineWidth = 1;
      g.fillRect(d.x, d.y, d.x1 - d.x, d.y1 - d.y);
      g.strokeRect(d.x, d.y, d.x1 - d.x, d.y1 - d.y);
    }
    const now = this.x(this.editor.host.time());
    if (now >= KEYS) (g.fillStyle = '#ffd27a'), g.fillRect(now - 0.5, 0, 1.5, h);
    // Clavier, ou noms des éléments de la batterie.
    g.fillStyle = '#14151c';
    g.fillRect(0, 0, KEYS, h);
    for (let m = low; m <= high; m++) {
      const y = this.y(m);
      if (this.drums) {
        const name = DRUM_NAMES[m];
        if (!name) continue;
        g.fillStyle = 'rgba(236,238,244,.62)';
        g.font = '9px system-ui, sans-serif';
        g.fillText(name, 4, y + row - 2, KEYS - 6);
        continue;
      }
      g.fillStyle = BLACK.has(m % 12) ? '#2a2c36' : '#c9ccd6';
      g.fillRect(0, y, BLACK.has(m % 12) ? KEYS * 0.62 : KEYS - 1, row - 0.6);
      if (m % 12 === 0) (g.fillStyle = '#23252e'), (g.font = '9px system-ui, sans-serif'), g.fillText(pitchName(m), KEYS - 24, y + row - 2);
    }
    g.fillStyle = 'rgba(20,21,28,.75)';
    g.fillRect(0, 0, KEYS, RULER);
  }
}
