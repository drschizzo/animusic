// Vue libre à la première personne : on marche (on vole) dans la scène comme dans un jeu.
// Les touches sont lues par leur place sur le clavier (KeyboardEvent.code), pas par leur
// lettre : les mêmes doigts servent en AZERTY (ZQSD), en QWERTY (WASD) ou ailleurs.
// La souris tourne la tête : en glissant, ou sans bouton quand elle est capturée.
// Au doigt, OrbitControls garde la main (tourner autour, pincer).

import * as THREE from 'three';

/** Place de la touche (nommée d'après le QWERTY) → [droite, haut, avant]. */
export const MOVES = {
  KeyW: [0, 0, 1],
  KeyS: [0, 0, -1],
  KeyA: [-1, 0, 0],
  KeyD: [1, 0, 0],
  // R et C : même lettre et même place dans les deux dispositions, et libres (E ouvre l'éditeur, F le plein écran).
  KeyR: [0, 1, 0],
  KeyC: [0, -1, 0],
};
const SPEED = 4; // (m/s)
const RUN = 3; // avec Maj
const EASE = 0.09; // (s) mise en route et arrêt
const TURN = 0.0024; // (rad par pixel) à la focale de référence
const PITCH_MAX = Math.PI / 2 - 0.02;
const FLOOR = 0.25; // (m) hauteur minimale de l'œil
const WHEEL = 0.004; // (m par pixel de molette)

/** Direction demandée par les touches tenues, de longueur 1 au plus : une diagonale ne va pas plus vite. */
export function heading(held) {
  const d = [0, 0, 0];
  for (const code of held) MOVES[code]?.forEach((v, k) => (d[k] += v));
  const n = Math.hypot(...d);
  return n > 1 ? d.map((v) => v / n) : d;
}

/** Nom des quatre touches de marche sur le clavier de l'utilisateur, si le navigateur le connaît. */
export async function moveKeys() {
  try {
    const map = await navigator.keyboard.getLayoutMap();
    const names = ['KeyW', 'KeyA', 'KeyS', 'KeyD'].map((c) => map.get(c)?.toUpperCase());
    if (names.every(Boolean)) return names.join('');
  } catch {
    // (Safari et Firefox ne le disent pas.)
  }
  return 'ZQSD ou WASD';
}

const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _want = new THREE.Vector3();
const _dir = new THREE.Vector3();

