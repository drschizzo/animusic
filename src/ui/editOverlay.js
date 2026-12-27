// Calque du mode éditeur : emprises, poignées et trajets, dessinés en SVG par-dessus l'image. Net à toute
// distance, sans rien coûter au moteur de rendu, et chaque poignée reçoit elle-même la souris.

import * as THREE from 'three';

const NS = 'http://www.w3.org/2000/svg';
const _v = new THREE.Vector3();

export class EditOverlay {
  constructor(parent, camera) {
    this.camera = camera;
    this.svg = document.createElementNS(NS, 'svg');
    this.svg.id = 'editOverlay';
    this.svg.setAttribute('aria-hidden', 'true');
    this.layers = ['floor', 'routes', 'marks', 'handles'].map((name) => {
      const g = document.createElementNS(NS, 'g');
      g.setAttribute('class', name);
      return this.svg.appendChild(g);
    });
    parent.append(this.svg);
    this.nodes = new Map(); // clé → élément, d'une image à l'autre
    this.live = new Set();
  }

  begin() {
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.camera.updateMatrixWorld();
    this.live.clear();
  }

  /** Point de la scène → pixels ; null derrière la caméra. */
  project(p) {
    _v.set(p[0], p[1], p[2]).applyMatrix4(this.camera.matrixWorldInverse);
    if (_v.z > -0.2) return null;
    _v.applyMatrix4(this.camera.projectionMatrix);
    return [((_v.x + 1) / 2) * this.w, ((1 - _v.y) / 2) * this.h];
  }

  path(points, closed = false) {
    let d = '';
    let pen = false;
    for (const p of points) {
      const q = this.project(p);
      if (!q) {
        pen = false;
        continue;
      }
      d += `${pen ? 'L' : 'M'}${q[0].toFixed(1)} ${q[1].toFixed(1)}`;
      pen = true;
    }
    return d && closed ? `${d}Z` : d;
  }

  /** Élément `key`, créé au besoin ; `attrs` posés s'ils ont changé ; `text` : son contenu, `title` : sa bulle. */
  draw(layer, key, tag, attrs, { text = null, title = null, data = null } = {}) {
    let el = this.nodes.get(key);
    if (!el || el.tagName !== tag) {
      el?.remove();
      el = document.createElementNS(NS, tag);
      el.was = {};
      this.nodes.set(key, el);
      this.layers[layer].append(el);
    }
    this.live.add(key);
    for (const [k, v] of Object.entries(attrs)) {
      if (el.was[k] === v) continue;
      el.was[k] = v;
      if (v === null) el.removeAttribute(k);
      else el.setAttribute(k, v);
    }
    if (text !== null && el.was.text !== text) el.textContent = el.was.text = text;
    if (title !== null && el.was.title !== title) {
      el.was.title = title;
      (el.querySelector('title') ?? el.appendChild(document.createElementNS(NS, 'title'))).textContent = title;
    }
    if (data) Object.assign(el.dataset, data);
    return el;
  }

  /** Efface ce qui n'a pas été redessiné à cette image. */
  end() {
    for (const [key, el] of this.nodes)
      if (!this.live.has(key)) {
        el.remove();
        this.nodes.delete(key);
      }
  }

  clear() {
    this.live.clear();
    this.end();
  }
}
