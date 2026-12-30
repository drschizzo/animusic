// Séries de pièces identiques, réunies d'un instrument à l'autre.
//
// Chaque instrument dessine d'un coup ses bagues, ses crochets, ses lueurs ; mais dix instruments à vent, c'étaient dix fois
// chaque série, et autant d'ordres de dessin. Les séries de même forme et de même apparence n'en font ici plus qu'une. Comme
// dans batchStage (freeze.js), chacune reste dans la scène, posée par sa vue comme avant, sur une couche qu'aucune caméra ne
// dessine : `sync` recopie ses places (et ses couleurs) à chaque image.

import * as THREE from 'three';

/**
 * Fait taire les branches de la scène dont plus rien ne se dessine en propre : leurs pièces sont toutes passées dans les
 * réunions du plateau. three les parcourait encore à chaque passe, quatre mille objets cinq fois par image (voir
 * `skipAsleep`, threeInternals.js). Leurs matrices, elles, se calculent toujours.
 */
export function sleep(root, ghost) {
  const quiet = (o) => {
    let still = !(o.isLight || o.isClippingGroup || o.isSprite || o.isLine || o.isPoints || o.isLOD) && (!o.isMesh || o.layers.isEnabled(ghost));
    for (const c of o.children) if (!quiet(c)) still = false;
    if (still) {
      o.userData.asleep = true;
      o.addEventListener('childadded', stir);
    }
    return still;
  };
  for (const o of root.children) quiet(o);
}

/** Réveille une branche où quelque chose est de nouveau à dessiner. */
const wake = (o) => {
  for (let p = o; p; p = p.parent) delete p.userData.asleep;
};
const stir = ({ target }) => wake(target);

/** Empreinte d'une forme : deux géométries bâties pareil ont la même. */
function shapeOf(g, known) {
  let key = known.get(g);
  if (key) return key;
  let h = 2166136261;
  const mix = (array) => {
    const bits = array instanceof Float32Array ? new Uint32Array(array.buffer, array.byteOffset, array.length) : array;
    for (let i = 0; i < bits.length; i++) h = Math.imul(h ^ bits[i], 16777619);
  };
  const names = Object.keys(g.attributes).sort();
  for (const name of names) if (!g.attributes[name].isInstancedBufferAttribute) mix(g.attributes[name].array);
  if (g.index) mix(g.index.array);
  known.set(g, (key = `${names.join()}|${g.attributes.position.count}|${g.index?.count ?? 0}|${h >>> 0}`));
  return key;
}

/** Rayon d'une bille ou de sa traînée : elles ne diffèrent d'une série à l'autre que par lui, et une même sphère les fait toutes. */
const radiusOf = (o) => {
  const { type, parameters: p } = o.geometry;
  return o.userData.packed && type === 'SphereGeometry' && p.phiLength === Math.PI * 2 && p.thetaLength === Math.PI ? p.radius : 0;
};
const sphereOf = ({ geometry: { attributes, parameters: p } }) => `sphère ${p.widthSegments} ${p.heightSegments} ${Object.keys(attributes).sort()}`;

/** Apparence d'une matière sans recette, si elle tient tout entière dans ses réglages ; sinon null. */
function plainLook(m) {
  if (!m.isMeshBasicMaterial || m.isNodeMaterial || m.map || m.alphaMap || m.envMap) return null;
  return ['simple', m.color.getHex(), m.opacity, m.transparent, m.blending, m.side, m.depthWrite, m.depthTest, m.toneMapped, m.vertexColors, m.fog].join('|');
}

