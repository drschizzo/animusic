// Export glTF (.glb) de l'animation complète, pour Blender ou tout autre logiciel 3D.
//
// L'animation est « cuite » : la scène est posée image par image (comme à l'écran)
// et les transformations de chaque objet qui bouge sont enregistrées en images clés.
// Les billes, dessinées en instanciation à l'écran (non animable en glTF), sont
// remplacées le temps de l'export par une réserve de sphères par piste.
// Les billes des stations et des tapis (réserves instanciées sans identité de bille) sont
// enregistrées de la même façon, en suivant chaque bille d'une image à l'autre.
// La caméra du réalisateur et le décor (sol, conque, pont des projecteurs) sont exportés
// aussi. Ce que le glTF ne sait pas porter (lumières animées, lueurs, optique de la caméra,
// brume) est décrit dans `asset.extras.animusic` (voir blenderScene.js) : le script
// tools/blender/animusic.py en refait une scène Blender complète.

import * as THREE from 'three';
import { INSTRUMENTS } from '../core/instruments.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { activeBallRange, ballPosition, ballScale } from '../models/choreography.js';
import { BallsView } from '../views/ballsView.js';
import { RAW } from '../views/trunksView.js';
import { cameraAt } from '../core/director.js';
import { decimate } from '../core/keyframes.js';
import { BlenderScene } from './blenderScene.js';

const EPS = 1e-5;
const FOLLOW = 1; // déplacement maximal (m) d'une bille d'une image à la suivante pour la reconnaître

/** Copie d'une géométrie instanciée sans ses attributs par instance : exportés tels quels, ils
 *  n'ont pas le nombre de sommets attendu et font échouer l'import (Blender : IndexError). */
function withoutInstanceAttributes(geometry) {
  const copy = geometry.clone();
  for (const name of Object.keys(copy.attributes)) if (copy.attributes[name].isInstancedBufferAttribute) copy.deleteAttribute(name);
  return copy;
}

/** Réserves de sphères par piste : chaque bille reçoit un emplacement libre pendant toute sa vie. */
function makeBallPools(view, trackColors, parent) {
  const ch = view.ch;
  const byTrack = new Map();
  ch.balls.forEach((b) => {
    if (!byTrack.has(b.track)) byTrack.set(b.track, []);
    byTrack.get(b.track).push(b);
  });
  const pools = [];
  for (const [track, balls] of byTrack) {
    // Attribution gloutonne (billes triées par tir) : un emplacement se libère à la fin d'une bille.
    const freeAt = [];
    const slots = balls.map((b) => {
      let k = freeAt.findIndex((end) => end < b.launch);
      if (k < 0) k = freeAt.push(0) - 1;
      freeAt[k] = b.end;
      return k;
    });
    const material = new THREE.MeshStandardMaterial({ color: trackColors[track], metalness: 1, roughness: 0.12 });
    const geometry = withoutInstanceAttributes(view.balls.geometry);
    const meshes = freeAt.map((_, k) => {
      const m = new THREE.Mesh(geometry, material);
      m.name = `bille_piste${track}_${k}`;
      m.scale.setScalar(0);
      parent.add(m);
      return m;
    });
    pools.push({ balls, slots, meshes, maxLife: ch.maxLife });
  }
  return pools;
}

function poseBalls(ch, pools, t, tmp) {
  for (const { balls, slots, meshes, maxLife } of pools) {
    for (const m of meshes) m.scale.setScalar(0);
    const [s, e] = activeBallRange({ balls, maxLife }, t);
    for (let i = s; i < e; i++) {
      const b = balls[i];
      const sc = ballScale(b, t);
      if (sc <= 0) continue;
      const m = meshes[slots[i]];
      ballPosition(ch, b, t, tmp);
      m.position.set(tmp[0], tmp[1], tmp[2]);
      m.scale.setScalar(sc);
    }
  }
}

