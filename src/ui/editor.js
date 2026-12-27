// Mode éditeur : on déplace, tourne et élève les instruments à la main, on change leur jeu et le
// trajet de leurs billes. L'image suit le geste tout de suite ; les trajets, longs à calculer, attendent
// que la main se repose, se calculent pendant qu'on continue, et un nouveau geste les abandonne.

import * as THREE from 'three';
import { captureStage, captureTower, clashes, DESCENTS, emptyEdits, FIGURES, footprintsAt, forget, freeSpot, heirs, History, isEmpty, LAUNCHERS, moveBay, openColumn, REACH, RISER_MAX, RISER_MIN, snap, swapBays } from '../core/edits.js';
import { castInstrument, changeTrack, duplicateTracks, extractNotes, giveInstrument, middlePitch, packTracks, pinTracks, removeTracks, sameStage, unpackTracks, withOrigin } from '../core/trackEdits.js';
import { INSTRUMENTS } from '../core/instruments.js';
import { noteColor } from '../core/theme.js';
import { clamp, lerp, smoothstep } from '../core/util.js';
import { EditOverlay } from './editOverlay.js';
import { NoteEditor } from './noteEditor.js';
import { SOUNDS, pitchName } from './sounds.js';
import { $, fillRange, toast } from './shell.js';
import { load, save } from './settings.js';

const QUIET = 1100; // (ms) repos de la main avant de calculer les trajets
const HIGH = 1.2; // (m) au-delà, les billes sont lancées à l'instrument (voir arranger.js)
const icon = (id) => `<svg><use href="#i-${id}" /></svg>`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const options = (table, value) => Object.entries(table).map(([k, l]) => `<option value="${k}"${k === value ? ' selected' : ''}>${esc(l)}</option>`).join('');
const KINDS = Object.fromEntries(Object.entries(INSTRUMENTS).filter(([k]) => k !== 'balls').map(([k, i]) => [k, i.label]));

// Son propre à chaque instrument qu'on ajoute (programme General MIDI).
const OWN = { bells: 14, keys: 0, plucked: 46, bass: 32, bowed: 48, winds: 73, pads: 19, glass: 92, choir: 52, tesla: 99, steelpan: 114, kalimba: 108, marimba: 12, foley: 126, laser: 80 };

class Dropped extends Error {}

export class Editor {
  /**
   * @param host { stage, player, song(), ensemble(), revise({ report, check, rest }) reconstruit la scène sans
   *   écran de chargement, refresh() l'interface des pistes, takeCamera(), releaseCamera(), playing(), pause(),
   *   play(), resound() : le son suit les pistes }
   */
  constructor(host) {
    this.host = host;
    this.stage = host.stage;
    this.on = false;
    this.history = null;
    this.selected = null;
    this.hover = null;
    this.adding = null; // fiche « Nouvel instrument » : { kind, list, both, own }
    this.drag = null;
    this.job = null;
    this.timer = 0;
    this.progress = null;
    this.busyUntil = 0; // un geste de caméra : on calcule après
    this.overlay = new EditOverlay(document.body, this.stage.camera);
    this.overlay.svg.style.display = 'none';
    this.ray = new THREE.Raycaster();
    this.notes = new NoteEditor(this);
    this.bind();
  }

  get state() {
    return this.history?.state ?? null;
  }
  get ensemble() {
    return this.host.ensemble();
  }
  get tower() {
    return this.ensemble?.tower ?? null;
  }
  /** Des trajets restent à calculer. */
  get dirty() {
    return Boolean(this.state && this.built && !this.same(this.state, this.built));
  }

  // ---- Morceau : ses retouches le suivent d'une visite à l'autre ----

  /** Le morceau vient d'être ouvert : reprend les retouches gardées. À appeler avant sa construction. */
  adopt(song) {
    if (!song.original) {
      song.original = song.tracks = withOrigin(song.tracks);
      song.editKey = song.piece ?? `${song.name}|${song.tracks.length}|${song.tracks.reduce((s, t) => s + t.notes.length, 0)}`;
      try {
        const saved = JSON.parse(load(`edit.${song.editKey}`) ?? 'null');
        if (saved) {
          song.tracks = unpackTracks(saved.tracks, song.original);
          song.edits = { ...emptyEdits(), ...saved.edits };
        }
      } catch {
        /* sauvegarde illisible : le morceau d'origine */
      }
      song.edits ??= emptyEdits();
    }
    return song;
  }

  /** Le morceau à l'écran a changé. */
  opened(song) {
    this.song = song;
    this.history = new History({ tracks: song.tracks, edits: song.edits });
    this.built = null;
    this.selected = null;
    this.notes.close();
  }

  /** La scène du morceau vient d'être construite derrière l'écran de chargement. */
  raised() {
    if (!this.history) return;
    this.built = this.state;
    this.settle();
    if (this.on) {
      this.stage.edit.on = true;
      this.overview(true);
      this.render();
    }
  }

  get altered() {
    const { song, state } = this;
    return Boolean(state && (!isEmpty(state.edits) || state.tracks.length !== song.original.length || !sameStage(state.tracks, song.original) || state.tracks.some((t, i) => t.name !== song.original[i]?.name)));
  }

  persist() {
    clearTimeout(this.saving);
    const { song, state } = this;
    this.saving = setTimeout(() => {
      const key = `edit.${song.editKey}`;
      save(key, this.song === song && !this.altered ? 'null' : JSON.stringify({ tracks: packTracks(state.tracks, song.original), edits: state.edits }));
    }, 300);
  }

  same(a, b) {
    return a === b || (a.edits === b.edits && sameStage(a.tracks, b.tracks));
  }

  /** Changement fait hors de l'éditeur (panneau des pistes) : gardé avec le reste, sans calcul de fond. */
  quietly(i, change) {
    const { state, song } = this;
    if (!state) return;
    const was = this.built === state;
    const next = { ...state, tracks: changeTrack(state.tracks, i, change) };
    if (change.role) this.history.push(next);
    else this.history.state = next;
    if (was) this.built = next;
    song.tracks = next.tracks;
    this.persist();
  }

  /** Oublie les places posées à la main sur le plateau. */
  unplace() {
    const next = { ...this.state, edits: { ...this.state.edits, stage: null } };
    this.history.push(next);
    this.song.edits = next.edits;
    this.persist();
  }

  // ---- Retouches ----

  /**
   * Prend un nouvel état : l'image le suit, l'historique le garde, les trajets seront refaits au repos.
   * @param options tag : retouches de même tag, coup sur coup, annulées ensemble ; delay (ms) avant le calcul
   */
  commit(change, { tag = null, delay = QUIET } = {}) {
    this.history.push({ ...this.state, ...change }, { tag });
    this.apply(delay);
  }

  editTracks(tracks, options) {
    const same = sameStage(tracks, this.state.tracks);
    if (same) return this.commit({ tracks }, options);
    this.commit({ tracks: pinTracks(tracks, this.ensemble.instruments), edits: this.held() }, options);
  }

  /** Retouches, avec la disposition telle qu'on la voit : changer une piste ne déplace pas les autres instruments. */
  held() {
    const { edits } = this.state;
    return this.tower ? { ...edits, tower: this.towerEdits() } : { ...edits, stage: this.stageEdits() };
  }

  editEdits(change, options) {
    this.commit({ edits: { ...this.state.edits, ...change } }, options);
  }

  undo() {
    if (this.history?.undo()) this.apply(QUIET);
  }
  redo() {
    if (this.history?.redo()) this.apply(QUIET);
  }

  apply(delay) {
    const { song, state } = this;
    const heard = song.tracks !== state.tracks;
    song.tracks = state.tracks;
    song.edits = state.edits;
    if (heard) this.host.refresh();
    this.pose();
    this.persist();
    this.schedule(delay);
    this.render();
    this.notes.refresh();
  }

  /** Place les instruments à l'écran là où l'état les veut. */
  pose() {
    const { stage } = this.state.edits;
    if (this.tower) return this.poseBays();
    const from = heirs(Object.keys(stage?.seats ?? {}), this.ensemble?.instruments.map((i) => i.key) ?? []);
    for (const ins of this.ensemble?.instruments ?? []) {
      const seat = stage?.seats[from.get(ins.key)];
      const home = this.stage.edit.home(ins);
      this.stage.edit.move(ins.key, seat ? { x: seat[0], z: seat[1], yaw: seat[2], y: seat[3] } : home);
    }
  }

  /** Machine unique : les instruments échangés prennent la place l'un de l'autre, avant que le bâti ne suive. */
  poseBays() {
    const now = captureTower(this.ensemble);
    const want = this.state.edits.tower ?? now;
    const flat = (t) => [t.heart, ...t.left, ...t.right];
    const places = flat(now).flat();
    const [a, b] = [flat(now), flat(want)];
    const alike = a.length === b.length && a.every((c, i) => c.length === b[i].length);
    const wanted = b.flat();
    places.forEach((key, i) => {
      const at = this.stage.edit.homeOf(alike ? places[i] : key);
      if (!at) return;
      const who = alike ? wanted[i] : key;
      this.stage.edit.move(who, at);
    });
  }

  /** Lance le calcul des trajets dans `delay` ms, à la place de celui qui courait. */
  schedule(delay = QUIET) {
    this.drop();
    if (!this.built) return;
    const dirty = this.dirty;
    this.stage.edit.showNet(!dirty);
    this.showStatus();
    if (dirty) this.timer = setTimeout(() => this.start(), delay);
    else if (this.playNext) this.launch();
  }

