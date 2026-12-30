import { spill } from '../render/spill.js';
import { noteLight } from '../render/noteLight.js';
import { Encore } from './encore.js';
import { leaders, leading } from '../core/leader.js';
import { earOf } from '../core/towerShots.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { VIEWS } from '../views/instrumentViews.js';
import { PassesView } from '../views/passesView.js';
import { TowerView } from '../views/towerView.js';
import { RosaceView } from '../views/rosaceView.js';
import { AirView } from '../views/airView.js';
import { riserDuty, PIT } from '../models/trunks.js';
import { TRENCH } from '../models/trench.js';
import { TrunksView } from '../views/trunksView.js';
import { Environment, ROSE_LAYER } from './environment.js';
import { theme } from '../core/theme.js';
import { hitPulse } from '../models/drums.js';
import { analyzeSong, deployAt, sectionAt } from '../core/sections.js';
import { updateVoices, voiceOnsets } from '../core/voices.js';
import { planShow, setFall, showAt } from '../core/show.js';
import { LEVEL } from '../core/filming.js';
import { planStir, stirAt } from '../core/stir.js';
import { clockOf } from '../core/hours.js';
import { gustAt, planGusts } from '../core/gust.js';
import { CascadeView } from '../views/cascadeView.js';
import { solidTriangles } from './solids.js';
import { homesOf } from '../models/cascade.js';
import { deckTop, floorHalo, riserBlock, roundedBox, rod } from '../views/parts.js';
import { mat } from '../render/materials.js';
import { RIDE } from '../models/ride.js';
import { Kit, boltCircle, turn } from '../views/machineKit.js';
import { cutDeck, ditchMeshes, floorDitches, piercedFloor } from '../views/trenchView.js';
import { buildProps, buildTape } from '../views/backstage.js';
import { lowerBound, lerp, drain, sliced, spreadOf } from '../core/util.js';
import { grainAll } from '../views/grain.js';
import { freezeStatic, batchStage, dropUnusedUV, look, GHOST_LAYER } from './freeze.js';
import { poolSeries, sleep } from './pools.js';
import { weldSteps } from '../views/weld.js';
import { simplifyFar } from '../render/lod.js';
import { StageEdit } from './editPose.js';
import { ClippingGroup } from 'three/webgpu';
import { RAW, WEBGPU, gpuRenderer, NodePostFX, nodes } from '../render/gpu.js';
import { elastic } from '../views/squash.js';
import { creatures } from '../views/creatureSkin.js';
import { updateWorld } from '../render/worldPoses.js';
import { withAsyncPipelines, checkInternals, leanPrevious } from '../render/threeInternals.js';
import { cullSeries, measureShapes } from '../render/inView.js';

/**
 * La qualité ne règle que deux résolutions (matières, lumières, ombres et effets sont les mêmes partout) :
 *  - `scene` : pixels de scène calculés à chaque image (matières, ombres, occlusion, reflets) ;
 *  - `output` : pixels de l'image que l'anticrénelage en reconstruit, en cumulant les précédentes (mise au net, flous et
 *    étalonnage se paient à ce prix), deux au plus par pixel de page.
 * « Haute » tient plus de soixante images par seconde dans toutes les ambiances (M1 Max, 30/12/2026) ; « maximale » est le
 * réglage d'avant, pour un film ou une machine plus rapide.
 */
const QUALITY = {
  max: { output: 4.3e6, scene: 2048 * 1152 },
  high: { output: 3.2e6, scene: 1.1e6 },
  medium: { output: 2.6e6, scene: 0.8e6 },
  low: { output: 2.2e6, scene: 0.5e6 },
};
const PIXELS = 2; // par pixel de page, au plus

const LAMP_POOL = 4;
/** La salle où tombent les billes de la rosace, et où elles vont (models/cascade.js). */
export function roomOf(ensemble, wallR) {
  if (!ensemble.tower) return { bounds: [-wallR, wallR, -wallR, wallR], round: wallR, homes: homesOf(ensemble) };
  const wall = Math.max(ensemble.tower.half + 6, 16);
  return { bounds: [-wall, wall, -12, wall] };
}
const THREADED = typeof Worker !== 'undefined';
const _lamp = new THREE.Vector3();
/** (m) Profondeur, sous le plancher, où la scène suivante est rodée (voir Stage.relay). */
const UNDER = 60;

/** Temps de pose du flou de mouvement : 1/48 s, l'obturateur à 180° d'une caméra à 24 images/s. */
const SHUTTER = 1 / 48; // (la moitié sert : les billes volent vite, et il faut les voir)
/** Focale de référence (champ vertical, degrés) : celle des cadrages du réalisateur et de la vue libre. */
const BASE_FOV = 40;

/** Boîte englobante des pièces solides (sans effets lumineux ni maillages instanciés). */
function solidBox(root) {
  const box = new THREE.Box3();
  const part = new THREE.Box3();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.userData.fx) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    box.union(part.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld));
  });
  return box;
}

/** Matières des tranchées vitrées (trenchView.js), partagées par tout le morceau. */
const ditchMats = () => {
  const { form, haze } = theme();
  const glass = mat.floorGlass();
  // (Dans un autre monde que l'atelier, la vitre prend le ton du lieu et sa lampe veille : un liséré, pas une bande de néon.)
  if (form) {
    glass.color.setHex(haze).lerp(new THREE.Color(0xffffff), 0.1);
    Object.assign(glass, { opacity: 0.1, roughness: 0.32, envMapIntensity: 0.25, specularIntensity: 0.2 });
  }
  return { liner: mat.gunmetal(), light: mat.glow(0xffb866, form ? 0.35 : 1.6), brass: form ? mat.gunmetal() : mat.brass(), glass };
};

/** Pieds des tubes de verre qui percent le plateau de l'instrument k (scène) : { at, ball, open } ; `open` : une rigole passe dessous. */
const deckMouths = (ensemble, k) => {
  const riser = ensemble.instruments[k].riser ?? 0;
  const out = [];
  if (riser <= PIT + 0.05) return out;
  for (const l of ensemble.trunks?.lines ?? []) {
    if (l.instrument !== k || !l.riser || l.reservoir) continue;
    const pts = l.riser.points;
    const ditch = l.channel && !l.channel.climb.overDeck;
    const inlet = l.kind === 'feed' ? pts[0] : pts[pts.length - 1];
    const ends = [{ at: inlet, open: ditch }];
    if (l.kit) ends.push({ at: pts[pts.length - 1], open: !!l.sink?.flat });
    for (const e of ends) if (Math.abs(e.at[1] - riser) < 0.03) out.push({ ...e, ball: l.ballRadius });
  }
  return out;
};

/**
 * Tout ce qui creuse le plateau de l'instrument k : les caniveaux, de la face de son estrade au pied de
 * ses machines et du grand huit de la batterie à son sommier, et un puits sous chaque tube qui n'en a pas.
 */
const deckRuns = (ensemble, k, mouths) => [
  ...(ensemble.trunks?.lines ?? []).filter((l) => l.instrument === k && l.channel && !l.channel.climb.overDeck).map((l) => ({ flat: [l.channel.climb.port, ...l.channel.climb.inside], ball: l.ballRadius })),
  ...(ensemble.trunks?.exchanges ?? []).filter((x) => x.from.instrument === k && x.leave?.deck && x.balls.length).map((x) => ({ flat: [...x.leave.deck, [x.leave.at[0], x.leave.y, x.leave.at[1]]], ball: x.ball })),
  ...(ensemble.trunks?.lines ?? []).filter((l) => l.instrument === k && l.sink?.flat && l.balls.length).map((l) => ({ flat: l.sink.flat, ball: l.ballRadius })),
  // De la réserve d'une rangée à sa colonne de montée, deux pas à côté.
  ...(ensemble.trunks?.lines ?? []).filter((l) => l.instrument === k && l.reservoir && l.riser && (ensemble.instruments[k].riser ?? 0) > PIT + 0.05).map((l) => {
    const [a, b] = [l.reservoir.at, l.riser.points[0]];
    const f = ensemble.instruments[k].footprint;
    const along = (b[0] - a[0]) * Math.cos(f.yaw) - (b[2] - a[2]) * Math.sin(f.yaw);
    const y = ensemble.instruments[k].riser - TRENCH.depth;
    return { flat: [[a[0], y, a[2]], [a[0] + along * Math.cos(f.yaw), y, a[2] - along * Math.sin(f.yaw)], [b[0], y, b[2]]], ball: l.ballRadius };
  }),
  ...mouths.filter((m) => !m.open).map((m) => ({ flat: [0, 1].map(() => [m.at[0], m.at[1] - PIT + m.ball + 0.03, m.at[2]]), ball: m.ball - 0.016 })),
];