export class Fly {
  /** @param wanted() la vue libre est-elle choisie (hors éditeur) ? */
  constructor(stage, wanted) {
    this.stage = stage;
    this.wanted = wanted;
    this.view = stage.controls.domElement;
    this.held = new Set();
    this.run = false;
    this.velocity = new THREE.Vector3();
    this.push = 0; // (m) élan de la molette, encore à parcourir
    this.touch = false;
    this.drag = null;
    const { view } = this;
    // En capture : avant OrbitControls, qui n'agit que si on le lui laisse.
    view.addEventListener('pointerdown', (e) => this.press(e), { capture: true });
    view.addEventListener('pointermove', (e) => this.look(e));
    for (const type of ['pointerup', 'pointercancel']) view.addEventListener(type, () => (this.drag = null));
    view.addEventListener('wheel', (e) => this.wheel(e), { capture: true, passive: false });
    window.addEventListener('keyup', (e) => {
      this.held.delete(e.code);
      this.run = e.shiftKey;
      // macOS ne signale pas les touches relâchées pendant que Cmd est tenue.
      if (e.key === 'Meta') this.release();
    });
    window.addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => this.release());
  }

  get locked() {
    return document.pointerLockElement === this.view;
  }

  /** Capture la souris (sur un geste de l'utilisateur) ; Échap la rend. Refusée, on regarde en glissant. */
  lock() {
    if (matchMedia('(pointer: fine)').matches) {
      try {
        this.view.requestPointerLock?.()?.catch?.(() => {});
      } catch {
        // (idem)
      }
    }
  }

  release() {
    this.held.clear();
    this.run = false;
  }

  /** Accorde la scène au mode choisi ; @returns vrai si la caméra est à la première personne. */
  sync() {
    const wanted = this.wanted();
    if (!wanted) {
      this.touch = false;
      this.drag = null;
      this.push = 0;
      this.release();
      this.velocity.set(0, 0, 0);
      if (this.locked) document.exitPointerLock();
    }
    const on = wanted && !this.touch;
    if (on !== this.stage.flying) {
      this.stage.flying = on;
      this.stage.controls.enabled = !on;
    }
    return on;
  }

  press(e) {
    this.touch = e.pointerType === 'touch';
    if (!this.sync()) return;
    this.drag = { x: e.clientX, y: e.clientY };
    if (!this.locked) this.view.setPointerCapture(e.pointerId);
  }

  look(e) {
    if (e.pointerType === 'touch' || !this.sync()) return;
    let dx, dy;
    if (this.locked) [dx, dy] = [e.movementX, e.movementY];
    else if (e.buttons) {
      // (Glisser commencé dans un autre mode : il vient de prendre la caméra.)
      this.drag ??= { x: e.clientX, y: e.clientY };
      [dx, dy] = [e.clientX - this.drag.x, e.clientY - this.drag.y];
      this.drag = { x: e.clientX, y: e.clientY };
    } else return;
    const { camera } = this.stage;
    const turn = TURN * (camera.fov / 40); // au téléobjectif, la tête tourne moins vite
    _euler.setFromQuaternion(camera.quaternion);
    _euler.set(THREE.MathUtils.clamp(_euler.x - dy * turn, -PITCH_MAX, PITCH_MAX), _euler.y - dx * turn, 0);
    camera.quaternion.setFromEuler(_euler);
  }

  wheel(e) {
    this.touch = false;
    if (!this.sync()) return;
    e.preventDefault();
    this.push -= e.deltaY * (e.deltaMode === 1 ? 16 : 1) * WHEEL;
  }

  /** @returns vrai si la touche est prise. */
  key(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return this.release(), false;
    this.run = e.shiftKey;
    if (!(e.code in MOVES) || !this.wanted()) return false;
    if (e.target.closest?.('input:not([type=range], [type=checkbox]), select, textarea')) return false;
    this.touch = false;
    this.sync();
    this.held.add(e.code);
    e.preventDefault();
    return true;
  }

  /** Avance d'une image (`dt` en secondes), avant le rendu. */
  update(dt) {
    if (!this.sync()) return;
    const { camera, controls } = this.stage;
    const [right, up, ahead] = heading(this.held);
    // On va où l'on regarde, hauteur comprise ; monter et descendre restent verticaux.
    _want.set(right, 0, -ahead).applyQuaternion(camera.quaternion);
    _want.y += up;
    _want.multiplyScalar(SPEED * (this.run ? RUN : 1));
    this.velocity.lerp(_want, 1 - Math.exp(-dt / EASE));
    camera.position.addScaledVector(this.velocity, dt);
    const step = this.push * (1 - Math.exp(-dt / EASE));
    this.push -= step;
    camera.getWorldDirection(_dir);
    camera.position.addScaledVector(_dir, step);
    camera.position.y = Math.max(FLOOR, camera.position.y);
    // Point visé : à la hauteur du milieu de la scène. L'éclairage y lit le recul de la caméra,
    // et l'orbite (au doigt, dans l'éditeur) tourne autour.
    const tower = this.stage.ensemble?.tower;
    const reach = _want.set(0, tower ? tower.crest * 0.47 : 1.5, tower ? 0 : -(this.stage.ensemble?.stageRadius ?? 14) * 0.42).sub(camera.position).dot(_dir);
    controls.target.copy(camera.position).addScaledVector(_dir, Math.max(2, reach));
    // On regarde où l'on veut : presque tout est net.
    this.stage.focus = { distance: Math.max(2, reach), aperture: 0.08 };
  }
}
