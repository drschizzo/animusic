// Décor de la scène : conque de bois derrière l'orchestre, plancher satiné, gril et pont de projecteurs
// à faisceaux, éclairage, carte d'environnement et poussières en suspension.

import { RoseSlide } from '../render/rosaceSlide.js';
import { riggingFor } from '../core/rigging.js';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from '../views/merge.js';
import { tex, mat, fx, base } from '../render/materials.js';
import { RAW, WEBGPU, nodes, shared } from '../render/gpu.js';
import { hourAt } from '../core/hours.js';
import { DEFAULT_THEME, moodFor, moodGain, theme, withTheme } from '../core/theme.js';
// Préfiltrage d'environnement en une passe pour tous les niveaux (three en fait une par
// face et par niveau) : la sonde de reflets le refait toutes les six images.
import { SlicedPMREMGenerator as PMREM } from '../render/vendor/three-advanced-techniques/rendering/environment-lighting/SlicedPMREMGenerator.js';
import { softCylinder, softTorus, CHUNK } from '../views/machineKit.js';
import { Life } from './life/life.js';
import { BAYS, HALL, Workshop } from './workshop.js';
import { PLACES } from './places/index.js';
import { caustics, leaves } from '../render/bakery.js';

const HAZE_TINT = 0.2; // part de la couleur d'horizon de la section dans la brume

// Ambiances des sections : leur rôle vient du morceau (core/colorScript.js), leur couleur du thème (core/theme.js).
// Chacune tient en une température dominante et un seul accent : horizon (a, b) sombre et
// peu saturé, `key` = blanc des poursuites qui éclairent les instruments, `accent` = couleur
// des faisceaux d'ambiance, du contre-jour et de la bordure du plateau. Les couleurs vives
// restent aux notes (couleurs de piste).

/** Têtes du pont qui portent une vraie lumière (les deux de face) et rang de l'instrument suivi par chaque tête. */
const FOLLOW_HEADS = [7, 1];
/** La lampe derrière la rosace : son recul (m), son ouverture, et le point du sol qu'elle vise à travers elle. Ses couleurs restent dans l'air (voir `leak`). */
const ROSE_LAMP = { behind: 15, angle: 0.62, across: 0.1, ahead: 9, hall: 0.12, air: 8, power: 3, dusk: 0.62 };
const NIGHT_RIM = 5; // force du liseré quand le plateau est éteint
const MOON = { atelier: 0.3, abysses: 0.34, papier: 0.12, neon: 0.6, temple: 0.18 }; // finale : ce qui reste de la clé, rapporté à celle du jeu
const HOLD = 2.5; // (s) une tête de poursuite garde son instrument au moins ce temps, s'il joue
const SLEW = 3; // (m/s) vitesse maximale du point visé au sol par une tête
// Machine unique : ses instruments sont empilés, les poursuites les prennent de face, depuis le balcon de la salle.
// (De face, elles portent bien plus que du pont : la première modèle, la seconde débouche les ombres.)
const BALCONY = { slew: 9, beam: 0.25, gain: [0.3, 0.12], far: 0.6, base: 2 }; // (m/s) vitesse du point visé ; part de brume (le faisceau passe devant l'objectif) ; puissance, de près et de loin ; base relevée de loin
const FOLLOW_RANK = { 7: 0, 1: 1, 3: 2, 5: 3 };

/**
 * Éclairage selon l'échelle du plan : niveaux en plan serré (`near`) et en plan d'ensemble
 * (`far`), fondus par `wide`. De près, la face doit modeler le sujet ; de loin, c'est l'écart entre
 * ce qui joue et le reste qui rend la machine lisible : la base recule, les poursuites prennent
 * le relais. Contre-jours à peine relevés : plus forts, ils éclairaient surtout le plancher vide.
 */
const SCALE_LIGHT = {
  front: { near: 0.3, far: 0.33 },
  key: { near: 1, far: 0.66 },
  fill: { near: 0.25, far: 0.16 },
  env: { near: 0.7, far: 0.42 },
  follow: { near: 1, far: 2.1 },
  rim: { near: 1, far: 1.2 },
  kick: { near: 1, far: 0.75 },
  wall: { near: 0.85, far: 2 }, // lueur du fond : loin, la brume l'éteint
};
/** Réglages d'une prise de vue, complétés par ceux du monde (un niveau de profondeur). */
const mix = (base, own = {}) => {
  const out = { ...base };
  for (const [k, v] of Object.entries(own)) out[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...base[k], ...v } : v;
  return out;
};
const atScale = (name, wide) => SCALE_LIGHT[name].near + (SCALE_LIGHT[name].far - SCALE_LIGHT[name].near) * wide;

/** Niveaux sans conduite lumière : tout allumé. */
const FULL_POWER = { base: 1, rims: 1, beams: 1, house: 1, flash: 0, tension: 0, surge: 0, rose: 0.6 };

const PROBE_LAYER = 1; // objets visibles seulement par la sonde de reflets
/** Pièces qui ne portent pas d'ombre dans le contre-jour : la roue de la rosace, qu'il traverse (rosaceSlide.js). */
export const ROSE_LAYER = 2;
const PROBE_BLEND = 0.35; // part de la face nouvelle dans la sonde (le reste : l'ancienne)

/** La poussière de la halle, entre les étages : ce qui est derrière pâlit un peu, et la machine a une profondeur. */
const HALL_AIR = { loss: [0.021, 0.022, 0.025], glow: [0.05, 0.056, 0.064], clear: 0.84, clumps: 0.25, low: 0.5, sun: 0.0003 };

/**
 * Machine unique : elle est filmée dans un atelier (workshop.js), éclairée comme un tournage. Une grande boîte à
 * lumière devant, à jardin, en hauteur (`key` : direction, puissance, demi-ouverture apparente) ; le jour des
 * verrières et ses rebonds sur la halle (`env`) ; les deux poursuites du balcon en renfort discret sur ce qui joue.
 * Ni contre-jour sans ombre, ni liseré calculé : tout ce qui éclaire une pièce peut être caché par une autre.
 */
export const FILM = {
  key: { from: [-0.86, 0.5, 0.5], power: 7.2, spread: 0.013, color: 0xffd3a1 },
  day: 1.15, // luminance des verrières : elles éblouissent un peu, sans blanchir le fond
  env: 0.48,
  // Sur le sujet du plan : une face douce, à cour, à l'opposé de la clé ; un contre-jour froid, derrière la machine.
  face: { power: 0.75, color: 0xffe2c0 },
  back: { power: 5.5, color: 0xb4d0ff, angle: 0.52, rise: 1.6 },
  volume: 0.12,
  haze: 0x15181b,
  fog: 0.005,
  glow: 0.3, // part gardée de ce qui luit (nodes.realism)
  dust: 0.24,
  tint: 0.22, // nuance que la section donne au jour
};

/**
 * L'orchestre : même tournage, dans une salle de concert. Une grande source chaude à jardin, haute (`key`), un
 * contre-jour froid pendu au fond du gril (`back`), une découpe sur ce qui joue (`face`) ; la conque reste dans l'ombre,
 * léchée par sa rampe (`wash`), et la couleur de la section n'y est plus qu'une nuance.
 */
export const SALLE = {
  key: { from: [-0.7, 0.66, 0.5], power: 6.2, spread: 0.06, color: 0xffe6cb },
  env: 0.44,
  face: { power: 0.42, color: 0xffe6c8 },
  back: { power: 4.4, angle: 0.4, cool: 0.8 },
  volume: 0.32,
  wash: 1.5,
  shell: 0.3, // les lattes, foncées : la salle recule, l'orchestre s'en détache
  fog: 0.009,
  glow: 0.13,
  far: 0.1, // le lointain, derrière la conque : presque noir
  dust: 0.16,
  edge: 0.12,
};

/** Boîtes à lumière du « studio » : elles n'existent que dans les reflets. */
function studioPanels(t = theme()) {
  const group = new THREE.Group();
  const panel = (role, gain, w, h, pos, look = [0, 0, 0]) => {
    const color = role in t.studio ? t.studio[role] : role;
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(gain), side: THREE.DoubleSide, fog: false }),
    );
    m.position.set(...pos);
    m.lookAt(...look);
    m.userData.studio = { role, gain };
    group.add(m);
  };
  panel('top', 2.2, 14, 8, [0, 11.5, 2]); // grande boîte zénithale chaude
  panel('sides', 3.5, 3, 14, [-19, 3, -4]); // bandes latérales froides
  panel('sides', 2.5, 3, 14, [19, 3, 6]);
  panel('back', 3, 10, 2.5, [6, 4, -19]); // accent au fond
  panel(0xffffff, 2, 16, 1.2, [0, 1.5, 19]); // liseré bas côté public
  for (let i = 0; i < 6; i++) panel(0xffffff, 7, 1.2, 1.2, [-12.5 + i * 5, 9, -12 + (i % 2) * 20]); // spots ponctuels
  return group;
}

/** Environnement fixe (qualité basse, et point de départ) : pièce sombre et boîtes à lumière. */
function studioEnvironment(renderer) {
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(40, 24, 40), new THREE.MeshBasicMaterial({ color: 0x05060a, side: THREE.BackSide })));
  scene.add(studioPanels());
  const pmrem = new PMREM(renderer);
  const map = pmrem.fromScene(scene, 0.03).texture;
  pmrem.dispose();
  scene.traverse((o) => {
    o.geometry?.dispose();
    o.material?.dispose();
  });
  return map;
}

/**
 * Sonde de reflets dynamique : une caméra à six faces, au-dessus du centre de la scène,
 * filme en continu ce qui l'entoure (instruments, lumières, boîtes à lumière). L'image
 * obtenue, préfiltrée par niveaux de rugosité, remplace l'environnement fixe : les
 * métaux reflètent alors l'orgue ou le laser qui s'allument à côté d'eux, et toutes les
 * surfaces reçoivent leur lumière ambiante.
 *
 * Pour étaler le coût, seules quelques faces sont rendues à chaque image ; le
 * préfiltrage a lieu quand le tour des six faces est terminé.
 */
class ReflectionProbe {
  constructor(renderer) {
    this.renderer = renderer;
    this.pmrem = new PMREM(renderer);
    this.filtered = null;
    this.face = 0;
    // Chaque face est d'abord rendue dans une image 2D, puis recopiée dans le cube par
    // une passe qui remplace toute valeur non finie et écrête les pics : la sonde se
    // filme elle-même (les métaux reflètent l'environnement qu'elle produit), un seul
    // pixel NaN y deviendrait permanent et contaminerait toute la scène.
    this.copy = nodes.sanitizeQuad(48);
    this.setSize(256);
  }

  setSize(size) {
    if (this.size === size) return;
    this.size = size;
    this.target?.dispose();
    this.faceTarget?.dispose();
    this.filtered?.dispose();
    this.filtered = null;
    this.target = nodes.cubeTarget(size, { type: THREE.HalfFloatType, depthBuffer: false });
    this.faceTarget = nodes.target(size, size, { type: THREE.HalfFloatType });
    this.camera = new THREE.CubeCamera(0.3, 200, this.target);
    this.camera.coordinateSystem = this.renderer.coordinateSystem;
    this.camera.updateCoordinateSystem();
    for (const c of this.camera.children) for (const l of [PROBE_LAYER, ROSE_LAYER]) c.layers.enable(l);
    this.face = 0;
    this.filled = new Set(); // faces déjà rendues une fois (la première copie n'est pas fondue)
  }

