// Ce qui pousse sur le plancher de la batterie : coussins de mousse au temple, balanes sur l'épave. De vraies pièces, avec
// leur épaisseur et leur ombre. Elles ne prennent que là où rien ne pose, ne roule ni ne passe : le plancher est relevé
// d'abord (`Survey`), tout ce qui en approche de près occupe sa place.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { theme } from '../core/theme.js';
import { GROWTH } from '../render/skins.js';
import { dice, noise } from '../stage/places/kit.js';

const CELL = 0.02; // (m) maille du relevé
const HEAD = 0.06; // (m) hauteur sous laquelle une pièce gêne

/** Relevé d'un plancher : à quelle distance de chaque point passe la pièce la plus proche. */
class Survey {
  constructor(deck, roots) {
    this.deck = deck;
    this.nx = Math.ceil((deck.x1 - deck.x0) / CELL);
    this.nz = Math.ceil((deck.z1 - deck.z0) / CELL);
    this.busy = new Uint8Array(this.nx * this.nz);
    const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const p = new THREE.Vector3();
    for (const root of roots) {
      root.updateWorldMatrix(true, true);
      root.traverse((o) => {
        const at = o.geometry?.attributes.position;
        if (!o.isMesh || o.isInstancedMesh || !at) return;
        const { index } = o.geometry;
        const n = index ? index.count : at.count;
        for (let i = 0; i + 2 < n; i += 3) {
          for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(at, index ? index.getX(i + k) : i + k).applyMatrix4(o.matrixWorld);
          if (Math.min(v[0].y, v[1].y, v[2].y) > deck.y + HEAD || Math.max(v[0].y, v[1].y, v[2].y) < deck.y + 0.002) continue;
          for (let k = 0; k < 3; k++) {
            const [a, b] = [v[k], v[(k + 1) % 3]];
            const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / CELL));
            for (let s = 0; s <= steps; s++) {
              p.lerpVectors(a, b, s / steps);
              if (p.y < deck.y + HEAD) this.mark(p.x, p.z);
            }
          }
        }
      });
    }
  }

  mark(x, z) {
    const [i, k] = [Math.floor((x - this.deck.x0) / CELL), Math.floor((z - this.deck.z0) / CELL)];
    if (i >= 0 && k >= 0 && i < this.nx && k < this.nz) this.busy[k * this.nx + i] = 1;
  }

  /** Rien à moins de r, plancher compris jusqu'à son bord. */
  free(x, z, r) {
    const { deck } = this;
    if (x - r < deck.x0 || x + r > deck.x1 || z - r < deck.z0 || z + r > deck.z1) return false;
    if (deck.wells.some(([wx, wz, w = 0.08]) => Math.hypot(x - wx, z - wz) < w + 0.05 + r)) return false;
    const reach = Math.ceil(r / CELL) + 1;
    const [ci, ck] = [Math.floor((x - deck.x0) / CELL), Math.floor((z - deck.z0) / CELL)];
    for (let k = Math.max(0, ck - reach); k <= Math.min(this.nz - 1, ck + reach); k++)
      for (let i = Math.max(0, ci - reach); i <= Math.min(this.nx - 1, ci + reach); i++)
        if (this.busy[k * this.nx + i] && Math.hypot((i - ci) * CELL, (k - ck) * CELL) < r + 1.5 * CELL) return false;
    return true;
  }
}

/** Coussin de mousse : un dôme bosselé, plus raide au bord qu'au sommet, posé (rien dessous). */
function cushion(d, r) {
  const g = new THREE.SphereGeometry(r, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2);
  const p = g.attributes.position;
  const [ax, ay] = [d.range(0, 9), d.range(0, 9)];
  const tall = d.range(0.3, 0.55);
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const lump = 0.8 + 0.3 * noise((x / r) * 1.7 + ax, (y / r) * 1.7, (z / r) * 1.7 + ay);
    p.setXYZ(i, x * Math.min(1, lump), (y / r) ** 0.75 * r * tall * lump, z * Math.min(1, lump));
  }
  g.computeVertexNormals();
  return g;
}