/** Embase de laiton d'un tube de verre qui traverse le plateau : une platine vissée et un col, autour de l'ouverture. */
function mouthMeshes(mouths) {
  if (!mouths.length) return [];
  const kit = new Kit();
  const brass = mat.brass();
  const steel = mat.steel();
  for (const { at } of mouths) {
    const R = RIDE.tube + 0.002;
    const m = new THREE.Matrix4().setPosition(at[0], at[1], at[2]);
    kit.add(brass, turn([[R, 0.002], [R + 0.038, 0.002], [R + 0.038, 0.007], [R + 0.035, 0.01], [R + 0.012, 0.012], [R + 0.007, 0.018], [R + 0.007, 0.044], [R + 0.004, 0.048], [R, 0.048], [R, 0.002]], { segments: 44 }), m);
    kit.add(steel, boltCircle(6, R + 0.023, 0.012, 0.004), m);
  }
  const group = new THREE.Group();
  kit.build(group, 'embases');
  return [group];
}

/**
 * Monte chaque instrument de l'ensemble sur un élévateur (groupe déplacé verticalement
 * pour l'entrée en scène) : sa vue, son estrade s'il est sur un gradin, et le liseré au
 * sol dans la couleur de sa piste principale (identité de l'instrument). Sans rendu :
 * utilisé aussi par le détecteur d'interpénétrations (tools/collide.mjs).
 * @returns { lifts, views, hatches: [{ height, halo }] }
 */
export function mountInstruments(ensemble, trackColors, content, options) {
  return drain(mountSteps(ensemble, trackColors, content, options));
}

