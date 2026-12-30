// Fusion des pièces fixes : un instrument compte des centaines de petites pièces
// (tiges, pieds, bagues, boulons) qui ne bougent jamais. Dessinées une à une, elles
// coûtent un appel de rendu chacune, à chaque passe (ombres, reflet du sol, sonde,
// image, tampon de profondeur). On les fusionne en un maillage par matériau.
//
// Une pièce est fixe si la vue ne garde aucune référence vers elle ni vers l'un de ses
// parents (hors racine de la vue) : tout ce qu'une vue anime, elle le garde dans ses
// propriétés. Par sécurité, on vérifie aussi qu'elle n'a pas bougé pendant quelques
// poses d'essai. Un matériau que la vue garde (et peut donc animer) ne fusionne qu'avec
// lui-même : les pièces qui le partagent s'allument ensemble, fusionnées ou non. Les
// autres fusionnent par apparence (voir look).

import * as THREE from 'three';
import { mergeGeometries, inOrder } from '../views/merge.js';
import { slotGlow } from '../render/materials.js';
import { backend, clusters, VisibleRanges } from '../render/visibleRanges.js';
import { nodes } from '../render/gpu.js';
import { movedNow } from '../render/worldPoses.js';
import { still } from '../views/weld.js';

/**
 * Apparence d'un matériau : sa recette (materials.js) et les réglages qu'une vue a pu
 * changer après coup. Deux matériaux de même apparence se dessinent à l'identique ; sans
 * recette, le matériau ne se confond qu'avec lui-même.
 */
export function look(m, glow = true) {
  const recipe = m.userData.recipe;
  if (!recipe) return m.uuid;
  const hex = (c) => (c ? c.getHex() : '-');
  const base = [recipe, m.type, hex(m.color), m.roughness, m.metalness, m.opacity, m.transparent, m.side, m.shadowSide, m.map?.uuid, m.roughnessMap?.uuid, m.visible, !!m.facetted, !!m.strand];
  return (glow ? [...base, hex(m.emissive), m.emissiveIntensity] : base).join('|');
}

/**
 * Apparence d'un matériau d'après tout ce qu'il contient (réglages, images, graphes), sans sa recette : une ambiance donne la
 * même matière à des bois de recettes différentes, qui restaient alors autant de maillages. La lueur, elle, a sa case.
 */
function substance(m) {
  const said = [m.type];
  for (const [box, own] of [['', m], ['userData.', m.userData]])
    for (const key of Object.keys(own).sort()) {
      if (/^(uuid|id|name|version|recipe|userData|_listeners|glowBase|syncGlow|emissive|emissiveIntensity)$/.test(key)) continue;
      const v = own[key];
      if (v === null || v === undefined) continue;
      const id = v.isColor ? v.getHexString() : v.isTexture ? v.uuid : v.isNode ? `n${v.id}` : Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype ? JSON.stringify(v) : v.toArray ? v.toArray().join() : typeof v === 'object' || typeof v === 'function' ? idOf(v) : v;
      said.push(`${box}${key}=${id}`);
    }
  return said.join('|');
}
const ids = new WeakMap();
let nextId = 0;
const idOf = (o) => ids.get(o) ?? (ids.set(o, `o${++nextId}`), ids.get(o));

const TEXTURES = ['map', 'alphaMap', 'roughnessMap', 'metalnessMap', 'normalMap', 'bumpMap', 'emissiveMap', 'aoMap', 'lightMap', 'displacementMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap', 'transmissionMap', 'thicknessMap', 'specularColorMap', 'specularIntensityMap', 'sheenColorMap', 'sheenRoughnessMap', 'iridescenceMap', 'iridescenceThicknessMap', 'anisotropyMap'];
const unwrapped = new WeakMap(); // nœud → vrai s'il lit les coordonnées de texture

/** Parcours d'un graphe de nœuds, chaque nœud une fois (il est partagé : ses chemins sont innombrables). */
function graphReadsUV(root) {
  const seen = new Set([root]);
  for (const node of seen) {
    if (/^uv\d?$/.test(node._attributeName ?? '') || (node.isTextureNode && !node.uvNode)) return true;
    for (const child of node.getChildren()) seen.add(child);
  }
  return false;
}

