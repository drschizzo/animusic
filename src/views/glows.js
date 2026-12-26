// Lueurs des instruments : des formes dégradées (couleur par sommet), instanciées, en lumière
// additive. Un disque d'une seule teinte se lit comme une pastille ; une lumière réelle est
// forte au cœur et s'éteint vers le bord.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fx } from '../render/materials.js';

const shade = (geo, value) => {
  const p = geo.attributes.position;
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) c.fill(value(p.getX(i), p.getY(i), p.getZ(i)), i * 3, i * 3 + 3);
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

/** Colonne de hauteur 1, rayon 1 : trois gaines emboîtées (le cœur est plus vif), qui pâlissent vers le haut. */
export function glowColumn(fade = 1.2) {
  return mergeGeometries([1, 0.72, 0.42].map((r, k) => shade(new THREE.CylinderGeometry(r, r, 1, 20, 10, true).translate(0, 0.5, 0), (x, y) => [0.1, 0.13, 0.2][k] * Math.max(0, 1 - y) ** fade)));
}

/** Flamme de hauteur 1 et de rayon 1 : un cœur clair et trois voiles, pied étranglé, pointe effilée. */
export function flameGeometry() {
  const veil = (r, h, y0, gain) => {
    const pts = Array.from({ length: 19 }, (_, i) => {
      const u = i / 18;
      return new THREE.Vector2(Math.max(1e-4, r * 1.9 * u ** 0.55 * (1 - u) ** 0.95), y0 + h * u);
    });
    // Le pied d'une flamme est sombre et bleuté, son ventre clair.
    return shade(new THREE.LatheGeometry(pts, 20), (x, y) => gain * Math.min(1, 0.25 + (y - y0) / (0.35 * h)) * (1 - 0.55 * Math.max(0, (y - y0) / h)));
  };
  return mergeGeometries([veil(1, 1, 0, 0.2), veil(0.78, 0.86, 0.01, 0.28), veil(0.55, 0.68, 0.02, 0.5), veil(0.3, 0.46, 0.03, 1)]);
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