/** Le même montage, par étapes (voir `sliced` dans util.js) : un instrument à la fois. */
export function* mountSteps(ensemble, trackColors, content, { freeze = true, ceiling = null, battens = null, rig = null } = {}) {
  const lifts = ensemble.instruments.map(() => {
    const lift = new THREE.Group();
    content.add(lift);
    return lift;
  });
  const views = [];
  for (const [k, inst] of ensemble.instruments.entries()) {
    views.push(new VIEWS[inst.kind](inst.model, trackColors, lifts[k]));
    yield;
  }
  for (const lift of lifts) {
    grainAll(lift);
    yield;
  }
  const ditch = ditchMats();
  const hatches = views.map((view, k) => {
    const inst = ensemble.instruments[k];
    if (inst.kind === 'balls') {
      const box = solidBox(lifts[k]);
      return { height: Number.isFinite(box.max.y) ? box.max.y + 0.1 : 4, halo: null };
    }
    const root = view.group ?? view.content;
    // Coulisses posées sur l'estrade (coins avant) : dans le repère de l'instrument, elles montent avec lui.
    if (inst.deckProps?.length) root.add(buildProps(inst.deckProps));
    const saved = [root.position.clone(), root.quaternion.clone()];
    root.position.set(0, 0, 0);
    root.quaternion.identity();
    root.updateMatrixWorld(true);
    const local = solidBox(root);
    root.position.copy(saved[0]);
    root.quaternion.copy(saved[1]);
    const halfX = (local.max.x - local.min.x) / 2 + 0.15;
    const halfZ = (local.max.z - local.min.z) / 2 + 0.15;
    const center = local.getCenter(new THREE.Vector3()).setY(0).applyQuaternion(root.quaternion).add(root.position).setY(0);
    const color = trackColors[inst.mainTrack] ?? new THREE.Color(0x49d8ff);
    // Estrade : l'instrument est posé dessus, elle monte avec lui à son entrée.
    const riser = inst.riser ?? 0;
    // Estrade en porte-à-faux (gradins superposés, voir arranger.js) : un massif à l'arrière,
    // posé au sol, et le devant du plateau en console au-dessus du gradin de devant.
    const g = inst.footprint;
    const over = inst.overhang && g ? Math.min(inst.overhang, 2 * g.halfD - 0.6) : 0;
    let rear = null;
    const mouths = deckMouths(ensemble, k);
    const runs = deckRuns(ensemble, k, mouths);
    if (mouths.length) lifts[k].add(...mouthMeshes(mouths));
    const carved = (parts, volume) => {
      const group = new THREE.Group();
      group.add(...parts);
      const meshes = runs.length && cutDeck(group, volume, runs, ditch);
      lifts[k].add(...parts);
      if (meshes) lifts[k].add(meshes);
    };
    if (riser > 0 && over) {
      root.position.y += riser + 0.003;
      const yaw = g.yaw;
      const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
      const across = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
      const c0 = new THREE.Vector3(g.center[0], 0, g.center[1]);
      const rearHalf = g.halfD - over / 2;
      const rc = c0.clone().addScaledVector(fwd, -over / 2);
      // Charpente ouverte (pieds contreventés), sans croix sur la face avant.
      const block = riserBlock(g.halfW, rearHalf, riser, 1, { openFront: true, bare: true });
      block.position.copy(rc);
      block.quaternion.copy(root.quaternion);
      // Plateau en console : même dessus que le massif, 25 cm d'épaisseur.
      const deck = roundedBox(2 * g.halfW, 0.25, over + 0.02, 0.03, mat.gunmetal());
      deck.position.copy(c0).addScaledVector(fwd, g.halfD - over / 2).setY(riser - 0.125);
      deck.quaternion.copy(root.quaternion);
      deck.castShadow = deck.receiveShadow = true;
      // Parquet d'un seul tenant sur le massif et sa console.
      const boards = deckTop(2 * g.halfW - 0.08, 2 * g.halfD - 0.08, riser + 0.002, 0.05);
      boards.position.copy(c0);
      boards.quaternion.copy(root.quaternion);
      carved([block, deck, boards], { center: g.center, yaw, halfW: g.halfW, halfD: g.halfD, y1: riser });
      // Consoles d'acier ancrées dans la face du massif, au-dessus de l'allée (jamais au-dessus du gradin de devant).
      const face = c0.clone().addScaledVector(fwd, g.halfD - over);
      const steel = mat.steel();
      const n = Math.max(2, Math.round((2 * g.halfW) / 1.4));
      for (let i = 0; i <= n; i++) {
        const along = -g.halfW + 0.15 + ((2 * g.halfW - 0.3) * i) / n;
        const base = face.clone().addScaledVector(across, along);
        lifts[k].add(rod(base.clone().setY(riser - 0.85), base.clone().addScaledVector(fwd, 0.55).setY(riser - 0.25), 0.035, steel, 10));
      }
      rear = { center: [rc.x, rc.z], yaw, halfW: g.halfW, halfD: rearHalf };
    } else if (ensemble.tower) {
      root.position.y += riser + 0.003; // sur un plancher du bâti (voir towerView.js)
    } else if (riser > 0) {
      root.position.y += riser + 0.003;
      const block = riserBlock(halfX + 0.2, halfZ + 0.2, riser, inst.estrade ?? 0);
      block.position.copy(center);
      block.quaternion.copy(root.quaternion);
      carved([block], { center: [center.x, center.z], yaw: new THREE.Euler().setFromQuaternion(root.quaternion, 'YXZ').y, halfW: halfX + 0.2, halfD: halfZ + 0.2, y1: riser });
    }
    root.updateMatrixWorld(true);
    const box = solidBox(lifts[k]);
    const height = Number.isFinite(box.max.y) ? box.max.y + 0.1 : 4;
    if (ensemble.tower) return { height, halo: null, block: null, solids: [] }; // ses lisières l'identifient
    // Liseré au sol (autour de l'estrade s'il y en a une) : il identifie l'instrument,
    // s'avive quand il joue et éclate pendant qu'il sort du sol.
    const pad = riser > 0 ? 0.35 : 0;
    // Porte-à-faux : le liseré au sol entoure le massif seulement.
    const halo = rear ? floorHalo(rear.halfW, rear.halfD, color) : floorHalo(halfX + pad, halfZ + pad, color);
    if (rear) halo.position.set(rear.center[0], 0.006, rear.center[1]);
    else halo.position.copy(center).setY(0.006);
    halo.quaternion.copy(root.quaternion);
    content.add(halo);
    // Emprise réelle de l'estrade (le réseau d'air s'y raccorde, voir airView.js).
    const block = rear
      ? { ...rear, top: riser, legs: false }
      : riser > 0
        ? { center: [center.x, center.z], yaw: new THREE.Euler().setFromQuaternion(root.quaternion, 'YXZ').y, halfW: halfX + 0.2, halfD: halfZ + 0.2, top: riser, legs: (inst.estrade ?? 0) === 1 && riser >= 0.3 }
        : null;
    // Volumes pleins de l'estrade (le réseau y cache ses billes, voir trunksView.js) : le
    // massif, et le plateau en console d'un gradin superposé.
    const solids = [];
    if (block) solids.push({ ...block, y0: 0, y1: riser });
    if (rear) {
      const fwd = [Math.sin(g.yaw), Math.cos(g.yaw)];
      solids.push({ center: [g.center[0] + fwd[0] * (g.halfD - over / 2), g.center[1] + fwd[1] * (g.halfD - over / 2)], yaw: g.yaw, halfW: g.halfW, halfD: over / 2 + 0.01, y0: riser - 0.25, y1: riser });
    }
    return { height, halo, block, solids };
  });
  // Pièces fixes fusionnées par matériau (voir freeze.js) : beaucoup moins d'appels de rendu.
  let frozen = 0;
  yield;
  if (freeze)
    for (const [k, view] of views.entries()) {
      const inst = ensemble.instruments[k];
      const times = Array.from({ length: 8 }, (_, i) => inst.start + ((i + 0.5) / 8) * (inst.end - inst.start));
      frozen += freezeStatic(lifts[k], view, view.group ?? view.content, (t) => view.update(t), times);
      yield;
    }
  // Canons de passe : montés après la fusion (leurs fûts bougent), sur l'élévateur de l'instrument qui tire.
  const passView = ensemble.passes?.cannons.length ? new PassesView(ensemble.passes, trackColors, lifts, content, { ceiling, rig, air: ensemble.air }) : null;
  yield;
  // Réseau de tuyaux de verre qui relie les instruments à la tour : fixe, dans le repère de la scène.
  const trunkView = ensemble.trunks?.lines.length ? yield* TrunksView.steps(ensemble.trunks, trackColors, content, { estrades: hatches.flatMap((h) => h.solids ?? []) }) : null;
  // Machines des rangées : leurs vis et leurs roues ne tournent que quand une bille y passe.
  if (ensemble.trunks)
    views.forEach((v, k) => {
      const machines = v.rowView?.machines;
      if (!machines) return;
      const lines = ensemble.trunks.lines.filter((l) => l.instrument === k);
      machines.drive = { feed: riserDuty(lines.find((l) => l.kind === 'feed')), back: riserDuty(lines.find((l) => l.kind === 'back')) };
    });
  // Réseau d'air comprimé (voir air.js) : fixe, dans le repère de la scène.
  const airView = ensemble.air ? new AirView(ensemble.air, trackColors, content, { ceiling, battens, blocks: hatches.map((h) => h.block), batteries: ensemble.passes?.batteries }) : null;
  yield;
  // Coulisses sur le plateau : étagères, flight cases, palettes, établis (fixes, déjà fusionnés).
  const stageProps = ensemble.props?.length ? buildProps(ensemble.props) : null;
  if (stageProps) content.add(stageProps);
  // Repères de scotch au sol, aux coins des estrades et des grands objets (sur un vrai plancher de scène seulement).
  if (ensemble.trunks && !theme().form) content.add(buildTape([...ensemble.instruments.map((i) => i.footprint).filter(Boolean), ...(ensemble.props ?? [])]));
  yield;
  if (freeze && airView) {
    // Réseau d'air : conduites, brides, suspentes et cuves fusionnées par matière.
    const t0 = Math.min(...ensemble.instruments.map((i) => i.start));
    const t1 = Math.max(...ensemble.instruments.map((i) => i.end));
    frozen += freezeStatic(airView.group, airView, airView.group, (t) => airView.update(t), Array.from({ length: 6 }, (_, i) => t0 + ((i + 0.5) / 6) * (t1 - t0)));
    yield;
  }
  if (freeze && trunkView) {
    // Le réseau compte des centaines de pièces fixes (bâtis, capots, tuyaux) : fusionnées aussi.
    const t0 = Math.min(...ensemble.instruments.map((i) => i.start));
    const t1 = Math.max(...ensemble.instruments.map((i) => i.end));
    const times = Array.from({ length: 8 }, (_, i) => t0 + ((i + 0.5) / 8) * (t1 - t0));
    frozen += freezeStatic(trunkView.group, trunkView, trunkView.group, (t) => trunkView.update(t), times);
    yield;
  }
  // Machine unique (voir tower.js) : son bâti est déjà fusionné, seules ses billes et ses lisières bougent.
  const towerView = ensemble.tower ? new TowerView(ensemble, trackColors, content, lifts) : null;
  const rosaceView = ensemble.rosace ? new RosaceView(ensemble.rosace, trackColors, content, { grooves: airView?.items.map((i) => i.route) }) : null;
  if (rosaceView) rosaceView.encore = new Encore(ensemble, trackColors);
  const cascadeView = rosaceView && THREADED ? new CascadeView(ensemble.rosace, trackColors, content) : null;
  yield;
  // Tout ce qui relie les instruments, sous une seule racine : le mode éditeur l'escamote sous le plancher.
  const net = new THREE.Group();
  net.name = 'réseau';
  if (!ensemble.tower) {
    const own = new Set([...lifts, ...hatches.map((h) => h.halo)]);
    net.add(...content.children.filter((o) => !own.has(o)));
  }
  content.add(net);
  // Puis tout le plateau d'un coup : pièces fixes et mobiles de même apparence, d'un
  // instrument à l'autre, en un seul maillage chacune (voir batchStage).
  let batch = null;
  let pools = null; // séries de pièces identiques, d'un instrument à l'autre (voir pools.js)
  if (freeze) {
    const span = (inst) => Array.from({ length: 8 }, (_, i) => inst.start + ((i + 0.5) / 8) * (inst.end - inst.start));
    const entries = views.map((view, k) => ({ root: lifts[k], view, probe: (t) => view.update(t), times: span(ensemble.instruments[k]) }));
    const whole = { start: Math.min(...ensemble.instruments.map((i) => i.start)), end: Math.max(...ensemble.instruments.map((i) => i.end)) };
    if (trunkView) entries.push({ root: trunkView.group, view: trunkView, probe: (t) => trunkView.update(t), times: span(whole) });
    if (airView) entries.push({ root: airView.group, view: airView, probe: (t) => airView.update(t), times: span(whole) });
    if (stageProps) entries.push({ root: stageProps });
    for (const root of towerView?.fixed ?? []) entries.push({ root });
    // Batteries de lanceurs : des centaines de pièces (tiges, bagues, fûts), une matrice chacune.
    if (passView)
      for (const v of passView.batteries)
        for (const root of [v.hatch, v.group]) entries.push({ root, view: passView, probe: (t) => passView.update(t), times: span(whole) });
    batch = batchStage(content, entries);
    yield;
    const loose = [...(passView?.pools ?? []), ...(towerView ? [...towerView.pools, { pool: towerView.mintPool }] : [])];
    for (const { pool } of loose) entries.push({ root: pool.balls }, { root: pool.trails });
    pools = poolSeries(content, entries, look, GHOST_LAYER);
    yield;
  }
  return { lifts, views, hatches, frozen, passView, trunkView, airView, towerView, rosaceView, cascadeView, batch, pools, net };
}

/** Couleur `c` telle qu'une laque peut la rendre : plus dense, moins claire qu'un écran. */
const pigment = (out, c) => out.setRGB(...[c.r, c.g, c.b].map((v) => 0.012 + 0.74 * v ** 1.45));

/** Scène brute (?raw, voir gpu.js) : même interface que la chaîne d'effets, mais rendu direct de la scène. */
class RawRender {
  constructor(renderer, scene, camera) {
    Object.assign(this, { renderer, scene, camera });
  }
  setSize() {}
  setMotion() {}
  setFocus() {}
  setScale() {}
  render() {
    this.renderer.render(this.scene, this.camera);
  }
}