  /** Abandonne le calcul en cours. */
  drop() {
    clearTimeout(this.timer);
    this.timer = 0;
    if (!this.job || this.job.dropped) return;
    this.job.dropped = true;
    this.progress = null;
    this.host.abandon();
  }

  /** Abandonne le calcul et attend qu'il ait rendu la main : la scène va être reconstruite autrement. */
  async halt() {
    this.drop();
    await this.job?.result;
  }

  start() {
    clearTimeout(this.timer);
    this.timer = 0;
    const before = this.job?.result;
    const target = this.state;
    const job = { dropped: false };
    this.job = job;
    this.progress = 0;
    this.showStatus();
    const check = () => {
      if (job.dropped) throw new Dropped();
    };
    // Pas de gros travail pendant que la main tient quelque chose.
    const rest = async () => {
      while (!job.dropped && (this.drag || performance.now() < this.busyUntil)) await new Promise((r) => setTimeout(r, 60));
    };
    job.result = (async () => {
      await before;
      try {
        await rest();
        check();
        await this.host.revise({ report: (f) => !job.dropped && ((this.progress = f), this.showStatus()), check, rest });
        this.built = target;
        this.settle();
        this.chase();
        this.progress = null;
        if (this.on) this.render();
        this.showStatus();
        if (this.playNext && !this.dirty) this.launch();
      } catch (err) {
        if (err instanceof Dropped || job.dropped) return;
        console.error(err);
        this.progress = null;
        this.playNext = false;
        this.stage.edit.showNet(true);
        toast('error', 'Cette scène n’a pas pu être construite : retouche annulée.', 6000);
        this.undo();
      }
    })();
  }

  /** Les places que l'arrangeur vient de donner aux nouveaux venus rejoignent les retouches : elles ne bougeront plus. */
  settle() {
    const { ensemble, state } = this;
    if (!ensemble || !state) return;
    const { edits } = state;
    let next = edits;
    if (!ensemble.tower && edits.stage) {
      const now = captureStage(ensemble);
      const old = edits.stage.seats;
      // (Une place retouchée pendant le calcul reste celle qu'on vient de donner.)
      const fixed = this.built === state;
      const news = Object.entries(now.seats).filter(([k, seat]) => !(k in old) || (fixed && seat.some((v, i) => Math.abs(v - (old[k][i] ?? Infinity)) > 1e-3)));
      if (news.length || now.radius > edits.stage.radius) next = { ...edits, stage: { ...edits.stage, radius: now.radius, seats: { ...old, ...Object.fromEntries(news) } } };
    }
    if (ensemble.tower && edits.tower) {
      const now = captureTower(ensemble);
      if (JSON.stringify(now) !== JSON.stringify(edits.tower)) next = { ...edits, tower: now };
    }
    if (next !== edits) {
      const settled = { ...state, edits: next };
      if (this.built === state) this.built = settled;
      this.history.state = settled;
      this.song.edits = next;
      this.persist();
    }
    if (this.selected && !this.find(this.selected)) this.selected = null;
  }

  /** Lecture demandée : tout de suite si la scène est prête, sinon dès qu'elle l'est. @returns vrai si c'est l'éditeur qui s'en charge */
  playSoon() {
    if (!this.dirty) return false;
    if (this.playNext) this.playNext = false;
    else {
      this.playNext = true;
      if (!this.job || this.job.dropped || this.timer) this.start();
    }
    this.showStatus();
    return true;
  }

  launch() {
    this.playNext = false;
    this.showStatus();
    this.host.play();
  }

  // ---- Entrée et sortie ----

  toggle() {
    if (this.on) this.leave();
    else this.enter();
  }

  enter() {
    if (this.on || !this.ensemble) return;
    this.on = true;
    this.host.pause();
    this.host.takeCamera();
    document.body.classList.add('editing');
    $('editBar').hidden = $('editPanel').hidden = false;
    $('edit').classList.add('on');
    this.overlay.svg.style.display = '';
    this.stage.edit.on = true;
    this.overview();
    this.render();
    this.showStatus();
    if (load('editorSeen') !== '1') {
      save('editorSeen', '1');
      toast('povInfo', 'Attrape un instrument et déplace-le. Les billes retrouveront leur chemin toutes seules.', 7000);
    }
  }

  leave() {
    if (!this.on) return;
    this.on = false;
    this.notes.close();
    this.select(null);
    document.body.classList.remove('editing');
    $('editBar').hidden = $('editPanel').hidden = true;
    $('edit').classList.remove('on');
    this.overlay.svg.style.display = 'none';
    this.overlay.clear();
    this.stage.edit.on = false;
    this.flight = null;
    this.stage.environment.setRoof(true);
    if (this.dirty && !this.job) this.start();
    this.host.releaseCamera();
  }

  /** Vue d'ensemble (`top` : d'aplomb), rejointe en douceur. */
  overview(now = false, top = false) {
    const S = this.ensemble.stageRadius;
    const { tower } = this;
    // Cadré dans la place que laissent la fiche, à droite, et les notes, en bas.
    const [w, h] = [window.innerWidth, window.innerHeight];
    const side = w > 720 ? $('editPanel').offsetWidth + 30 : 0;
    const foot = this.notes.open ? h - $('noteEditor').getBoundingClientRect().top : 0;
    const back = Math.max(1, 1.36 / ((w - side) / h), (foot ? 1.02 : 0) / (1 - foot / h));
    const to = tower
      ? { target: [0, tower.crest * 0.47, 0], eye: [0, tower.crest * 0.62, (Math.max(tower.half * 1.6, tower.crest * 1.25) + 3) * back] }
      : top
        ? { target: [0, 0, -S * 0.05], eye: [0, S * 2.35 * back, S * 0.02] }
        : { target: [0, 0, -S * 0.12], eye: [0, S * 1.4 * back, S * 1.38 * back] };
    const far = Math.hypot(...to.eye.map((v, i) => v - to.target[i]));
    const px = (far * Math.tan((25 * Math.PI) / 180)) / h;
    const [dy, dz] = [to.target[1] - to.eye[1], to.target[2] - to.eye[2]].map((v) => v / far);
    const shift = [side * px, -foot * px * -dz, -foot * px * dy];
    for (const p of [to.eye, to.target]) shift.forEach((v, i) => (p[i] += v));
    this.fly(to, now ? 0 : 1.3);
  }

  fly({ target, eye }, time = 1) {
    const { camera, controls } = this.stage;
    this.stage.setLens(50);
    this.flight = { t0: performance.now(), time, from: { target: controls.target.clone(), eye: camera.position.clone() }, to: { target: new THREE.Vector3(...target), eye: new THREE.Vector3(...eye) } };
  }

  // ---- Où sont les choses ----

  find(key) {
    return this.ensemble?.instruments.find((i) => i.key === key) ?? null;
  }

  bayOf(key) {
    const k = this.ensemble.instruments.findIndex((i) => i.key === key);
    return this.tower?.bays.find((b) => b.instrument === k);
  }

  /** Volume de l'instrument k tel qu'on le voit : { center, yaw, halfW, halfD, y0, y1 }. */
  boxOf(k) {
    const ins = this.ensemble.instruments[k];
    const at = this.stage.edit.at(ins.key);
    if (this.tower) {
      const b = this.tower.bays.find((q) => q.instrument === k);
      if (!b) return null;
      const dy = at.y - b.y;
      return { center: [at.x, (b.deck.z0 + b.deck.z1) / 2 + at.z], yaw: 0, halfW: (b.x1 - b.x0) / 2, halfD: (b.deck.z1 - b.deck.z0) / 2, y0: b.y + dy, y1: b.y + Math.max(0.5, b.deck.kit ? 2.2 : b.height) + dy };
    }
    if (!ins.footprint) return null;
    const { halfW, halfD } = ins.footprint;
    const h = this.stage.edit.home(ins);
    return { center: [at.x, at.z], yaw: at.yaw, halfW, halfD, y0: 0, y1: Math.min(9, this.stage.hatches[k].height) + at.y - h.y, deck: at.y };
  }

  aim(e) {
    const rect = this.stage.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera({ x: ((e.clientX - rect.left) / rect.width) * 2 - 1, y: 1 - ((e.clientY - rect.top) / rect.height) * 2 }, this.stage.camera);
    return this.ray.ray;
  }

  /** Point visé sur le plan horizontal de hauteur y. */
  floorAt(e, y = 0) {
    const { origin: o, direction: d } = this.aim(e);
    const t = (y - o.y) / d.y;
    return t > 0 && t < 400 ? [o.x + d.x * t, o.z + d.z * t] : null;
  }

  /** … sur le plan vertical qui passe par (x, z), face à la caméra. */
  wallAt(e, x, z) {
    const { origin: o, direction: d } = this.aim(e);
    const [nx, nz] = this.tower ? [0, 1] : [o.x - x, o.z - z];
    const t = ((x - o.x) * nx + (z - o.z) * nz) / (d.x * nx + d.z * nz);
    return t > 0 ? [o.x + d.x * t, o.y + d.y * t] : null;
  }