/**
 * Billes des réserves instanciées (BallPool : batterie, rangées, canons, tapis). Les emplacements
 * d'instance n'ont pas d'identité stable, et la couleur d'une bille ne s'anime pas en glTF : chaque
 * réserve donne des sphères par couleur (la plus proche de la palette : pistes et bille brute), et
 * chaque bille d'une image reprend la sphère de la même couleur la plus proche à l'image précédente.
 */
class PoolRecorder {
  constructor(instanced, palette, frames, parent, materials) {
    this.list = instanced.map((im, j) => ({ im, j, geometry: withoutInstanceAttributes(im.geometry), groups: new Map() }));
    this.palette = palette;
    this.frames = frames;
    this.parent = parent;
    this.materials = materials;
    this._m = new THREE.Matrix4();
    this._inv = new THREE.Matrix4();
    this._c = new THREE.Color();
    this._p = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
  }

  nearestColor() {
    let best = 0;
    let bestD = Infinity;
    this.palette.forEach((c, k) => {
      const d = (c.r - this._c.r) ** 2 + (c.g - this._c.g) ** 2 + (c.b - this._c.b) ** 2;
      if (d < bestD) [best, bestD] = [k, d];
    });
    return best;
  }

  /** Enregistre l'image f (scène déjà posée). */
  record(f) {
    this.parent.updateWorldMatrix(true, false);
    this._inv.copy(this.parent.matrixWorld).invert();
    for (const entry of this.list) {
      const { im } = entry;
      im.updateWorldMatrix(true, false);
      const items = new Map();
      for (let i = 0; i < im.count; i++) {
        im.getMatrixAt(i, this._m);
        this._m.premultiply(im.matrixWorld).premultiply(this._inv).decompose(this._p, this._q, this._s);
        if (this._s.x <= 0) continue;
        im.getColorAt(i, this._c);
        const k = this.nearestColor();
        if (!items.has(k)) items.set(k, []);
        items.get(k).push({ p: this._p.toArray(), s: this._s.x });
      }
      for (const [k, list] of items) this.place(entry, k, list, f);
      for (const k of entry.groups.keys()) if (!items.has(k)) this.place(entry, k, [], f);
    }
  }

  place(entry, k, items, f) {
    if (!entry.groups.has(k)) entry.groups.set(k, []);
    const slots = entry.groups.get(k);
    // Appariement glouton par distance croissante avec les sphères visibles à l'image précédente.
    const pairs = [];
    items.forEach((it, a) =>
      slots.forEach((sl, b) => {
        if (!sl.alive) return;
        const d = Math.hypot(it.p[0] - sl.last[0], it.p[1] - sl.last[1], it.p[2] - sl.last[2]);
        if (d < FOLLOW) pairs.push([d, a, b]);
      }),
    );
    pairs.sort((x, y) => x[0] - y[0]);
    const taken = new Array(slots.length).fill(false);
    const assigned = new Array(items.length).fill(-1);
    for (const [, a, b] of pairs) if (assigned[a] < 0 && !taken[b]) [assigned[a], taken[b]] = [b, true];
    items.forEach((it, a) => {
      if (assigned[a] >= 0) return;
      let b = slots.findIndex((sl, n) => !taken[n] && !sl.alive);
      if (b < 0) b = slots.findIndex((sl, n) => !taken[n]);
      if (b < 0) b = slots.push(this.newSlot(entry, k, slots.length, it.p)) - 1;
      // Réapparition : la sphère, invisible à l'image précédente, y est déjà ici (elle ne traverse pas la scène).
      if (f > 0 && !slots[b].alive) slots[b].pos.set(it.p, (f - 1) * 3);
      taken[b] = true;
      assigned[a] = b;
    });
    slots.forEach((sl, b) => {
      const a = assigned.indexOf(b);
      if (a < 0) {
        sl.alive = false;
        sl.pos.set(sl.last, f * 3);
        sl.scale.fill(0, f * 3, f * 3 + 3);
        return;
      }
      const { p, s } = items[a];
      sl.alive = true;
      sl.last = p;
      sl.pos.set(p, f * 3);
      sl.scale.fill(s, f * 3, f * 3 + 3);
    });
  }

