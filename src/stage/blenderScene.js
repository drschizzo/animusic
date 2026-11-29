// Description de la scène pour Blender (voir tools/blender/animusic.py) : tout ce que le
// glTF ne sait pas porter, enregistré image par image pendant l'export puis allégé.
//
// - les lumières (soleil, débouchage, ciel, contre-jours, rampe de face, poursuites à gobo,
//   lampes des instruments), avec leur visée, leur couleur et leur intensité animées ;
// - la lueur des matériaux (émission animée : touches, lames, lampes, liseré du plateau…) ;
// - l'optique de la caméra (champ, mise au point, ouverture) et l'exposition ;
// - la brume (couleur animée par section, densité) et l'environnement des reflets.
//
// Les coordonnées sont celles de three.js (y vers le haut) ; le script Blender les convertit.

import * as THREE from 'three';
import { decimate } from '../core/keyframes.js';

const SHUTTER_CUT = 60; // (m/s) au-delà, la caméra a coupé (même seuil que scene.js)
const STUDIO_BOX = 0x05060a; // pièce sombre autour des boîtes à lumière (environment.js)

/** Courbe échantillonnée à chaque image, allégée à l'écriture. */
class Channel {
  constructor(frames, stride, tol) {
    this.stride = stride;
    this.tol = tol;
    this.values = new Float32Array(frames * stride);
  }

  set(f, ...v) {
    for (let c = 0; c < this.stride; c++) this.values[f * this.stride + c] = v[c];
  }

  /** { t: instants (s), v: valeurs à plat }, arrondis : le JSON reste petit. */
  pack(times) {
    const { times: t, values: v } = decimate(times, this.values, this.stride, this.tol);
    return { t: Array.from(t, (x) => Math.round(x * 1e4) / 1e4), v: Array.from(v, (x) => Math.round(x * 1e5) / 1e5) };
  }

  /** La courbe varie-t-elle (au-delà de sa tolérance) ? */
  get varies() {
    const s = this.stride;
    for (let i = s; i < this.values.length; i++) if (Math.abs(this.values[i] - this.values[i % s]) > this.tol) return true;
    return false;
  }
}

const _p = new THREE.Vector3();
const _c = new THREE.Color();

export class BlenderScene {
  /**
   * @param stage la scène (scene.js)
   * @param materials matériaux exportés, déjà nommés de façon unique
   * @param sources souffles des vents : matériau exporté -> réglages (uColor, uLevel) du souffle affiché
   */
  constructor(stage, materials, frames, fps, sources = new Map()) {
    this.stage = stage;
    this.frames = frames;
    this.fps = fps;
    const env = (this.env = stage.environment);
    const light = (name, kind, l, extra = {}) => {
      const tracks = { color: new Channel(frames, 3, 2e-3), intensity: new Channel(frames, 1, 1e-3) };
      if (kind !== 'hemi') tracks.position = new Channel(frames, 3, 2e-3);
      if (kind === 'sun' || kind === 'spot') tracks.target = new Channel(frames, 3, 2e-3);
      if (kind === 'hemi') tracks.ground = new Channel(frames, 3, 2e-3);
      return { name, kind, light: l, tracks, ...extra };
    };
    const spot = (name, l, extra) =>
      light(name, 'spot', l, { angle: l.angle, penumbra: l.penumbra, decay: l.decay, distance: l.distance, shadow: l.castShadow, ...extra });
    this.lights = [
      light('ciel', 'hemi', env.sky),
      light('soleil', 'sun', env.key, { shadow: true }),
      light('debouchage', 'sun', env.fill, { shadow: false }),
      ...env.rims.map((l, i) => spot(`contre_jour_${i}`, l)),
      ...env.washes.map((l, i) => spot(`rampe_face_${i}`, l)),
      ...env.follows.map((f, i) => spot(`poursuite_${i}`, f.light, { gobo: true })),
      ...stage.lampPool.map((l, i) => light(`lampe_${i}`, 'point', l, { decay: l.decay, distance: l.distance, shadow: false })),
    ];
    // Genre de lueur : 'souffle' (vents), 'additif' (effets lumineux), 'unlit' (couleur pure), 'pbr' (émissif).
    const kind = (m) => (sources.has(m) ? 'souffle' : m.userData.blender === 'additif' ? 'additif' : m.isMeshBasicMaterial ? 'unlit' : 'pbr');
    this.sources = sources;
    this.materials = materials.map((m) => ({ material: m, kind: kind(m), emission: new Channel(frames, 3, 2e-3) }));
    this.camera = { fov: new Channel(frames, 1, 0.01), focus: new Channel(frames, 1, 0.01), aperture: new Channel(frames, 1, 1e-3) };
    this.exposure = new Channel(frames, 1, 1e-3);
    this.fog = new Channel(frames, 3, 1e-3);
    this.reset();
  }

  /** Avant l'enregistrement : lissages repartis de zéro, comme à la première image affichée. */
  reset() {
    this.last = null;
    this.focus = null;
    this.env._wall = undefined;
  }