/** Balane : une muraille conique à côtes, le cratère, l'opercule sombre au fond. Teintes par sommet. */
function barnacle(d, r) {
  const n = 12;
  const h = r * d.range(0.7, 1.15);
  const g = new THREE.LatheGeometry([[r, 0], [r * 0.82, h * 0.45], [r * 0.52, h], [r * 0.42, h * 0.97], [r * 0.3, h * 0.55], [0.0001, h * 0.5]].map((q) => new THREE.Vector2(...q)), n);
  const p = g.attributes.position;
  const color = new Float32Array(3 * p.count);
  const pale = d.range(0.7, 1.1);
  for (let i = 0; i < p.count; i++) {
    const ring = i % 6;
    const plate = Math.floor(i / 6) % 2;
    const k = ring < 3 && plate ? 0.86 : 1;
    p.setX(i, p.getX(i) * k);
    p.setZ(i, p.getZ(i) * k);
    const tone = pale * [0.5, 0.85, 1.12, 0.7, 0.2, 0.12][ring] * (plate ? 0.8 : 1);
    color.set([tone, tone * 0.95, tone * 0.86], 3 * i);
  }
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.computeVertexNormals();
  return g;
}

/** Le point du joint le plus proche, à `off` près. */
function toSeam(seams, x, z, off) {
  let [best, out] = [0.12, [x, z]];
  for (const s of seams) {
    const [qx, qz] = [Math.min(s.x1, Math.max(s.x0, x)), Math.min(s.z1, Math.max(s.z0, z))];
    const far = Math.hypot(qx - x, qz - z);
    if (far < best) [best, out] = [far, s.x0 === s.x1 ? [qx + off, qz] : [qx, qz + off]];
  }
  return out;
}

const KINDS = {
  temple: { colonies: 60, spread: 0.2, count: [40, 110], size: [0.007, 0.03], over: 0.22, seams: 0.72, make: cushion },
  abysses: { colonies: 46, spread: 0.12, count: [22, 60], size: [0.007, 0.021], over: 0.78, make: barnacle },
};

/** Maillage posé dans `parent`, ou rien si le monde est trop sec. */
export function overgrow(parent, deck, roots) {
  const kind = KINDS[theme().world];
  if (!kind) return;
  const d = dice(61);
  const survey = new Survey(deck, roots);
  const parts = [];
  const sown = [];
  for (let c = 0; c < kind.colonies; c++) {
    // Une colonie prend de préférence contre un bord : l'eau y reste, on y marche moins.
    const edge = d.next();
    const [w, l] = [deck.x1 - deck.x0, deck.z1 - deck.z0];
    const cx = edge < 0.25 ? deck.x0 + 0.05 + 0.3 * d.next() : edge < 0.5 ? deck.x1 - 0.05 - 0.3 * d.next() : deck.x0 + w * d.next();
    const cz = edge >= 0.5 && edge < 0.8 ? deck.z1 - 0.05 - 0.3 * d.next() : deck.z0 + l * d.next();
    const wide = kind.spread * d.range(0.5, 1.5);
    const n = Math.round(d.range(...kind.count));
    for (let i = 0; i < n; i++) {
      const [a, far] = [d.range(0, 6.283), d.next() ** 0.8];
      let [x, z] = [cx + Math.cos(a) * far * wide * 1.4, cz + Math.sin(a) * far * wide];
      // La mousse prend dans les joints : l'eau y reste. Elle les suit, et n'en déborde que là où elle est vieille.
      if (kind.seams && d.next() < kind.seams) [x, z] = toSeam(deck.seams ?? [], x, z, 0.012 * (d.next() - 0.5));
      const r = d.range(...kind.size) * (1.25 - 0.8 * far);
      if (!survey.free(x, z, r + 0.012)) continue;
      // Les coussins se serrent et se fondent l'un dans l'autre ; les coquilles se touchent à peine.
      if (sown.some((o) => Math.hypot(o.x - x, o.z - z) < (o.r + r) * kind.over)) continue;
      sown.push({ x, z, r });
      parts.push(kind.make(d, r).rotateY(d.range(0, 6.283)).translate(x, deck.y - 0.001, z));
    }
  }
  if (!parts.length) return;
  const mesh = new THREE.Mesh(mergeGeometries(parts), GROWTH[theme().world]());
  mesh.name = 'pousses';
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
}
