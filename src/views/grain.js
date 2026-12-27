// Fil du bois : coordonnées de texture posées pièce par pièce. Une pièce de bois est débitée dans
// sa longueur : le fil suit son plus grand axe, chaque face en montre une autre coupe, et deux
// pièces ne viennent jamais du même endroit de la planche. En mètres, donc la même matière
// sur un montant de quatorze mètres et sur un chevalet.

import * as THREE from 'three';

const LENGTH = 2.4; // la planche de bakery.js (m), dans le fil…
const WIDTH = 0.6; // … et en travers
let serial = 0;
const draw = (k) => {
  const x = Math.sin(k * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

/** Coordonnées du fil sur une géométrie d'une seule pièce ; `shared` : garde ses sommets (maillage instancié). */
export function grained(geometry, shared = false) {
  const g = !shared && geometry.index ? geometry.toNonIndexed() : geometry;
  const p = g.attributes.position;
  g.computeBoundingBox();
  const size = g.boundingBox.getSize(new THREE.Vector3()).toArray();
  const along = size.indexOf(Math.max(...size));
  const [a, b] = [0, 1, 2].filter((k) => k !== along);
  // Les petites pièces sont prises dans un bois plus serré : on y voit encore plusieurs cernes.
  const k = Math.min(1, Math.max(0.22, 2.4 * Math.max(size[a], size[b])));
  const id = ++serial;
  // (Au-delà de 25 cm, c'est un panneau de lames collées : voir nodes.timber.)
  // (Sauf une pièce taillée dans la masse : la table d'un violoncelle.)
  const panel = !geometry.userData.carved && Math.max(size[a], size[b]) > 0.25;
  // (Le ton de la pièce voyage avec le fil : 64 planches plus loin par cran, la texture est la même ; voir nodes.timber.)
  const tone = geometry.userData.wood ?? Math.floor(draw(id + 0.25) * 8);
  const [u0, v0] = [draw(id) + 64 * tone + 16, draw(id + 0.5) + (panel ? 64 : 0)];
  const uv = new Float32Array(p.count * 2);
  const n = g.attributes.normal;
  const at = (i, c) => p.array[i * 3 + c];
  const face = [0, 0, 0];
  const low = g.boundingBox.min.getComponent(along);
  const step = g.index ? 1 : 3;
  for (let i = 0; i < p.count; i += step) {
    for (let c = 0; c < 3; c++) {
      face[c] = 0;
      for (let q = 0; q < step; q++) face[c] += n.array[(i + q) * 3 + c];
      face[c] = Math.abs(face[c]);
    }
    const end = face[along] > face[a] && face[along] > face[b];
    const wide = face[a] >= face[b] ? b : a; // l'axe en travers que montre cette face
    for (let q = i; q < i + step; q++) {
      uv[q * 2] = u0 + (end ? at(q, b) * 0.12 : at(q, along) - low) / (LENGTH * Math.max(k, 0.6));
      uv[q * 2 + 1] = v0 + (wide === a ? 0 : 0.37) + at(q, end ? a : wide) / (WIDTH * k);
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.userData.grained = true;
  return g;
}

/** Tout le bois d'un sous-arbre qui n'a pas encore son fil. */
export function grainAll(root) {
  const done = new Map();
  root.traverse((o) => {
    const g = o.geometry;
    if (!o.isMesh || !o.material?.userData?.timber || g.userData.grained) return;
    if (!done.has(g)) done.set(g, grained(g, o.isInstancedMesh));
    o.geometry = done.get(g);
  });
}