  /** Instrument sous la souris : { key, t, point }. */
  pick(e) {
    const { origin: o, direction: d } = this.aim(e);
    let best = null;
    this.ensemble.instruments.forEach((ins, k) => {
      const b = this.boxOf(k);
      if (!b) return;
      const [c, s] = [Math.cos(b.yaw), Math.sin(b.yaw)];
      const [px, pz] = [o.x - b.center[0], o.z - b.center[1]];
      const p = [c * px - s * pz, o.y, s * px + c * pz];
      const v = [c * d.x - s * d.z, d.y, s * d.x + c * d.z];
      const lo = [-b.halfW, b.y0, -b.halfD];
      const hi = [b.halfW, b.y1, b.halfD];
      let [t0, t1] = [0, Infinity];
      for (let a = 0; a < 3; a++) {
        const [u, w] = [(lo[a] - p[a]) / v[a], (hi[a] - p[a]) / v[a]];
        t0 = Math.max(t0, Math.min(u, w));
        t1 = Math.min(t1, Math.max(u, w));
      }
      if (t0 < t1 && (!best || t0 < best.t)) best = { key: ins.key, t: t0, point: [o.x + d.x * t0, o.y + d.y * t0, o.z + d.z * t0] };
    });
    return best;
  }

  /** Emprises au sol, telles que l'état les veut. */
  footprints() {
    return footprintsAt(this.ensemble, this.stageEdits());
  }

  /** Places de l'orchestre dans l'état courant : celles de l'arrangeur tant qu'on n'a rien touché. */
  stageEdits() {
    const now = captureStage(this.ensemble);
    const s = this.state.edits.stage;
    if (!s) return now;
    const from = heirs(Object.keys(s.seats), this.ensemble.instruments.map((i) => i.key));
    const seats = Object.fromEntries(Object.entries(now.seats).map(([key, seat]) => [key, s.seats[from.get(key)] ?? seat]));
    return { ...s, seats: { ...s.seats, ...seats } };
  }

  towerEdits() {
    return this.state.edits.tower ?? captureTower(this.ensemble);
  }

  // ---- Gestes ----

  bind() {
    const view = this.stage.renderer.domElement;
    const on = (el, type, fn, opt) => el.addEventListener(type, fn, opt);
    // Avant la caméra : un instrument attrapé ne la fait pas tourner.
    on(view, 'pointerdown', (e) => this.on && this.press(e), { capture: true });
    on(view, 'pointermove', (e) => {
      if (this.on && !this.drag && !e.buttons) this.hovering(e);
      if (this.on && e.buttons) this.busyUntil = performance.now() + 250;
    });
    on(view, 'wheel', () => ((this.busyUntil = performance.now() + 250), (this.flight = null)), { passive: true });
    on(this.overlay.svg, 'pointerdown', (e) => {
      const el = e.target.closest('[data-grip]');
      if (el && e.button === 0) this.grip(e, el.dataset);
    });
    on(this.overlay.svg, 'dblclick', (e) => {
      const el = e.target.closest('[data-grip="via"]');
      if (el) this.dropVia(el.dataset.line, Number(el.dataset.k));
    });
    on(window, 'pointermove', (e) => this.drag && this.moveDrag(e));
    on(window, 'pointerup', (e) => this.drag && this.endDrag(e));
    on(window, 'pointercancel', () => this.drag && this.cancelDrag());
    $('edit').addEventListener('click', () => this.toggle());
    $('editDone').addEventListener('click', () => this.leave());
    $('editUndo').addEventListener('click', () => this.undo());
    $('editRedo').addEventListener('click', () => this.redo());
    $('editTop').addEventListener('click', () => {
      this.fromTop = !this.fromTop;
      this.overview(false, this.fromTop);
      $('editTop').classList.toggle('on', this.fromTop);
    });
    const panel = $('editPanel');
    panel.addEventListener('click', (e) => {
      const b = e.target.closest('[data-do]');
      if (b) this.act(b.dataset.do, b.dataset);
    });
    // Survoler une piste montre l'instrument qui la joue.
    panel.addEventListener('pointerover', (e) => {
      const i = Number(e.target.closest('[data-over]')?.dataset.over ?? -1);
      this.hover = this.ensemble?.instruments.find((q) => q.tracks.includes(i))?.key ?? null;
    });
    panel.addEventListener('pointerleave', () => (this.hover = null));
    panel.addEventListener('input', (e) => e.target.dataset.set && e.target.type === 'range' && this.set(e.target, true));
    panel.addEventListener('change', (e) => e.target.dataset.set && this.set(e.target, false));
  }

  hovering(e) {
    const hit = this.pick(e);
    if (hit?.key === this.hover) return;
    this.hover = hit?.key ?? null;
    this.stage.renderer.domElement.style.cursor = hit ? 'grab' : '';
  }

  press(e) {
    this.flight = null;
    if (e.button !== 0 || !e.isPrimary || e.shiftKey) return;
    const hit = this.pick(e);
    const from = { x: e.clientX, y: e.clientY };
    if (!hit) {
      // Dans le vide : la caméra tourne ; un simple clic désélectionne.
      window.addEventListener('pointerup', (u) => Math.hypot(u.clientX - from.x, u.clientY - from.y) < 5 && this.select(null), { once: true });
      return;
    }
    e.stopImmediatePropagation();
    e.preventDefault();
    this.drag = { kind: this.tower ? 'bay' : 'move', key: hit.key, from, point: hit.point, start: { ...this.stage.edit.at(hit.key) }, moved: false };
  }

  grip(e, { grip, key, line, k }) {
    e.stopPropagation();
    e.preventDefault();
    this.flight = null;
    const from = { x: e.clientX, y: e.clientY };
    if (grip === 'turn' || grip === 'lift') this.drag = { kind: grip, key, from, start: { ...this.stage.edit.at(key) }, moved: false };
    else if (grip === 'hall') this.drag = { kind: 'hall', hall: Number(k), from, start: [...this.stageEdits().halls[Number(k)]], moved: false };
    else if (grip === 'leap') this.drag = { kind: 'leap', key, from, moved: false };
    else if (grip === 'via') this.drag = { kind: 'via', line, k: Number(k), points: this.viasOf(line).map((p) => [...p]), from, moved: false };
    else if (grip === 'route') {
      // Attraper le trajet y pose un point de passage, qu'on tire aussitôt.
      const at = this.routePoint(e, line);
      if (!at) return;
      const { points, k: rank } = this.insertVia(line, at);
      this.drag = { kind: 'via', line, k: rank, points, from, moved: false };
    }
    this.stage.renderer.domElement.style.cursor = 'grabbing';
  }

  moveDrag(e) {
    const g = this.drag;
    if (!g.moved && Math.hypot(e.clientX - g.from.x, e.clientY - g.from.y) < 4) return;
    if (!g.moved) {
      g.moved = true;
      this.drop();
      this.showStatus();
      if (g.key && this.selected !== g.key) this.select(g.key);
      this.stage.edit.showNet(false);
      this.stage.renderer.domElement.style.cursor = 'grabbing';
      if (this.host.playing()) this.host.pause();
    }
    this[`drag_${g.kind}`](e, g);
  }

  drag_move(e, g) {
    const p = this.floorAt(e, g.point[1]);
    if (!p) return;
    const ins = this.find(g.key);
    const rects = this.footprints();
    const rect = rects.find((r) => r.key === g.key);
    let at = { ...rect, center: [g.start.x + p[0] - g.point[0], g.start.z + p[1] - g.point[2]] };
    const far = Math.hypot(...at.center) + Math.max(rect.halfW, rect.halfD);
    if (far > REACH) at.center = at.center.map((v) => v * Math.max(0.1, (REACH - Math.max(rect.halfW, rect.halfD)) / Math.hypot(...at.center)));
    g.guides = [];
    if (!e.altKey) {
      const s = snap(at, rects);
      at = { ...at, center: s.center, yaw: ins.kind === 'drums' ? 0 : s.yaw };
      g.guides = s.guides;
    }
    g.rect = at;
    g.clash = clashes(at, rects);
    this.stage.edit.move(g.key, { x: at.center[0], z: at.center[1], yaw: at.yaw }, { held: true });
  }

  drag_hall(e, g) {
    const p = this.floorAt(e, 0);
    if (!p) return;
    const rects = this.footprints();
    const rect = rects.find((r) => r.hall === g.hall);
    const s = e.altKey ? { center: p, guides: [] } : snap({ ...rect, center: p }, rects);
    g.guides = s.guides;
    g.rect = { ...rect, center: s.center };
    g.clash = clashes(g.rect, rects);
  }

  drag_turn(e, g) {
    const at = this.stage.edit.at(g.key);
    const p = this.floorAt(e, at.y);
    if (!p) return;
    let yaw = Math.atan2(p[0] - at.x, p[1] - at.z);
    if (!e.altKey) yaw = Math.round(yaw / (Math.PI / 24)) * (Math.PI / 24);
    const rects = this.footprints();
    g.rect = { ...rects.find((r) => r.key === g.key), yaw };
    g.clash = clashes(g.rect, rects);
    this.stage.edit.move(g.key, { yaw }, { held: true });
  }

  drag_lift(e, g) {
    const p = this.wallAt(e, g.start.x, g.start.z);
    if (!p) return;
    g.grab ??= p[1];
    const raw = clamp(g.start.y + p[1] - g.grab, RISER_MIN, RISER_MAX);
    g.y = e.altKey ? raw : Math.round(raw * 10) / 10;
    this.stage.edit.move(g.key, { y: g.y });
  }

  drag_leap(e, g) {
    const lane = this.laneOf(g.key);
    const [x] = this.apexOf(lane);
    const p = this.wallAt(e, x, lane.plane);
    if (!p) return;
    g.high = clamp(Math.round((p[1] - lane.crest) * 10) / 10, 0.2, 4);
  }