/** Vrai si la matière lit les coordonnées de texture : une image, ou un nœud qui demande `uv`. */
function readsUV(m) {
  if (TEXTURES.some((k) => m[k])) return true;
  if (!m.isNodeMaterial) return m.isShaderMaterial === true;
  for (const key of Object.keys(m)) {
    const node = m[key];
    if (!node?.isNode) continue;
    if (!unwrapped.has(node)) {
      unwrapped.set(node, graphReadsUV(node));
    }
    if (unwrapped.get(node)) return true;
  }
  return false;
}

/**
 * Retire les coordonnées de texture que personne ne lit. La liste des attributs d'une géométrie
 * entre dans la clé de son programme : la même matière, avec et sans `uv`, en faisait deux.
 * @returns nombre de géométries allégées
 */
export function dropUnusedUV(root) {
  const uses = new Map();
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes.uv) return;
    if (!uses.get(o.geometry)) uses.set(o.geometry, [].concat(o.material).some(readsUV));
  });
  let n = 0;
  for (const [g, used] of uses)
    if (!used) {
      g.deleteAttribute('uv');
      n++;
    }
  return n;
}

/** Attributs qui comptent pour fusionner une pièce : sans ses coordonnées de texture si rien ne les lit. */
const attributesOf = (o) =>
  Object.keys(o.geometry.attributes)
    .filter((name) => name !== 'uv' || readsUV(o.material))
    .sort();

/** Copie d'une géométrie réduite aux attributs de son groupe (voir attributesOf). */
function trimmed(o) {
  const g = o.geometry.clone();
  if (g.attributes.uv && !readsUV(o.material)) g.deleteAttribute('uv');
  return g;
}

/**
 * Toute pièce opaque éclairée reçoit les ombres. Celles qui l'avaient oublié ne fusionnaient pas
 * avec leurs semblables, demandaient un programme à elles, et restaient claires dans l'ombre des autres.
 */
function shade(root) {
  root.traverse((o) => {
    if (o.isMesh && !o.isInstancedMesh && !o.userData.fx && o.material.isMeshStandardMaterial && !o.material.transparent) o.receiveShadow = true;
  });
}

/** Ce qu'une vue peut changer d'un matériau, lueur (émissif) mise à part. */
const state = (o) => [o.material.color?.getHex(), o.material.roughness, o.material.metalness, o.material.opacity, o.material.visible, o.visible].join('|');

/** Tube de verre droit d'une colonne (un par note) : convexe, sans épaisseur, dessiné après le reste. */
const isPane = (o) => o.renderOrder > 0 && o.geometry.type === 'CylinderGeometry' && o.material.userData.recipe === 'glass()' && o.material.side === THREE.DoubleSide && !o.material.forceSinglePass;

/**
 * Tubes de verre fusionnés, dessinés dans l'ordre où three les dessinait un à un : du plus loin
 * au plus près, et pour chacun la paroi du fond puis celle de devant. Séparés, ils demandaient
 * deux appels de rendu par note (trois cents sur 555 dans Grieg) pour douze mille triangles.
 */
function sortPanes(mesh, list) {
  const inverse = new THREE.Matrix4();
  const { index, attributes } = mesh.geometry;
  const source = index.array.slice();
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const plane = new THREE.Plane();
  let at = 0;
  const panes = list.map(({ o, m }) => {
    const from = at;
    at += o.geometry.index.count;
    const planes = [];
    for (let i = from; i < at; i += 3) {
      [a, b, c].forEach((v, k) => v.fromBufferAttribute(attributes.position, source[i + k]));
      plane.setFromCoplanarPoints(a, b, c);
      planes.push(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    }
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    return { from, planes, center: o.geometry.boundingSphere.center.clone().applyMatrix4(m), depth: 0 };
  });
  const order = [...panes];
  const eye = new THREE.Vector3();
  const view = new THREE.Matrix4();
  mesh.material.forceSinglePass = true;
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    view.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
    eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inverse.copy(mesh.matrixWorld).invert());
    for (const p of panes) p.depth = a.copy(p.center).applyMatrix4(view).z;
    order.sort((p, q) => p.depth - q.depth);
    let n = 0;
    let changed = false;
    for (const { from, planes } of order)
      for (const front of [false, true])
        for (let k = 0; k < planes.length; k += 4) {
          if (planes[k] * eye.x + planes[k + 1] * eye.y + planes[k + 2] * eye.z + planes[k + 3] > 0 !== front) continue;
          for (let i = from + (k / 4) * 3, end = i + 3; i < end; i++, n++) {
            if (index.array[n] === source[i]) continue;
            index.array[n] = source[i];
            changed = true;
          }
        }
    if (changed) index.needsUpdate = true;
  };
}