  /** Rend `faces` faces de plus ; renvoie la texture d'environnement si elle vient d'être refaite. */
  update(scene, position, faces) {
    const renderer = this.renderer;
    const previous = renderer.getRenderTarget();
    this.camera.position.copy(position);
    this.camera.updateMatrixWorld();
    this.copy.material.uniforms.tSource.value = this.faceTarget.texture;
    let fresh = null;
    const autoClear = renderer.autoClear;
    for (let i = 0; i < faces; i++) {
      renderer.setRenderTarget(this.faceTarget);
      renderer.clear();
      renderer.render(scene, this.camera.children[this.face]);
      // La face nouvelle se fond dans l'ancienne au lieu de la remplacer : l'éclairage de la
      // salle pulse avec la musique, et une sonde refaite d'un coup faisait sauter, à chaque
      // tour, tout ce qui reflète l'environnement (les métaux d'abord).
      this.copy.material.uniforms.uBlend.value = this.filled.has(this.face) ? PROBE_BLEND : 1;
      this.filled.add(this.face);
      renderer.setRenderTarget(this.target, this.face);
      renderer.autoClear = false;
      this.copy.render(renderer);
      renderer.autoClear = autoClear;
      this.face = (this.face + 1) % 6;
      // Préfiltrage toutes les trois faces : des pas plus petits et plus fréquents.
      if (this.face % 3 === 0 && this.filled.size === 6) {
        this.filtered = this.pmrem.fromCubemap(this.target.texture, this.filtered);
        fresh = this.filtered.texture;
      }
    }
    renderer.setRenderTarget(previous);
    return fresh;
  }
}

/**
 * Plancher de scène satiné : lames, joints et éraflures en nœuds (nodes.stageFloor). Les
 * reflets du sol viennent des reflets en espace écran de la chaîne d'effets.
 */
class StageFloor {
  constructor() {
    this.uniforms = shared({ uStageRadius: { value: 12 } });
    this.material = nodes.stageFloor(this.makeMaterial(), this.uniforms, tex.wood());
    this.makeMesh();
  }

  makeMaterial() {
    const material = base.standard({
      color: FLOOR,
      roughness: 0.5,
      metalness: 0.0,
      roughnessMap: tex.blotch(),
      envMapIntensity: 0.6,
    });
    material.roughnessMap.repeat.set(14, 14);
    material.wornFloor = true;
    return material;
  }

  makeMesh() {
    this.mesh = new THREE.Mesh(new THREE.CircleGeometry(90, 96), this.material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.receiveShadow = true;
    this.mesh.userData.giAlbedo = 0.2; // le sol capte bien la lumière indirecte (flaques de lumière)
    this.whole = this.mesh.geometry;
  }

  /** Plancher percé de tranchées (trenchView.js, dans le plan y = 0), ou d'un seul tenant. */
  pierce(geometry) {
    if (this.mesh.geometry !== this.whole) this.mesh.geometry.dispose();
    this.mesh.geometry = geometry ? geometry.rotateX(Math.PI / 2) : this.whole;
    // Mêmes coordonnées de texture que le disque entier (usure du vernis).
    if (geometry) {
      const [p, uv] = [geometry.attributes.position, geometry.attributes.uv];
      for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) / 90 + 1) / 2, (p.getY(i) / 90 + 1) / 2);
    }
  }
}


const UP = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _c2 = new THREE.Color();
const _s = new THREE.Vector3();
const _d = new THREE.Vector3();

/** Pose l'instance i d'un cylindre unité (axe y, de −½ à ½) entre deux points. */
function setPipe(mesh, i, a, b) {
  const len = _d.subVectors(b, a).length();
  _q.setFromUnitVectors(UP, _d.divideScalar(len || 1));
  mesh.setMatrixAt(i, _m.compose(_p.addVectors(a, b).multiplyScalar(0.5), _q, _s.set(1, len, 1)));
}

const SHELL_SPAN = (210 * Math.PI) / 180; // ouverture de la conque, centrée sur le fond de scène
const SLAT_TIERS = 3;
const SLAT_MAX = 420; // lattes par étage
const PLINTH_H = 1;
/** Plancher d'origine : chêne fumé, froid, plus sombre que les estrades : les instruments s'en détachent ; un thème peut le teinter (`floor`). */
const FLOOR = 0x35302d;

/**
 * Conque de scène : paroi courbe derrière l'orchestre, habillée de lattes de bois sur
 * trois étages au-dessus d'une plinthe sombre. Elle ferme l'image (plus de vide derrière
 * les instruments) et donne l'échelle. Une rampe au pied de la paroi la lèche de bas en
 * haut dans les teintes de la section : c'est là que se lit la couleur du moment. Derrière
 * l'orchestre, les joints prennent la teinte des lattes et la rampe devient une seule lueur :
 * des rayures verticales y brouillaient cordes, tubes et mâts. Le relief reste sur les côtés.
 */
class StageShell {
  constructor() {
    this.group = new THREE.Group();
    this.uniforms = shared({ uWashA: { value: new THREE.Color(0x14294a) }, uWashB: { value: new THREE.Color(0x1c1a3c) }, uWash: { value: 1 }, uSlat: { value: new THREE.Color() } });
    const wash = (material, bare = false) => nodes.wash(material, this.uniforms, bare);
    const arc = (material) => {
      const geo = softCylinder(1, 1, 1, 120, 1, true, Math.PI - SHELL_SPAN / 2, SHELL_SPAN);
      geo.translate(0, 0.5, 0);
      const mesh = new THREE.Mesh(geo, material);
      mesh.receiveShadow = true;
      return mesh;
    };
    // Paroi porteuse, presque noire : on la devine entre les lattes.
    this.wall = arc(wash(base.standard({ color: 0x0d0c0c, roughness: 0.92, side: THREE.BackSide }), true));
    this.plinth = arc(new THREE.MeshStandardMaterial({ color: 0x131318, roughness: 0.45, metalness: 0.3, side: THREE.BackSide }));
    const slats = (this.slats = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.3, 1, 0.07), // lattes de 30 cm tous les 42 cm : le plein domine, pas de zébrure
      wash(base.standard({ color: 0xffffff, roughness: 0.6 })),
      SLAT_TIERS * SLAT_MAX,
    ));
    slats.receiveShadow = true;
    slats.frustumCulled = false;
    // Fond de l'image : le liseré, fait pour détacher les silhouettes, n'a rien à y faire (voir nodes.rimLight).
    for (const m of [this.wall.material, this.plinth.material, slats.material]) m.noRim = true;
    this.paint();
    this.group.add(this.wall, this.plinth, this.slats);
  }

  /**
   * Essence des lattes (couleur linéaire, chêne fumé, froid : l'orchestre, en bois chaud, s'y détache), chaque latte
   * d'une nuance un peu différente (tirage fixe : même décor à chaque fois).
   */
  paint(wood = [0.062, 0.078, 0.108]) {
    const [r, g, b] = wood.map((v) => v * SALLE.shell);
    const slats = this.slats;
    this.uniforms.uSlat.value.setRGB(r, g, b);
    const tint = new THREE.Color();
    let seed = 7;
    // Toutes les lattes allouées, pas seulement celles affichées : la conque en ajoute en s'agrandissant.
    for (let i = 0, n = slats.instanceColor?.count ?? slats.count; i < n; i++) {
      seed = (seed * 16807) % 2147483647;
      const k = 0.92 + 0.16 * (seed / 2147483647);
      slats.setColorAt(i, tint.setRGB(r * k, g * k, b * k));
    }
    slats.instanceColor.needsUpdate = true;
  }

  /** Dimensionne la conque : rayon de la paroi et hauteur. */
  layout(radius, height) {
    this.wall.scale.set(radius, height, radius);
    this.plinth.scale.set(radius - 0.14, PLINTH_H, radius - 0.14);
    const n = Math.min(SLAT_MAX, Math.floor((SHELL_SPAN * radius) / 0.42));
    const tierH = (height - PLINTH_H - 0.1) / SLAT_TIERS;
    let i = 0;
    for (let tier = 0; tier < SLAT_TIERS; tier++) {
      for (let k = 0; k < n; k++) {
        const a = Math.PI - SHELL_SPAN / 2 + ((k + 0.5) / n) * SHELL_SPAN;
        // 1 cm devant la paroi, 10 cm au-dessus de la plinthe, 16 cm de joint entre étages.
        _p.set(Math.sin(a) * (radius - 0.045), PLINTH_H + 0.1 + tier * tierH + (tierH - 0.16) / 2, Math.cos(a) * (radius - 0.045));
        this.slats.setMatrixAt(i++, _m.compose(_p, _q.setFromAxisAngle(UP, a), _s.set(1, tierH - 0.16, 1)));
      }
    }
    this.slats.count = i;
    this.slats.instanceMatrix.needsUpdate = true;
  }
}

const TRUSS_NODES = 64;
const CHAIN_PITCH = 0.034; // pas des maillons de la chaîne des palans
const CHAIN_MAX = 400;
const BATTEN_MAX = 40;

/**
 * Machinerie au-dessus du plateau : un gril de perches (tubes parallèles portés d'un
 * bord à l'autre de la conque), deux porteuses accrochées dessous, et le pont circulaire
 * des projecteurs, suspendu aux porteuses par quatre élingues. Le pont est une poutre
 * triangulée : une membrure basse, deux hautes, des diagonales.
 */