  drag_via(e, g) {
    const p = this.tower ? this.wallAt(e, 0, this.laneOf(g.line.split('/')[0]).plane) : this.floorAt(e, 0);
    if (p) g.points[g.k] = p.map((v) => Math.round(v * 100) / 100);
  }

  drag_bay(e, g) {
    const p = this.wallAt(e, 0, g.point[2]);
    if (!p) return;
    this.stage.edit.move(g.key, { x: g.start.x + p[0] - g.point[0], y: g.start.y + p[1] - g.point[1], z: 1.4 }, { held: true });
    g.target = this.bayTarget(p, g.key);
  }

  /** Ce que ferait le dépôt ici : { how: 'swap' | 'above' | 'below' | 'column', key, side, box }. */
  bayTarget([x, y], key) {
    const { tower } = this;
    for (const b of tower.bays) {
      const ins = this.ensemble.instruments[b.instrument];
      const high = b.deck.kit ? 2.2 : b.height;
      if (ins.key === key || x < b.x0 || x > b.x1 || y < b.y - 0.2 || y > b.y + high + 0.3) continue;
      if (b.deck.kit) return null; // la batterie garde sa place, au pied du cœur
      const f = (y - b.y) / high;
      const how = f > 0.78 ? 'above' : f < 0.22 ? 'below' : 'swap';
      return { how, key: ins.key, box: how === 'swap' ? [b.x0, b.y, b.x1, b.y + high] : how === 'above' ? [b.x0, b.y + high, b.x1, b.y + high + 0.12] : [b.x0, b.y - 0.12, b.x1, b.y] };
    }
    if (Math.abs(x) > tower.half - 0.3) {
      const side = Math.sign(x);
      const [a, b] = [side * (tower.half + 0.3), side * (tower.half + 3)];
      return { how: 'column', side, box: [Math.min(a, b), 0.9, Math.max(a, b), 3.4] };
    }
    return null;
  }

  endDrag() {
    const g = this.drag;
    this.drag = null;
    this.busyUntil = performance.now() + 150;
    this.stage.renderer.domElement.style.cursor = '';
    if (!g.moved && g.kind !== 'via') return this.select(g.key ?? this.selected);
    const seat = (key, patch) => {
      const s = this.stageEdits();
      const now = s.seats[key];
      const next = [patch.x ?? now[0], patch.z ?? now[1], patch.yaw ?? now[2], patch.y ?? now[3], now[4], now[5]];
      this.editEdits({ stage: { ...s, seats: { ...s.seats, [key]: next } } });
    };
    if (g.kind === 'move' || g.kind === 'turn') {
      let { rect } = g;
      if (!rect) return this.apply(0);
      // Posé sur un voisin : il glisse jusqu'à la place libre la plus proche.
      if (g.clash?.length) {
        const free = freeSpot(rect, this.footprints().filter((r) => r.key !== g.key), { gap: 0.2 });
        if (!free) return this.apply(QUIET);
        rect = free;
      }
      seat(g.key, { x: rect.center[0], z: rect.center[1], yaw: rect.yaw });
    } else if (g.kind === 'lift') seat(g.key, { y: g.y ?? g.start.y });
    else if (g.kind === 'hall') {
      const s = this.stageEdits();
      const free = g.clash?.length ? freeSpot(g.rect, this.footprints().filter((r) => r.hall !== g.hall), { gap: 0.2 }) : g.rect;
      if (free) this.editEdits({ stage: { ...s, halls: s.halls.map((h, k) => (k === g.hall ? free.center : h)) } });
      else this.apply(QUIET);
    } else if (g.kind === 'leap') this.setLane(g.key, { high: g.high });
    else if (g.kind === 'via') this.setVias(g.line, g.points);
    else if (g.kind === 'bay') {
      const t = this.towerEdits();
      const { target } = g;
      const next = !target || this.bayOf(g.key)?.deck.kit ? null : target.how === 'swap' ? swapBays(t, g.key, target.key) : target.how === 'column' ? openColumn(t, g.key, target.side) : moveBay(t, g.key, target.key, target.how === 'above');
      this.stage.edit.move(g.key, { z: this.stage.edit.homeOf(g.key).z }); // (il se range)
      if (next) this.editEdits({ tower: next });
      else this.apply(QUIET);
    }
  }

  cancelDrag() {
    this.drag = null;
    this.stage.renderer.domElement.style.cursor = '';
    for (const m of this.stage.edit.moves.values()) m.held = false;
    this.apply(QUIET);
  }

  // ---- Trajets ----

  /** Voie d'un instrument de la machine unique. */
  laneOf(key) {
    const k = this.ensemble.instruments.findIndex((i) => i.key === key);
    return this.tower?.lanes.find((l) => l.instrument === k);
  }

  /** Point le plus haut du trajet d'une voie : le sommet de son grand saut. */
  apexOf(lane) {
    return (lane.peak ??= lane.feed.points.reduce((a, p) => (p[1] > a[1] ? p : a)));
  }

  /** Flèche du grand saut : celle qu'on demande, sinon celle de la machine. */
  highOf(lane) {
    const { key } = this.ensemble.instruments[lane.instrument];
    const g = this.drag;
    if (g?.kind === 'leap' && g.key === key && g.high !== undefined) return g.high;
    return this.state.edits.lanes[key]?.high ?? clamp(Math.round((this.apexOf(lane)[1] - lane.crest) * 10) / 10, 0.2, 4);
  }

  /** Le trajet tel qu'il sera à peu près : arc à la hauteur demandée, puis d'aplomb sur chaque point de passage. */
  sketched(points, lane, via, fresh) {
    if (typeof lane.crest !== 'number') return points;
    const now = Math.max(0.05, this.apexOf(lane)[1] - lane.crest);
    const f = this.highOf(lane) / now;
    let out = Math.abs(f - 1) < 0.08 ? points : points.map((p) => (p[1] > lane.crest ? [p[0], lane.crest + (p[1] - lane.crest) * f, p[2]] : p));
    if (!fresh) return out;
    const top = points.reduce((a, p, i) => (p[1] > points[a][1] ? i : a), 0);
    const cut = points.findIndex((p, i) => i > top && p[1] < lane.crest - 0.35);
    if (cut < 0) return out;
    const end = out.at(-1);
    out = out.slice(0, cut);
    let y = out.at(-1)[1];
    for (const v of [...via].sort((a, b) => b[1] - a[1])) {
      out.push([v[0], y, lane.plane], [v[0], v[1], lane.plane]);
      y = v[1];
    }
    if (via.length) out.push([out.at(-1)[0], end[1], lane.plane]);
    return [...out, end];
  }

  viasOf(line) {
    const { edits } = this.state;
    return this.tower ? (edits.lanes[line.split('/')[0]]?.via ?? []) : (edits.vias[line] ?? []);
  }

  setVias(line, points) {
    if (this.tower) return this.setLane(line.split('/')[0], { via: points.length ? points : undefined });
    const { [line]: _, ...others } = this.state.edits.vias;
    this.editEdits({ stage: this.stageEdits(), vias: points.length ? { ...others, [line]: points } : others });
  }

  dropVia(line, k) {
    this.setVias(line, this.viasOf(line).filter((_, i) => i !== k));
  }

  setLane(key, change) {
    const lane = Object.fromEntries(Object.entries({ ...this.state.edits.lanes[key], ...change }).filter(([, v]) => v !== undefined && v !== ''));
    const { [key]: _, ...others } = this.state.edits.lanes;
    // (Une voie retouchée garde sa machine telle quelle : la composition ne se rejoue pas.)
    this.editEdits({ tower: this.towerEdits(), lanes: Object.keys(lane).length ? { ...others, [key]: lane } : others }, { tag: `lane.${key}` });
  }

  /** Trajets à dessiner : [{ id, key, color, points, missed }], de la salle des machines (ou de la crête) à l'instrument. */
  routes() {
    if (this.routed?.of === this.ensemble) return this.routed.list;
    const color = (ins) => noteColor(ins.mainTrack ?? ins.tracks[0] ?? 0);
    const thin = (P) => P.filter((p, i) => i === 0 || i === P.length - 1 || Math.hypot(...p.map((v, a) => v - P[i - 1][a])) > 1e-4);
    const list = [];
    if (this.tower) for (const l of this.tower.lanes) {
      const ins = this.ensemble.instruments[l.instrument];
      if (ins.kind !== 'drums') list.push({ id: `${ins.key}/feed`, key: ins.key, color: color(ins), points: thin(l.feed.points), missed: [] });
    }
    else for (const l of this.ensemble.trunks?.lines ?? []) {
      const ins = this.ensemble.instruments[l.instrument];
      const pts = thin(l.maze.points);
      list.push({ id: `${ins.key}/${l.kind}`, key: ins.key, kind: l.kind, color: color(ins), points: l.kind === 'feed' ? pts : [...pts].reverse(), missed: l.missed ?? [], arrived: l.arrived !== false });
    }
    list.sort((a, b) => (a.kind === 'back') - (b.kind === 'back'));
    this.routed = { of: this.ensemble, list };
    return list;
  }