function accepts(o) {
  const m = o.material;
  const g = o.geometry;
  if (!o.isInstancedMesh || Array.isArray(m) || o.userData.batched || o.userData.apart || o.userData.spread || o.customDepthMaterial || Object.hasOwn(o, 'onBeforeRender')) return false;
  if (m.positionNode || m.setupPosition !== Object.getPrototypeOf(m).setupPosition || m.userData.freezable === false || g.drawRange.count !== Infinity) return false;
  if (Object.entries(g.attributes).some(([k, a]) => (a.isInstancedBufferAttribute ? !(o.userData.packed && k === 'instanceVelocity') : a.usage !== THREE.StaticDrawUsage) || a.isInterleavedBufferAttribute)) return false;
  // Mélange qui dépend de l'ordre de dessin : chaque série garde son rang. (Une lueur s'ajoute : l'ordre n'y fait rien.)
  return !m.transparent || m.blending === THREE.AdditiveBlending;
}

const dressed = (m) => [m.color?.getHex(), m.opacity, m.roughness, m.metalness, m.emissive?.getHex(), m.emissiveIntensity, m.visible].join('|');

/**
 * @param content groupe du plateau, parent commun
 * @param entries [{ root, probe(t), times }], comme pour batchStage
 * @param look(m) apparence d'une matière (freeze.js)
 * @param ghost couche qu'aucune caméra ne regarde
 * @returns { meshes, sync } ou null
 */