  newSlot(entry, k, n, p) {
    const mesh = new THREE.Mesh(entry.geometry, this.materials(k));
    mesh.name = `bille_reserve${entry.j}_couleur${k}_${n}`;
    this.parent.add(mesh);
    const pos = new Float32Array(this.frames * 3);
    for (let f = 0; f < this.frames; f++) pos.set(p, f * 3); // avant sa première apparition : immobile, invisible
    return { mesh, pos, scale: new Float32Array(this.frames * 3), alive: false, last: p };
  }

  get slots() {
    return [...this.list].flatMap((e) => [...e.groups.values()].flat());
  }

  tracks(times) {
    return this.slots.flatMap(({ mesh, pos, scale }) => {
      mesh.position.fromArray(pos);
      mesh.scale.fromArray(scale);
      return [new THREE.VectorKeyframeTrack(`${mesh.uuid}.position`, times, pos), new THREE.VectorKeyframeTrack(`${mesh.uuid}.scale`, times, scale)];
    });
  }

  dispose() {
    for (const { mesh } of this.slots) mesh.removeFromParent();
    for (const { geometry } of this.list) geometry.dispose();
  }
}

/** Courbe allégée (voir keyframes.js) : mêmes valeurs à `tol` près, bien moins d'images clés. */
function lighten(track, tol) {
  const { times, values } = decimate(track.times, track.values, track.getValueSize(), tol);
  return new track.constructor(track.name, times, values);
}
const TOLERANCE = { position: 1e-3, scale: 1e-3, quaternion: 5e-4 }; // 1 mm, 1 ‰, ~0,06°

/**
 * @param stage la scène (scene.js), déjà construite
 * @param ensemble l'ensemble d'instruments (arranger.js)
 * @param plan les plans du réalisateur (director.js)
 * @param options { fps, trackColors, name, onProgress(fraction) }
 * @returns Promise<ArrayBuffer> fichier .glb ; sa description pour Blender (BlenderScene) est
 *   dans `asset.extras.animusic`
 */