class Rigging {
  constructor(rig, root) {
    this.rig = rig;
    const steel = mat.gunmetal();
    this.pipes = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.05, 0.05, 1, 10), steel, BATTEN_MAX + 2); // géométrie unité mise à l'échelle : un congé y serait déformé
    this.cables = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 6), mat.rubber(), 4); // (noires : claires et plus fines qu'un pixel, elles scintillaient)
    root.add(this.pipes, this.cables);
    this.chords = [0, 1, 2].map(() => new THREE.Mesh(new THREE.BufferGeometry(), steel));
    this.struts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.016 * CHUNK, 0.016 * CHUNK, 1, 8), steel, TRUSS_NODES * 5); // géométrie unité mise à l'échelle : un congé y serait déformé
    // Une rotule sous la membrure basse, au-dessus de chaque projecteur.
    this.clamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.07, 12, 8), steel, 8);
    rig.add(...this.chords, this.struts, this.clamps);
    // Palans à chaîne : le pont n'est pas posé en l'air, il pend à quatre moteurs accrochés
    // à sa membrure haute, dont la chaîne monte jusqu'aux porteuses ; un sac recueille le mou.
    const body = new RoundedBoxGeometry(0.24, 0.34, 0.2, 3, 0.03);
    const gear = softCylinder(0.075, 0.075, 0.2, 18);
    gear.rotateZ(Math.PI / 2);
    gear.translate(0, 0.06, 0);
    const cap = softCylinder(0.05, 0.05, 0.05, 14);
    cap.translate(0, 0.19, 0);
    this.hoists = new THREE.InstancedMesh(mergeGeometries([body, gear, cap].map((g) => (g.index ? g.toNonIndexed() : g))), mat.enamel(0x17181b), 4);
    const link = softTorus(0.016, 0.0055, 4, 8);
    link.scale(1, 1.7, 1); // maillon allongé, dans le plan vertical
    this.links = new THREE.InstancedMesh(link, mat.steel(), 4 * CHAIN_MAX);
    this.bags = new THREE.InstancedMesh(softCylinder(0.085, 0.095, 0.32, 16), mat.rubber(), 4);
    root.add(this.hoists, this.links, this.bags);
    for (const o of [this.pipes, this.cables, this.struts, this.clamps, this.hoists, this.links, this.bags]) {
      o.frustumCulled = false;
      o.castShadow = true;
    }
    // Les perches, au-dessus de tout, zébraient la conque de leurs ombres.
    this.pipes.castShadow = false;
    // Les maillons, à plus de dix mètres : leur ombre ne se voit pas, ils sont seize cents.
    this.links.castShadow = false;
  }

  /**
   * @param ax, az demi-axes (x, z) du pont, ellipse centrée sur `rig` ; membrure basse à
   *   y = 0,3 (les têtes pivotent dessous sans la toucher)
   * @param grilY hauteur des perches ; wallR rayon de la conque
   */
  layout(ax, az, grilY, wallR) {
    const LOW = 0.3;
    const HIGH = 0.75;
    const HALF = 0.22;
    // Point de l'ellipse à l'angle a, décalé de `off` le long de sa normale (membrures parallèles).
    const at = (a, off, y) => {
      const nx = az * Math.sin(a);
      const nz = ax * Math.cos(a);
      const k = off / Math.hypot(nx, nz);
      return new THREE.Vector3(ax * Math.sin(a) + nx * k, y, az * Math.cos(a) + nz * k);
    };
    const ring = (off, y) => {
      const points = Array.from({ length: 160 }, (_, i) => at((i / 160) * Math.PI * 2, off, y));
      return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, true), 320, 0.035, 6, true);
    };
    [ring(0, LOW), ring(-HALF, HIGH), ring(HALF, HIGH)].forEach((g, i) => {
      this.chords[i].geometry.dispose();
      this.chords[i].geometry = g;
    });
    this.at = at;
    let n = 0;
    for (let i = 0; i < TRUSS_NODES; i++) {
      const a0 = (i / TRUSS_NODES) * Math.PI * 2;
      const a1 = ((i + 1) / TRUSS_NODES) * Math.PI * 2;
      const am = (a0 + a1) / 2;
      const inner = at(am, -HALF, HIGH);
      const outer = at(am, HALF, HIGH);
      setPipe(this.struts, n++, at(a0, 0, LOW), inner);
      setPipe(this.struts, n++, inner, at(a1, 0, LOW));
      setPipe(this.struts, n++, at(a0, 0, LOW), outer);
      setPipe(this.struts, n++, outer, at(a1, 0, LOW));
      setPipe(this.struts, n++, inner, outer);
    }
    this.struts.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.39;
      const p = at(a, 0, LOW - 0.035 - 0.07);
      this.clamps.setMatrixAt(i, _m.makeTranslation(p.x, p.y, p.z));
    }
    this.clamps.instanceMatrix.needsUpdate = true;

    // Perches : tous les 3 m environ, du fond de la conque jusqu'en avant du pont.
    const c = this.rig.position;
    const zBack = -(wallR - 3);
    const zFront = c.z + az + 2;
    const count = Math.min(BATTEN_MAX, Math.max(2, Math.round((zFront - zBack) / 3) + 1));
    this.battens = []; // z des perches (les conduites suspendues s'y accrochent)
    for (let i = 0; i < count; i++) {
      const z = zBack + ((zFront - zBack) * i) / (count - 1);
      this.battens.push(z);
      const half = Math.sqrt(Math.max(1, wallR * wallR - z * z)) - 1;
      setPipe(this.pipes, i, new THREE.Vector3(-half, grilY, z), new THREE.Vector3(half, grilY, z));
    }
    // Porteuses sous les perches (tube contre tube), élingues jusqu'à la membrure haute extérieure.
    const hook = at(Math.PI / 4, HALF, 0);
    [-1, 1].forEach((side, k) => {
      const x = side * hook.x;
      setPipe(this.pipes, count + k, new THREE.Vector3(x, grilY - 0.1, c.z - hook.z - 1), new THREE.Vector3(x, grilY - 0.1, c.z + hook.z + 1));
      [-1, 1].forEach((end, j) => {
        const z = c.z + end * hook.z;
        const h = k * 2 + j;
        // Élingue courte du pont au crochet du moteur, moteur, puis chaîne jusqu'à la porteuse.
        const low = c.y + HIGH + 0.035;
        const motorY = low + 0.42;
        setPipe(this.cables, h, new THREE.Vector3(x, low, z), new THREE.Vector3(x, motorY - 0.17, z));
        this.hoists.setMatrixAt(h, _m.makeTranslation(x, motorY, z));
        this.bags.setMatrixAt(h, _m.makeTranslation(x + side * 0.19, motorY - 0.08, z));
        const y0 = motorY + 0.215;
        const n = Math.min(CHAIN_MAX, Math.max(0, Math.floor((grilY - 0.15 - y0) / CHAIN_PITCH)));
        for (let i = 0; i < CHAIN_MAX; i++) {
          if (i < n) _q.setFromAxisAngle(UP, i % 2 ? Math.PI / 2 : 0);
          this.links.setMatrixAt(h * CHAIN_MAX + i, i < n ? _m.compose(_p.set(x, y0 + (i + 0.5) * CHAIN_PITCH, z), _q, _s.set(1, 1, 1)) : _m.makeScale(0, 0, 0));
        }
      });
    });
    for (const o of [this.hoists, this.links, this.bags]) o.instanceMatrix.needsUpdate = true;
    this.pipes.count = count + 2;
    this.pipes.instanceMatrix.needsUpdate = true;
    this.cables.instanceMatrix.needsUpdate = true;
  }
}

/** Lointain, au-delà de la conque et côté salle : brume à l'horizon et colonnes de lumière perdues dans le noir. */
function makeBackdrop() {
  const uniforms = { uHaze: { value: new THREE.Color(theme().haze) }, uA: { value: new THREE.Color(0x1a3a6a) }, uB: { value: new THREE.Color(0x4a1848) }, uPulse: { value: 0 } };
  const options = { side: THREE.BackSide, depthWrite: false };
  const material = nodes.backdrop(uniforms, options);
  const mesh = new THREE.Mesh(softCylinder(85, 85, 90, 96, 1, true), material);
  mesh.position.y = 44.5;
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return fx(mesh);
}


const PANES = { atelier: 0xeef8ff, abysses: 0x5aa0b0, papier: 0xf4f0e6, neon: 0x8a5aa8, temple: 0xd8e6c0 };

export class Environment {
  constructor(renderer, scene) {
    this.scene = scene;
    this.radius = 8;
    this._tmpColor = new THREE.Color();
    this.renderer = renderer;
    this.theme = theme();
    scene.background = new THREE.Color(this.theme.haze);
    scene.fog = new THREE.FogExp2(this.theme.haze, 0.016);
    this.studio = studioEnvironment(renderer);
    scene.environment = this.studio;
    scene.environmentIntensity = 0.8;
    this.probe = new ReflectionProbe(renderer);
    this.probePosition = new THREE.Vector3();

    const root = (this.root = new THREE.Group());
    scene.add(root);
    // Les boîtes à lumière sont dans la scène, mais seule la sonde de reflets les voit.
    this.panels = studioPanels();
    this.panels.traverse((o) => o.layers.set(PROBE_LAYER));
    root.add(this.panels);

    // --- Lumières
    // Éclairage de plateau, comme au théâtre : une base (ambiance, lumière principale, rampes
    // de face) qui fait lire tout l'orchestre au repos, des contre-jours qui détachent chaque
    // estrade du fond, et deux poursuites qui désignent ceux qui jouent.
    this.sky = new THREE.HemisphereLight(0x8fa4ff, 0x1a120c, 0.2);
    root.add(this.sky);
    const key = (this.key = new THREE.DirectionalLight(0xffe8d0, 0.6));
    key.castShadow = true;
    key.shadow.mapSize.set(4096, 4096);
    key.shadow.bias = -0.0003;
    key.shadow.normalBias = 0.03;
    key.shadow.radius = 5;
    key.shadow.blurSamples = 16;
    // Source étendue : ombres nettes au contact, fondues au loin (nodes.keyLight).
    this.keyArea = { uSpread: nodes.scalar(0.05), uExtent: nodes.vector(30, 30, 60), uFrame: nodes.scalar(0) };
    // (WebGL 2 ne sait pas relire une carte d'ombre comparée : il garde le filtre ordinaire.)
    // Ce que la lumière traverse avant la scène (l'eau, le feuillage) : voir nodes.cookieAt.
    nodes.keyLight(key, WEBGPU ? this.keyArea : null);
    root.add(key, key.target);
    // Projecteurs sans ombres (aucun appel de rendu en plus) et en nombre fixe : les shaders
    // ne se recompilent jamais. Seules leur visée, leur couleur et leur intensité changent.
    // Chacun se paie à chaque pixel éclairé (~1 ms par image pour trois) : peu nombreux et larges.
    const spot = (color, intensity, angle, penumbra) => {
      const l = new THREE.SpotLight(color, intensity, 0, angle, penumbra, 0);
      root.add(l, l.target);
      return l;
    };
    // Contre-jours : deux projecteurs en hauteur derrière l'ensemble, chacun sur sa moitié du
    // plateau. Ils tracent un liseré sur les tubes, les lames et les billes, qui se découpent
    // ainsi sur la conque sombre : acier froid à jardin, accent de la section à cour.
    this.rims = [0, 1].map((i) => spot(i % 2 ? this.theme.rimWarm : this.theme.rimCool, 0, 0.6, 0.85));
    // Rampe de face : une découpe large et très fondue depuis la passerelle de la salle,
    // blanc chaud, qui baigne tout le plateau (le remplissage doux d'un plan d'ensemble).
    this.washes = [spot(0xffe2c4, 0, 0.55, 1)];
    const fill = (this.fill = new THREE.DirectionalLight(0x9fb6ff, 0.25));
    root.add(fill);
    // Liseré des silhouettes, comme l'éclairagiste d'un film d'animation en pose un par plan :
    // il suit la caméra (les contre-jours du gril ne jouent que pour les plans pris de face).
    // Calculé dans les matières (nodes.rimLight), pas par une lampe (voir là-bas pourquoi).
    this.kickColor = new THREE.Color(this.theme.rimCool);
    this.wide = 0;
    // Étalonnage de la section (fondu d'une section à l'autre), lu par la chaîne d'effets.
    this.grade = { shadow: new THREE.Vector3(...this.theme.moods[0].grade.shadow), high: new THREE.Vector3(...this.theme.moods[0].grade.high), sat: this.theme.moods[0].grade.sat };
    // Poursuites : projecteurs à ombres portées, accrochés aux deux têtes de face du pont.
    // Leur nombre est fixe (pas de recompilation des shaders), seule leur visée change.
    // Gobo glissé dans chaque poursuite (voir tex.gobo) ; la brume le lit aussi (postfxNodes.js).
    this.gobo = tex.gobo();
    // Ce que le contre-jour traverse avant la brume : la rosace (voir rosaceSlide.js).
    this.slide = new RoseSlide(renderer);
    this.follows = FOLLOW_HEADS.map((head) => {
      const light = new THREE.SpotLight(0xffe9cc, 0, 0, 0.21, 0.95, 0); // bord très fondu : une découpe de théâtre, pas un disque
      light.castShadow = true;
      light.shadow.bias = -0.0004;
      light.shadow.normalBias = 0.03;
      light.shadow.radius = 4;
      light.shadow.blurSamples = 12;
      light.shadow.camera.near = 2;
      light.shadow.camera.far = 90;
      // (three donne à une carte d'ombre les couches de la caméra, sauf si elle en a d'autres que la première.)
      if (head === FOLLOW_HEADS[1]) light.shadow.camera.layers.enable(ROSE_LAYER + 1);
      root.add(light, light.target);
      return { light, head, level: 0 };
    });

    // --- Sol et fond
    // (La salle de concert et l'atelier gardent leurs propres matières, quel que soit le monde du démarrage.)
    withTheme(DEFAULT_THEME, () => this.buildHouse(root));
    this.setTheme();

    this.setGains();
    this.setRadius(8);
  }