  /**
   * Pose le décor à l'instant t, comme Stage.render() le fait à l'écran : ouverture du plan
   * (base d'éclairage, exposition), mise au point lissée, projecteurs (environment.update).
   * @param cam pose du réalisateur (cameraAt) ; t en temps du morceau
   */
  drive(t, cam) {
    const { stage, env } = this;
    const frame = 1 / this.fps;
    const eye = cam.position;
    const steady = this.last !== null && Math.hypot(eye[0] - this.last[0], eye[1] - this.last[1], eye[2] - this.last[2]) / frame < SHUTTER_CUT;
    this.last = eye;
    const free = Math.hypot(...cam.target.map((v, k) => v - eye[k]));
    const S = env.stageRadius ?? 14;
    const x = THREE.MathUtils.clamp((free - S * 0.35) / (S * 0.85), 0, 1);
    const open = x * x * (3 - 2 * x);
    env.wide += (open - env.wide) * (steady ? Math.min(1, frame * 2) : 1);
    env.update(t, stage.pulse, stage.mood, stage.spots);
    // Mise au point et ouverture : celles de Stage.setCamera, lissées comme dans setFocus().
    const tele = Math.tan(THREE.MathUtils.degToRad(20)) / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const aperture = (cam.aperture ?? 0.5) * Math.sqrt(tele);
    const focus = cam.focus ?? free;
    if (!this.focus || !steady) this.focus = { distance: focus, aperture };
    else {
      this.focus.distance += (focus - this.focus.distance) * 0.12;
      this.focus.aperture += (aperture - this.focus.aperture) * 0.1;
    }
  }

  /** Enregistre l'image f (scène, décor et caméra déjà posés). */
  record(f, cam) {
    const { stage, env } = this;
    for (const { light, kind, tracks } of this.lights) {
      light.updateWorldMatrix(true, false);
      tracks.color.set(f, light.color.r, light.color.g, light.color.b);
      tracks.intensity.set(f, light.intensity);
      if (tracks.position) tracks.position.set(f, ..._p.setFromMatrixPosition(light.matrixWorld).toArray());
      if (tracks.target) {
        light.target.updateWorldMatrix(true, false);
        tracks.target.set(f, ..._p.setFromMatrixPosition(light.target.matrixWorld).toArray());
      }
      if (kind === 'hemi') tracks.ground.set(f, light.groundColor.r, light.groundColor.g, light.groundColor.b);
    }
    for (const { material: m, kind, emission } of this.materials) {
      if (kind === 'souffle') {
        const u = this.sources.get(m);
        _c.copy(u.uColor.value).multiplyScalar(u.uLevel.value);
        emission.set(f, _c.r, _c.g, _c.b);
      } else if (kind !== 'pbr') emission.set(f, m.color.r, m.color.g, m.color.b);
      else {
        _c.copy(m.emissive).multiplyScalar(m.emissiveIntensity ?? 1);
        emission.set(f, _c.r, _c.g, _c.b);
      }
    }
    this.camera.fov.set(f, cam.fov);
    this.camera.focus.set(f, this.focus.distance);
    this.camera.aperture.set(f, this.focus.aperture);
    // Exposition (qualité haute et moyenne : AgX à 1,5, un peu plus en plan d'ensemble).
    this.exposure.set(f, stage.exposure * (1 + 0.12 * env.wide));
    const fog = stage.scene.fog;
    this.fog.set(f, fog.color.r, fog.color.g, fog.color.b);
  }

  /** Description complète (objet JSON), instants en secondes depuis le début de l'animation. */
  describe(times, extra) {
    const env = this.env;
    const pack = (tracks) => Object.fromEntries(Object.entries(tracks).map(([k, ch]) => [k, ch.pack(times)]));
    const gobo = env.gobo?.image?.toDataURL?.('image/png') ?? null;
    return {
      version: 1,
      ...extra,
      fps: this.fps,
      frames: this.frames,
      toneMapping: 'AgX',
      exposure: this.exposure.pack(times),
      world: {
        fogDensity: this.stage.scene.fog.density,
        fog: this.fog.pack(times),
        studioBox: new THREE.Color(STUDIO_BOX).toArray(),
        environmentIntensity: this.stage.scene.environmentIntensity ?? 1,
      },
      camera: { name: 'camera_realisateur', fov: this.camera.fov.pack(times), focus: this.camera.focus.pack(times), aperture: this.camera.aperture.pack(times) },
      lights: this.lights.map(({ light, tracks, ...rest }) => ({ ...rest, tracks: pack(tracks) })),
      // Seuls les matériaux dont la lueur change sont décrits ; les autres gardent celle du glTF.
      materials: this.materials.filter((m) => m.emission.varies).map(({ material, kind, emission }) => ({ name: material.name, kind, unlit: kind !== 'pbr', emission: emission.pack(times) })),
      gobo,
    };
  }
}