/** Objets Three (maillages, groupes, matériaux) référencés par les propriétés d'une vue. */
function referenced(view) {
  const found = new Set();
  const seen = new Set();
  const walk = (v, depth) => {
    if (!v || typeof v !== 'object' || seen.has(v) || depth > 6) return;
    seen.add(v);
    if (v.isObject3D || v.isMaterial) {
      found.add(v);
      return;
    }
    if (v.isColor || v.isVector3 || v.isMatrix4 || v.isQuaternion || ArrayBuffer.isView(v)) return;
    const values = Array.isArray(v) ? v : v instanceof Map ? [...v.values()] : Object.values(v);
    for (const x of values) walk(x, depth + 1);
  };
  for (const [key, value] of Object.entries(view)) {
    // Modèle et couleurs : données, pas d'objets de scène.
    if (key === 'model' || key === 'ch' || key === 'kit' || key === 'trackColors') continue;
    walk(value, 0);
  }
  return found;
}

/**
 * Fusionne les pièces fixes d'un instrument (sous `lift`), en coordonnées de `lift`.
 * @param view la vue (ses propriétés désignent les pièces animées)
 * @param root racine de la vue (fixe après construction)
 * @param probe(t) pose la vue à l'instant t (vérification d'immobilité)
 * @param times instants d'essai
 * @returns nombre de maillages fusionnés
 */