  /** Point du trajet sous la souris (le plus proche à l'écran). */
  routePoint(e, line) {
    const r = this.routes().find((q) => q.id === line);
    let best = null;
    let s = 0;
    r?.points.forEach((p, i) => {
      const q = r.points[i - 1];
      if (!q) return;
      const n = Math.max(1, Math.ceil(Math.hypot(...p.map((v, a) => v - q[a])) / 0.15));
      for (let k = 0; k <= n; k++) {
        const w = q.map((v, a) => lerp(v, p[a], k / n));
        const at = this.overlay.project(w);
        const d = at ? Math.hypot(at[0] - e.clientX, at[1] - e.clientY) : Infinity;
        if (!best || d < best.d) best = { d, p: w, s: s + k / n };
      }
      s++;
    });
    return best;
  }

  /** Glisse un point de passage à son rang le long du trajet. */
  insertVia(line, { p, s }) {
    const r = this.routes().find((q) => q.id === line);
    const flat = (q) => (this.tower ? [q[0], q[1]] : [q[0], q[2]]);
    const rank = (v) => {
      let best = [Infinity, 0];
      r.points.forEach((q, i) => {
        const d = Math.hypot(flat(q)[0] - v[0], flat(q)[1] - v[1]);
        if (d < best[0]) best = [d, i];
      });
      return best[1];
    };
    const points = this.viasOf(line).map((v) => [...v]);
    let k = points.findIndex((v) => rank(v) > s);
    if (k < 0) k = points.length;
    points.splice(k, 0, flat(p).map((v) => Math.round(v * 100) / 100));
    return { points, k };
  }

  // ---- Une image ----

  frame() {
    const { flight } = this;
    if (flight) {
      const f = flight.time ? smoothstep((performance.now() - flight.t0) / 1000 / flight.time) : 1;
      this.stage.controls.target.lerpVectors(flight.from.target, flight.to.target, f);
      this.stage.camera.position.lerpVectors(flight.from.eye, flight.to.eye, f);
      if (f >= 1) this.flight = null;
    }
    if (!this.on || !this.ensemble) return;
    this.overlay.begin();
    if (!this.host.playing()) {
      if (this.tower) this.drawTower();
      else this.drawStage();
    }
    this.drawNames();
    this.overlay.end();
  }