export function poolSeries(content, entries, look, ghost) {
  const known = new Map();
  const found = [];
  for (const { root, probe, times = [] } of entries) {
    const list = [];
    root.traverse((o) => o.isInstancedMesh && !o.layers.isEnabled(ghost) && accepts(o) && list.push({ o, m: o.material, was: dressed(o.material), form: o.geometry }));
    // Une matière dont la vue change les réglages reste à part.
    if (probe && list.length) {
      for (const t of times) {
        probe(t);
        for (const c of list) if (dressed(c.m) !== c.was || c.o.material !== c.m || c.o.geometry !== c.form) c.moody = true;
      }
      probe(-1e6);
    }
    found.push(...list.filter((c) => !c.moody));
  }
  const groups = new Map();
  for (const { o } of found) {
    const kind = o.material.userData.recipe ? look(o.material) : plainLook(o.material);
    if (!kind) continue;
    const key = [kind, radiusOf(o) ? sphereOf(o) : shapeOf(o.geometry, known), o.castShadow, o.receiveShadow, o.userData.packed ? 'billes' : o.layers.mask, o.renderOrder, Boolean(o.instanceColor), o.userData.fx].join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(o);
  }
  const pools = [];
  const meshes = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const first = list[0];
    const total = list.reduce((n, o) => n + o.instanceMatrix.count, 0);
    const mesh = new THREE.InstancedMesh(first.geometry.clone(), first.material, total);
    mesh.instanceMatrix.array.fill(0);
    if (first.instanceColor) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(total * 3), 3);
    mesh.frustumCulled = false;
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    mesh.renderOrder = first.renderOrder;
    const packed = Boolean(first.userData.packed);
    mesh.layers.mask = packed ? 1 : first.layers.mask;
    if (mesh.geometry.attributes.instanceVelocity) mesh.geometry.setAttribute('instanceVelocity', new THREE.InstancedBufferAttribute(new Float32Array(total * 3), 3));
    if (first.userData.pool) mesh.userData.pool = true;
    mesh.name = 'séries réunies';
    mesh.userData.batched = true;
    mesh.userData.fx = first.userData.fx;
    let base = 0;
    const parts = list.map((o) => {
      const m = o.material;
      const part = { o, m, size: radiusOf(o) / radiusOf(first) || 1, color: m.color.getHex(), opacity: m.opacity, mask: packed ? 1 : o.layers.mask, base, room: o.instanceMatrix.count, shown: false, count: 0, version: -1, tint: -1, at: new THREE.Matrix4().makeScale(0, 0, 0) };
      base += part.room;
      o.layers.set(ghost);
      o.userData.pooled = packed;
      return part;
    });
    content.add(mesh);
    meshes.push(mesh);
    pools.push({ mesh, parts, packed });
  }
  if (!pools.length) return null;

  const inverse = new THREE.Matrix4();
  const rel = new THREE.Matrix4();
  const visible = (o) => {
    for (let p = o; p && p !== content; p = p.parent) if (!p.visible) return false;
    return true;
  };
  /** Places de `n` exemplaires, du repère de leur série à celui du plateau ; `size` : leur taille, rapportée à la forme de la réunion. */
  const place = (to, base, from, n, e, size = 1) => {
    for (let i = 0; i < n; i++) {
      const a = i * 16;
      const b = (base + i) * 16;
      for (let c = 0; c < 16; c += 4) {
        const k = c < 12 ? size : 1;
        const [x, y, z, w] = [from[a + c] * k, from[a + c + 1] * k, from[a + c + 2] * k, from[a + c + 3]];
        to[b + c] = e[0] * x + e[4] * y + e[8] * z + e[12] * w;
        to[b + c + 1] = e[1] * x + e[5] * y + e[9] * z + e[13] * w;
        to[b + c + 2] = e[2] * x + e[6] * y + e[10] * z + e[14] * w;
        to[b + c + 3] = w;
      }
    }
  };
  /** Billes et traînées : celles qui vivent, à la suite (leur vitesse les accompagne, leur rang ne compte pas). */
  const pack = ({ mesh, parts }) => {
    const speed = mesh.geometry.attributes.instanceVelocity;
    let n = 0;
    for (const { o, size } of parts) {
      if (!o.count || !visible(o)) continue;
      place(mesh.instanceMatrix.array, n, o.instanceMatrix.array, o.count, rel.multiplyMatrices(inverse, o.matrixWorld).elements, size);
      mesh.instanceColor.array.set(o.instanceColor.array.subarray(0, o.count * 3), n * 3);
      speed?.array.set(o.geometry.attributes.instanceVelocity.array.subarray(0, o.count * 3), n * 3);
      n += o.count;
    }
    mesh.count = n;
    mesh.layers.mask = n ? 1 : 0;
    if (!n) return;
    for (const [a, size] of [[mesh.instanceMatrix, 16], [mesh.instanceColor, 3], [speed, 3]]) {
      if (!a) continue;
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * size); // (la réserve est bien plus grande que ce qui vit)
      a.needsUpdate = true;
    }
  };
  /** Autres séries : chaque exemplaire garde son rang (three en tire sa vitesse) ; seul ce qui a bougé est recopié. */
  const settle = ({ mesh, parts }) => {
    let moved = false;
    for (const p of parts) {
      const { o, m } = p;
      if (p.mask !== null && (m.color.getHex() !== p.color || m.opacity !== p.opacity || o.material !== m)) {
        // Sa vue vient de changer sa matière, ce qu'aucun essai n'avait montré : elle reprend sa place.
        o.layers.mask = p.mask;
        p.mask = null;
        wake(o);
      }
      const shown = p.mask !== null && visible(o);
      const tint = o.instanceColor?.version ?? 0;
      if (shown && mesh.instanceColor && tint !== p.tint) {
        mesh.instanceColor.array.set(o.instanceColor.array, p.base * 3);
        mesh.instanceColor.needsUpdate = true;
        p.tint = tint;
      }
      if (!shown && !p.shown) continue;
      rel.multiplyMatrices(inverse, o.matrixWorld);
      if (shown && p.shown && p.count === o.count && p.version === o.instanceMatrix.version && p.at.equals(rel)) continue;
      moved = true;
      const n = shown ? o.count : 0;
      place(mesh.instanceMatrix.array, p.base, o.instanceMatrix.array, n, rel.elements);
      mesh.instanceMatrix.array.fill(0, (p.base + n) * 16, (p.base + p.room) * 16);
      p.shown = shown;
      p.count = n;
      p.version = o.instanceMatrix.version;
      p.at.copy(rel);
    }
    if (moved) mesh.instanceMatrix.needsUpdate = true;
  };
  /** Recopie les places du moment (matrices du monde à jour). */
  const sync = () => {
    inverse.copy(content.matrixWorld).invert();
    for (const pool of pools) (pool.packed ? pack : settle)(pool);
  };
  sync();
  return { meshes, sync, series: pools.reduce((n, p) => n + p.parts.length, 0) };
}