export function freezeStatic(lift, view, root, probe, times = []) {
  const refs = referenced(view);
  refs.delete(root);
  shade(lift);
  lift.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(lift.matrixWorld).invert();
  const local = (o) => new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);

  // Candidats : maillages ordinaires, ni effet ni objet transparent trié, ni shader maison.
  const candidates = [];
  lift.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.userData.fx || !o.visible) return;
    const m = o.material;
    if (Array.isArray(m) || m.userData.freezable === false || (m.positionNode && !m.userData.freezable)) return;
    if ((o.name && !o.userData.mergeable) || (o.renderOrder !== 0 && !isPane(o)) || o.morphTargetInfluences) return; // pièce nommée : gardée telle quelle
    for (let p = o; p && p !== lift; p = p.parent) if (refs.has(p) || !p.visible) return;
    candidates.push({ o, m: local(o) });
  });
  // Immobiles pendant les poses d'essai. Un matériau que garde la vue et dont seule la
  // lueur change (une corde qui s'allume) peut fusionner avec ses semblables : chaque
  // pièce garde sa lueur (voir slotGlow).
  const moved = new Set();
  const glowOnly = new Map(candidates.filter((c) => refs.has(c.o.material) && c.o.material.userData.recipe).map((c) => [c, state(c.o)]));
  for (const t of times) {
    probe(t);
    lift.updateMatrixWorld(true);
    for (const c of candidates) if (!moved.has(c) && !local(c.o).equals(c.m)) moved.add(c);
    for (const [c, before] of glowOnly) if (state(c.o) !== before) glowOnly.delete(c);
  }
  probe(-1e6);
  lift.updateMatrixWorld(true);

  // Regroupement par apparence, ombres et jeu d'attributs.
  const groups = new Map();
  for (const c of candidates) {
    if (moved.has(c)) continue;
    const attrs = attributesOf(c.o).join(',');
    const m = c.o.material;
    const kind = glowOnly.has(c) && (!m.emissiveNode || m.userData.glows) ? `lueur|${look(m, false)}` : refs.has(m) ? m.uuid : look(m);
    const key = `${kind}|${c.o.castShadow}|${c.o.receiveShadow}|${c.o.layers.mask}|${c.o.renderOrder}|${attrs}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  let merged = 0;
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    // Pièces à lueur propre : chaque matériau d'origine a sa case, que le maillage fusionné
    // lit par un attribut de sommet.
    const glows = key.startsWith('lueur|') ? [...new Set(list.map(({ o }) => o.material))] : null;
    const first = list[0].o;
    const material = glows ? slotGlow(first.material, glows) : first.material;
    if (first.material.facetted) material.facetted = true;
    // Première case du maillage dans la texture de lueurs (commune à tous).
    const base = material.glowBase ?? 0;
    const geos = list.map(({ o, m }) => {
      const g = trimmed(o);
      if (!g.index) g.setIndex(inOrder(g.attributes.position.count));
      for (const name of Object.keys(g.morphAttributes)) delete g.morphAttributes[name];
      g.applyMatrix4(m);
      if (glows) g.setAttribute('glowSlot', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(base + glows.indexOf(o.material)), 1));
      return g;
    });
    const geometry = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!geometry) {
      if (glows) material.dispose();
      continue;
    }
    const panes = isPane(first);
    const mesh = new THREE.Mesh(panes ? geometry : still(geometry), material);
    if (panes) sortPanes(mesh, list);
    mesh.renderOrder = first.renderOrder;
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    mesh.layers.mask = first.layers.mask;
    mesh.name = 'pièces fixes';
    // Lueurs recopiées de leurs matériaux d'origine après chaque pose de la vue (scene.js).
    if (glows) (lift.afterPose ??= []).push(mesh.material.syncGlow);
    lift.add(mesh);
    for (const { o } of list) o.removeFromParent();
    merged += list.length;
  }
  return merged;
}

/** Couche qu'aucune caméra ne regarde : les pièces reprises par batchStage y passent. */
export const GHOST_LAYER = 31;

/**
 * Fusion à l'échelle du plateau, après freezeStatic : pièces fixes déjà fusionnées de chaque
 * instrument, objets posés sur les estrades et pièces qu'une vue anime (marteaux, tuyaux,
 * bagues…). Chaque pièce reste dans la scène, posée par sa vue comme avant, mais passe sur
 * une couche qu'aucune caméra ne dessine ; un maillage par apparence la dessine à sa place,
 * pour tous les instruments à la fois, chaque pièce lisant sa matrice dans une texture
 * commune (nodes.slotPose). Les élévateurs montent chacun à leur heure : la matrice de
 * chaque pièce est donc relative au plateau (`content`), recopiée à chaque image (`sync`).
 * Moteur à nœuds seulement (sans lui, rien ne change).
 * @param content groupe du plateau, parent commun
 * @param entries [{ root, view, probe(t), times }] : sous-arbres à reprendre (view, probe et
 *   times, instants d'essai des poses, facultatifs)
 * @returns { pieces, meshes, sync } ou null
 */
export function batchStage(content, entries) {
  if (!nodes) return null;
  const pieces = [];
  for (const { root, view, probe, times = [] } of entries) {
    shade(root);
    const refs = view ? referenced(view) : new Set();
    const list = [];
    const visit = (o) => {
      if (o.userData.batched) return;
      if (o.isMesh && accepts(o)) list.push(o);
      for (const c of o.children) visit(c);
    };
    visit(root);
    // Une matière que la vue garde peut changer à tout moment : seule la lueur est suivie
    // (case de lueur) ; une matière sans émissif qu'elle garde reste à part. Les poses
    // d'essai écartent aussi ce que la vue change par d'autres chemins (couleur, opacité).
    // (De même une pièce dont la vue refait la forme : ses sommets ne sont recopiés qu'une fois.)
    const shape = (o) => Object.values(o.geometry.attributes).map((a) => a.version ?? a.data?.version).join() + '|' + o.geometry.index?.version + '|' + o.geometry.drawRange.start + '|' + o.geometry.drawRange.count + '|' + o.geometry.uuid;
    const seen = (o) => look(o.material, false) + '|' + shape(o);
    const before = new Map(list.map((o) => [o, seen(o)]));
    const unstable = new Set();
    if (probe) {
      for (const t of times) {
        probe(t);
        for (const o of list) if (seen(o) !== before.get(o)) unstable.add(o);
      }
      probe(-1e6);
    }
    for (const o of list) {
      const m = o.material;
      if (unstable.has(o) || (!glowsBySlot(m) && !m.syncGlow && refs.has(m))) continue;
      pieces.push(o);
    }
  }

  const groups = new Map();
  const twins = new Map(); // contenu → première apparence rencontrée qui l'avait
  const same = (m) => {
    const own = look(m, false);
    if (!m.userData.recipe) return own;
    const key = substance(m);
    if (!twins.has(key)) twins.set(key, own);
    return twins.get(key);
  };
  for (const o of pieces) {
    const m = o.material;
    // Fusionnés à lueurs (slotGlow) : leurs cases sont déjà dans la texture commune.
    const tinted = m.userData.tinted && !m.syncGlow; // (peinture : jamais de lueur)
    const kind = tinted ? 'teinte' : m.syncGlow ? `cases|${same(m)}` : glowsBySlot(m) ? `lueur|${same(m)}` : look(m);
    const attrs = attributesOf(o).join(',');
    const key = `${kind}|${tinted || backend.muted || o.castShadow}|${o.receiveShadow}|${o.layers.mask}|${o.renderOrder}|${attrs}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(o);
  }

  content.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(content.matrixWorld).invert();
  const rel = new THREE.Matrix4();
  const box = new THREE.Box3();
  const part = new THREE.Box3();
  const batches = [];
  const meshes = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    const slots = nodes.poseSlots(list.length);
    if (!slots) break;
    const casts = (o) => key.startsWith('teinte|') || o.castShadow;
    list.sort((a, b) => casts(b) - casts(a)); // (d'abord ce qui porte ombre : ses lots se suivent, voir VisibleRanges)
    const first = list[0];
    const glows = key.startsWith('lueur|') ? [...new Set(list.map((o) => o.material))] : null;
    const material = glows ? slotGlow(first.material, glows) : first.material.clone();
    if (first.material.strand) material.strand = true; // (corde : épaissie de loin, voir nodes.slotPose)
    if (first.material.facetted) material.facetted = true; // (clone() ne copie pas les réglages propres au projet)
    const tinted = key.startsWith('teinte|');
    if (tinted) {
      material.color.setRGB(1, 1, 1);
    }
    if (tinted) nodes.voiced(material);
    nodes.slotPose(material);
    material.addEventListener('dispose', slots.release);
    const glowBase = material.glowBase ?? 0;
    box.makeEmpty();
    const lots = [];
    let offset = 0;
    const geos = list.map((o, i) => {
      const g = trimmed(o);
      if (!g.index) g.setIndex(inOrder(g.attributes.position.count));
      for (const name of Object.keys(g.morphAttributes)) delete g.morphAttributes[name];
      const n = g.attributes.position.count;
      g.setAttribute('poseSlot', new THREE.Float32BufferAttribute(new Float32Array(n).fill(slots.base + i), 1));
      if (glows) g.setAttribute('glowSlot', new THREE.Float32BufferAttribute(new Float32Array(n).fill(glowBase + glows.indexOf(o.material)), 1));
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      box.union(part.copy(o.geometry.boundingBox).applyMatrix4(rel.multiplyMatrices(inv, o.matrixWorld)));
      lots.push({ lots: clusters(g), offset, mute: !casts(o) });
      offset += g.index.count;
      return g;
    });
    const geometry = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!geometry) {
      material.dispose();
      continue;
    }
    // Les pièces bougent : l'élimination hors champ se fait par lots (visibleRanges.js), pas sur l'ensemble. L'emprise au repos sert au reste
    // (la sonde de reflets écarte les petites pièces).
    geometry.boundingBox = box.clone();
    geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    if (tinted) {
      // Peintures de piste (voir ridePaint) : la couleur de chaque pièce passe dans ses sommets,
      // avec le rang de sa piste : la peinture suit sa voix (nodes.voiced).
      const color = new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 3), 3);
      geometry.setAttribute('color', color);
      const counts = list.map((o) => o.geometry.attributes.position.count);
      const paints = list.map((o) => o.material);
      const voice = new Float32Array(geometry.attributes.position.count);
      let at = 0;
      counts.forEach((n, i) => voice.fill(paints[i].userData.track ?? 0, at, (at += n)));
      geometry.setAttribute('voice', new THREE.BufferAttribute(voice, 1));
      let k = 0;
      counts.forEach((n, i) => {
        const { r, g, b } = paints[i].color;
        for (let j = 0; j < n; j++) color.setXYZ(k++, r, g, b);
      });
    }
    const mesh = new THREE.Mesh(still(geometry), material);
    mesh.intersectsFrustum = (frustum) => ranges.inView(frustum);
    mesh.castShadow = casts(first);
    mesh.receiveShadow = first.receiveShadow;
    mesh.layers.mask = first.layers.mask;
    mesh.name = 'pièces du plateau';
    mesh.userData.batched = true;
    mesh.renderOrder = first.renderOrder;
    const ranges = (mesh.userData.ranges = new VisibleRanges(lots));
    ranges.sorted = material.transparent;
    content.add(mesh);
    meshes.push(mesh);
    for (const o of list) o.layers.set(GHOST_LAYER);
    batches.push({ list, seen: new Uint8Array(list.length), calm: new Uint8Array(list.length), ranges, base: slots.base, data: slots.data, texture: slots.texture, texels: slots.texels, syncGlow: material.syncGlow });
  }
  if (!batches.length) return null;

  // Matrice de chaque pièce dans le repère du plateau (matrices du monde à jour). Une pièce
  // masquée (elle, un parent ou son élévateur) reçoit une matrice nulle : rien n'est dessiné.
  const shown = (o) => {
    for (let p = o; p && p !== content; p = p.parent) if (!p.visible) return false;
    return o.material.visible;
  };
  const sync = () => {
    inv.copy(content.matrixWorld).invert();
    for (const b of batches) {
      const { data, texels } = b;
      let moved = false;
      b.list.forEach((o, i) => {
        // Une pièce immobile s'écrit deux fois (sa place, puis la même comme place d'avant), ensuite ses cases sont bonnes.
        const seen = shown(o);
        const same = b.seen[i] === +seen && o.lastPose !== undefined && !(seen && movedNow(o));
        b.calm[i] = same ? Math.min(2, b.calm[i] + 1) : 0;
        if (b.calm[i] === 2) return;
        b.seen[i] = +seen;
        moved = true;
        const at = (b.base + i) * texels * 4;
        data.copyWithin(at + 12, at, at + 12); // image précédente
        if (!seen) {
          data.fill(0, at, at + 12);
          b.ranges.place(i, null);
          return;
        }
        b.ranges.place(i, o.matrixWorld);
        const e = rel.multiplyMatrices(inv, o.matrixWorld).elements;
        // Lignes de la matrice (three la range par colonnes).
        for (let r = 0; r < 3; r++) {
          data[at + r * 4] = e[r];
          data[at + r * 4 + 1] = e[r + 4];
          data[at + r * 4 + 2] = e[r + 8];
          data[at + r * 4 + 3] = e[r + 12];
        }
      });
      if (moved) b.texture.needsUpdate = true;
      b.syncGlow?.();
    }
  };
  sync();
  sync(); // image précédente = image courante au départ
  return { pieces: batches.reduce((n, b) => n + b.list.length, 0), meshes, sync };
}