/** Scène Three.js : construit les objets à partir d'une chorégraphie et les pose à l'instant t. */
const SHOWER = 0.55; // douche de couleur sur l'instrument qui joue, dans un plan d'ensemble (postfxNodes.js, `spotHue`)

export class Stage {
  constructor(container) {
    this.container = container;
    const renderer = (this.renderer = gpuRenderer);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoftShadowMap a disparu de three (r182) : PCF est désormais filtré en douceur
    // AgX : les hautes lumières saturées (lames, rayons, tubes) pâlissent vers le blanc au
    // lieu de virer au fluo comme avec ACES.
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = this.exposure = 1.5;
    // Tout ce qui passe sous le sol est découpé : les instruments en sortent à leur entrée.
    const ground = [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.001)];
    container.appendChild(renderer.domElement);
    checkInternals(renderer, THREE.REVISION);

    const scene = (this.scene = new THREE.Scene());
    // Chaque image dessine la scène plusieurs fois (ombres, sonde, image) : les matrices du
    // monde sont mises à jour une seule fois, au début de render().
    scene.matrixWorldAutoUpdate = false;
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 250);
    this.camera.position.set(0, 7, 12);
    this.camera.layers.enable(ROSE_LAYER);
    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.autoRotate = false;
    this.controls.autoRotateSpeed = 0.35;
    this.controls.maxPolarAngle = LEVEL;
    this.flying = false; // vue libre à la première personne (ui/fly.js) : elle oriente la caméra elle-même

    // Décor (sol, lumières, projecteurs) et post-traitement (chaîne d'effets, ou scène brute).
    this.environment = new Environment(renderer, scene);
    this.post = NodePostFX ? new NodePostFX(renderer, scene, this.camera, this.environment) : new RawRender(renderer, scene, this.camera);
    this.pulse = 0;
    this.time = 0;
    this._last = { wall: 0, time: 0, eye: new THREE.Vector3() };

    this.content = new THREE.Group();
    // WebGPURenderer n'a pas de plans de coupe globaux : un groupe de coupe les porte.
    this.clipGroup = new ClippingGroup();
    this.clipGroup.clippingPlanes = ground;
    this.clipGroup.add(this.content);
    scene.add(this.clipGroup);
    // Lumières réservées aux instruments : toujours présentes (nombre constant, donc pas
    // de recompilation des shaders), confiées chaque image aux lampes les plus vives.
    this.lampPool = Array.from({ length: LAMP_POOL }, () => {
      const light = new THREE.PointLight(0xffffff, 0, 8, 1.6);
      light.userData.fx = true;
      scene.add(light);
      return light;
    });

    this.edit = new StageEdit(this); // instruments déplacés à la main (voir editPose.js)
    this.compiling = []; // pipelines demandés, pas encore prêts (voir compileAll)
    this.quality = 'high'; // (réglage mémorisé : ui/quality.js)
    // Le conteneur peut changer de taille sans que la fenêtre ne bouge (mise en page).
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
  }

  resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    // Conteneur pas encore mis en page : des cibles de taille nulle rendraient les
    // tampons incomplets (erreurs WebGL à chaque image).
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    const ratio = Math.max(1, Math.min(dpr, PIXELS, Math.sqrt(QUALITY[this.quality].output / (w * h))));
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h);
    this.post.setSize(w, h);
    const scale = Math.min(1, Math.sqrt(QUALITY[this.quality].scene / (w * h)) / ratio);
    this.post.setScale(scale);
    this.sceneSize = `${Math.floor(w * ratio * scale)} × ${Math.floor(h * ratio * scale)}`; // (compteur des réglages)
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  clear() {
    this.cascadeView?.dispose();
    this.discard(this.content);
    this.content.clear();
  }

  /** Libère ce qu'un plateau tient du processeur graphique, sauf ce que `kept` (un autre plateau) partage avec lui. */
  discard(content, kept = null) {
    const shared = new Set();
    kept?.traverse((o) => {
      if (o.geometry) shared.add(o.geometry);
      if (o.material) for (const m of [].concat(o.material)) shared.add(m);
    });
    content.traverse((o) => {
      if (o.geometry && !shared.has(o.geometry)) o.geometry.dispose();
      if (o.material) for (const m of [].concat(o.material)) if (!shared.has(m)) m.dispose();
    });
  }

  /**
   * Construit la vue de chaque instrument de l'ensemble (voir arranger.js), par tranches :
   * le fil principal n'est jamais retenu longtemps (l'écran de chargement reste fluide).
   * @param ensemble { instruments: [{kind, model, ...}], radius }
   * @param trackColors tableau de THREE.Color indexé par piste
   * @param onProgress(fraction, étape) avancement, de 0 à 1
   * @param check() appelé entre deux tranches ; lève une erreur pour abandonner la construction
   */
  async build(ensemble, trackColors, onProgress = () => {}, check = () => {}) {
    this.clear();
    this.edit.reset();
    this.setHouse(ensemble);
    onProgress(0, 'machines');
    const part = await this.mount(ensemble, trackColors, this.content, { check });
    performance.mark('charge:montage');
    this.adopt(part);
    this.resetView();
    this.controls.update();
    await this.warmUp(onProgress, check);
    this.prepareFall();
  }

  /** Relève la machine ou l'orchestre, tel qu'elle sera après la dernière note, et lance le calcul de la chute (models/cascade.js). */
  prepareFall() {
    const { cascadeView, ensemble, showPlan } = this;
    if (!cascadeView) return;
    const now = this.time;
    // (Sans elle, la finale reste celle d'avant : la scène, elle, est prête.)
    try {
      this.update(showPlan.lastNote + 8);
      cascadeView.prepare(solidTriangles(this.content), roomOf(ensemble, this.environment.wallRadius));
      this.update(now);
    } catch (err) {
      console.warn('Chute finale abandonnée :', err);
    }
  }

  /** La chute a lieu si elle est prête avant que la finale ne soit engagée ; décidé une fois pour toutes. */
  updateFall(t) {
    const { cascadeView: c, showPlan } = this;
    // Les tintements n'accompagnent que la chute : retirés dès que la finale redevient celle d'avant.
    const ringing = c?.run && showPlan.fall ? c : null;
    if (this._ringing !== ringing) {
      this._ringing = ringing;
      this.onFall?.(ringing && ringing.sound, ringing && this.ensemble.rosace.last + ringing.run.from);
    }
    if (!c) return;
    c.hurry(showPlan.lastNote - t, performance.now() / 1000);
    if (c.run && !showPlan.fall && t < showPlan.lastNote + 5) {
      setFall(showPlan, true);
      this.ensemble.rosace.fall = true; // (la caméra le lit : core/towerShots.js)
      this.rosaceView.release(c.start);
    }
    const { last } = this.ensemble.rosace;
    c.update(t - last, showPlan.end - last, this.camera.position, { matrix: this.rosaceView.group.matrixWorld, turn: this.rosaceView._turn ?? 0 });
  }

  /** Le lieu et la chaîne d'effets, réglés sur cet ensemble. */
  setHouse(ensemble) {
    this.environment.setTheme(theme());
    // Style « billes » : le mur du fond porte le réseau d'air, juste derrière le dernier gradin.
    this.environment.wallGap = ensemble.air ? ensemble.air.options.wallGap : 5;
    this.environment.airTop = ensemble.air ? ensemble.air.headerY + ensemble.air.options.headerR : ensemble.tower ? ensemble.tower.summit : 0;
    this.environment.rosed = ensemble.rosace;
    const tower = ensemble.tower;
    // Filmé comme un objet réel : des pigments au lieu de lumières, des billes rigides (les billotes, elles, restent souples).
    elastic.on = !tower && creatures.on;
    const { look, voice } = theme();
    this.post.setLook?.(Boolean(tower), look);
    this.post.setFrame?.(tower, look, ensemble);
    this.stop = look?.exposure ?? 1; // diaphragme du monde
    this.iris = look?.iris ?? 0.8; // … et ce qu'il s'ouvre pendant la finale, où la rosace éclaire seule
    nodes.voiceGlow.value = voice?.glow ?? 0.22;
    this.environment.facade = tower ? { half: tower.half, height: tower.crest, front: Math.max(...tower.bays.map((b) => b.deck.z1)), feet: tower.frame.boards.filter((b) => b.c[1] - b.size[1] / 2 < 0.05).map(({ c, size }) => [c[0] - size[0] / 2, c[0] + size[0] / 2, c[2] - size[2] / 2, c[2] + size[2] / 2]) } : null;
    this.environment.setRadius(ensemble.radius, ensemble.stageRadius, spreadOf(ensemble));
  }

  /**
   * Monte un ensemble dans `content`, sans toucher à ce qui est à l'écran.
   * @returns tout ce que `adopt` donne au plateau
   */
  async mount(ensemble, trackColors, content, { check = () => {}, budget = 8 } = {}) {
    const { voice } = theme();
    const { tower } = ensemble;
    const paints = trackColors.map((c) => c.clone());
    // (Un monde dont les billes sont des lampes garde les couleurs de lumière.)
    if (!voice?.lights) paints.forEach((p, i) => pigment(p, trackColors[i]));
    const kick = ensemble.instruments.find((i) => i.kind === 'drums')?.model;
    const song = analyzeSong(ensemble);
    // Conduite lumière : allumage, montées, coups de lumière, extinction (voir show.js).
    const showPlan = planShow(ensemble, song);
    const turns = leaders(earOf(ensemble), ensemble.instruments.length, showPlan.firstNote, showPlan.lastNote);
    const { grilY, rigging, rig } = this.environment;
    const part = await sliced(mountSteps(ensemble, paints, content, { ceiling: grilY, battens: rigging.battens, rig: { at: rigging.at, cz: rig.position.z } }), { check, budget });
    // Tranchées du plancher (voir trench.js) : le plancher est vraiment percé.
    const pit = (ensemble.trunks && piercedFloor(floorDitches(ensemble.trunks))) || null;
    if (pit) part.net.add(ditchMeshes(pit, ditchMats()));
    if (part.batch) sleep(content, GHOST_LAYER);
    leanPrevious(content);
    cullSeries(content);
    // Une lueur s'ajoute : ses deux faces en un seul dessin donnent la même image (three en fait deux, pour l'ordre que demande un verre).
    content.traverse((o) => {
      const m = o.material;
      if (m?.transparent && m.side === THREE.DoubleSide && m.blending === THREE.AdditiveBlending && !m.depthWrite) m.forceSinglePass = true;
    });
    dropUnusedUV(content);
    await sliced(weldSteps(content, (o) => !o.layers.isEnabled(GHOST_LAYER)), { check, budget });
    measureShapes(content);
    measureShapes(this.scene); // (le lieu ; déjà faites, elles ne coûtent rien)
    if (WEBGPU) this.simplified = simplifyFar(content, (o) => !o.layers.isEnabled(GHOST_LAYER)); // (sans l'attendre)
    const lamps = [];
    part.lifts.forEach((lift, k) => lift.traverse((o) => o.userData.lamp && lamps.push({ o, k })));
    const spots = ensemble.instruments.map((inst) => ({ center: new THREE.Vector3(...inst.focus.center), level: 0 }));
    // Machine unique : chacun à son étage, avec sa taille.
    for (const { instrument, deck, y, height, x0, x1 } of tower?.bays ?? []) {
      const high = deck.kit ? 2.4 : height; // (la batterie : ses fûts, pas le grand huit qui la surplombe)
      spots[instrument].center.set((x0 + x1) / 2, y + high * 0.5, lerp(deck.z0, deck.z1, 0.6));
      spots[instrument].z = spots[instrument].center.z;
      spots[instrument].size = Math.hypot(x1 - x0, high) / 2 + 0.6;
      spots[instrument].face = [x0, y, x1, y + high, deck.z1 - 0.3];
    }
    return { ...part, ensemble, content, pit, lamps, spots, song, showPlan, stirPlan: planStir(ensemble, showPlan.drops), clock: clockOf(ensemble), gusts: null, turns, kick, kickPiece: kick?.pieces.find((p) => p.name === 'kick'), voices: voiceOnsets(ensemble.instruments) };
  }

  /** Donne le plateau à un ensemble monté (voir mount). */
  adopt(part) {
    Object.assign(this, part);
    this.environment.slide.show(part.rosaceView);
    this.lights = showAt(this.showPlan, this.ensemble.start, {});
    this.mood = sectionAt(this.song, 0);
    this.openPits(true);
    this.showTrails();
    this.settleLife();
    // La colonne de lumière de la harpe laser s'arrête sous le gril (elle mesure 16 m).
    const base = new THREE.Vector3();
    for (const view of this.views) {
      if (!view.sky) continue;
      view.sky.getWorldPosition(base);
      view.sky.scale.y = Math.min(1, Math.max(0.1, (this.environment.grilY - 0.6 - base.y) / 16));
    }
  }

  /** Les habitants du lieu (stage/life/) trouvent leur place dans l'air libre de cette scène. */
  settleLife() {
    const { ensemble, showPlan, stirPlan, environment } = this;
    const { life, facade, stageRadius } = environment;
    if (!life?.kind) return;
    const bays = ensemble.tower?.bays.filter((b) => !b.deck.kit) ?? [];
    const d = ensemble.tower?.drum;
    const drum = d ? [d.x - d.half, d.y - d.r, d.x + d.half, d.y + d.r, d.z + d.r] : null; // (le cylindre du cœur se regarde comme un instrument)
    life.settle({
      triangles: solidTriangles(this.content),
      plan: stirPlan,
      span: [ensemble.start - 4, showPlan.lastNote + 12],
      last: showPlan.lastNote,
      film: Boolean(facade),
      half: facade?.half ?? stageRadius,
      crest: facade?.height ?? 7,
      front: facade ? Math.max(...bays.map((b) => b.deck.z1)) : stageRadius,
      stageR: stageRadius,
      ensemble,
      spots: this.spots,
      faces: [...this.spots.map((s) => s.face), drum].filter(Boolean),
      drum,
      balls: (mark) => this.ballRoutes(mark),
    });
  }

  /** Où passent les billes : le morceau parcouru par instants, réservoirs compris. */
  ballRoutes(mark, samples = 170) {
    const meshes = [];
    this.content.traverse((o) => o.isInstancedMesh && o.geometry.attributes.instanceVelocity && meshes.push(o));
    const { start } = this.ensemble;
    const span = this.showPlan.lastNote - start;
    const now = this.time ?? start;
    for (let i = 0; i <= samples; i++) {
      this.update(start + (span * i) / samples);
      for (const o of meshes) {
        const e = o.instanceMatrix.array;
        const w = o.matrixWorld.elements;
        const still = w[0] === 1 && w[5] === 1 && w[10] === 1;
        for (let j = 0, k = 12; j < o.count; j++, k += 16) {
          const [x, y, z] = [e[k], e[k + 1], e[k + 2]];
          if (still) mark(x + w[12], y + w[13], z + w[14]);
          else mark(w[0] * x + w[4] * y + w[8] * z + w[12], w[1] * x + w[5] * y + w[9] * z + w[13], w[2] * x + w[6] * y + w[10] * z + w[14]);
        }
      }
    }
    this.update(now);
  }

  /** Ouvre les tranchées du plancher, ou le rend d'un seul tenant (réseau escamoté). */
  openPits(open) {
    const { pit } = this;
    this.environment.floor.pierce(open && pit ? pit.floor.clone() : null);
    // Les machines montent de sous le plancher, coupées à son niveau ; avec des tranchées, à leur fond.
    const deep = open ? Math.min(0, ...(pit?.cut.rects ?? []).map((r) => r.y)) : 0;
    this.clipGroup.clippingPlanes[0].constant = deep < 0 ? 0.01 - deep : 0.001;
  }

  /**
   * Prépare la scène suivante pendant que l'actuelle reste à l'écran, puis la met à sa place (mode
   * éditeur). Elle est montée et rodée sous le plancher, où tout est coupé : ses programmes, ses géométries
   * et ses ombres sont prêts quand elle paraît. La boucle de rendu doit tourner pendant ce temps.
   * @param check() lève une erreur pour abandonner ; rest() attend un moment calme (pas de geste en cours)
   */
  async relay(ensemble, trackColors, { onProgress = () => {}, check = () => {}, rest = async () => {}, budget = 8 } = {}) {
    const content = new THREE.Group();
    this.setHouse(ensemble);
    let part = null;
    try {
      part = await this.mount(ensemble, trackColors, content, { check, budget });
      onProgress(0.5);
      await rest();
      check();
      await this.rehearse(part, { onProgress: (f) => onProgress(0.5 + 0.5 * f), check, rest });
    } catch (err) {
      content.removeFromParent();
      this.discard(content, this.content);
      throw err;
    }
    this.cascadeView?.dispose();
    const old = this.content;
    const shown = this.edit.shown();
    old.removeFromParent();
    content.position.y = 0;
    this.adopt(part);
    this.edit.swapped(shown);
    this.discard(old, content);
    this._last.wall = 0; // ni flou ni traînée d'une scène à l'autre
  }

  /** Rodage sous le plancher, une pièce à la fois, au fil des images ordinaires. */
  async rehearse({ content, lifts, net, batch, pools, views }, { onProgress, check, rest }) {
    const hidden = [];
    const culled = [];
    content.traverse((o) => {
      if (!o.visible) hidden.push(o);
      if (o.frustumCulled) culled.push(o);
    });
    for (const o of hidden) o.visible = true;
    for (const o of culled) o.frustumCulled = false;
    const t = this.time;
    views.forEach((v) => v.update(t));
    content.position.y = -UNDER;
    const steps = [...lifts, net, ...(batch?.meshes ?? []), ...(pools?.meshes ?? [])];
    for (const o of steps) o.visible = false;
    this.clipGroup.add(content);
    const pending = this.compiling;
    // (Un onglet masqué ne dessine pas : on n'y attend pas d'image.)
    const nextFrame = () => new Promise((resolve) => (requestAnimationFrame(() => resolve()), setTimeout(resolve, 200)));
    try {
      await withAsyncPipelines(this.renderer, pending, async () => {
        for (const [k, o] of steps.entries()) {
          await rest();
          check();
          o.visible = true;
          // Trois images : les trois cartes d'ombres se relaient.
          for (let i = 0; i < 3; i++) await nextFrame();
          this.environment.renderProbe(1);
          o.visible = false;
          onProgress((k + 1) / steps.length);
        }
        while (pending.length) await pending.shift();
      });
      check();
    } finally {
      content.removeFromParent();
      for (const o of steps) o.visible = true;
      for (const o of hidden) o.visible = false;
      for (const o of culled) o.frustumCulled = true;
    }
    this.clipGroup.add(content);
  }

  /**
   * Rodage : tous les instruments en place, shaders compilés, géométries envoyées au GPU,
   * variantes d'ombre, de reflet et de profondeur prêtes. Sans lui, un instrument qui entre
   * en scène pour la première fois fait hoqueter l'image en pleine lecture.
   */
  async warmUp(onProgress = () => {}, check = () => {}) {
    if (!this.container.clientWidth || !this.container.clientHeight) return;
    // Les pièces cachées au repos (rayons, éclairs, flou des cordes) sont montrées le temps du rodage.
    const hidden = [];
    this.content.traverse((o) => {
      if (!o.visible) {
        hidden.push(o);
        o.visible = true;
      }
    });
    try {
      onProgress(0.4, 'shaders');
      await this.compileAll(onProgress, check);
    } finally {
      for (const o of hidden) o.visible = false;
    }
  }

  /**
   * Compilation de toutes les variantes. Pas de compileAsync : ses objets ne portent pas les mêmes clés de cache
   * que ceux du vrai rendu (contexte de passe, MRT), si bien que presque tout était construit
   * deux fois. On rend donc de vraies images, mais en demandant chaque pipeline nouveau de
   * façon asynchrone (createRenderPipelineAsync). Créé en synchrone, un pipeline est compilé
   * par Metal (newLibraryWithSource, ~0,5 s pour une grosse matière quand le cache Metal ne
   * l'a pas) sur le fil principal du processus GPU, celui qui dessine aussi la page : une
   * cinquantaine à la suite figeaient tout l'onglet 5 à 9 s (mesuré sous trace Chrome). En
   * asynchrone, Metal compile sur les fils secondaires du processus GPU et la page reste
   * fluide. Un dessin dont le pipeline n'est pas prêt est simplement sauté ; on attend
   * qu'ils le soient tous.
   *
   * Chaque étape (décor seul, chaque instrument seul, tout ensemble) passe par toutes les
   * variantes : trois images pour les trois cartes d'ombres qui se relaient, la sonde
   * de reflets, et rien d'écarté hors du champ (la caméra du réalisateur ira partout).
   */
  async compileAll(onProgress, check) {
    const pending = this.compiling;
    const culled = [];
    this.scene.traverse((o) => {
      if (o.frustumCulled) {
        culled.push(o);
        o.frustumCulled = false;
      }
    });
    // Attente des compilations, toutes lancées en même temps (le pilote les répartit sur
    // ses fils) : les attendre étape par étape les sérialisait (20 s au lieu de 7, à froid).
    // Celles d'une construction abandonnée restent dans la liste : la suivante peut en avoir besoin.
    let done = 0;
    const settle = async (from, to) => {
      while (pending.length) {
        await pending[0];
        pending.shift();
        done++;
        onProgress(from + ((to - from) * done) / (done + pending.length), 'shaders');
        check();
      }
    };
    // Les passes en nœuds (scène, ombres) ne se refont qu'une fois par image du moteur,
    // qui avance au rythme de requestAnimationFrame : on attend donc une vraie image entre
    // deux rendus (délai de secours : un onglet en arrière-plan ne dessine pas).
    const nextFrame = () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => resolve());
        setTimeout(resolve, 100);
      });
    const pass = async (faces = 6) => {
      for (let i = 0; i < 3; i++) {
        await nextFrame();
        check();
        this.render();
      }
      this.environment.renderProbe(faces);
    };
    try {
      await withAsyncPipelines(this.renderer, pending, async () => {
        const lifts = this.lifts ?? [];
        for (let k = -1; k < lifts.length; k++) {
          lifts.forEach((lift, i) => (lift.visible = i === k));
          await pass(1); // (rien n'est écarté hors du champ : une face de la sonde demande toutes les variantes)
          onProgress(0.4 + (0.2 * (k + 2)) / (lifts.length + 1), 'scène');
        }
        performance.mark('charge:pièces rendues');
        lifts.forEach((lift) => (lift.visible = true));
        await pass();
        performance.mark('charge:tout rendu');
        await settle(0.6, 0.95);
        performance.mark('charge:compilé');
        // Une fois tout dessiné pour de bon, quelques variantes peuvent encore apparaître
        // (sonde refaite, environnement remplacé) : un dernier tour, attendu lui aussi.
        await pass();
        await settle(0.95, 1);
      });
    } finally {
      for (const o of culled) o.frustumCulled = true;
    }
    // Tout est prêt : la sonde refaite pour de bon (ses dessins sautés l'avaient laissée
    // incomplète), puis une image complète.
    this.environment.renderProbe(6);
    await nextFrame();
    this.render();
  }

  /** Place la caméra (pose calculée par le réalisateur) ; `fov` = champ vertical de l'objectif. */
  setCamera({ position, target, focus, aperture = 0.5, fov = BASE_FOV, featured = null, rose = false, below = false }) {
    this.below = below;
    this.environment.roseShot = rose; // le plan montre la rosace : sa lampe passe derrière elle
    this.camera.position.set(...position);
    {
      // Tenue par un opérateur : la caméra respire, d'une fraction de degré, sans jamais trembler.
      const t = this.time ?? 0;
      const sway = (a, b, c) => Math.sin(t * a + c) * 0.6 + Math.sin(t * b + 2.3 * c) * 0.4;
      const far = Math.hypot(...position.map((v, k) => v - target[k]));
      const [yaw, pitch] = [0.0021 * far * sway(1.13, 2.71, 0.4), 0.0016 * far * sway(1.47, 3.37, 1.9)];
      target = [target[0] + yaw, target[1] + pitch, target[2]];
      this.camera.position.x += 0.012 * sway(0.83, 1.9, 3.1);
      this.camera.position.y += 0.009 * sway(1.01, 2.3, 5.2);
    }
    this.environment.confine(this.camera.position); // avant la visée : abaissée par le gril, la caméra garde son sujet au centre
    this.controls.target.set(...target);
    this.camera.lookAt(this.controls.target);
    this.setLens(fov);
    // À cadrage égal, une longue focale est plus loin et écrase davantage l'arrière-plan :
    // son flou grandit avec le rapport des focales (racine : au-delà, un grand instrument
    // net seulement en son centre prend un air de maquette).
    const tele = Math.tan(THREE.MathUtils.degToRad(BASE_FOV / 2)) / Math.tan(THREE.MathUtils.degToRad(fov / 2));
    this.focus = { distance: focus, aperture: aperture * Math.sqrt(tele) };
    this.featured = featured;
  }

  setLens(fov) {
    if (Math.abs(this.camera.fov - fov) < 1e-3) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  /** Revient au plan d'ensemble initial. */
  resetView() {
    // Comme le plan d'ensemble du réalisateur : tout l'amphithéâtre, de face, un peu en
    // retrait et la visée relevée vers le gril.
    const S = this.ensemble?.stageRadius ?? 14.2;
    this.setLens(50);
    const tower = this.ensemble?.tower;
    if (tower) {
      this.controls.target.set(0, tower.crest * 0.47, 0);
      this.camera.position.set(0, tower.crest * 0.55, Math.max(tower.half * 1.35, tower.crest * 1.2) + 2);
      this.camera.lookAt(this.controls.target);
      return;
    }
    this.controls.target.set(0, 1.5 + S * 0.25, -S * 0.42);
    this.camera.position.set(0, 1.5 + S * 0.42 + 1, S * 0.73 + 8);
    this.camera.lookAt(this.controls.target);
  }

  /** Pose tous les objets à l'instant musical t. */
  update(t) {
    this.time = t;
    // Sujets du plan précédent (setCamera, une image plus tôt) ; hors réalisateur, aucun.
    const featured = this.featured;
    this.featured = null;
    const instruments = this.ensemble?.instruments ?? [];
    if (this.voices) updateVoices(this.voices, t);
    this.edit.advance();
    spill.begin(this.camera);
    noteLight.begin();
    noteLight.awake = 1 - (this.lights?.night ?? 0);
    (this.views ?? []).forEach((v, k) => {
      const d = this.edit.on ? 1 : deployAt(this.song, k, t);
      const lift = this.lifts[k];
      const { height, halo } = this.hatches[k];
      lift.visible = d > 0;
      lift.position.y = d < 1 ? -height * (1 - d) : Math.min(0.08, (d - 1) * 0.6);
      this.edit.pose(k, lift, halo);
      if (d > 0) {
        v.update(t);
        // Lueurs des pièces fusionnées (freeze.js) : recopiées de leurs matériaux animés.
        for (const sync of lift.afterPose ?? []) sync();
      }
      // Activité récente (pour les projecteurs qui suivent l'action, et le liseré au sol).
      const on = instruments[k].onsets;
      const i = lowerBound(on, t + 1e-6) - 1;
      const activity = i >= 0 ? Math.exp(-(t - on[i]) * 1.5) : 0;
      // Le sujet du plan garde sa poursuite entre deux phrases : l'œil va où la caméra regarde.
      const lead = featured?.includes(k) ? 0.75 : 0;
      this.spots[k].featured = Boolean(featured?.includes(k));
      this.spots[k].level = d >= 1 ? Math.max(activity, lead) : 0;
      // En train de jouer : il s'éclaire un peu avant sa note, et ne s'éteint pas entre deux.
      const rest = Math.max(i >= 0 ? Math.exp(-Math.max(0, t - on[i] - 0.8) * 1.1) : 0, on[i + 1] !== undefined ? 1 - THREE.MathUtils.clamp((on[i + 1] - t) / 0.7, 0, 1) : 0);
      this.spots[k].playing = rest * rest * (3 - 2 * rest) * leading(this.turns ?? [], k, t);
      // (La machine unique, bien plus proche, laisse voir la note elle-même : elle n'a cette lumière que dans le rappel.)
      this.spots[k].hue = this.trackColors?.[instruments[k].tracks?.[0] ?? instruments[k].track] ?? null;
      this.spots[k].glow = this.ensemble?.tower ? 0 : SHOWER * activity * leading(this.turns ?? [], k, t);
      if (halo) {
        const rising = d > 0 && d < 1 ? Math.sin(Math.PI * Math.min(1, d)) : 0;
        // Mise sous tension : le liseré s'embrase dans la seconde qui précède la première note
        // de l'instrument (une entrée tardive se voit), puis il garde sa veilleuse.
        const first = on[0] ?? Infinity;
        const waking = t > first - 1.2 && t < first + 0.4 ? Math.sin((Math.PI * (t - first + 1.2)) / 1.6) : 0;
        halo.visible = d > 0;
        halo.material.uniforms.uIntensity.value = 0.5 * Math.max(rising, waking) + (d >= 1 ? 0.05 * activity : 0);
      }
    });
    this.passView?.update(t);
    this.airView?.update(t);
    this.trunkView?.update(t);
    this.towerView?.setWide(this.post?.uniforms?.spotGain?.value ?? 0);
    this.towerView?.update(t);
    this.updateFall(t);
    this.rosaceView?.update(t);
    spill.end();
    if (this.rosaceView) {
      // Où en est la lampe dans le morceau qu'elle rejoue (conduite de l'image d'avant : elle n'est calculée qu'après les vues).
      const { u } = this.rosaceView;
      const { x: veil, y: open, w: edge } = u.uVeil.value;
      const { encore } = this.rosaceView;
      const { close = 0 } = this.lights?.replay ?? {};
      encore.update(veil, open, close, this.lights?.replay?.span ?? edge * 1.5);
      // Sur l'accord final, tous les instruments sont en lumière ; puis chacun s'éteint à son tour, sans jamais disparaître.
      if (veil > 0)
        this.spots.forEach((s, k) => {
          const share = this.lights?.replay?.now == null ? 1 : leading(this.turns ?? [], k, t); // (au sommet, un meneur ; au rappel, tous)
          s.playing = THREE.MathUtils.lerp(s.playing, share * (1 - 0.7 * encore.gone(k, close)), veil);
          const { hue, glow } = encore.lit[k];
          if (glow > 0) [s.hue, s.glow] = [hue, Math.max(s.glow, SHOWER * share * glow * (this.ensemble?.tower ? 0.7 : 1))];
        });
    }
    noteLight.end();
    for (const sync of this.trunkView?.group.afterPose ?? []) sync();
    this.post?.setPlaying?.(this.spots, this.ensemble?.tower?.bays);
    this.assignLamps();
    if (this.song) this.mood = sectionAt(this.song, t);
    if (this.showPlan) showAt(this.showPlan, t, this.lights);
    this.edit.light(this.lights);
    if (this.rosaceView) {
      const { u, model } = this.rosaceView;
      const { veil = 0, open = 1, now = null, span = null } = this.lights?.replay ?? {};
      // (Seules dans le noir, à la finale, les billes percent la brume qu'elles colorent ; où elles sont déjà des lampes, elles suffisent.)
      // (Où tout est sombre, elle brûlait au blanc et la machine disparaissait dessous.)
      const calm = 1 - veil * ({ abysses: 0.55, neon: 0.35 }[theme().world] ?? 0);
      if (this.post?.uniforms?.nightfall) this.post.uniforms.nightfall.value = veil * ({ papier: 0.45, neon: 0.6, abysses: 0.75, temple: 0.7 }[theme().world] ?? 1);
      // (En plan large elle partage le cadre avec la machine : à pleine force, on ne voyait plus qu'elle.)
      const shared = 1 - 0.35 * veil * (this.post?.uniforms?.spotGain?.value ?? 0);
      u.uRose.value = shared * calm * (0.12 + 1.5 * (this.lights?.rose ?? 0.6)) * (theme().voice?.lights ? 1 : 1 + (this.ensemble?.tower ? 7 : 10) * veil);
      // (Quand elles tombent, celles qui attendent encore dans la roue gardent leur éclat jusqu'au bout.)
      if (this.post?.uniforms?.falling) this.post.uniforms.falling.value = this.lights?.night ?? 0;
      if (this.lights?.night) u.uRose.value = THREE.MathUtils.lerp(u.uRose.value, 1.05, this.lights.night);
      const edge = Math.max(0.4, (model.last - model.first) * 0.035);
      const at = (x) => model.first + (model.last - model.first + 2 * edge) * x;
      // (À la fin les instruments s'éteignent un à un, voir encore.js ; la rosace, elle, reste : c'est la dernière image.)
      u.uVeil.value.set(veil, now !== null ? now + 0.3 : open > 0 ? at(open) : -1e4, -1e4, span !== null ? Math.max(0.3, span * 0.35) : edge);
    }
    // Battue du morceau (grosse caisse) : le décor respire avec elle.
    this.pulse = this.kickPiece ? hitPulse(this.kick, this.kickPiece, t).pulse : 0;
  }

  /**
   * Billes à l'image dans la machine unique (null en orchestre) : toutes celles que les réservoirs viennent
   * de dessiner, sur les voies, aux instruments, en l'air, et les gouttes qui se forment sous le peigne.
   */
  ballsInPlay() {
    if (!this.towerView) return null;
    if (this._ballsOf !== this.towerView) {
      this._ballsOf = this.towerView;
      this._ballMeshes = [];
      this.content.traverse((o) => o.isInstancedMesh && o.geometry.attributes.instanceVelocity && this._ballMeshes.push(o));
    }
    return this._ballMeshes.reduce((n, mesh) => n + mesh.count, this.towerView.drops.count);
  }

  /**
   * Ce que vaut une lampe d'instrument pour l'image : sa force, moindre au loin, presque rien hors champ. Au seul éclat, un
   * instrument hors champ reprenait la lumière de celui qu'on filme dès l'image suivante : sa frappe ne durait qu'un éclair.
   */
  lampWorth(o, kept) {
    o.updateWorldMatrix(true, false);
    const p = _lamp.setFromMatrixPosition(o.matrixWorld);
    const far = p.distanceToSquared(this.camera.position);
    p.applyMatrix4(this.camera.matrixWorldInverse);
    const ahead = p.z < 0;
    p.applyMatrix4(this.camera.projectionMatrix);
    const seen = ahead && Math.max(Math.abs(p.x), Math.abs(p.y)) < 1.15;
    return ((o.intensity * (seen ? 1 : 0.05)) / (1 + far / 80)) * (kept ? 1.8 : 1); // (gardée d'une image à l'autre : pas de va-et-vient)
  }

  /** Confie les lumières réservées aux lampes d'instruments qui comptent le plus à l'image (sans allocation : appelé à chaque image). */
  assignLamps() {
    const pool = this.lampPool;
    const share = 1 + ((this.post?.lampShare ?? 1) - 1) * (this.post?.uniforms?.spotGain?.value ?? 0); // plan large
    const best = (this._bestLamps ??= new Array(pool.length));
    const held = (this._heldLamps ??= new Array(pool.length).fill(null));
    for (let i = 0; i < best.length; i++) held[i] = best[i] ?? null;
    best.fill(null);
    for (const lamp of this.lamps ?? []) {
      const o = lamp.o;
      if (!this.lifts[lamp.k].visible || o.intensity <= 0.01) continue;
      // Insertion dans les `pool.length` plus vives, rangées de la plus vive à la moins vive.
      let i = pool.length - 1;
      o.worth = this.lampWorth(o, held.includes(o));
      if (best[i] && best[i].worth >= o.worth) continue;
      while (i > 0 && (!best[i - 1] || best[i - 1].worth < o.worth)) {
        best[i] = best[i - 1];
        i--;
      }
      best[i] = o;
    }
    pool.forEach((light, i) => {
      const lamp = best[i];
      light.intensity = lamp ? lamp.intensity * share : 0;
      if (!lamp) return;
      light.position.setFromMatrixPosition(lamp.matrixWorld);
      light.color.copy(lamp.color);
      light.distance = lamp.distance;
      light.decay = lamp.decay;
    });
  }

  /** Qualité : 'max', 'high', 'medium' ou 'low'. Seules les résolutions changent (QUALITY), sans rien recompiler. */
  setQuality(level) {
    this.quality = level;
    this.resize();
  }

  /**
   * Fantômes lumineux derrière les billes : ils tiennent lieu de flou de mouvement en scène
   * brute ; ailleurs, le vrai flou les remplace, sauf derrière les billes qui jouent (WAKE, ballPool.js).
   */
  showTrails() {
    for (const view of this.views ?? []) if (view.trails) view.trails.visible = RAW || Boolean(view.trails.userData.always);
  }

  render() {
    if (!this.flying && !this.below) this.controls.update();
    this.below = false; // (redit à chaque image par le réalisateur)
    // La caméra reste dans le lieu : ni derrière la conque, ni au-dessus du gril (sauf pour composer la scène, vue d'en haut).
    if (!this.edit.roofless()) this.environment.confine(this.camera.position);
    const wall = performance.now() / 1000;
    // Flou de mouvement : mesuré d'une image à la suivante, donc coupé quand elles ne se
    // suivent pas (première image, saut dans le morceau, coupe franche de la caméra).
    const last = this._last;
    const frame = wall - last.wall;
    const dt = this.time - last.time;
    const steady = frame > 1e-3 && frame < 0.25 && Math.abs(dt) < 0.25 && this.camera.position.distanceTo(last.eye) / frame < 60;
    this.post.setMotion(steady ? Math.min(2.5, SHUTTER / 2 / frame) : 0, steady ? Math.max(0, dt) : 0);
    // Mise au point : sujet du plan du réalisateur, sinon le point visé par la souris. Elle
    // glisse d'un sujet à l'autre, sauf sur une coupe franche où elle est faite d'emblée.
    const free = this.camera.position.distanceTo(this.controls.target);
    this.post.setFocus(this.focus?.distance ?? free, this.focus?.aperture ?? 0.3, !steady, frame);
    this.focus = null;
    // Ouverture du plan (0 = serré, 1 = ensemble), tirée du recul de la caméra : la base
    // d'éclairage et l'exposition suivent, en douceur ou d'emblée sur une coupe franche.
    const S = this.environment.stageRadius ?? 14;
    const x = THREE.MathUtils.clamp((free - S * 0.35) / (S * 0.85), 0, 1);
    const open = x * x * (3 - 2 * x);
    const env = this.environment;
    env.wide += (open - env.wide) * (steady ? Math.min(1, frame * 2) : 1);
    // Coup de lumière (voir show.js) : un éclat de toute l'image, qui retombe vite.
    this.renderer.toneMappingExposure = this.exposure * (this.stop ?? 1) * (1 + 0.12 * env.wide) * (1 + (this.lights?.flash ?? 0)) * (1 + (this.iris ?? 0) * (this.rosaceView ? this.lights?.replay?.veil ?? 0 : 0));
    last.wall = wall;
    last.time = this.time;
    last.eye.copy(this.camera.position);
    this.environment.cut = !steady;
    this.environment.life?.omen?.foresee(this.time);
    this.environment.hour = this.clock?.(this.time);
    if (this.stirPlan) (this.stir ??= {}).gust = gustAt((this.gusts ??= planGusts({ ...this.stirPlan, start: 0, last: this.showPlan.lastNote })), this.time, this.stir.gust);
    this.environment.update(wall, this.pulse, this.mood, this.spots, this.lights, this.stirPlan && stirAt(this.stirPlan, this.time, (this.stir ??= {})));
    this.environment.life?.update(this.time, wall, { stir: this.stir, spots: this.spots, hours: this.environment.hours });
    this.environment.roseShot = false; // (redit à chaque image par la caméra du réalisateur ; la caméra libre ne le dit pas)
    this.environment.followCamera(this.camera);
    this.post.setGrade?.(this.environment.grade);
    this.post.setAir?.(this.environment.air, this.environment.daylight * (1 - (this.lights?.night ?? 0)));
    // Matrices du monde : une fois par image ici (les passes ne les refont pas, voir le
    // constructeur), puis recopiées pour les pièces du plateau fusionnées (freeze.js).
    updateWorld(this.scene, !steady);
    this.batch?.sync();
    this.pools?.sync();
    // Les ombres ne dépendent pas de la caméra : calculées au premier rendu de l'image
    // (sonde ou reflet), elles resservent pour tous les suivants.
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.environment.scheduleShadows();
    this.environment.slide.take(this.environment.follows[1].light);
    // Sonde de reflets (sauf en scène brute, où elle n'a aucune face à rendre).
    this.environment.renderProbe();
    this.post.render(wall);
    this.renderer.batch?.flush(); // (l'image part maintenant : une copie de la toile prise aussitôt après l'aurait trouvée noire)
  }
}
