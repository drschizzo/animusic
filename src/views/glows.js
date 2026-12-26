// Lueurs des instruments : des formes dégradées (couleur par sommet), instanciées, en lumière
// additive. Un disque d'une seule teinte se lit comme une pastille ; une lumière réelle est
// forte au cœur et s'éteint vers le bord.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fx } from '../render/materials.js';

const shade = (geo, value) => {
  const p = geo.attributes.position;
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const v = value(p.getX(i), p.getY(i), p.getZ(i)); // un éclat, ou une couleur [r, v, b]
    for (let k = 0; k < 3; k++) c[3 * i + k] = v[k] ?? v;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  geo.deleteAttribute('uv');
  geo.deleteAttribute('normal');
  return geo;
};

/** Disque de rayon 1 (plan xy) : `value(r)` donne l'éclat, du centre au bord ; `z(r)`, son relief. */
export function glowDisc(value, z = () => 0, rings = 8, segments = 40) {
  const geo = new THREE.RingGeometry(1e-4, 1, segments, rings);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, z(Math.hypot(p.getX(i), p.getY(i))));
  return shade(geo, (x, y) => value(Math.min(1, Math.hypot(x, y))));
}

/** Colonne de hauteur 1, rayon 1, sans bord : dix gaines emboîtées, les plus larges à peine visibles ; elle pâlit vers le haut. */
export function glowColumn(fade = 1.2) {
  const radii = Array.from({ length: 10 }, (_, k) => (k + 1) / 10);
  const weight = (r) => r * Math.exp(-3.4 * r * r);
  const total = radii.reduce((sum, r) => sum + weight(r), 0);
  return mergeGeometries(radii.map((r) => shade(new THREE.CylinderGeometry(r, r, 1, 20, 14, true).translate(0, 0.5, 0), (x, y) => ((0.43 * weight(r)) / total) * Math.min(1, y / 0.08) * Math.max(0, 1 - y) ** fade)));
}

/** Flamme de hauteur 1 et de rayon 1 : un cœur clair et ses voiles, pied étranglé, pointe effilée. */
export function flameGeometry() {
  const veil = (r, h, y0, gain) => {
    const pts = Array.from({ length: 19 }, (_, i) => {
      const u = i / 18;
      return new THREE.Vector2(Math.max(1e-4, r * 2.05 * u ** 0.6 * (1 - u) ** 1.2), y0 + h * u);
    });
    // Le pied d'une flamme est sombre et bleuté, son ventre clair.
    // (Le gaz y brûle bien mélangé, en bleu ; plus haut la suie rougeoie, claire au ventre, plus sourde à la pointe.)
    return shade(new THREE.LatheGeometry(pts, 20), (x, y) => {
      const u = Math.max(0, (y - y0) / h); // (au pied, l'arrondi le rendait négatif : sa puissance n'existe pas)
      const v = gain * Math.min(1, 0.06 + (u / 0.42) ** 1.6) * (1 - 0.6 * Math.max(0, u));
      const base = Math.max(0, 1 - y / 0.2) ** 1.5;
      return [v * (1 - 0.75 * base), v * (1 - 0.45 * base) + 0.02 * base * gain, v + 0.3 * base * gain];
    });
  };
  // (Dix voiles emboîtés : à quatre, chacun dessinait son contour, et la flamme avait l'air découpée.)
  const veils = Array.from({ length: 10 }, (_, i) => i / 9);
  return mergeGeometries(veils.map((k) => veil(1 - 0.72 * k, 1 - 0.54 * k, 0.09 * k, 0.05 + 0.5 * k ** 2.6)));
}

/** Maillage instancié d'une forme lumineuse : une couleur (× intensité) et une pose par instance. */
export function glowInstances(parent, geometry, count) {
  const mesh = fx(new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }), count));
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  parent.add(mesh);
  return mesh;
}