  drawStage() {
    const o = this.overlay;
    const g = this.drag;
    const hidden = this.stage.edit.up < 0.5;
    const corners = (r, y, m = 0) => {
      const [c, s] = [Math.cos(r.yaw), Math.sin(r.yaw)];
      return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
        const [u, v] = [a * (r.halfW + m), b * (r.halfD + m)];
        return [r.center[0] + c * u + s * v, y, r.center[1] - s * u + c * v];
      });
    };
    this.ensemble.instruments.forEach((ins, k) => {
      const b = this.boxOf(k);
      if (!b) return;
      const mine = ins.key === this.selected;
      const bad = g?.moved && g.clash?.length && (g.key === ins.key || g.clash.includes(ins.key));
      if (!mine && ins.key !== this.hover && !bad && !g?.moved) return;
      // Au ras de l'estrade ; s'il est perché, son ombre portée au sol dit où il se tient.
      o.draw(0, `foot.${ins.key}`, 'path', { d: o.path(corners(b, Math.max(0.02, b.deck), 0.06), true), class: `foot${mine ? ' mine' : ''}${bad ? ' bad' : ''}` });
      if (b.deck > 0.5) o.draw(0, `base.${ins.key}`, 'path', { d: o.path(corners(b, 0.02, 0.06), true), class: 'foot base' });
    });
    // Salles des machines : là d'où partent et où reviennent les billes.
    this.stageEdits().halls.forEach((h, k) => {
      const rect = g?.kind === 'hall' && g.hall === k && g.rect ? g.rect : { ...this.ensemble.halls[k], center: h };
      const bad = g?.kind === 'hall' && g.hall === k && g.clash?.length;
      if (hidden || g?.moved) o.draw(0, `hall.${k}`, 'path', { d: o.path(corners(rect, 0.02), true), class: `hall${bad ? ' bad' : ''}` });
      const c = o.project([rect.center[0], 0.1, rect.center[1]]);
      if (!c) return;
      const at = `translate(${c[0].toFixed(1)} ${c[1].toFixed(1)})`;
      o.draw(3, `hallgrip.${k}`, 'circle', { r: 11, transform: at, class: 'grip hallgrip' }, { title: 'Salle des machines : d’où partent les billes. Glisse-la ailleurs.', data: { grip: 'hall', k } });
      o.draw(3, `hallicon.${k}`, 'path', { d: 'M-4 0h8M0-4v8M-4 0l2-2M-4 0l2 2M4 0l-2-2M4 0l-2 2M0-4l-2 2M0-4l2 2M0 4l-2-2M0 4l2-2', transform: at, class: 'glyph' });
    });
    this.drawRoutes(hidden);
    g?.guides?.forEach((l, i) => o.draw(2, `guide.${i}`, 'path', { d: o.path(l.map(([x, z]) => [x, 0.03, z])), class: 'guide' }));
    // Poignées de l'instrument choisi.
    const k = this.ensemble.instruments.findIndex((i) => i.key === this.selected);
    if (k < 0 || g?.kind === 'move') return;
    const b = this.boxOf(k);
    const ins = this.ensemble.instruments[k];
    if (ins.kind !== 'drums') {
      const r = b.halfD + 1.1;
      const [sx, sz] = [Math.sin(b.yaw), Math.cos(b.yaw)];
      const y = 0.05;
      const arc = Array.from({ length: 15 }, (_, i) => b.yaw + (i - 7) * 0.07).map((a) => [b.center[0] + r * Math.sin(a), y, b.center[1] + r * Math.cos(a)]);
      o.draw(2, 'turnarc', 'path', { d: o.path(arc), class: 'arc' });
      const c = o.project([b.center[0] + r * sx, y, b.center[1] + r * sz]);
      if (c) o.draw(3, 'turn', 'circle', { cx: c[0].toFixed(1), cy: c[1].toFixed(1), r: 9, class: 'grip turn' }, { title: 'Tourner (Alt : sans crans)', data: { grip: 'turn', key: ins.key } });
      if (g?.kind === 'turn' && c) o.draw(2, 'tag', 'text', { x: c[0] + 16, y: c[1] + 4, class: 'tag' }, { text: `${Math.round((b.yaw * 180) / Math.PI)}°` });
    }
    const top = o.project([b.center[0], b.y1 + 0.5, b.center[1]]);
    const base = o.project([b.center[0], b.y1, b.center[1]]);
    if (top && base) {
      o.draw(2, 'stem', 'path', { d: `M${base[0]} ${base[1]}L${top[0]} ${top[1]}`, class: 'arc' });
      o.draw(3, 'lift', 'path', { d: 'M0-13L9 0H3.5V0L9 0L0 13L-9 0Z', transform: `translate(${top[0].toFixed(1)} ${top[1].toFixed(1)})`, class: 'grip lift' }, { title: 'Élever ou abaisser', data: { grip: 'lift', key: ins.key } });
      if (g?.kind === 'lift') o.draw(2, 'tag', 'text', { x: top[0] + 18, y: top[1] + 4, class: 'tag' }, { text: `${this.stage.edit.at(ins.key).y.toFixed(1).replace('.', ',')} m` });
    }
  }

  drawRoutes(hidden) {
    const o = this.overlay;
    const g = this.drag;
    const dirty = this.dirty || hidden;
    for (const r of this.routes()) {
      const mine = r.key === this.selected;
      if (!mine && !hidden) continue;
      const via = g?.kind === 'via' && g.line === r.id ? g.points : this.viasOf(r.id);
      const at = this.stage.edit.at(r.key);
      const ins = this.find(r.key);
      const h = this.stage.edit.home(ins);
      const shifted = !this.tower && Math.hypot(at.x - h.x, at.z - h.z, (at.yaw - h.yaw) * 2) > 0.05;
      const fresh = JSON.stringify(via) !== JSON.stringify((this.tower ? this.built?.edits.lanes[r.key]?.via : this.built?.edits.vias[r.id]) ?? []);
      const y = (p) => (this.tower ? p : [p[0], Math.max(0.04, Math.min(p[1], 0.3)), p[2]]);
      let points = r.points.map(y);
      const hall = this.tower ? 0 : this.nearHall(r.points[0]);
      const swept = !this.tower && this.hallMoved(hall);
      if (this.tower) points = this.sketched(points, this.laneOf(r.key), via, fresh);
      else if (shifted || fresh || swept) {
        // En attendant le vrai tracé : de la salle des machines à l'instrument, par ses points de passage.
        const end = this.carried(r.points.at(-1), h, at);
        const start = [r.points[0][0] + (swept?.[0] ?? 0), 0.04, r.points[0][2] + (swept?.[1] ?? 0)];
        points = [start, ...via.map((v) => [v[0], 0.04, v[1]]), end];
      }
      const d = o.path(points);
      if (!d) continue;
      o.draw(1, `route.${r.id}`, 'path', { d, stroke: r.color, class: `route${mine ? ' mine' : ''}${dirty ? ' flow' : ''}${mine && !dirty && r.arrived === false ? ' lost' : ''}` });
      if (!mine) continue;
      const missedOf = !fresh && !this.dirty ? r.missed : [];
      const kind = this.tower ? 'Trajet des billes' : r.kind === 'feed' ? 'Billes qui arrivent' : 'Billes qui repartent';
      if (this.tower && typeof this.laneOf(r.key).crest !== 'number') continue;
      o.draw(1, `grab.${r.id}`, 'path', { d, class: 'grab' }, { title: `${kind} : tire ce trajet pour le faire passer ailleurs`, data: { grip: 'route', line: r.id } });
      via.forEach((v, k) => {
        const c = o.project(this.tower ? [v[0], v[1], this.laneOf(r.key).plane] : [v[0], 0.05, v[1]]);
        if (!c) return;
        const bad = missedOf.includes(k);
        o.draw(3, `via.${r.id}.${k}`, 'circle', { cx: c[0].toFixed(1), cy: c[1].toFixed(1), r: 7.5, class: `grip via${bad ? ' bad' : ''}`, stroke: bad ? null : r.color }, { title: bad ? 'Hors d’atteinte : les billes passent au plus près. Déplace ce point, ou double-clique pour l’enlever.' : 'Point de passage : glisse-le ; double-clic pour l’enlever', data: { grip: 'via', line: r.id, k } });
      });
    }
  }

  nearHall(p) {
    const d = this.ensemble.halls.map((h) => Math.hypot(h.center[0] - p[0], h.center[1] - p[2]));
    return d[1] < d[0] ? 1 : 0;
  }
  /** Déplacement d'une salle des machines depuis le dernier calcul, ou null. */
  hallMoved(k) {
    const g = this.drag;
    const now = g?.kind === 'hall' && g.hall === k && g.rect ? g.rect.center : this.stageEdits().halls[k];
    const was = this.ensemble.halls[k].center;
    const d = [now[0] - was[0], now[1] - was[1]];
    return Math.hypot(...d) > 0.05 ? d : null;
  }
  /** Un point lié à l'instrument (son pied de voie), emporté avec lui. */
  carried(p, h, at) {
    const a = at.yaw - h.yaw;
    const [x, z] = [p[0] - h.x, p[2] - h.z];
    return [at.x + Math.cos(a) * x + Math.sin(a) * z, 0.04, at.z - Math.sin(a) * x + Math.cos(a) * z];
  }

  drawTower() {
    const o = this.overlay;
    const g = this.drag;
    this.ensemble.instruments.forEach((ins, k) => {
      const mine = ins.key === this.selected;
      if (!mine && ins.key !== this.hover) return;
      const b = this.boxOf(k);
      if (!b) return;
      const z = b.center[1] + b.halfD;
      const q = [[-1, 0], [1, 0], [1, 1], [-1, 1]].map(([a, c]) => [b.center[0] + a * b.halfW, c ? b.y1 : b.y0, z]);
      o.draw(0, `foot.${ins.key}`, 'path', { d: o.path(q, true), class: `foot frame${mine ? ' mine' : ''}` });
    });
    if (g?.kind === 'bay' && g.target) {
      const [x0, y0, x1, y1] = g.target.box;
      const z = 0.6;
      o.draw(2, 'target', 'path', { d: o.path([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], true), class: 'target' });
      const c = o.project([(x0 + x1) / 2, y1, z]);
      if (c) o.draw(2, 'tag', 'text', { x: c[0], y: c[1] - 10, class: 'tag mid' }, { text: { swap: 'Échanger', above: 'Au-dessus', below: 'Au-dessous', column: 'Nouvelle colonne' }[g.target.how] });
    }
    if (g?.kind === 'bay') return;
    this.drawRoutes(false);
    const lane = this.selected && this.laneOf(this.selected);
    if (!lane || this.find(this.selected).kind === 'drums' || typeof lane.crest !== 'number') return;
    const [x, , z] = this.apexOf(lane);
    const high = lane.crest + this.highOf(lane);
    const c = o.project([x, high, z]);
    if (!c) return;
    o.draw(3, 'leap', 'path', { d: 'M0-13L9 0L0 13L-9 0Z', transform: `translate(${c[0].toFixed(1)} ${c[1].toFixed(1)})`, class: 'grip lift' }, { title: 'Hauteur du grand saut', data: { grip: 'leap', key: this.selected } });
    if (g?.kind === 'leap' && g.high !== undefined) o.draw(2, 'tag', 'text', { x: c[0] + 18, y: c[1] + 4, class: 'tag' }, { text: `Saut de ${g.high.toFixed(1).replace('.', ',')} m` });
  }

  drawNames() {
    for (const key of new Set([this.hover, this.drag?.key])) {
      if (!key || key === this.selected) continue;
      const k = this.ensemble.instruments.findIndex((i) => i.key === key);
      const b = k >= 0 && this.boxOf(k);
      const c = b && this.overlay.project([b.center[0], b.y1 + 0.25, b.center[1]]);
      if (c) this.overlay.draw(2, `name.${key}`, 'text', { x: c[0].toFixed(1), y: c[1].toFixed(1), class: 'tag mid' }, { text: this.nameOf(this.ensemble.instruments[k]) });
    }
  }

  nameOf(ins) {
    return INSTRUMENTS[ins.kind]?.label ?? ins.kind;
  }

  // ---- Fiche ----

  select(key) {
    if (this.selected === key && !this.adding) return;
    this.adding = null;
    this.selected = key;
    if (this.on) this.render();
    if (key && this.notes.open) this.notes.show(this.tracksOf(key)[0]);
  }

  tracksOf(key) {
    return this.find(key)?.tracks.filter((i) => !this.state.tracks[i]?.gone) ?? [];
  }

  showStatus() {
    const el = $('editStatus');
    const waiting = this.playNext;
    const busy = this.progress !== null || this.dirty;
    el.classList.toggle('busy', busy);
    el.style.setProperty('--done', `${Math.round((this.progress ?? 0) * 100)}%`);
    el.textContent = !busy ? 'À jour' : waiting ? 'Lecture dès que les trajets sont prêts…' : this.progress !== null ? 'Calcul des trajets…' : 'Trajets à recalculer';
    $('editUndo').disabled = !this.history?.past.length;
    $('editRedo').disabled = !this.history?.future.length;
    // Hors de l'éditeur, un calcul qui finit s'annonce quand même.
    if (!this.on && waiting) toast('povInfo', 'Fin du calcul des trajets…');
    else if (!this.on && this.announced) toast('povInfo', '');
    this.announced = !this.on && waiting;
  }

  render() {
    if (!this.on || !this.state) return;
    const body = $('editBody');
    const held = document.activeElement?.closest?.('#editBody') && document.activeElement.type === 'range';
    if (held) return this.showStatus(); // un curseur qu'on tient n'est pas remplacé sous la main
    const at = body.scrollTop;
    const ins = this.selected ? this.find(this.selected) : null;
    $('editTitle').textContent = this.adding ? 'Nouvel instrument' : ins ? this.nameOf(ins) : this.tower ? 'Machine unique' : 'Orchestre';
    $('editBack').hidden = !ins && !this.adding;
    body.innerHTML = this.adding ? this.sheetOfNew() : ins ? this.sheetOf(ins) : this.sheetOfAll();
    body.querySelectorAll('input[type=range]').forEach(fillRange);
    body.scrollTop = ins && !this.adding ? 0 : at;
    $('editTop').hidden = Boolean(this.tower);
    this.showStatus();
  }

  sheetOfAll() {
    const { tracks } = this.state;
    const rows = tracks
      .map((t, i) => {
        if (t.gone) return '';
        const ins = this.ensemble.instruments.find((q) => q.tracks.includes(i));
        const what = this.playerOf(i, ins);
        return `<li data-over="${i}"><button class="row" data-do="open" data-track="${i}"><span class="swatch" style="background:${noteColor(i)}"></span><span class="name">${esc(t.name)}</span><span class="muted">${esc(what)}</span></button>
          <button class="icon small" data-do="notes" data-track="${i}" title="Modifier les notes" aria-label="Modifier les notes">${icon('notes')}</button></li>`;
      })
      .join('');
    return `<ul class="edit-list">${rows}</ul>
      <div class="actions"><button class="btn ghost" data-do="add">${icon('plus')} Ajouter un instrument</button></div>
      <div class="actions two"><button class="btn ghost" data-do="export">Exporter le MIDI</button><button class="btn ghost" data-do="revert"${this.altered ? '' : ' disabled'}>Tout rétablir</button></div>`;
  }

  /** Qui joue cette piste, en un mot. */
  playerOf(i, ins = this.ensemble.instruments.find((q) => q.tracks.includes(i))) {
    const t = this.state.tracks[i];
    return !t.notes.length ? 'vide' : t.role === 'off' ? 'masquée' : t.role === 'sound' ? 'son seul' : ins ? this.nameOf(ins) : (KINDS[t.role] ?? 'à venir');
  }

  /** Nouvel instrument : lequel, quelles pistes il joue, et ce que deviennent ceux qui les jouaient. */
  sheetOfNew() {
    const a = this.adding;
    const { tracks } = this.state;
    const kit = tracks.some((t) => !t.gone && t.role === 'drums' && t.notes.length);
    const kinds = Object.entries(KINDS).filter(([k]) => k !== 'drums' || !kit); // (une seule batterie en scène)
    const picks = kinds.map(([k, l]) => `<button class="pick" data-do="pick" data-kind="${k}" aria-pressed="${k === a.kind}">${esc(l)}</button>`).join('');
    const rows = tracks
      .map((t, i) => {
        if (t.gone || !t.notes.length || (a.kind === 'drums' && !t.percussion)) return '';
        const on = a.list.includes(i);
        return `<li data-over="${i}"><button class="row" data-do="cast" data-track="${i}" role="checkbox" aria-checked="${on}"><span class="tick" style="--c:${noteColor(i)}"></span><span class="name">${esc(t.name)}</span><span class="muted">${esc(this.playerOf(i))}</span></button>
          <button class="icon small" data-do="hear" data-track="${i}" title="Écouter" aria-label="Écouter ${esc(t.name)}">${icon('ear')}</button></li>`;
      })
      .join('');
    let more = '';
    if (a.list.length) {
      const seen = a.list.some((i) => this.ensemble.instruments.some((q) => q.tracks.includes(i)));
      const alone = this.ensemble.instruments.filter((q) => q.tracks.length && q.tracks.every((i) => a.list.includes(i))).map((q) => this.nameOf(q));
      const choice = (set, value, table) => `<select data-set="${set}" aria-label="${set}">${options(table, value)}</select>`;
      if (seen) more += `<div class="field"><label>Il joue</label>${choice('both', a.both ? '1' : '0', { 1: 'En plus de l’actuel', 0: 'À la place de l’actuel' })}</div>`;
      if (a.kind !== 'drums') more += `<div class="field"><label>Son</label>${choice('own', a.own ? '1' : '0', { 1: SOUNDS[OWN[a.kind]], 0: 'Celui de la piste' })}</div>`;
      if (seen && !a.both && alone.length) more += `<p class="hint">Sans rien d’autre à jouer, ${alone.length > 1 ? 'ces instruments quitteront' : 'l’instrument actuel quittera'} la scène : ${esc(alone.join(', '))}.</p>`;
    }
    return `<h3>Instrument</h3><div class="picks">${picks}</div>
      <h3>Il joue la piste…</h3><ul class="edit-list">
        <li><button class="row" data-do="cast" data-track="-1" role="checkbox" aria-checked="${!a.list.length}"><span class="tick"></span><span class="name">Piste vide, à écrire</span></button></li>${rows}</ul>
      <div class="cast-foot">${more}<button class="btn" data-do="enter">${a.list.length ? 'Faire entrer' : 'Écrire sa piste'} : ${esc(KINDS[a.kind])}</button></div>`;
  }

  /** Fait entendre le début d'une piste. */
  hear(i) {
    this.hearing?.forEach(clearTimeout);
    const { notes } = this.state.tracks[i];
    const from = notes[0]?.time ?? 0;
    this.hearing = notes
      .filter((n) => n.time < from + 4)
      .slice(0, 40)
      .map((n) => setTimeout(() => this.host.sound(i, n.midi, n.velocity), (n.time - from) * 1000));
  }

  /** Fait entrer l'instrument décrit par la fiche. */
  enterNew() {
    const { kind, list, both, own } = this.adding;
    const { tracks } = this.state;
    const r = castInstrument(tracks, { role: kind, list, both, program: own || !list.length ? (OWN[kind] ?? null) : null, name: KINDS[kind] });
    this.hearing?.forEach(clearTimeout);
    this.adding = null;
    this.hover = null;
    if (!list.length) {
      this.editTracks(r.tracks);
      this.notes.show(r.index);
      return toast('povInfo', 'Double-clique dans la grille pour poser les premières notes : l’instrument entrera en scène.', 6000);
    }
    this.follow = r.index;
    this.editTracks(r.tracks, { delay: 100 });
    toast('povInfo', `${KINDS[kind]} : entrée en scène dans quelques secondes…`, 5000);
  }

  sheetOf(ins) {
    const { edits, tracks } = this.state;
    const list = this.tracksOf(ins.key);
    const field = (label, control, title = '') => `<div class="field"${title ? ` title="${esc(title)}"` : ''}><label>${label}</label>${control}</div>`;
    const range = (set, min, max, step, value, out) => `<input type="range" data-set="${set}" min="${min}" max="${max}" step="${step}" value="${value}" aria-label="${set}" /><output>${out}</output>`;
    const slider = (label, ...r) => `<div class="field slider"><label>${label}</label>${range(...r)}</div>`;
    const select = (set, table, value) => `<select data-set="${set}" aria-label="${set}">${options(table, value)}</select>`;
    let html = `${field('Instrument', select('role', KINDS, ins.kind))}`;
    if (ins.kind !== 'drums' && list.length) html += field('Son', select('program', SOUNDS, String(tracks[list[0]].program ?? 0)));
    if (this.tower) {
      const way = this.laneOf(ins.key);
      if (ins.kind !== 'drums' && typeof way?.crest !== 'number') html += '<p class="hint">Au cœur de la machine, les billes tombent tout droit. Glisse l’instrument dans une colonne pour choisir leur trajet.</p>';
      else if (ins.kind !== 'drums') {
        const lane = edits.lanes[ins.key] ?? {};
        const high = this.highOf(way);
        html += '<h3>Trajet des billes</h3>';
        html += lane.via ? field('Descente', '<span class="muted">par tes points</span>') : field('Descente', select('run', { '': 'Selon la machine', ...DESCENTS }, lane.run ?? ''));
        html += slider('Grand saut', 'high', 0.2, 4, 0.1, high, this.metres(high));
        html += this.viaHint([`${ins.key}/feed`]);
      }
      else html += '<p class="hint">La batterie garde sa place, au pied de la machine.</p>';
    } else {
      const seat = this.stageEdits().seats[ins.key] ?? [0, 0, 0, ins.riser];
      html += '<h3>Place</h3>';
      html += slider('Hauteur', 'riser', RISER_MIN, RISER_MAX, 0.1, seat[3], this.metres(seat[3]));
      if (ins.kind !== 'drums') html += slider('Orientation', 'yaw', -180, 180, 5, Math.round((seat[2] * 180) / Math.PI), `${Math.round((seat[2] * 180) / Math.PI)}°`);
      const lines = this.routes().filter((r) => r.key === ins.key);
      if (lines.length || seat[3] > HIGH) html += '<h3>Trajet des billes</h3>';
      if (seat[3] > HIGH && ins.kind !== 'drums') html += field('Lanceurs', select('launcher', { '': 'Selon la scène', ...LAUNCHERS }, edits.launchers[ins.key] ?? ''), 'Perché à plus de 1,20 m, l’instrument reçoit ses billes en vol');
      for (const r of lines) html += field(r.kind === 'feed' ? 'Obstacle, aller' : 'Obstacle, retour', select(`figure:${r.id}`, { '': 'Selon la scène', ...FIGURES }, edits.figures[r.id] ?? ''));
      if (lines.length) html += this.viaHint(lines.map((r) => r.id));
    }
    html += `<h3>${list.length > 1 ? 'Pistes' : 'Piste'}</h3><ul class="edit-list">`;
    for (const i of list) {
      const t = tracks[i];
      html += `<li class="open"><span class="swatch" style="background:${noteColor(i)}"></span><input class="name" data-set="name:${i}" value="${esc(t.name)}" aria-label="Nom de la piste" /><span class="muted">${t.notes.length}</span>
        <button class="icon small" data-do="notes" data-track="${i}" title="Modifier les notes" aria-label="Modifier les notes">${icon('notes')}</button></li>`;
      if (!t.percussion && t.notes.length > 1) {
        const m = this.split?.track === i ? this.split.at : middlePitch(t.notes);
        const [lo, hi] = [Math.min(...t.notes.map((n) => n.midi)), Math.max(...t.notes.map((n) => n.midi))];
        if (hi > lo) html += `<li class="split"><span>Aigus dès</span>${range(`split:${i}`, lo + 1, hi, 1, m, `${pitchName(m)} · ${t.notes.filter((n) => n.midi >= m).length}`)}<button class="link" data-do="split" data-track="${i}" title="Confie ces notes à un nouvel instrument">Séparer</button></li>`;
      }
      if (list.length > 1) html += `<li class="split"><button class="link" data-do="solo" data-track="${i}">Donner son propre instrument</button></li>`;
    }
    html += '</ul>';
    const free = tracks.map((t, i) => [t, i]).filter(([t, i]) => !t.gone && t.notes.length && !t.percussion && !list.includes(i));
    if (ins.kind !== 'drums' && !ins.mixed && !ins.voices && free.length) {
      html += `<div class="field"><select class="wide" data-set="join" aria-label="Lui donner une autre piste"><option value="">Lui donner une autre piste…</option>${free.map(([t, i]) => `<option value="${i}">${esc(t.name)} · ${esc(this.playerOf(i))}</option>`).join('')}</select></div>`;
    }
    html += `<div class="actions two"><button class="btn ghost" data-do="double" title="Un second instrument joue la même partie (Cmd+D)">Doubler</button><button class="btn ghost danger" data-do="remove">Retirer</button></div>`;
    return html;
  }

  viaHint(ids) {
    const n = ids.reduce((s, id) => s + this.viasOf(id).length, 0);
    const missed = this.dirty ? 0 : this.routes().filter((r) => ids.includes(r.id)).reduce((s, r) => s + r.missed.length, 0);
    const stuck = !this.dirty && this.routes().some((r) => ids.includes(r.id) && r.arrived === false);
    if (stuck) return `<p class="hint warn">Un trajet, en rouge, n’arrive pas jusqu’à l’instrument : trop de monde sur son chemin. Écarte un voisin${n ? ' ou <button class="link" data-do="straight" data-lines="' + esc(ids.join(' ')) + '">enlève les points de passage</button>' : ''}.</p>`;
    if (!n) return '<p class="hint">Tire sur le trait lumineux pour faire passer les billes ailleurs.</p>';
    return `<p class="hint${missed ? ' warn' : ''}">${missed ? `${missed} point${missed > 1 ? 's' : ''} hors d’atteinte, en rouge.` : `${n} point${n > 1 ? 's' : ''} de passage.`} <button class="link" data-do="straight" data-lines="${esc(ids.join(' '))}">Tout enlever</button></p>`;
  }

  metres = (v) => `${Number(v).toFixed(1).replace('.', ',')} m`;

  /** Réglage changé dans la fiche ; `live` : le curseur est encore tenu. */
  set(input, live) {
    if (input.dataset.set === 'both' || input.dataset.set === 'own') {
      this.adding[input.dataset.set] = input.value === '1';
      return this.render();
    }
    const key = this.selected;
    const [what, arg] = [input.dataset.set.split(':')[0], input.dataset.set.split(':').slice(1).join(':')];
    const v = input.value;
    const out = input.type === 'range' ? input.parentElement.querySelector('output') : null;
    if (input.type === 'range') fillRange(input);
    const { edits, tracks } = this.state;
    const table = (name, id) => {
      const { [id]: _, ...others } = edits[name];
      this.editEdits({ stage: this.stageEdits(), [name]: v ? { ...others, [id]: v } : others });
    };
    if (what === 'riser' || what === 'yaw') {
      const s = this.stageEdits();
      const seat = [...s.seats[key]];
      seat[what === 'riser' ? 3 : 2] = what === 'riser' ? Number(v) : (Number(v) * Math.PI) / 180;
      out.textContent = what === 'riser' ? this.metres(v) : `${v}°`;
      this.editEdits({ stage: { ...s, seats: { ...s.seats, [key]: seat } } }, { tag: `${what}.${key}` });
      if (!live) this.fixClash(key);
    } else if (what === 'high') {
      out.textContent = this.metres(v);
      this.setLane(key, { high: Number(v) });
    } else if (what === 'run') this.setLane(key, { run: v });
    else if (what === 'launcher') table('launchers', key);
    else if (what === 'figure') table('figures', arg);
    else if (what === 'split') {
      const i = Number(arg);
      this.split = { track: i, at: Number(v) };
      out.textContent = `${pitchName(Number(v))} · ${tracks[i].notes.filter((n) => n.midi >= Number(v)).length}`;
    } else if (what === 'name') this.editTracks(changeTrack(tracks, Number(arg), { name: v.trim() || tracks[Number(arg)].name }));
    else if (what === 'join') {
      if (v === '') return;
      const list = this.tracksOf(key);
      this.follow = list[0];
      this.editTracks(giveInstrument(tracks, [...list, Number(v)], this.find(key).kind), { delay: 300 });
    } else if (what === 'role') {
      const list = this.tracksOf(key);
      this.follow = list[0];
      this.editTracks(giveInstrument(tracks, list, v), { delay: 300 });
    } else if (what === 'program') {
      let next = tracks;
      for (const i of this.tracksOf(key)) next = changeTrack(next, i, { program: Number(v) });
      this.editTracks(next, { delay: 300 });
    }
    if (!live && input.type === 'range') input.blur();
  }

  /** Tourné sur place contre un voisin : il s'en écarte. */
  fixClash(key) {
    const rects = this.footprints();
    const rect = rects.find((r) => r.key === key);
    const others = rects.filter((r) => r.key !== key);
    if (!rect || !clashes(rect, others, 0.05).length) return;
    const free = freeSpot(rect, others, { gap: 0.2 });
    if (!free) return;
    const s = this.stageEdits();
    const seat = [...s.seats[key]];
    [seat[0], seat[1]] = free.center;
    this.editEdits({ stage: { ...s, seats: { ...s.seats, [key]: seat } } }, { tag: `yaw.${key}` });
  }

  act(what, { track, lines, kind }) {
    const i = Number(track);
    const { tracks, edits } = this.state;
    if (what === 'back') return this.select(null);
    if (what === 'open') {
      const ins = this.ensemble.instruments.find((q) => q.tracks.includes(i));
      if (ins) return this.select(ins.key);
      return this.notes.show(i);
    }
    if (what === 'notes') return this.notes.show(i);
    if (what === 'add') {
      this.notes.close();
      this.adding = { kind: 'marimba', list: [], both: true, own: true };
      this.render();
      return void ($('editBody').scrollTop = 0);
    }
    if (what === 'pick') {
      this.adding.kind = kind;
      if (kind === 'drums') this.adding.list = this.adding.list.filter((q) => tracks[q].percussion);
      return this.render();
    }
    if (what === 'cast') {
      const { list } = this.adding;
      this.adding.list = i < 0 ? [] : list.includes(i) ? list.filter((q) => q !== i) : [...list, i].sort((a, b) => a - b);
      return this.render();
    }
    if (what === 'hear') return this.hear(i);
    if (what === 'enter') return this.enterNew();
    if (what === 'split') {
      const at = this.split?.track === i ? this.split.at : middlePitch(tracks[i].notes);
      const from = tracks[i].role;
      const r = extractNotes(tracks, i, (n) => n.midi >= at, { name: `${tracks[i].name} (aigus)` });
      this.split = null;
      if (r) this.follow = r.index;
      if (r) this.editTracks(giveInstrument(r.tracks, [r.index], from), { delay: 300 });
      return;
    }
    if (what === 'solo') {
      this.follow = i;
      return this.editTracks(giveInstrument(tracks, [i], tracks[i].role), { delay: 300 });
    }
    if (what === 'double') return this.double();
    if (what === 'remove') return this.remove();
    if (what === 'straight') {
      const ids = lines.split(' ');
      if (this.tower) return this.setLane(ids[0].split('/')[0], { via: undefined });
      return this.editEdits({ vias: Object.fromEntries(Object.entries(edits.vias).filter(([k]) => !ids.includes(k))) });
    }
    if (what === 'export') return this.host.exportMidi();
    if (what === 'revert') {
      this.select(null);
      this.commit({ tracks: this.song.original, edits: emptyEdits() }, { delay: 300 });
      toast('povInfo', 'Morceau d’origine rétabli. Cmd+Z pour revenir à ta version.', 5000);
    }
  }

  double() {
    if (!this.selected) return;
    const list = this.tracksOf(this.selected);
    const r = duplicateTracks(this.state.tracks, list);
    this.follow = r.added[0];
    this.editTracks(r.tracks, { delay: 300 });
  }

  remove() {
    const key = this.selected;
    const list = key ? this.tracksOf(key) : [];
    if (!list.length) return;
    if (this.ensemble.instruments.length <= (this.tower ? 2 : 1)) return toast('povInfo', 'Il faut bien quelqu’un pour jouer : c’est le dernier.', 4000);
    this.stage.edit.move(key, { y: -9 }); // il redescend sous le plancher
    this.selected = null;
    this.commit({ tracks: pinTracks(removeTracks(this.state.tracks, list), this.ensemble.instruments), edits: forget(this.held(), key) }, { delay: 300 });
    this.stage.edit.move(key, { y: -9 });
  }

  /** Après une construction : l'instrument né de la dernière retouche est choisi. */
  chase() {
    if (this.follow === undefined || this.follow === null) return;
    const ins = this.ensemble.instruments.find((q) => q.tracks.includes(this.follow));
    this.follow = null;
    if (ins) this.selected = ins.key;
  }

  /** Raccourcis ; @returns vrai si la touche est prise. */
  key(e) {
    if (!this.on) return false;
    const field = e.target.closest?.('input:not([type=range]), select, textarea');
    const meta = e.metaKey || e.ctrlKey;
    if (field) return false;
    if (meta && e.key.toLowerCase() === 'z') return e.preventDefault(), e.shiftKey ? this.redo() : this.undo(), true;
    if (meta && e.key.toLowerCase() === 'y') return e.preventDefault(), this.redo(), true;
    if (this.notes.open && this.notes.key(e)) return e.preventDefault(), true;
    if (meta && e.key.toLowerCase() === 'd' && this.selected) return e.preventDefault(), this.double(), true;
    if (meta || e.altKey) return false;
    if (e.key === 'Escape') {
      if (this.drag) this.cancelDrag();
      else if (this.notes.open) this.notes.close();
      else if (this.selected || this.adding) this.select(null);
      else this.leave();
      return true;
    }
    if (!this.selected) return false;
    if (e.key === 'Delete' || e.key === 'Backspace') return e.preventDefault(), this.remove(), true;
    if (this.tower) return false;
    const step = e.shiftKey ? 1 : 0.25;
    const nudge = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    const lift = { PageUp: 0.1, PageDown: -0.1 }[e.key];
    const turn = e.key.toLowerCase() === 'r' && this.find(this.selected).kind !== 'drums' ? (e.shiftKey ? -1 : 1) * (Math.PI / 12) : 0;
    if (!nudge && !lift && !turn) return false;
    e.preventDefault();
    const s = this.stageEdits();
    const [x, z, yaw, y, ...size] = s.seats[this.selected];
    const seat = [x + (nudge?.[0] ?? 0), z + (nudge?.[1] ?? 0), yaw + turn, clamp(y + (lift ?? 0), RISER_MIN, RISER_MAX), ...size];
    const rects = this.footprints();
    const rect = { ...rects.find((r) => r.key === this.selected), center: [seat[0], seat[1]], yaw: seat[2] };
    if (nudge && clashes(rect, rects).length > clashes({ ...rect, center: [x, z] }, rects).length) return true;
    if (Math.hypot(seat[0], seat[1]) + rect.halfW > REACH) return true;
    this.editEdits({ stage: { ...s, seats: { ...s.seats, [this.selected]: seat } } }, { tag: `key.${this.selected}` });
    if (turn) this.fixClash(this.selected);
    return true;
  }
}