  /** La salle de concert, son gril et ses projecteurs, l'atelier de la machine unique. */
  buildHouse(root) {
    this.floor = new StageFloor();
    root.add(this.floor.mesh);
    this.backdrop = makeBackdrop();
    root.add(this.backdrop);
    this.shell = new StageShell();
    root.add(this.shell.group);
    this.workshop = new Workshop();
    this.workshop.group.visible = false;
    root.add(this.workshop.group);
    // La boîte à lumière principale de l'atelier : ses reflets sont dans les métaux et les vernis.
    this.softbox = new THREE.Mesh(new THREE.PlaneGeometry(8, 5.5), new THREE.MeshBasicMaterial({ color: new THREE.Color(FILM.key.color).multiplyScalar(13), side: THREE.DoubleSide, fog: false }));
    this.softbox.layers.set(PROBE_LAYER);
    root.add(this.softbox);

    // Bordure lumineuse du plateau.
    this.edgeMat = mat.glow(this.theme.accents[0], 1);
    this.edge = new THREE.Mesh(softTorus(1, 0.035, 8, 200), this.edgeMat);
    this.edge.rotation.x = Math.PI / 2;
    this.edge.position.y = 0.02;
    this.curb = new THREE.Mesh(softTorus(1, 0.09, 10, 200), mat.gunmetal());
    this.curb.rotation.x = Math.PI / 2;
    root.add(this.edge, this.curb);

    // --- Pont de projecteurs : anneau suspendu, têtes mobiles et faisceaux volumétriques.
    this.rig = new THREE.Group();
    root.add(this.rig);
    this.rigging = new Rigging(this.rig, root);
    const cone = softCylinder(0.12, 1, 1, 40, 1, true);
    cone.translate(0, -0.5, 0); // sommet à l'origine, s'ouvre vers -y
    const headGeo = softCylinder(0.2, 0.26, 0.45, 20);
    const lensGeo = new THREE.CircleGeometry(0.17, 20);
    this.heads = Array.from({ length: 8 }, (_, i) => {
      const accents = this.theme.accents;
      const color = new THREE.Color(i % 2 ? accents[(i >> 1) % accents.length] : 0xdfe8ff);
      const pivot = new THREE.Group();
      const body = new THREE.Mesh(headGeo, mat.gunmetal());
      body.position.y = 0.2;
      const lens = new THREE.Mesh(lensGeo, new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(2.2), toneMapped: false }));
      lens.rotation.x = Math.PI / 2;
      lens.position.y = -0.03;
      const beamUniforms = { uColor: { value: color }, uIntensity: { value: 0.1 } };
      const beamOptions = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide };
      const beamMat = nodes.beam(beamUniforms, beamOptions);
      const beam = fx(new THREE.Mesh(cone, beamMat));
      pivot.add(body, lens, beam);
      this.rig.add(pivot);
      return { pivot, beam, beamMat, lensMat: lens.material, phase: i * 2.399, target: new THREE.Vector3(), goal: new THREE.Vector3() };
    });

    // --- Poussières en suspension, accrochant la lumière. Deux couches, chacune un cube qui
    // accompagne la caméra (voir followCamera) : 12 m en plan serré, 40 m en plan d'ensemble.
    // Le même nombre de grains dans un cube à l'échelle du plan en met à peu près autant à
    // l'écran ; chaque cube garde sa taille (un cube qui grandirait ferait glisser les grains).
    // Les vecteurs des faisceaux sont partagés par les deux couches (voir update).
    const beamUniforms = {};
    this.heads.forEach((h, i) => {
      beamUniforms[`uApex${i}`] = { value: new THREE.Vector4(0, -100, 0, 1) }; // w = cosinus du demi-angle
      beamUniforms[`uAxis${i}`] = { value: new THREE.Vector3(0, -1, 0) };
      beamUniforms[`uTint${i}`] = { value: new THREE.Vector3() };
    });
    this.beamUniforms = beamUniforms;
    // Nombres réglés pour voir à peu près autant de grains dans les deux sortes de plans
    // (mesuré sur l'image) : la couche serrée perd ceux qui frôlent l'objectif (fondu sous 4 m).
    this.dusts = [
      [12, 2800],
      [40, 900],
    ].map(([box, count]) => {
      const pos = new Float32Array(count * 3);
      const seed = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        pos.set([Math.random(), Math.random(), Math.random()], i * 3);
        seed[i] = Math.random();
      }
      const spec = { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3(0, 4, 0) }, uBox: { value: box }, uCeiling: { value: 12 }, uOpacity: { value: 1 }, ...beamUniforms };
      // Des lutins instanciés : des points n'y feraient qu'un pixel.
      const sprites = fx(nodes.dust(pos, seed, spec));
      sprites.frustumCulled = false;
      root.add(sprites);
      return sprites;
    });
  }

  /**
   * Adapte le décor à la taille de l'ensemble (rayon de l'arc de lames).
   * @param spread emprise au sol des instruments { cz, halfX, halfZ } : le pont des
   *   projecteurs la couvre (sans elle, il ne couvre que l'arc de lames)
   */
  /**
   * Thème du morceau (core/theme.js) : brume, ciel, contre-jour froid, lentilles des têtes,
   * boîtes à lumière des reflets et environnement de repli. Les ambiances de section suivent
   * d'elles-mêmes (lues à chaque image dans le thème).
   */
  setTheme(t = theme()) {
    if (t === this.theme && this.shot) return;
    this.theme = t;
    this.shot = mix(FILM, t.film);
    // (Hors de la salle de concert, l'orchestre joue sous la même lumière que la machine.)
    const { key, face, back, env, fog, glow, dust, sat, volume } = this.shot;
    const own = PLACES[t.world] ? { key: { ...key, power: key.power * 0.74 }, face: { ...face, power: face.power * 0.8 }, back: { power: back.power * 0.7, cool: 0 }, env, fog: fog * 0.75, glow, dust, sat, volume } : {};
    this.salle = mix(mix(SALLE, own), t.hall);
    this.place?.dispose();
    this.place = PLACES[t.world] ? new PLACES[t.world]() : null;
    if (this.place) this.root.add(this.place.group);
    this.life?.dispose();
    this.life = new Life(t.world);
    this.root.add(this.life.group);
    this.floor.mesh.material = this.place?.floor ?? this.floor.material;
    const { pattern, size = 4, share = 0 } = t.film?.cookie ?? {};
    // (Cuite ici pour toutes les ambiances : la brume s'en sert aussi, et cuite pendant une image elle sort noire, pour de bon.)
    const canopy = leaves();
    if (pattern) nodes.cookie.map.value = pattern === 'leaves' ? canopy : caustics();
    nodes.cookie.uSize.value = size;
    nodes.cookie.uShare.value = pattern ? share : 0;
    this.scene.background.setHex(t.haze);
    this.scene.fog.color.setHex(t.haze);
    this.backdrop.material.uniforms.uHaze.value.setHex(t.haze);
    this.rims[0].color.setHex(t.rimCool);
    this.rims[1].color.setHex(t.rimWarm);
    this.edgeMat.emissive.setHex(t.accents[0]);
    this.heads.forEach((h, i) => {
      const hex = i % 2 ? t.accents[(i >> 1) % t.accents.length] : 0xdfe8ff;
      h.lensMat.color.setHex(hex).multiplyScalar(2.2);
    });
    this.panels.traverse((o) => {
      const p = o.userData.studio;
      if (p) o.material.color.setHex(p.role in t.studio ? t.studio[p.role] : p.role).multiplyScalar(p.gain);
    });
    const old = this.studio;
    this.studio = studioEnvironment(this.renderer);
    if (this.scene.environment === old) this.useStudio();
    old.dispose();
  }

  setRadius(R, stage = R + 6.2, spread = null) {
    this.radius = R;
    const stageR = (this.stageRadius = Math.max(R + 6.2, stage));
    this.floor.uniforms.uStageRadius.value = stageR;
    this.edge.scale.setScalar(stageR - 0.14);
    this.edge.scale.z = 1;
    this.curb.scale.setScalar(stageR);
    this.curb.scale.z = 1;
    this.panels.scale.setScalar(stageR / 14.2);
    this.probePosition.set(0, 2.8 + R * 0.1, -R * 0.2);
    this.probe.face = 0;

    // Lumière principale : cadre d'ombre ajusté au plateau pour garder des ombres nettes.
    // Un peu plus rasante qu'à la verticale : ombres plus longues, volumes modelés.
    this.key.position.set(R * 0.75, R * 1.2 + 5, R * 0.9);
    this.key.target.position.set(0, 0, -R * 0.25);
    const s = stageR * 1.02;
    Object.assign(this.key.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: R * 4 + 30 });
    this.key.shadow.camera.updateProjectionMatrix();
    this.fill.position.set(-R, 4, R * 2);

    // Pont des projecteurs : une ellipse au-dessus de tout l'ensemble, têtes un peu en retrait
    // de son bord, de sorte que chaque instrument a des projecteurs au-dessus de lui ou devant.
    // Plus le pont est grand, plus il monte : les têtes du bord atteignent le milieu sans raser.
    // Au-dessus des conduites d'air suspendues (voir air.js). Conque à 5 m du
    // bord du plateau ; gril au-dessus du pont et des plus hautes grues de la caméra. Les
    // dimensions sont calculées par rigging.js (d'autres modules en ont besoin hors rendu).
    const layout = (this.layout = riggingFor({ R, stage: stageR, spread, airTop: this.airTop ?? 0, wallGap: this.wallGap ?? 5, crown: this.rosed && !this.facade ? this.rosed.center[1] + this.rosed.R : 0 }));
    const { cz, ax, az } = layout;
    const rigY = (this.rigY = layout.rigY);
    this.rig.position.set(0, rigY, cz);
    const wallR = (this.wallRadius = layout.wallR);
    const grilY = (this.grilY = layout.grilY);
    for (const d of this.dusts) d.material.uniforms.uCeiling.value = grilY - 1;
    this.shell.layout(wallR, grilY + 2.5);
    this.rigging.layout(ax, az, grilY, wallR);
    this.heads.forEach((h, i) => {
      const a = (i / this.heads.length) * Math.PI * 2 + 0.39;
      h.pivot.position.copy(this.rigging.at(a, 0, -0.35));
      h.angle = a;
      h.throw = rigY * 1.1;
    });
    // Machine unique (`facade`) : les deux poursuites quittent le pont, d'où chaque étage ferait de l'ombre à celui
    // du dessous, pour le balcon ; leurs lampes y sont hors de vue.
    for (const [k, i] of FOLLOW_HEADS.entries()) {
      const { pivot } = this.heads[i];
      pivot.visible = !this.facade;
      if (this.facade) pivot.position.set((k ? -1 : 1) * this.facade.half * 0.75, this.facade.height * 0.8, this.facade.front + 17).sub(this.rig.position);
      else this.follows[k].light.angle = 0.21;
    }
    this.reach = { ax, az };

    // Contre-jours : accrochés au gril derrière l'ensemble, répartis sur sa largeur, chacun
    // visant le devant de sa part du plateau (la lumière file vers la caméra, à contre-jour).
    // Assez plongeants : plus rasants, leur reflet sur le plancher satiné filait droit vers
    // la caméra et voilait tout le sol d'un gris laiteux.
    this.rims.forEach((l, i) => {
      const u = i ? 1 : -1; // jardin, cour
      l.position.set(u * ax * 0.55, grilY - 0.5, cz - az * 0.75);
      l.target.position.set(u * ax * 0.45, 0.5, cz + az * 0.25);
    });
    // Rampe de face : passerelle de la salle, haut et loin (une lumière de face rasante
    // aplatirait tout), un peu décalée à cour pour modeler les volumes.
    this.washes.forEach((l) => {
      l.position.set(ax * 0.35, grilY, cz + az + stageR * 0.9 + 4);
      l.target.position.set(0, 0, cz);
      // Le cône couvre toute l'emprise de l'ensemble depuis sa distance.
      const throwTo = l.position.distanceTo(l.target.position);
      l.angle = Math.min(1.2, Math.atan((Math.max(ax, az) * 1.15) / throwTo));
      // Portée bornée : la lumière s'éteint au fond du plateau, la conque reste dans l'ombre.
      l.distance = throwTo + az * 1.1;
    });
    this.setPlace();
  }

  /** Le lieu : l'atelier de la machine unique, ou la salle de concert. Suit `facade` (voir setRadius). */
  setPlace() {
    const film = (this.filmed = Boolean(this.facade));
    this.roofed = true;
    const g = this.rigging;
    const elsewhere = Boolean(this.place); // un autre monde : ni salle, ni gril, ni halle
    for (const o of [this.shell.group, this.backdrop, this.edge, this.curb, this.rig, g.pipes, g.cables, g.hoists, g.links, g.bags]) o.visible = !film && !elsewhere;
    this.panels.visible = !film;
    this.floor.mesh.visible = !film || elsewhere;
    // Les projecteurs sans ombre éclairaient à travers les pièces : la salle seule s'en sert.
    for (const l of [this.fill, this.sky, ...this.rims, ...this.washes]) l.visible = false;
    this.workshop.group.visible = film && !elsewhere;
    nodes.cookie.uBays.value.set(-HALL.half, HALL.back, (HALL.front - HALL.back) / BAYS, film && !elsewhere ? 0.6 : 0);
    this.place?.layout({ film, half: this.facade?.half ?? this.stageRadius, front: this.facade?.front, feet: this.facade?.feet ?? [], crest: this.facade?.height ?? 9, ceiling: this.grilY, wallR: this.wallRadius, stageR: this.stageRadius, rose: Boolean(this.rosed), sun: _s.set(...(film ? this.shot : this.salle).key.from).normalize().clone() });
    this.softbox.visible = true;
    // (Dans la salle, elle se mire aussi dans le parquet : moins vive, sinon il blanchit face à elle.)
    this.softbox.material.color.setHex((film ? this.shot : this.salle).key.color).multiplyScalar(film ? 13 : 2.5);
    const look = film ? this.shot : this.salle;
    nodes.realism.uGlow.value = look.glow;
    nodes.realism.struck = Math.max(1, (film ? 0.85 : 0.5) / look.glow);
    nodes.realism.flash = (film ? look.flash : 1.8) ?? 1;
    nodes.realism.uBall.value = (look.ball ?? 0.4) / look.glow;
    nodes.realism.uGlass.value = 1;
    // Le jour qui se couche sur les verres : verrière, trouée de feuillage, surface de l'eau, tubes de la rue.
    this.pane = new THREE.Color(PANES[this.theme.world] ?? 0xffffff).multiplyScalar(film ? 1 : 0.5); // (réglé à chaque image : voir update)
    nodes.realism.uFoot.value.set(this.facade?.half ?? 1, -1.6, this.facade?.front ?? 1, film ? 0.78 : 0);
    nodes.realism.uDust.value = look.dust;
    for (const f of this.follows) f.light.map = f !== this.follows[1] && f.light.castShadow && !film && !this.place ? this.gobo : null;
    this.probe.filled.clear();
    this.keyArea.uSpread.value = look.key.spread;
    this.scene.fog.density = look.fog;
    if (film && !this.place) this.workshop.layout(this.grilY, this.facade.height);
    if (film) this.probePosition.set(0, this.facade.height * 0.42, this.facade.front + 3.5);
    this.aim(this.hours?.rise, this.hours?.turn);
    if (!film && !this.probeFaces) this.useStudio();
  }

  /**
   * Pose la lumière principale, `rise` et `turn` degrés plus haut et plus à cour que réglée (le soleil tourne, core/hours.js), et son
   * cadre d'ombre au plus juste : la machine, le mur derrière elle et le sol devant ; ou le plateau, jusqu'en haut de ce qui y est
   * posé, et le pied de la conque.
   */
  aim(rise = 0, turn = 0) {
    this.aimed = { rise, turn };
    const film = this.filmed;
    const from = _s.set(...(film ? this.shot : this.salle).key.from).normalize();
    if (rise || turn) {
      const RAD = Math.PI / 180;
      const high = THREE.MathUtils.clamp(Math.asin(from.y) + rise * RAD, 0.16, 1.45);
      const way = Math.atan2(from.x, from.z) + turn * RAD;
      from.set(Math.sin(way) * Math.cos(high), Math.sin(high), Math.cos(way) * Math.cos(high));
    }
    this.place?.u.sun.value.copy(from);
    const R = this.stageRadius;
    const target = this.key.target.position.set(0, film ? this.facade.height * 0.45 : 1.5, film ? 0 : this.rig.position.z);
    this.key.position.copy(target).addScaledVector(from, film ? 45 : R * 2 + 14);
    this.softbox.position.copy(target).addScaledVector(from, film ? 21 : R + 6);
    this.softbox.lookAt(target);
    const c = this.key.shadow.camera;
    c.position.copy(this.key.position);
    c.lookAt(target);
    c.updateMatrixWorld();
    const box = new THREE.Box3();
    if (film) {
      const { half, height: crest, front } = this.facade;
      this.crest = crest;
      for (const x of [-half - 1.5, half + 1.5]) for (const y of [0, crest + 3]) for (const z of [HALL.back, front + (this.place ? 9 : 1.5)]) box.expandByPoint(c.worldToLocal(_p.set(x, y, z)));
    } else {
      const high = Math.min(this.grilY - 1, 11);
      for (let i = 0; i < 16; i++) for (const y of [0, high]) box.expandByPoint(c.worldToLocal(_p.set(Math.sin(i * 0.3927) * R, y, Math.cos(i * 0.3927) * R)));
    }
    Object.assign(c, { left: box.min.x, right: box.max.x, bottom: box.min.y, top: box.max.y, near: film ? -box.max.z - 2 : Math.max(0.5, -box.max.z - 6), far: -box.min.z + (film ? 1 : 6) });
    c.updateProjectionMatrix();
    this.keyArea.uExtent.value.set(c.right - c.left, c.top - c.bottom, c.far - c.near);
  }

  /**
   * Le contre-jour : un projecteur pendu contre le mur du fond, plus haut que la machine, qui vise le sujet et la
   * caméra au-delà. Il découpe les billes, le verre et les arêtes, et ses rayons passent entre les engrenages.
   */
  backlight(f, h, dt, jump) {
    const near = f.light.shadow.camera;
    if (this.roseLamp(f, h, dt, jump)) return;
    near.near = 2;
    const x = THREE.MathUtils.clamp(h.target.x * 0.75 + this.facade.half * 0.42, -HALL.half + 2, HALL.half - 2);
    const from = (this._back ??= new THREE.Vector3(x, 0, 0));
    from.set(jump ? x : from.x + (x - from.x) * (1 - Math.exp(-dt * 1.5)), Math.min(this.grilY - 1.2, this.crest + this.shot.back.rise), HALL.back + 0.9);
    f.light.position.copy(from);
    f.light.angle = this.shot.back.angle;
    f.light.target.position.set(h.target.x, h.target.y, Math.max(0, h.target.z));
  }

  /**
   * Ce que les pièces et le sol reçoivent du contre-jour quand il y a une rosace : un filet blanc, qui en dessine les bords.
   * Ses couleurs ne se voient que dans l'air : projetées partout, elles couvraient le plateau de taches, et la chute des
   * billes (models/cascade.js) n'avait plus rien à montrer.
   */
  get leak() {
    return this.slide.around;
  }

  /** Place la lampe derrière la rosace, s'il le faut pour ce plan. @returns vrai si elle y est */
  roseLamp(f, h, dt, jump) {
    // Quand le plan montre la rosace, la lampe passe derrière elle, très haut, au-delà du mur : ses rayons en sortent colorés.
    // Sinon elle suit le sujet. On passe de l'une à l'autre à la coupe, ou lampe éteinte.
    const rose = this.slide.view?.model;
    const want = Boolean(rose) && this.roseShot !== 'arm' && (this.wide > 0.3 || this.roseShot || (this.filmed && Math.abs(h.target.x - rose.hub[0]) < rose.R + 1));
    if (jump || this.cut || this._rose === undefined) [this._rose, this._dip] = [want, 1];
    else if (want !== this._rose) {
      this._dip = Math.max(0, this._dip - dt * 1.6);
      if (this._dip === 0) this._rose = want;
    } else this._dip = Math.min(1, this._dip + dt * 1.6);
    if (!this._rose || !rose) return false;
    const [cx, cy, cz] = rose.hub;
    // (Dans la salle, elle vise un peu en avant du milieu du plateau : ses rayons passent au-dessus de tout l'orchestre.)
    const to = _s.set(cx * ROSE_LAMP.across, 0, this.filmed ? this.facade.front + ROSE_LAMP.ahead : this.stageRadius * ROSE_LAMP.hall);
    const from = f.light.position.set(cx, cy, cz).sub(to).normalize().multiplyScalar(ROSE_LAMP.behind);
    from.x += cx;
    from.y += cy;
    from.z += cz;
    f.light.target.position.copy(to);
    f.light.angle = ROSE_LAMP.angle;
    f.light.shadow.camera.near = ROSE_LAMP.behind - 2.4; // (le mur et ses poteaux, entre elle et la roue, ne comptent pas)
    return true;
  }

  /** Le contre-jour de la salle : pendu au fond du gril, un peu à cour, il vise ce que la caméra regarde. */
  hallBacklight(f, h, dt, jump) {
    if (this.roseLamp(f, h, dt, jump)) return;
    f.light.shadow.camera.near = 2; // (la rosace l'avait reculé)
    const goal = _s.set(h.target.x * 0.5 + this.stageRadius * 0.3, this.grilY - 1.4, -this.wallRadius * 0.8);
    const from = (this._hallBack ??= goal.clone());
    from.lerp(goal, jump ? 1 : 1 - Math.exp(-dt * 1.2));
    f.light.position.copy(from);
    f.light.angle = this.salle.back.angle;
    f.light.target.position.set(h.target.x, 1.6, h.target.z);
  }

  /** Éclairage de la salle, en lumières de tournage : tout ce qui éclaire une pièce peut être caché par une autre. */
  concert(lit, mood) {
    const { rose, dusk } = this.dusk(lit);
    const on = (0.22 + 0.78 * lit.base) * dusk;
    this.key.color.setHex(this.salle.key.color);
    this.key.intensity = this.salle.key.power * on * (1 + 2.4 * this.wide);
    this.scene.environmentIntensity = this.salle.env * (0.36 + 0.64 * lit.base + 0.9 * (lit.dawn ?? 0)) * (0.25 + 0.75 * dusk);
    this.moonlight(lit, this.salle);
    this.nightRim(lit, on);
    // (De près, la rosace a sa poursuite : sans elle, seules les billes sortaient du noir.)
    this.follows[0].light.intensity *= this.salle.face.power * (this.roseShot ? 3 : 1);
    this.follows[0].light.color.lerp(_c2.setHex(this.salle.face.color), 0.6);
    const back = this.follows[1].light;
    back.color.setHex(0xb8d0ff).lerp(_c2.setHex(this.theme.rimCool), 1 - this.salle.back.cool);
    if (mood) back.color.lerp(this._tmpColor.setHex(moodFor(this.theme, mood.role).accent), 0.12);
    back.intensity = this.salle.back.power * on;
    back.intensity *= this.slide.view ? this._dip ?? 1 : 1;
    if (this._rose && this.slide.view) {
      back.color.setHex(this.shot.back.color);
      const power = this.theme.world === 'papier' ? ROSE_LAMP.power * 2.6 : ROSE_LAMP.power;
      back.intensity = this.shot.back.power * (0.25 * lit.base + power * rose) * (this._dip ?? 1);
    }
    back.intensity *= this.leak;
    this.shell.uniforms.uWash.value *= this.salle.wash * dusk * (1 + 4 * (lit.dawn ?? 0));
    this.edgeMat.emissiveIntensity *= this.salle.edge;
    if (!mood) return;
    // (Repris de la section à chaque image, voir update : ces réductions ne se cumulent pas.)
    if (this.place) this.scene.fog.color.setHex(this.shot.haze);
    else {
      const u = this.backdrop.material.uniforms;
      for (const c of [u.uA, u.uB, u.uHaze]) c.value.multiplyScalar(this.salle.far);
      this.scene.fog.color.multiplyScalar(0.5);
    }
    const g = this.grade;
    g.shadow.multiplyScalar(0.45);
    g.high.lerp(_p.set(1, 1, 1), 0.45);
    g.sat = (0.86 + 0.1 * g.sat) * (this.salle.sat ?? 1);
  }

  /**
   * Pendant que la rosace rejoue le morceau, il ne reste de la clé qu'un filet, qui dessine les bois. Le lieu est dans la nuit, et
   * chaque instrument s'y voit à sa propre lumière (stage/encore.js). (Plus forte, elle voilait tout : ni noirs ni couleurs.)
   */
  moonlight(lit, look) {
    const moon = this.slide.view ? (lit.replay?.veil ?? 0) * Math.min(1, lit.rose) * (MOON[this.theme.world] ?? 0.3) : 0;
    if (!moon) return;
    this.key.intensity += look.key.power * moon * (this.filmed ? 1 : 1.9); // (dans la salle, la caméra est deux fois plus loin)
    this.scene.environmentIntensity += look.env * moon * 0.3;
  }

  /**
   * Quand le plateau s'éteint (lever, finale), un contre-jour froid en dessine encore les arêtes : une silhouette, jamais un
   * trou noir. Rien en pleine lumière, où un liseré ne ferait que trahir l'image de synthèse.
   */
  nightRim(lit, on) {
    const dark = THREE.MathUtils.smoothstep(1 - on, 0.35, 0.95);
    const hold = Math.max(Math.min(1, lit.rims), this.slide.view ? Math.min(1, lit.rose) : 0);
    // (Le papier, sans brume pendant le jeu, prend celle d'une lanterne de théâtre à la finale : ses rayons se voient enfin.)
    this.finaleAir = this.theme.world === 'papier' ? 0.09 * (lit.replay?.veil ?? 0) : 0;
    nodes.rimLight.uColor.value.setHex(this.theme.world === 'papier' ? this.theme.rimWarm : this.theme.rimCool).multiplyScalar(dark * hold * (this.theme.film?.rim ?? NIGHT_RIM));
  }

  /** Chute finale : tout s'éteint ; les billes éclairent seules. Il reste de quoi deviner une silhouette. */
  blackout(night) {
    const left = 1 - 0.985 * night;
    for (const l of [this.key, this.fill, this.sky, ...this.rims, ...this.washes, ...this.follows.map((f) => f.light)]) l.intensity *= left;
    this.scene.environmentIntensity *= left;
    this.edgeMat.emissiveIntensity *= left;
    this.shell.uniforms.uWash.value *= left;
    this.workshop.setDay(0, this._tmpColor, 0);
    nodes.rimLight.uColor.value.multiplyScalar(0.25 + 0.75 * left);
    nodes.realism.uPane.value.multiplyScalar(left);
  }

  /** Le grand événement du lieu (core/event.js) change le jour : l'averse, la panne, le soleil revenu. */
  foretold({ sun, sky, gold, dark }) {
    const left = 1 - 0.965 * dark;
    this.key.intensity *= sun * left;
    if (gold) this.key.color.lerp(_c2.setRGB(1, 0.66, 0.3), 0.7 * gold);
    this.scene.environmentIntensity *= sky * left;
    for (const f of this.follows) f.light.intensity *= Math.min(1, 0.35 + 0.65 * sky) * left;
    if (!dark) return;
    for (const l of [this.fill, this.sky, ...this.rims, ...this.washes]) l.intensity *= left;
    this.edgeMat.emissiveIntensity *= left;
    this.shell.uniforms.uWash.value *= left;
    nodes.realism.uPane.value.multiplyScalar(left);
  }

  /**
   * L'heure du lieu (core/hours.js) sur la lumière du plateau. Le soleil ne tourne qu'aux coupes : une ombre qui rampe sous un
   * plan fixe tremble. À la finale, la clé et les reflets reviennent à ce que la rosace attend d'eux ; le ciel reste au soir.
   */
  hourly(h, lit) {
    const calm = lit.replay?.veil ?? 0;
    const [r, g, b] = h.key.map((v) => v + (1 - v) * calm);
    this.key.color.multiply(_c2.setRGB(r, g, b));
    this.scene.environmentIntensity *= h.env + (1 - h.env) * calm;
    this.follows[0].light.intensity *= h.lamp + (1 - h.lamp) * calm;
    this.follows[1].light.intensity *= 0.5 + 0.5 * (h.lamp + (1 - h.lamp) * calm);
    const sky = _c2.setRGB(...h.sky);
    nodes.realism.uPane.value.multiply(sky);
    this.workshop.uniforms.uDay.value.multiply(sky);
    if (!this.place) this.scene.fog.color.multiply(sky);
    if (this.cut && Math.abs(h.rise - this.aimed.rise) + Math.abs(h.turn - this.aimed.turn) > 0.3) this.aim(h.rise, h.turn);
  }

  /** L'air à cette heure : la brume du matin, les rayons du soir. */
  airAt(air, h) {
    if (!air || !h) return air;
    const out = Object.assign((this._air ??= {}), air);
    out.loss = air.loss.map((v) => v * h.loss);
    out.glow = air.glow.map((v, i) => v * h.glow[i]);
    out.sun = (air.sun ?? 0) * h.sun;
    out.stage = this.filmed ? [1, 3, this.facade.half + 0.8] : [0, this.stageRadius, 0];
    out.drift = (this._wall ?? 0) * 0.16 + this.blown; // (m)
    return out;
  }

  /** Le jour cède à la rosace. @returns { rose : force de sa lampe, dusk : part du jour qui reste } */
  dusk(lit) {
    const rose = this.slide.view ? lit.rose : 0;
    this._roseAir = lit.air ?? 1;
    const deep = this.theme.world === 'papier' ? ROSE_LAMP.dusk * 0.85 : ROSE_LAMP.dusk;
    // (Quand elle s'éteint, le jour ne revient pas : la nuit tient tant que le plateau est éteint.)
    const night = this.slide.view ? Math.max(Math.min(1, rose), 1 - lit.base) : 0;
    return { rose, dusk: 1 - deep * night * (1 - 0.8 * (lit.dawn ?? 0)) * (this.roseShot ? (this.filmed ? 1 : 0.35) : 0.3 + 0.7 * this.wide) }; // (de près, la frappe garde son jour)
  }

  /** Éclairage de l'atelier : même conduite que la salle (allumage, extinction, éclats), en lumières de tournage. */
  film(lit, mood) {
    // Le jour cède à la rosace : plus elle s'embrase, plus la halle s'assombrit autour d'elle.
    const { rose, dusk } = this.dusk(lit);
    const on = (0.1 + 0.9 * lit.base) * dusk;
    this.key.color.setHex(this.shot.key.color);
    this.key.intensity = this.shot.key.power * on;
    this.scene.environmentIntensity = this.shot.env * (0.4 + 0.6 * lit.base + 0.25 * (lit.dawn ?? 0)) * (0.25 + 0.75 * dusk);
    this.moonlight(lit, this.shot);
    this.nightRim(lit, on);
    if (mood) this._tmpColor.setHex(moodFor(this.theme, mood.fromRole).accent).lerp(_c2.setHex(moodFor(this.theme, mood.role).accent), mood.blend);
    this.workshop.setDay(this.shot.day * (0.35 + 0.65 * lit.base + 0.4 * (lit.dawn ?? 0)) * dusk * dusk, this._tmpColor, mood ? this.shot.tint : 0);
    this.scene.fog.color.setHex(this.shot.haze);
    // (La face suit le sujet ; le contre-jour vient de derrière, à l'opposé de la clé, et traverse la machine.)
    this.follows[0].light.intensity *= this.shot.face.power;
    this.follows[0].light.color.setHex(this.shot.face.color);
    const back = this.follows[1].light;
    back.color.setHex(this.shot.back.color);
    // (Le papier a peu de brume : la lampe y donne davantage.)
    const power = this.theme.world === 'papier' ? ROSE_LAMP.power * 2.6 : ROSE_LAMP.power;
    back.intensity = this.shot.back.power * (this._rose ? 0.25 * lit.base + power * rose : on) * (this._dip ?? 1) * this.leak;
    // Étalonnage : presque neutre, l'ambiance de la section n'est plus qu'une inflexion.
    const g = this.grade;
    g.shadow.multiplyScalar(0.3);
    g.high.lerp(_p.set(1, 1, 1), 0.65);
    g.sat = 0.9 * (this.shot.sat ?? 1);
  }

  /**
   * @param wall temps réel (s) : balayage lent des projecteurs, dérive des poussières
   * @param pulse battue du morceau (0..1, grosse caisse) : les lumières respirent avec elle ; `stir` : ce que le lieu entend (core/stir.js)
   * @param show niveaux de la conduite lumière (voir show.js) : allumage, montées, coups de
   *   lumière, extinction ; sans conduite, tout est allumé
   */
  update(wall, pulse = 0, mood = null, spots = [], show = null, stir = null) {
    const lit = show ?? FULL_POWER;
    this.blown = stir?.gust?.drift ?? 0;
    const scale = (name) => atScale(name, this.wide);
    const R = this.radius;
    const down = new THREE.Vector3(0, -1, 0);
    const dir = new THREE.Vector3();
    const energy = mood?.energy ?? 0.5;
    // Éclat de la section (colorScript.js) : palette sobre et salle en retrait aux passages
    // calmes, plein feu au sommet. Les poursuites n'en dépendent pas : elles désignent ce qui joue.
    const vivid = mood?.vivid ?? 0.6;
    const house = 0.7 + 0.2 * vivid + 0.6 * vivid * vivid;
    let tone = 1; // clarté propre de l'ambiance, compensée
    // Ambiance de la section : palette (fondu depuis la section précédente) et énergie.
    if (mood) {
      const a = moodFor(this.theme, mood.fromRole);
      const b = moodFor(this.theme, mood.role);
      const u = this.backdrop.material.uniforms;
      u.uA.value.setHex(a.a).lerp(this._tmpColor.setHex(b.a), mood.blend);
      u.uB.value.setHex(a.b).lerp(this._tmpColor.setHex(b.b), mood.blend);
      // Perspective aérienne : la brume prend un peu de la couleur de l'horizon. Le lointain
      // s'éclaircit et se teinte au lieu de sombrer dans le noir.
      this.scene.fog.color.setHex(this.theme.haze).lerp(u.uA.value, HAZE_TINT);
      u.uHaze.value.copy(this.scene.fog.color);
      this.shell.uniforms.uWashA.value.copy(u.uA.value);
      this.shell.uniforms.uWashB.value.copy(u.uB.value);
      this.edgeMat.emissive.setHex(a.accent).lerp(this._tmpColor.setHex(b.accent), mood.blend);
      for (let i = 1; i < this.rims.length; i += 2) this.rims[i].color.setHex(a.accent).lerp(this._tmpColor.setHex(b.accent), mood.blend);
      this.heads.forEach((h, i) => {
        // Têtes paires : ambiance (accent) ; têtes impaires : poursuites (blanc de la section).
        const tint = i % 2 ? 'key' : 'accent';
        h.beamMat.uniforms.uColor.value.setHex(a[tint]).lerp(this._tmpColor.setHex(b[tint]), mood.blend);
      });
      for (const f of this.follows) f.light.color.copy(this.heads[f.head].beamMat.uniforms.uColor.value);
      const g = this.grade;
      g.shadow.fromArray(a.grade.shadow).lerp(_p.fromArray(b.grade.shadow), mood.blend);
      g.high.fromArray(a.grade.high).lerp(_p.fromArray(b.grade.high), mood.blend);
      g.sat = (a.grade.sat + (b.grade.sat - a.grade.sat) * mood.blend) * (0.76 + 0.24 * vivid);
      const from = moodGain(this.theme, mood.fromRole);
      tone = from + (moodGain(this.theme, mood.role) - from) * mood.blend;
    }
    // Les instruments les plus actifs sont suivis par une tête sur deux. Une tête garde son
    // instrument un moment (HOLD) tant qu'il joue : suivre le classement image par image la
    // faisait sauter d'un instrument à l'autre. Deux têtes ne suivent jamais le même.
    const dt = Math.min(0.1, Math.max(0, wall - (this._wall ?? wall)));
    this._wall = wall;
    const ranked = spots.filter((s) => s.level > 0.05).sort((p, q) => q.level - p.level);
    const speed = 0.6 + 0.9 * energy + 1.6 * lit.tension; // une montée affole les têtes
    const taken = new Set();
    // Machine unique : les sujets du plan d'abord (seul, il prend les deux poursuites). Elles y sont dès la coupe.
    const leads = this.facade ? spots.filter((s) => s.featured) : [];
    const jumps = new Set();
    for (const [k, i] of leads.length ? FOLLOW_HEADS.entries() : []) {
      const h = this.heads[i];
      const want = leads[k % leads.length];
      if (h.spot !== want) jumps.add(h);
      [h.spot, h.since] = [want, h.spot === want ? h.since : wall];
      taken.add(want);
    }
    for (const i of Object.keys(FOLLOW_RANK).map(Number).sort((a, b) => FOLLOW_RANK[a] - FOLLOW_RANK[b])) {
      const h = this.heads[i];
      if (!h || (leads.length && FOLLOW_HEADS.includes(i))) continue;
      const kept = h.spot && h.spot.level > 0.05 && wall - h.since < HOLD && !taken.has(h.spot);
      if (!kept) {
        // Le plus actif des instruments libres ; s'il y a moins d'instruments que de têtes, comme avant.
        const want = ranked.find((s) => !taken.has(s)) ?? (ranked.length ? ranked[FOLLOW_RANK[i] % ranked.length] : null);
        if (want !== h.spot) [h.spot, h.since] = [want, wall];
      }
      if (h.spot) taken.add(h.spot);
    }
    this.heads.forEach((h, i) => {
      const spot = i % 2 === 1 ? h.spot : null;
      h.level = spot ? spot.level : 0;
      if (spot) {
        h.goal.set(spot.center.x, this.facade ? spot.center.y : 0, spot.center.z);
        if (jumps.has(h)) h.target.copy(h.goal);
      } else {
        // Point qui se promène sur le plateau, d'autant plus vite que la section est intense.
        const a = h.angle + Math.sin(wall * 0.13 * speed + h.phase) * 0.9;
        const r = 0.25 + 0.3 * (0.5 + 0.5 * Math.sin(wall * 0.09 * speed + h.phase * 1.7));
        h.goal.set(Math.sin(a) * r * this.reach.ax, 0, this.rig.position.z + Math.cos(a) * r * this.reach.az);
      }
      // Rotation d'un vrai projecteur motorisé : départ et arrivée en douceur, vitesse au sol
      // bornée (SLEW m/s), réglée sur le temps et non sur le nombre d'images.
      const gap = dir.subVectors(h.goal, h.target).length();
      if (gap > 1e-4) h.target.addScaledVector(dir, Math.min(gap, (this.facade ? BALCONY.slew : SLEW) * dt, gap * (1 - Math.exp(-dt * 3))) / gap);
      dir.copy(h.target).sub(this.rig.position).sub(h.pivot.position);
      // Faisceau un peu plus long que la distance au sol visé (le cône s'y éteint).
      h.throw = dir.length() * 1.15;
      dir.normalize();
      h.pivot.quaternion.setFromUnitVectors(down, dir);
      h.beam.scale.set(h.throw * 0.13, h.throw, h.throw * 0.13);
      h.beamMat.uniforms.uIntensity.value = this.beamGain * (0.45 + 0.7 * energy + 0.6 * pulse) * lit.beams;
      h.lensMat.color.copy(h.beamMat.uniforms.uColor.value).multiplyScalar(2.2 * Math.min(1.5, lit.beams));
    });
    // Les poursuites partent de leur tête et visent le même point que son faisceau ; elles
    // montent quand l'instrument suivi joue et retombent (sans s'éteindre) entre deux phrases.
    for (const f of this.follows) {
      const h = this.heads[f.head];
      // Attaque rapide mais pas instantanée (un projecteur ne claque pas), retombée lente.
      f.level += (h.level - f.level) * (h.level > f.level ? 0.18 : 0.05);
      f.light.position.copy(this.rig.position).add(h.pivot.position);
      f.light.target.position.copy(h.target);
      if (this.filmed && f === this.follows[1]) {
        this.backlight(f, h, dt, jumps.has(h));
        continue;
      }
      if (f === this.follows[1]) {
        this.hallBacklight(f, this.heads[FOLLOW_HEADS[0]], dt, this.cut);
        continue;
      }
      if (this.facade && h.spot) {
        // Assez large pour tout l'instrument.
        const angle = Math.atan((h.spot.size ?? 3) / f.light.position.distanceTo(h.target));
        f.light.angle = jumps.has(h) ? angle : f.light.angle + (angle - f.light.angle) * (1 - Math.exp(-dt * 3));
        if (jumps.has(h)) f.level = h.level;
      }
      // Courbe douce : les dernières marches de l'intensité se gagnent lentement, le plein feu reste rare.
      const x = Math.min(1, f.level * 1.4);
      // Hiérarchie : en plan d'ensemble aussi, la poursuite désigne nettement ceux qui jouent
      // (la base y est retenue, voir plus bas) ; l'œil sait où regarder.
      f.light.intensity = this.followGain * scale('follow') * (0.4 + 0.6 * x * x * (3 - 2 * x)) * Math.min(1.4, lit.beams) * (this.facade ? BALCONY.gain[leads.length > 1 ? 0 : this.follows.indexOf(f)] * (1 - this.wide) + BALCONY.far * this.wide : 1);
    }
    // Base du plateau : en retrait dans les plans d'ensemble (voir SCALE_LIGHT).
    for (const l of this.washes) l.intensity = this.frontGain * scale('front') * house * lit.base;
    const lift = this.facade ? 1 + (BALCONY.base - 1) * this.wide : 1;
    this.key.intensity = scale('key') * house * lit.base * lift;
    this.fill.intensity = scale('fill') * house * lit.base * lift;
    this.sky.intensity = 0.2 * (0.15 + 0.85 * lit.base);
    const mirrored = 0.12 + 0.88 * lit.base; // ce qui se reflète : la salle, et le jour couché sur les verres
    this.scene.environmentIntensity = scale('env') * house * mirrored;
    nodes.realism.uPane.value.copy(this.pane).multiplyScalar(mirrored);
    // Contre-jours : stables (un liseré qui clignote se lirait comme une panne), à peine animés.
    for (const l of this.rims) l.intensity = this.rimGain * scale('rim') * (0.85 + 0.25 * energy + 0.15 * pulse) * lit.rims;
    // Découpe : stable, un peu plus franche en plan serré (le liseré y fait le modelé) ; couleur
    // froide du thème teintée par l'accent de la section, pour l'opposer à la face chaude.
    if (mood) {
      this._tmpColor.setHex(moodFor(this.theme, mood.fromRole).accent).lerp(_c2.setHex(moodFor(this.theme, mood.role).accent), mood.blend);
      this.kickColor.setHex(this.theme.rimCool).lerp(this._tmpColor, 0.3);
    }
    const kick = this.kickGain * scale('kick') * (0.9 + 0.2 * energy) * lit.rims;
    nodes.rimLight.uColor.value.copy(this.kickColor).multiplyScalar(kick);
    for (const d of this.dusts) d.material.uniforms.uTime.value = wall;
    // Les grains prennent la lumière des faisceaux visibles, à proportion de leur éclat.
    const du = this.beamUniforms;
    this.heads.forEach((h, i) => {
      // Même pondération que la brume (beams) : une poursuite est large et brille avec sa
      // flaque au sol ; une tête d'ambiance respire avec la section, en retrait.
      const follow = this.follows.find((f) => f.head === i);
      const apex = du[`uApex${i}`].value;
      apex.copy(this.rig.position).add(h.pivot.position);
      apex.w = Math.cos(follow ? follow.light.angle : 0.13);
      du[`uAxis${i}`].value.set(0, -1, 0).applyQuaternion(h.pivot.quaternion);
      const breath = h.beamMat.uniforms.uIntensity.value / Math.max(this.beamGain, 1e-4);
      const gain = follow ? 2 * (follow.light.intensity / (this.followGain * scale('follow'))) : 0.5 * breath;
      const c = h.beamMat.uniforms.uColor.value;
      du[`uTint${i}`].value.set(c.r, c.g, c.b).multiplyScalar(gain);
    });
    this.backdrop.material.uniforms.uPulse.value = (pulse + 0.6 * energy) * lit.house;
    this.shell.uniforms.uWash.value = this.washGain * scale('wall') * tone * (0.45 + 0.45 * vivid + 0.6 * vivid * vivid + 0.35 * pulse) * (lit.house + 0.6 * lit.surge);
    // Les liserés des estrades sont les veilleuses de la machine : ils restent faiblement allumés dans le noir.
    this.edgeMat.emissiveIntensity = (0.4 + 0.8 * energy + 2 * pulse) * (0.25 + 0.75 * lit.house);
    if (this.filmed) this.film(lit, mood);
    else this.concert(lit, mood);
    // (La salle de concert n'a pas de fenêtre : il y est toujours la même heure.)
    const hours = (this.hours = this.filmed || this.place ? this.hour === undefined ? null : hourAt(this.theme.world, this.hour, this.hours ?? {}) : null);
    if (hours) this.hourly(hours, lit);
    nodes.realism.uAwake.value = 1 - (lit.night ?? 0);
    if (lit.night) this.blackout(lit.night);
    const omen = this.life?.omen?.light;
    if (omen) this.foretold(omen);
    // La lumière principale passe par le motif du lieu (nodes.cookieAt), dans un plan qui lui fait face.
    const { cookie } = nodes;
    cookie.uColor.value.copy(this.key.color).multiplyScalar(this.key.intensity);
    dir.subVectors(this.key.position, this.key.target.position).normalize();
    cookie.uRight.value.crossVectors(UP, dir).normalize();
    cookie.uUp.value.crossVectors(dir, cookie.uRight.value);
    cookie.uTime.value = wall * (this.theme.film?.cookie?.speed ?? 0);
    if (!this.place) {
      this.daylight = 0.3 + 0.7 * lit.base;
      this.air = this.filmed ? this.airAt(HALL_AIR, hours) : null;
      return;
    }
    if (mood) this._tmpColor.setHex(moodFor(this.theme, mood.fromRole).accent).lerp(_c2.setHex(moodFor(this.theme, mood.role).accent), mood.blend);
    else this._tmpColor.setHex(this.theme.accents[0]);
    // Le lieu suit la conduite lumière : le jour baisse avec elle, l'air prend un peu de la section.
    const day = (this.daylight = (0.3 + 0.7 * lit.base) * (1 - 0.95 * (lit.night ?? 0)) * (omen ? omen.sky * (1 - 0.96 * omen.dark) + 0.5 * omen.gold : 1));
    this.air = this.airAt((this.filmed ? this.shot : this.salle).air ?? this.shot.air ?? null, hours); // voir postfxNodes.setAir
    this.scene.fog.color.lerp(this._tmpColor, 0.07).multiplyScalar(day);
    if (hours) this.scene.fog.color.multiply(_c2.setRGB(...hours.sky));
    this.place.update({ wall, day, accent: this._tmpColor, pulse, energy, stir, hours });
  }

  /** Montre ou efface ce qui surplombe le plateau (mode éditeur, vu d'en haut) : pont, gril, conque. */
  setRoof(shown) {
    if (shown === (this.roofed ?? true)) return;
    this.roofed = shown;
    const g = this.rigging;
    const house = !this.filmed && !this.place;
    for (const o of [this.shell.group, this.backdrop, this.rig, g.pipes, g.cables, g.hoists, g.links, g.bags]) o.visible = shown && house;
  }

  /**
   * Garde un point (la caméra) dans le lieu : devant la conque, sous le gril. Côté salle,
   * la conque est ouverte : on peut reculer, jusqu'à ce que la brume avale la scène.
   */
  confine(p) {
    if (this.filmed) {
      p.x = THREE.MathUtils.clamp(p.x, -HALL.half + 1, HALL.half - 1);
      p.z = THREE.MathUtils.clamp(p.z, HALL.back + 0.7, HALL.front - 1);
      p.y = Math.min(p.y, this.grilY - 1.2);
      return;
    }
    const wallR = this.wallRadius;
    const r = Math.hypot(p.x, p.z);
    // La conque couvre 210° : ses bords sont à z = 0,26 × rayon ; au-delà, c'est la salle.
    // De côté, on reste en deçà : du dehors, son bord barrerait l'image. (Fondu : une grue qui passe devant ne saute pas.)
    const limit = THREE.MathUtils.lerp(wallR - 1.5, wallR * 2.2, THREE.MathUtils.smoothstep(p.z / Math.max(r, 1e-3), 0.5, 0.85));
    if (r > limit) {
      p.x *= limit / r;
      p.z *= limit / r;
    }
    p.y = Math.min(p.y, this.grilY - 0.6);
  }

  /**
   * Faisceaux à tracer dans la brume (voir postfxNodes.js) : sommet, axe, couleur,
   * intensité, demi-angle et longueur de chaque tête ; les poursuites donnent en plus
   * leur ombre (carte et matrice), pour que les instruments s'y découpent.
   */
  beams() {
    return this.heads.map((h, i) => {
      const follow = this.follows.find((f) => f.head === i);
      const beam = (h.volume ??= { apex: new THREE.Vector3(), axis: new THREE.Vector3(), color: null, intensity: 0, angle: 0, length: 0, shadow: null });
      beam.apex.copy(this.rig.position).add(h.pivot.position);
      beam.axis.set(0, -1, 0).applyQuaternion(h.pivot.quaternion);
      beam.color = h.beamMat.uniforms.uColor.value;
      // Une poursuite est aussi large que sa flaque au sol et brille avec elle.
      // Têtes d'ambiance : même respiration que leurs cônes (énergie de la section, battue), en retrait.
      const breath = h.beamMat.uniforms.uIntensity.value / Math.max(this.beamGain, 1e-4);
      beam.intensity = (this.filmed ? (follow ? this.shot.volume : 0) : 1) * this.volumeGain * (follow && this.facade ? BALCONY.beam : 1) * (follow ? follow.light.intensity / (this.followGain * atScale('follow', this.wide)) : 0.3 * breath);
      beam.angle = follow ? follow.light.angle : 0.13;
      if (follow === this.follows[1]) {
        const look = this.filmed || this._rose ? this.shot : this.salle;
        beam.apex.copy(follow.light.position);
        beam.axis.subVectors(follow.light.target.position, follow.light.position).normalize();
        beam.color = follow.light.color;
        beam.intensity = Math.max(look.volume, this._rose ? this.finaleAir ?? 0 : 0) * this.volumeGain * BALCONY.beam * 4 * (follow.light.intensity / this.leak / look.back.power);
        beam.length = 34;
        // (La brume dilue un faisceau dès sa lentille ; celui-ci n'y entre qu'après la rosace, loin de la lampe.)
        if (this._rose) [beam.length, beam.intensity] = [70, beam.intensity * (this.filmed ? 1.2 : 0.3) * ROSE_LAMP.air * (this.theme.world === 'neon' ? 0.45 : 1) * (this._roseAir ?? 1)];
        beam.shadow = follow.light.castShadow ? follow.light.shadow : null;
        beam.pane = this.slide.plane;
        beam.hub = this._rose ? this.slide.view?.model : null;
        return beam;
      }
      beam.length = h.throw * 1.3;
      beam.shadow = follow && follow.light.castShadow ? follow.light.shadow : null;
      return beam;
    });
  }

  /**
   * Met à jour la sonde de reflets (à appeler avant les autres rendus). Le sol y est
   * rendu sans son reflet miroir (calculé pour la caméra principale), et sans
   * faisceaux ni poussières, qui noieraient l'image vue de l'intérieur.
   */
  /**
   * Cartes d'ombres. Les poursuites, qui font les ombres nettes et tournent, sont redessinées
   * à chaque image (de près, celle de devant ; le contre-jour, dont l'ombre tombe derrière ou devant la machine, une sur deux) : espacées, l'ombre de ce qui bouge vite avançait par bonds (une bille à
   * 5 m/s saute de 20 à 30 cm sur l'estrade). La lumière d'ensemble, faible (ses ombres sont à
   * peine visibles) et qui couvre toute la scène, une image sur quatre (jamais celle de la sonde, voir renderProbe).
   */
  scheduleShadows() {
    const n = (this.shadowFrame = (this.shadowFrame ?? 0) + 1);
    this.keyArea.uFrame.value = n % 64;
    this.key.shadow.autoUpdate = false;
    this.key.shadow.needsUpdate = n % 4 === 0 || !this.key.shadow.map;
    // (De loin, une bille avance de deux ou trois pixels par image : les deux poursuites se relaient, chacune une image sur deux.)
    const relay = this.wide > 0.6 && !this.cut;
    this.follows.forEach((f, i) => {
      f.light.shadow.autoUpdate = false;
      f.light.shadow.needsUpdate = this.cut || (!relay && i === 0) || i % 2 === n % 2 || !f.light.shadow.map;
    });
  }

  /**
   * Pièces de moins d'un mètre de rayon : la sonde ne sert qu'aux reflets flous (lumière
   * ambiante, métaux mats), où seuls comptent les grands volumes et les lumières. Vues du milieu
   * du plateau, mais chacune coûte un appel de rendu par face. La sonde s'en passe. Liste
   * refaite de temps en temps (l'ensemble change d'un morceau à l'autre).
   */
  probeClutter() {
    if (this.clutter && (this.clutterAge = (this.clutterAge ?? 0) + 1) < 120) return this.clutter;
    this.clutterAge = 0;
    const sphere = new THREE.Sphere();
    const list = (this.clutter = []);
    this.scene.traverseVisible((o) => {
      if (!o.isMesh || o.isInstancedMesh || o.layers.isEnabled(PROBE_LAYER)) return;
      const g = o.geometry;
      if (!g.boundingSphere) g.computeBoundingSphere();
      sphere.copy(g.boundingSphere).applyMatrix4(o.matrixWorld);
      // Un néon tout contre la sonde y occupe un quart du ciel : la scène entière prenait son reflet
      // (de grandes taches vertes sur le plancher, sous le filet du portique des cloches).
      const m = o.material;
      const glows = m.emissive && m.emissiveIntensity > 0 && Math.max(m.emissive.r, m.emissive.g, m.emissive.b) > 0.05;
      const beside = sphere.radius < 4 && sphere.center.distanceTo(this.probePosition) < 7;
      if (sphere.radius < 1 || (glows && beside)) list.push(o);
    });
    return list;
  }

  useStudio() {
    this.scene.environment = this.studio;
    nodes.room.uShare.value = 0;
  }

  /** @param faces faces à rendre d'un coup, hors cadence (rodage) ; par défaut, la cadence normale. */
  renderProbe(faces) {
    // (Qualité basse : l'atelier garde la sonde faite au rodage ; les reflets du studio sont ceux de la salle.)
    if (!this.probeFaces && !(this.filmed && faces && !RAW)) return;
    // Une face toutes les huit images : chaque face se fond dans l'ancienne (ReflectionProbe),
    // l'éclairage réfléchi suit donc en douceur, pour huit fois moins d'appels de rendu.
    // L'image la moins chargée en ombres (scheduleShadows) : paire, donc une poursuite au plus, et sans la lumière d'ensemble.
    if (faces === undefined) {
      if ((this.shadowFrame ?? 0) % 8 !== 2) return;
      faces = this.probeFaces;
    }
    const hidden = [...this.dusts, ...this.heads.map((h) => h.beam), ...this.probeClutter()];
    const visible = hidden.map((o) => o.visible);
    hidden.forEach((o) => (o.visible = false));
    // Pas de cartes d'ombres pendant la sonde : elles se dessineraient sans les petites pièces
    // masquées ci-dessus, et leurs ombres disparaîtraient une image sur trois (elles sautaient
    // sur les tubes, image figée). Elles se font au rendu principal, tout étant visible.
    const shadows = [this.key.shadow, ...this.follows.map((f) => f.light.shadow)];
    const due = shadows.map((s) => s.needsUpdate);
    const renderer = this.probe.renderer;
    const dueAll = renderer.shadowMap.needsUpdate;
    for (const s of shadows) s.needsUpdate = false;
    renderer.shadowMap.needsUpdate = false;
    const fresh = this.probe.update(this.scene, this.probePosition, faces);
    // (Le studio fixe n'est pas une pièce : il se lit toujours à l'infini.)
    if (fresh) {
      const { uLow, uHigh, uEye, uShare } = nodes.room;
      uEye.value.copy(this.probePosition);
      if (this.filmed) {
        uLow.value.set(-HALL.half, 0, HALL.back);
        uHigh.value.set(HALL.half, this.grilY, HALL.front);
      } else {
        const r = this.wallRadius;
        uLow.value.set(-r, 0, -r);
        uHigh.value.set(r, this.grilY, r * 2.2);
      }
      uShare.value = 1;
    }
    shadows.forEach((s, i) => (s.needsUpdate = due[i]));
    renderer.shadowMap.needsUpdate = dueAll;
    hidden.forEach((o, i) => (o.visible = visible[i]));
    if (fresh) this.scene.environment = fresh;
  }

  /**
   * Centre chaque couche de poussières un peu devant la caméra et les fond selon l'ouverture
   * du plan (wide : 0 = serré, 1 = ensemble). Une fois par image.
   */
  followCamera(camera) {
    const w = this.wide;
    // Liseré : la verticale du monde vue de la caméra (pour l'éteindre sur ce qui regarde en haut).
    nodes.rimLight.uUp.value.set(0, 1, 0).transformDirection(camera.matrixWorldInverse);
    this.dusts.forEach((d, i) => {
      const u = d.material.uniforms;
      camera.getWorldDirection(u.uCenter.value).multiplyScalar(u.uBox.value * 0.4).add(camera.position);
      const k = i === 0 ? 1 - w : w;
      u.uOpacity.value = k * k * (3 - 2 * k);
    });
  }

  /** Sonde, cartes d'ombres et gains des lumières (les mêmes à toutes les qualités). */
  setGains() {
    // Sonde de reflets : une face de cube toutes les huit images (renderProbe) ; aucune en scène brute (?raw).
    this.probeFaces = RAW ? 0 : 1;
    this.probe.setSize(256);
    if ((!this.probeFaces && !(this.filmed && !RAW)) || !this.probe.filtered) this.useStudio();
    // Trois cartes d'ombres : 4K pour la lumière d'ensemble, 2K pour les deux poursuites.
    for (const light of [this.key, ...this.follows.map((f) => f.light)]) {
      light.castShadow = true;
      // Le gobo est projeté par la matrice d'ombre : sans carte d'ombres, pas de gobo.
      if (light !== this.key && light !== this.follows[1].light) light.map = light.castShadow && !this.filmed && !this.place ? this.gobo : null;
      // WebGPURenderer redimensionne lui-même la carte à la taille demandée.
      light.shadow.mapSize.setScalar(light === this.key ? 4096 : 2048);
    }
    this.followGain = 7;
    this.frontGain = 1;
    this.rimGain = 1.4;
    // Le liseré ne vaut que sur un filet d'un ou deux pixels (Fresnel au cube × côté) : il lui
    // faut un gain élevé pour s'y lire, sans rien éclairer d'autre (réglé à l'œil, plans de la démo).
    this.kickGain = 16;
    this.washGain = 7;
    this.beamGain = 0.05;
    // Faisceaux tracés dans la brume (postfxNodes.js) : les cônes lumineux des têtes ne servent plus.
    // Pondéré par la diffusion vers l'avant (postfxNodes.js). La brume s'ajoute partout où passe
    // une lumière : à 0,22, elle voilait les noirs de toute l'image (2 % les plus sombres à 0,08
    // de luminance au lieu de 0,02) et la délavait.
    this.volumeGain = 0.14;
    for (const h of this.heads) h.beam.visible = false;
  }
}