export async function exportGLTF(stage, ensemble, plan, options) {
  const { fps = 30, trackColors, name = 'animusic', onProgress = () => {} } = options;
  const root = stage.content;
  const decor = stage.environment.root;
  const t0 = ensemble.start;
  const t1 = ensemble.end;
  const frames = Math.ceil((t1 - t0) * fps) + 1;
  const undo = []; // remise en état de la scène affichée, dans l'ordre inverse

  try {
    // Billes lancées : une réserve de sphères par piste.
    const ballsView = stage.views.find((v) => v instanceof BallsView);
    const pools = ballsView ? makeBallPools(ballsView, trackColors, root) : [];
    undo.push(() => {
      for (const { meshes } of pools) {
        for (const m of meshes) root.remove(m);
        meshes[0]?.material.dispose();
        meshes[0]?.geometry.dispose();
      }
    });
    // Billes des stations, des canons et des tapis : réserves instanciées, enregistrées en sphères.
    const stationBalls = [
      ...stage.views.filter((v) => v.pool || v.rowView).map((v) => (v.pool ?? v.rowView.pool).balls),
      ...(stage.passView?.pools ?? []).map((p) => p.pool.balls),
      ...(stage.trunkView?.pools ?? []).filter(Boolean).map((p) => p.balls),
    ].filter((b) => b.visible);
    const hidden = [...stationBalls, ...(ballsView ? [ballsView.balls] : [])];
    const palette = [...trackColors.map((c) => new THREE.Color(c)), RAW];
    const poolMaterials = new Map();
    const poolMaterial = (k) => {
      if (!poolMaterials.has(k)) poolMaterials.set(k, new THREE.MeshStandardMaterial({ color: palette[k], metalness: 1, roughness: 0.14, name: k < trackColors.length ? `bille_piste${k}` : 'bille_brute' }));
      return poolMaterials.get(k);
    };
    const poolRecorder = new PoolRecorder(stationBalls, palette, frames, root, poolMaterial);
    undo.push(() => {
      poolRecorder.dispose();
      for (const m of poolMaterials.values()) m.dispose();
    });
    // Décor : lumières recréées par Blender d'après la description (pas en double dans le glTF).
    decor.traverse((o) => o.isLight && hidden.push(o, ...(o.target ? [o.target] : [])));
    // Boîtes à lumière des reflets : Blender les rend invisibles à la caméra (voir animusic.py).
    stage.environment.panels.traverse((o) => {
      if (!o.isMesh) return;
      o.userData.blender = 'reflet';
      o.userData.emission = o.material.color.toArray();
    });
    undo.push(() =>
      stage.environment.panels.traverse((o) => {
        delete o.userData.blender;
        delete o.userData.emission;
      }),
    );
    for (const o of hidden) o.visible = false;
    undo.push(() => {
      for (const o of hidden) o.visible = true;
    });
    // Effets lumineux des instruments (enveloppes des cordes qui vibrent, souffle et pavillon des
    // vents, rayons de la harpe laser, éclats) : exportés, éteints par une échelle nulle (le glTF
    // ne connaît pas la visibilité), recréés en émission additive par Blender (voir animusic.py).
    const glows = [];
    const sources = new Map(); // matériau exporté du souffle -> réglages du souffle affiché
    root.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || !o.userData.fx || o.material?.blending !== THREE.AdditiveBlending) return;
      const u = o.material.uniforms;
      if (u?.uLevel && u.uColor) {
        // Souffle (matériau nodal sur mesure) : un matériau simple le remplace dans le fichier.
        const original = o.material;
        o.material = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
        o.material.userData.blender = 'souffle';
        sources.set(o.material, u);
        undo.push(() => {
          o.material.dispose();
          o.material = original;
        });
      } else if (!u && o.material.color) {
        o.material.userData.blender = 'additif';
        undo.push(() => delete o.material.userData.blender);
      } else return;
      glows.push({ o, base: new THREE.Vector3(), zeroed: false });
    });
    undo.push(() => {
      for (const g of glows) if (g.zeroed) g.o.scale.copy(g.base);
    });
    // Les autres effets (halos au sol, étincelles, traînées, faisceaux, brume) ne sont pas exportés.
    // Les maillages de pièces mobiles fusionnées (freeze.js) non plus : leurs pièces d'origine le sont.
    const glowing = new Set(glows.map((g) => g.o));
    const effects = [];
    for (const r of [root, decor]) r.traverse((o) => (o.userData.fx || o.userData.batched) && o.visible && !glowing.has(o) && effects.push(o));
    undo.push(() => {
      for (const o of effects) o.visible = true;
    });
    const camera = new THREE.PerspectiveCamera(stage.camera.fov, 16 / 9, 0.1, 200);
    camera.name = 'camera_realisateur';
    root.add(camera);
    undo.push(() => root.remove(camera));
    // Pièces instanciées (touches, marteaux…) : une pièce par instance, posée image par image
    // d'après la matrice de son instance. Le glTF animé ne connaît pas l'instanciation. Une
    // lueur par instance (touches) devient l'émission du matériau propre à chaque pièce.
    const unfolded = [];
    root.traverse((o) => o.isInstancedMesh && o.userData.unfold && o.visible && unfolded.push(o));
    const proxies = unfolded.map((im) => {
      const geometry = withoutInstanceAttributes(im.geometry);
      const glow = im.geometry.getAttribute('instanceGlow');
      const own = () => {
        const m = im.material.clone();
        m.emissiveNode = null;
        return m;
      };
      const shared = glow ? null : own();
      const meshes = Array.from({ length: im.count }, () => {
        const m = new THREE.Mesh(geometry, shared ?? own());
        im.parent.add(m);
        return m;
      });
      im.visible = false;
      return { im, geometry, glow, meshes };
    });
    undo.push(() => {
      for (const { im, geometry, meshes } of proxies) {
        for (const m of meshes) {
          m.removeFromParent();
          m.material.dispose();
        }
        geometry.dispose();
        im.visible = true;
      }
    });
    const instanceMatrix = new THREE.Matrix4();
    const lookTarget = new THREE.Vector3();
    const tmp = [0, 0, 0];
    let scene = null; // description pour Blender, créée une fois les matériaux connus
    const pose = (t) => {
      for (const g of glows) {
        if (!g.zeroed) continue;
        g.o.scale.copy(g.base);
        g.zeroed = false;
      }
      stage.update(t);
      for (const g of glows) {
        if (!g.o.visible) {
          g.base.copy(g.o.scale);
          g.o.scale.setScalar(0);
          g.zeroed = true;
        }
        g.o.visible = true;
      }
      for (const { im, glow, meshes } of proxies)
        meshes.forEach((m, i) => {
          im.getMatrixAt(i, instanceMatrix);
          instanceMatrix.decompose(m.position, m.quaternion, m.scale);
          if (!glow) return;
          const base = im.material;
          m.material.emissive.copy(base.emissive).multiplyScalar(base.emissiveIntensity);
          m.material.emissive.r += glow.getX(i);
          m.material.emissive.g += glow.getY(i);
          m.material.emissive.b += glow.getZ(i);
          m.material.emissiveIntensity = 1;
        });
      if (ballsView) poseBalls(ballsView.ch, pools, t, tmp);
      const cam = cameraAt(plan, t);
      camera.position.set(...cam.position);
      camera.lookAt(lookTarget.set(...cam.target));
      scene?.drive(t, cam);
      for (const o of effects) o.visible = false;
      return cam;
    };

    // Noms lisibles dans Blender : préfixe de l'instrument (billes, batterie, basse, orgue), décor.
    let counter = 0;
    stage.views.forEach((v, k) => {
      const viewRoot = v.group ?? v.content;
      const label = INSTRUMENTS[ensemble.instruments[k].kind].export;
      viewRoot.name ||= label;
      viewRoot.traverse((o) => {
        if (!o.name) o.name = `${label}_${o.type === 'Mesh' ? 'piece' : 'pivot'}_${counter++}`;
      });
    });
    root.traverse((o) => {
      if (!o.name) o.name = `objet_${counter++}`;
    });
    decor.name ||= 'decor';
    decor.traverse((o) => {
      if (!o.name) o.name = `decor_${o.type === 'Mesh' ? 'piece' : 'pivot'}_${counter++}`;
    });

    // Pièces instanciées fixes teintées instance par instance (lattes de la conque…) : Blender
    // ignore ces couleurs ; le matériau prend leur teinte moyenne.
    pose(t0);
    const tinted = [];
    for (const r of [root, decor]) r.traverseVisible((o) => o.isInstancedMesh && o.instanceColor && !o.userData.unfold && tinted.push(o));
    for (const im of tinted) {
      const avg = new THREE.Color(0, 0, 0);
      const c = new THREE.Color();
      for (let i = 0; i < im.count; i++) avg.add(im.getColorAt(i, c));
      const material = im.material;
      im.material = material.clone();
      im.material.color.multiply(avg.multiplyScalar(1 / Math.max(1, im.count)));
      undo.push(() => {
        im.material.dispose();
        im.material = material;
      });
    }

    // Matériaux exportés, nommés de façon unique : Blender les retrouve par leur nom. Leur part
    // de reflets d'environnement (sol : un quart) suit dans les extras.
    const materials = new Set();
    for (const r of [root, decor]) r.traverseVisible((o) => o.isMesh && [].concat(o.material).forEach((m) => materials.add(m)));
    const names = new Map([...materials].map((m) => [m, m.name]));
    [...materials].forEach((m, i) => (m.name = `${m.name || m.userData.recipe?.replace(/\(.*$/, '') || m.type}~${i}`));
    undo.push(() => names.forEach((n, m) => (m.name = n)));
    const dimmed = [...materials].filter((m) => m.envMapIntensity !== undefined && m.envMapIntensity !== 1);
    for (const m of dimmed) m.userData.envMapIntensity = m.envMapIntensity;
    undo.push(() => dimmed.forEach((m) => delete m.userData.envMapIntensity));
    scene = new BlenderScene(stage, [...materials], frames, fps, sources);

    // 1re passe (grossière) : quels objets, et quelles propriétés, bougent ?
    const objects = [];
    for (const r of [root, decor]) r.traverseVisible((o) => o !== r && objects.push(o));
    const props = ['position', 'quaternion', 'scale'];
    pose(t0);
    const initial = objects.map((o) => props.map((p) => o[p].toArray()));
    const moving = objects.map(() => [false, false, false]);
    for (let t = t0; t <= t1; t += 0.1) {
      pose(t);
      objects.forEach((o, i) =>
        props.forEach((p, k) => {
          if (!moving[i][k] && o[p].toArray().some((v, c) => Math.abs(v - initial[i][k][c]) > EPS)) moving[i][k] = true;
        }),
      );
    }
    // Billes et caméra : toujours animées.
    for (const { meshes } of pools) for (const m of meshes) moving[objects.indexOf(m)] = [true, false, true];
    moving[objects.indexOf(camera)] = [true, true, false];

    // 2e passe : enregistrement image par image.
    const channels = [];
    objects.forEach((o, i) =>
      props.forEach((p, k) => {
        if (moving[i][k]) channels.push({ o, p, size: p === 'quaternion' ? 4 : 3, values: new Float32Array(frames * (p === 'quaternion' ? 4 : 3)) });
      }),
    );
    const times = new Float32Array(frames);
    scene.reset();
    for (let f = 0; f < frames; f++) {
      const t = t0 + f / fps;
      times[f] = f / fps;
      const cam = pose(t);
      for (const c of channels) c.o[c.p].toArray(c.values, f * c.size);
      poolRecorder.record(f);
      scene.record(f, cam);
      if (f % 300 === 0) {
        onProgress((0.9 * f) / frames);
        await new Promise((r) => setTimeout(r)); // laisse respirer l'interface
      }
    }
    const tracks = [
      ...channels.map((c) => {
        const Track = c.p === 'quaternion' ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack;
        return new Track(`${c.o.uuid}.${c.p}`, times, c.values);
      }),
      ...poolRecorder.tracks(times),
    ];
    const clip = new THREE.AnimationClip(
      name,
      (frames - 1) / fps,
      tracks.map((tr) => lighten(tr, TOLERANCE[tr.name.slice(tr.name.lastIndexOf('.') + 1)])),
    );
    await new Promise((r) => setTimeout(r));
    const description = scene.describe(times, {
      morceau: name,
      // Le son commence à t = 0 du morceau, soit après ce décalage dans l'animation.
      decalageAudioSecondes: -t0,
    });
    onProgress(0.95);

    // État de repos (aucun éclat) pour les matériaux exportés, puis export d'un seul tenant :
    // instruments et décor sous une même racine (les pistes d'animation y sont cherchées).
    pose(t0);
    const parents = [root.parent, decor.parent];
    const wrapper = new THREE.Group();
    wrapper.name = 'animusic';
    wrapper.add(root, decor);
    undo.push(() => {
      parents[0].add(root);
      parents[1].add(decor);
    });
    const exporter = new GLTFExporter();
    exporter.register((writer) => ({
      afterParse() {
        writer.json.asset.extras = { animusic: description };
      },
    }));
    return await exporter.parseAsync(wrapper, { binary: true, animations: [clip] });
  } finally {
    for (const step of undo.reverse()) step();
    onProgress(1);
  }
}