/** Pièce que batchStage peut reprendre. */
function accepts(o) {
  if (o.isInstancedMesh || o.isSkinnedMesh || (o.userData.fx && !o.userData.mergeable)) return false;
  const m = o.material;
  if (isClear(o)) return true;
  if (Array.isArray(m) || !m.isNodeMaterial || m.isShaderMaterial || m.transparent || m.userData.freezable === false) return false;
  // Graphes déjà déformés ou à vitesse propre (peaux, rayons, billes) : gardés tels quels.
  if (m.positionNode || Object.getOwnPropertyDescriptor(m, 'mrtNode')?.get || m.setupPosition !== Object.getPrototypeOf(m).setupPosition) return false;
  return o.renderOrder === 0 && !o.morphTargetInfluences;
}

/**
 * Verre ordinaire (tubes, colonnes, dalles des tranchées). Il ne cache rien et n'écrit pas la profondeur : réunies, ses parois se
 * dessinent encore de la plus lointaine à la plus proche (VisibleRanges, `sorted`).
 */
const isClear = (o) => {
  const m = o.material;
  return o.isMesh && !Array.isArray(m) && m.isNodeMaterial && m.transparent && !m.depthWrite && !m.positionNode && !o.morphTargetInfluences && !Object.hasOwn(o, 'onBeforeRender') && /^(glass|floorGlass)\(\)$/.test(m.userData.recipe ?? '') && m.userData.freezable !== false;
};

/** Matière dont la lueur passe par une case de la texture des lueurs : émissive ordinaire, ou qui lui ajoute la sienne (skins.js, `wear`). */
const glowsBySlot = (m) => Boolean(m.emissive) && (!m.emissiveNode || (Boolean(m.userData.adds) && !m.syncGlow));
