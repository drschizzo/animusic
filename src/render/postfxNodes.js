// Chaîne d'effets en nœuds TSL (WebGPURenderer, sur WebGPU ou sur son moteur WebGL 2).
//
//   scène (couleur + vitesse, sans MSAA) ── occlusion ambiante (XeGTAO) injectée dans les
//   matériaux : elle n'assombrit que la lumière ambiante, pas l'éclairage direct
//     → anticrénelage temporel (TAAU)
//     → lumière indirecte → flou de mouvement → profondeur de champ
//       → faisceaux dans la brume                      (qualité haute)
//     → halo, halation, traînées anamorphiques → objectif (vignettage, courbe de tons,
//       étalonnage de la section, grain de film)
//
// Lumière indirecte (SSGI) : la lumière émise ou renvoyée par ce qui est visible à l'écran
// éclaire les surfaces voisines (un tube d'orgue allumé teinte son socle). Pour chaque
// pixel, quelques rayons partent dans l'hémisphère de la surface et marchent dans le tampon
// de profondeur ; quand un rayon passe derrière une surface visible, on récolte la lumière
// de l'image à cet endroit. Débruitage par flous qui respectent les arêtes, puis ajout :
// lumière récoltée × couleur de base de la surface. L'occlusion vient du seul XeGTAO.
//
// Flou de mouvement : chaque pixel est étalé le long de son déplacement à l'écran pendant
// le temps de pose (obturateur d'une caméra de cinéma). La vitesse est écrite par la passe
// de scène : matrice de l'objet à l'image d'avant, vitesse exacte des billes (tirée de leur
// trajectoire : elles changent de place dans leur réservoir d'instances), matrice
// précédente des pièces fusionnées (nodes.slotPose). Par pavé de 16 × 16 pixels, la plus
// grande vitesse, puis le maximum des pavés voisins : un objet rapide et fin (une baguette)
// doit pouvoir baver hors de sa silhouette. Un échantillon compte s'il s'étale lui-même
// jusqu'au pixel, ou s'il est derrière un pixel qui bouge : un premier plan immobile reste
// net. Les pixels au repos sortent tout de suite.
//
// Faisceaux : la lumière des projecteurs diffusée par la brume. Le rayon de vue est coupé
// exactement par le cône de chaque projecteur, puis quelques pas marchent dans la partie
// qui traverse le faisceau. Les poursuites lisent leur carte d'ombres à chaque pas (un
// instrument découpe son ombre dans la brume) ; l'image, calculée à résolution réduite, est
// agrandie en respectant la profondeur (un faisceau ne bave pas sur le bras devant lui).
//
// Halo : moyenne de Karis sur quatre échantillons (un pixel isolé très chaud ne compte plus
// que pour ce qu'il couvre), seuil à genou doux (pas de clignotement d'une image à l'autre),
// compression des très hautes valeurs (un éclat reste un éclat, pas un projecteur).
//
// L'ordre et l'occlusion viennent de github.com/marcofugaro/three-advanced-techniques
// (copie dans src/vendor/).

import { RenderPipeline, HalfFloatType, UnsignedByteType, RedFormat, BlendMode, MaterialBlending, Matrix4, Vector2, Vector3, Vector4, DataTexture, DepthTexture, LessEqualCompare, AgXToneMapping, SRGBColorSpace, NearestFilter, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping } from 'three/webgpu';
import {
  Fn,
  If,
  Loop,
  Break,
  Continue,
  uniformArray,
  texture,
  instanceColor,
  materialColor,
  getViewPosition,
  getScreenPosition,
  normalize,
  cross,
  sqrt,
  exp,
  step,
  pass,
  mrt,
  output,
  velocity,
  normalView,
  screenCoordinate,
  uv,
  rtt,
  uniform,
  float,
  uint,
  vec2,
  vec3,
  vec4,
  mix,
  max,
  min,
  clamp,
  smoothstep,
  select,
  sin,
  cos,
  dot,
  floor,
  mod,
  dFdx,
  dFdy,
  fwidth,
  fract,
  length,
  luminance,
  floatBitsToUint,
  perspectiveDepthToViewZ,
  int,
  interleavedGradientNoise,
  vogelDiskSample,
  builtinAOContext,
  workingToColorSpace,
  toneMappingExposure,
  ivec2,
} from 'three/tsl';
import { taau } from './vendor/three-advanced-techniques/rendering/taau/TAAUNode.js';
import { xeGTAO } from './vendor/three-advanced-techniques/rendering/ambient-occlusion/XeGTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ssr, ssrComposite, ssrGBuffer } from './vendor/three-advanced-techniques/rendering/screen-space-reflections/SSRNode.js';
import { colorPyramid } from './vendor/three-advanced-techniques/rendering/screen-space-reflections/utils/ColorPyramidNode.js';
import { leaves } from './bakery.js';
import { rainGain, rainOn } from './rainLight.js';
import { noteLightPass, setNoteGain, wideness } from './noteLight.js';
import { behind, cookie, cookieAt, environmentShare, GLASS_BLUR, glassFocus, keyShare, motion, penumbra, realism } from './nodes.js';

const TILE = 16; // côté (pixels) des pavés du flou de mouvement
const BLUR_SAMPLES = 16;
const DOF_TAPS = 26;
const BEAMS = 8; // têtes de projecteur tracées dans la brume
const SHADOWED = 2; // dont celles qui lisent leur carte d'ombres (les poursuites)
const BEAM_STEPS = 10;
const AIR_STEPS = 18; // pas de la lumière principale dans l'air (voir `air`)
// Virage des noirs des ambiances (theme.js), amplifié : à leur échelle d'origine (±0,01 en
// valeurs perçues), il ne se voyait pas. Ombres bleutées ou violacées face à une face chaude.
const SHADOW_TINT_GAIN = 2.5;
/**
 * Virage des noirs en ajout seul : les composantes négatives d'une ambiance (« moins de rouge »)
 * deviennent un ajout des deux autres. Retranché, un canal tombait à zéro dans les ombres : sous
 * Verre et cristal, l'image semblait privée de rouge, sous Laiton et ambre, de bleu.
 */
const shadowLift = (target, [r, g, b]) => {
  const low = Math.min(r, g, b, 0);
  return target.set(r - low, g - low, b - low).multiplyScalar(SHADOW_TINT_GAIN);
};

/**
 * Couleur de base vue par la lumière indirecte : un métal poli ne
 * diffuse presque rien, et les surfaces très sombres reçoivent un minimum.
 */
const giAlbedo = Fn((builder) => {
  const { material, object } = builder;
  // Fond de scène (conque) : hors du jeu ; ses lattes, teintées par instance, y comptaient pour du blanc.
  if (material.noRim) return vec4(0, 0, 0, 1);
  const weight = material.metalness === undefined ? 1 : 1 + material.metalness * (Math.min(1, material.roughness * 1.4) - 1);
  // Chute finale (uAwake : 0) : la couleur de base éclaire à elle seule. Une fonte peinte par exemplaire (`hued`) y comptait
  // pour du blanc, une bille qui brille aussi (`burns`). Le reste du morceau garde ses valeurs.
  const night = material.burns ? vec3(0.02) : material.hued && object.instanceColor ? instanceColor : null;
  const own = night ? materialColor.rgb.mul(mix(night, vec3(1), realism.uAwake)) : materialColor.rgb;
  return vec4(own.mul(weight).add(object.userData.giAlbedo ?? 0.05), 1);
})();

const nonFinite = (x) => floatBitsToUint(x).bitAnd(uint(0x7f800000)).equal(uint(0x7f800000));
/**
 * Pixels non finis remplacés, valeurs extrêmes écrêtées : sans cela, le halo (flou en
 * cascade) transforme un seul pixel NaN en un grand rectangle noir, et la lumière
 * indirecte le recopie à son tour.
 */
const sanitized = (c) => vec4(clamp(select(nonFinite(c.r).or(nonFinite(c.g)).or(nonFinite(c.b)), vec3(0), c.rgb), 0, 256), 1);

const CONTACTS = 10; // lectures par pixel des ombres de contact
const SPOTS = 16; // instruments éclairés à part dans un plan large (et le cylindre)
const HALO = 0.31; // force du halo dans l'atelier

export class PostFX {
  /** @param environment décor : `beams()` rend les faisceaux à tracer (voir environment.js) */
  constructor(renderer, scene, camera, environment) {
    Object.assign(this, { renderer, scene, camera, environment });
    const u = (this.uniforms = {
      near: uniform(camera.near),
      far: uniform(camera.far),
      size: uniform(new Vector2(1, 1)), // taille de l'image (pixels)
      tileTexel: uniform(new Vector2(1, 1)),
      shutter: uniform(0), // temps de pose / durée de l'image ; 0 = pas de flou
      maxBlur: uniform(20),
      focus: uniform(10),
      aperture: uniform(0),
      maxCoc: uniform(9),
      ao: uniform(1),
      contact: uniform(1), // ombres de contact fines
      grime: uniform(new Vector3(0.42, 0.31, 0.2)), // teinte de ce qui se loge dans les joints
      grimeShare: uniform(0.7),
      rub: uniform(0.35), // éclat des arêtes frottées
      tick: uniform(0),
      projection: uniform(new Matrix4()),
      projectionInverse: uniform(new Matrix4()),
      cameraWorld: uniform(new Matrix4()),
      eye: uniform(new Vector3()),
      giIntensity: uniform(0.2),
      spotLow: uniform(0.6), // part de lumière laissée à la structure
      crest: uniform(7), // plus haut point éclairé avec les instruments
      wheel: uniform(new Vector4(0, -1e4, 0, 1)), // orchestre : la rosace (centre, rayon)
      wallDim: uniform(0), // orchestre, plan large : ce que les murs perdent de lumière
      falling: uniform(0), // chute finale : les billes éclairent seules, 0..1
      nightfall: uniform(0), // finale : le décor s'enfonce dans la nuit derrière la machine, 0..1
      faint: uniform(0.35), // plan large : part de l'arrière-plan dans un fil plus fin que le grain
      spotHigh: uniform(1.45), // et donnée aux instruments
      spotTone: uniform(new Vector3(1, 1, 1)), // couleur de cette lumière (sous l'eau, le blanc ne reste pas blanc)
      floorDim: uniform(0), // plan large : lumière que perd le plancher entre les estrades, hors des couleurs que les notes y posent
      hush: uniform(0), // plan large : le décor, derrière la machine, perd de sa couleur
      frame: uniform(new Vector4(0, 0, 0, 1)), // la machine : demi-largeur, hauteur, arrière, avant (0 : aucune)
      spots: uniformArray(Array.from({ length: SPOTS }, () => new Vector4(1e3, 0, 0, 0))), // instruments : centre et demi-côtés, de face
      spotHue: uniformArray(Array.from({ length: SPOTS }, () => new Vector4())), // lumière de sa voix, sur chacun
      spotFrom: uniformArray(Array.from({ length: SPOTS }, () => new Vector4())), // et leur arrière (z)
      spotDeep: uniformArray(Array.from({ length: SPOTS }, () => new Vector4(0, 50, 1, 0))), // leur milieu et demi-profondeur (z), et s'il joue (0..1)
      spotRest: uniform(0.38), // lumière d'un instrument au repos, par rapport à celui qui joue
      spotNear: uniform(3.2), // (z) au-delà, plus rien de la machine
      spotGain: uniform(0), // de près : 0 ; plan large : 1
      frameDim: uniform(0), // ce que perd de lumière son plan le plus reculé
      giNear: uniform(0), // part prise tout près (1/8 de la résolution) : un tube colore ce qui le touche
      giClamp: uniform(8),
      time: uniform(0),
      vignette: uniform(0.3),
      grain: uniform(0.03),
      halation: uniform(new Vector3(0.15, 0.035, 0.003)), // frange de halo, par couche (rouge surtout)
      streak: uniform(0.022), // intensité des traînées anamorphiques
      streakThreshold: uniform(4),
      squeeze: uniform(0.62), // largeur du bokeh rapportée à sa hauteur (optique anamorphique)
      streakTint: uniform(new Vector3(0.55, 0.75, 1)),
      // Étalonnage (voir lens) : contraste au-dessus et au-dessous du gris moyen, virage des
      // noirs (ajouté) et des hautes lumières (multiplié), saturation.
      contrast: uniform(1.7), // pente au gris : l'épaule (voir lens) la rend aux hautes lumières
      // Pied adouci (1,3 auparavant) : les ombres gardent leur couleur au lieu de s'écraser ;
      // le virage des noirs (amplifié, voir SHADOW_TINT_GAIN) les sépare des hautes lumières.
      toe: uniform(1.25),
      shadowTint: uniform(shadowLift(new Vector3(), [-0.008, 0.003, 0.012])),
      highlightTint: uniform(new Vector3(1.03, 1.0, 0.955)),
      saturation: uniform(1.15),
      // HDR : pic des hautes lumières, en multiples du blanc SDR (1 : sortie SDR, inchangée).
      // Au-dessus du seuil (luminance de la scène exposée), l'image gagne en éclat jusqu'au
      // pic, à moitié chemin à seuil + douceur.
      hdrPeak: uniform(1),
      hdrKnee: uniform(1.5),
      hdrSoft: uniform(6),
      // Le milieu où baigne la scène (eau, air humide, pluie) : voir `air` plus bas.
      airLoss: uniform(new Vector3()), // absorption par mètre et par couleur
      airGlow: uniform(new Vector3()), // lumière d'ensemble du milieu, vue à l'infini
      airTint: uniform(new Vector3(1, 1, 1)), // couleur que le milieu donne aux rayons
      airSun: uniform(0), // densité des rayons de la lumière principale (0 : ni rayons ni absorption)
      airNear: uniform(0), // part de cette absorption dès l'objectif (dans l'eau, le sujet aussi est derrière de l'eau)
      airClear: uniform(0), // (m) avant cette distance, le milieu n'absorbe rien : le sujet garde ses couleurs
      airBroad: uniform(2.6), // les rayons viennent de plus grandes trouées que les taches au sol
      airFar: uniform(40), // (m) portée des rayons
      airSky: uniform(90), // épaisseur d'air (m) devant le ciel du lieu, qui porte déjà sa brume
      roseHub: uniform(new Vector4(0, -1e4, 0, 1)), // son axe (monde) et son rayon
      rosePlane: uniform(new Vector4(0, 0, 0, -1)), // plan de la rosace : normale, distance (rosaceSlide.js)
      airStage: uniform(new Vector4(1, 3, 12, 0)), // la scène : 1, une bande (fond, demi-largeur) ; 0, un cercle (rayon)
      airLow: uniform(0), // nappes au ras du sol, derrière la scène
      airDrift: uniform(0), // (m) chemin parcouru par la brume
      airClumps: uniform(0), // part des bancs de brume : 0, un voile égal partout
      airPool: uniform(0), // le fond s'éteint vers les bords du cadre : la lumière est derrière le sujet
      beamFront: uniform(0.16), // part des faisceaux de la rosace gardée devant une pièce de la machine
      beamBirth: uniform(0.3), // (m) un faisceau naît peu à peu : vu de face, sa lampe n'est pas dans le champ
      airPhase: uniform(0.55), // anisotropie de la diffusion (Henyey-Greenstein)
      sunDirection: uniform(new Vector3(0, 1, 0)), // vers la lumière principale
    });
    this._viewProjection = new Matrix4();

    // --- Scène : couleur et vitesse, sans MSAA (TAAU anticrénelle), et en une seule passe
    // tout ce que lisent les effets : normales et couleur de base (lumière indirecte,
    // occlusion), G-buffer des reflets en espace écran. Une passe préalable les écrivait :
    // elle redessinait toute la scène, soit un tiers du temps processeur d'une image.
    // Ces sorties suivent le mélange du matériau : les opaques les écrivent ; les objets
    // transparents (verre, effets) y ajoutent un zéro de couverture nulle et laissent celles
    // de ce qu'ils couvrent, comme pour la vitesse (nodes.seeThrough).
    const opaqueOnly = (node) => Fn(({ material }) => (material.transparent ? vec4(0) : node))();
    const gBuffer = ssrGBuffer();
    const outputs = {
      output,
      velocity,
      normal: opaqueOnly(vec4(normalView, environmentShare)), // alpha : reflet d'environnement déjà dans l'image
      albedo: opaqueOnly(giAlbedo),
      ssrNormals: opaqueOnly(gBuffer.ssrNormals),
      // (`facetted` : une cuve martelée, un pavillon cabossé gardent le reflet de l'environnement. Tracé à demi-résolution sur des facettes, celui de
      // l'écran s'y cassait en marches d'escalier. Une rugosité de 1 passe le seuil : aucun rayon n'est lancé.)
      ssrSpecular: Fn(({ material }) => (material.transparent ? vec4(0) : material.facetted ? vec4(gBuffer.ssrSpecular.rgb, 1) : gBuffer.ssrSpecular))(),
    };
    // Lumière d'ensemble sans son ombre (nodes.keyShare). Ce qui passe devant (verre, lueurs) la couvre comme il couvre l'image.
    const keyArea = environment?.keyArea;
    // (Une septième sortie, 48 octets par pixel : sinon l'ombre reste dans les matières.)
    const apart = Boolean(keyArea) && renderer.backend.device?.limits.maxColorAttachmentBytesPerSample >= 48 && !new URLSearchParams(location.search).has('forward');
    if (apart) outputs.key = Fn(({ material }) => (material.transparent ? vec4(0, 0, 0, output.a) : vec4(keyShare, 1)))();
    const sceneMRT = mrt(outputs);
    for (const name of Object.keys(outputs)) if (name !== 'output') sceneMRT.setBlendMode(name, new BlendMode(MaterialBlending));
    const scenePass = (this.scenePass = pass(scene, camera, { samples: 0 }));
    scenePass.setMRT(sceneMRT);
    scenePass.getTexture('albedo').type = UnsignedByteType; // couleur de base, entre 0 et 1
    const depth = scenePass.getTextureNode('depth');
    const speed = scenePass.getTextureNode('velocity');
    const solidNormal = scenePass.getTextureNode('normal');
    const viewDist = (at) => perspectiveDepthToViewZ(depth.sample(at).level(0).r, u.near, u.far).negate();
    // Géométrie des surfaces opaques (le verre et les effets n'écrivent pas la profondeur),
    // lue par la lumière indirecte et les faisceaux.
    const depthAt = (at) => depth.sample(at).level(0).r;
    const viewAt = (at, d) => getViewPosition(at, d, u.projectionInverse);
    const normalAt = (at) => {
      const n = solidNormal.sample(at).level(0).xyz;
      return n.div(max(length(n), 1e-5));
    };

    // --- Occlusion ambiante : demi-résolution, débruitée et accumulée d'une image à
    // l'autre ; remontée à pleine résolution dans le shader des matériaux, contre leur
    // profondeur (pas de halo aux silhouettes). Elle lit la profondeur, les normales et la
    // vitesse de la passe de scène de l'image précédente (ses matériaux la lisent pendant
    // qu'elle se dessine) : un retard d'une image, sous l'accumulation du module (~10
    // images). Le décalage de caméra de TAAU est pris en compte par le module.
    const occlusion = (this.occlusion = xeGTAO(depth, camera, { normalNode: solidNormal, velocityNode: speed, radius: 0.5 }));
    scenePass.contextNode = builtinAOContext(mix(1, occlusion.getMaterialAONode().clamp(0, 1).pow(1.6), u.ao));

    // --- Anticrénelage temporel, avec montée en résolution (TAAU de three-advanced-techniques :
    // détails fins verrouillés, reconstruction en 4 lectures). L'image nettoyée de ses
    // pixels non finis est rendue à l'échelle de la passe : TAAU en déduit sa taille d'entrée.
    const color = apart ? this.relight(scenePass, { depth, solidNormal, depthAt, viewAt, keyArea }) : scenePass.getTextureNode('output');
    // Reflets en espace écran : ils remplacent le reflet de l'environnement là où ils
    // trouvent la scène, le sol satiné compris (seuil de rugosité relevé pour lui).
    // Tracés sur un pixel sur quatre, la composition restant à pleine résolution : à
    // pleine résolution ils coûtaient au processeur graphique ~8 ms par image.
    // Profondeur linéaire du G-buffer : tirée de celle de la scène (0 sur le fond).
    const linearDepth = (this.linearDepth = rtt(select(depthAt(uv()).lessThan(1), viewDist(uv()), 0), null, null, { type: HalfFloatType, format: RedFormat, depthBuffer: false }));
    const reflections = (this.reflections = ssr(color, scenePass, { linearDepthNode: linearDepth, roughnessFadeStart: 0.45, roughnessCutoff: 0.75, thickness: 0.2, resolutionScale: 0.5 }));
    // L'environnement est figé à la construction : refait quand la sonde le remplace (render()).
    // Ombres de contact : l'occlusion ci-dessus porte à un mètre et ne marque pas la ligne où deux pièces se touchent.
    // Celle-ci ne regarde qu'à quelques centimètres (un peu plus de loin, pour qu'il en reste quelque chose), et assombrit
    // toute la lumière. Tirage tournant, avant l'anticrénelage temporel qui en fait la moyenne. Ce qui luit n'y perd rien.
    const contact = Fn(([lit]) => {
      const d = depthAt(uv()).toVar();
      const touch = vec3(1).toVar();
      const p = viewAt(uv(), d).toVar();
      const far = p.z.negate().toVar();
      const n = normalAt(uv()).toVar();
      const ground = float(0).toVar();
      const sum = float(0).toVar(); // ce qui se dresse autour : un joint, un creux
      const bare = float(0).toVar(); // ce qui se dérobe : une arête
      const inQuad = mod(floor(screenCoordinate.xy), 2).toVar();
      If(d.lessThan(0.9999999).and(u.contact.greaterThan(0)), () => {
        const up = u.cameraWorld.mul(vec4(n, 0)).y;
        ground.assign(smoothstep(0.93, 0.99, up));
        const r = max(mix(float(0.085), float(0.14), ground), far.mul(0.0042)).toVar();
        const span = min(r.div(far).mul(0.5), 0.05).mul(vec2(u.projection.element(0).element(0), u.projection.element(1).element(1))).toVar();
        // Les quatre pixels d'un carré se partagent le disque (un tirage par carré, un quart de pas chacun), et leur moyenne
        // est prise plus bas : quarante lectures au lieu de dix. Seul, un pixel laissait une trame de points sur une touche
        // qui s'enfonce, là où l'anticrénelage n'a pas d'image d'avant à moyenner.
        const phi = interleavedGradientNoise(floor(screenCoordinate.xy.div(2)).add(u.tick.mul(5.588238))).mul(6.2831853).add(inQuad.x.add(inQuad.y.mul(2)).mul(6.2831853 / 4));
        Loop(CONTACTS, ({ i }) => {
          const q = uv().add(vogelDiskSample(i, CONTACTS, phi).mul(span));
          const v = viewAt(q, depthAt(q)).sub(p).toVar();
          const near = max(r.mul(r).sub(v.dot(v)), 0).div(r.mul(r));
          const rise = v.dot(n).toVar();
          const slack = far.mul(0.0006).add(0.002);
          sum.addAssign(near.mul(max(rise.sub(slack), 0)).div(length(v).add(0.001)));
          bare.addAssign(near.mul(max(rise.negate().sub(slack), 0)).div(length(v).add(0.001)));
        });
      });
      const [stepX, stepY] = [inQuad.x.sub(0.5).mul(dFdx(screenCoordinate.x)), inQuad.y.sub(0.5).mul(dFdy(screenCoordinate.y))];
      // (Jamais d'un objet à l'autre.)
      const same = smoothstep(0.05, 0.02, fwidth(far).div(far.max(0.1)));
      for (const v of [sum, bare]) v.subAssign(dFdx(v).mul(stepX).add(dFdy(v).mul(stepY)).mul(same));
      If(d.lessThan(0.9999999).and(u.contact.greaterThan(0)), () => {
        const calm = smoothstep(0.8, 2.4, luminance(lit)).oneMinus();
        const snug = sum.div(CONTACTS).toVar();
        // Vécu : la crasse se loge dans les joints, par plaques, et l'arête que l'on frotte s'éclaircit. L'usure des matières
        // (nodes.js, `curvature`) ne lit que la forme d'une pièce ; ici, on voit où deux pièces se rencontrent.
        const w = u.cameraWorld.mul(vec4(p, 1)).xyz.toVar();
        const patch = sin(w.dot(vec3(7.1, 11.3, -5.7)).add(sin(w.dot(vec3(17.3, -9.1, 13.7))).mul(1.8))).mul(0.5).add(0.5);
        const fine = sin(w.dot(vec3(61, -47, 53)).add(sin(w.dot(vec3(-37, 71, 29))).mul(2.1))).mul(0.5).add(0.5);
        const grime = smoothstep(0.03, 0.2, snug.mul(1.2).mul(patch.mul(0.9).add(fine.mul(0.5)).add(0.35))).mul(u.grimeShare);
        const rub = smoothstep(0.06, 0.24, bare.div(CONTACTS)).mul(patch.oneMinus().mul(0.7).add(0.3)).mul(u.rub);
        // (Au sol, un pied mince occupe peu de lectures : son ombre y compte davantage, et la poussière s'amasse autour.)
        const shade = snug.mul(mix(float(5.5), float(15), ground)).clamp(0, 0.84).oneMinus();
        touch.assign(mix(vec3(1), mix(vec3(1), u.grime, grime).mul(shade).mul(rub.add(1)), calm.mul(u.contact)));
      });
      return lit.mul(touch);
    });
    const grounded = (c) => vec4(contact(c.rgb), c.a);
    // Les notes qui sonnent éclairent la machine (noteLight.js) : avant l'anticrénelage, comme toute lumière.
    const notes = noteLightPass(camera, { depthAt, normalAt, albedoAt: (at) => scenePass.getTextureNode('albedo').sample(at).level(0).rgb, glossAt: (at) => scenePass.getTextureNode('ssrSpecular').sample(at).level(0), u });
    this.noteLight = notes.node;
    const sounding = (c) => Fn(() => vec4(notes.apply(c.rgb, uv()), c.a))();
    this.shaded = () => sounding(grounded(sanitized(ssrComposite(color, reflections, scene.environment, {
      environmentIntensity: () => scene.environmentIntensity,
      environmentShare: (p) => solidNormal.load(ivec2(p)).a,
    }))));
    this.reflectedEnvironment = scene.environment;
    const beauty = (this.beauty = rtt(this.shaded(), null, null, { type: HalfFloatType, depthBuffer: false }));
    // Le verre lit cette image-ci à la suivante (nodes.bentGlass).
    behind.map.value = beauty.renderTarget.texture;
    behind.uShare.value = 1;

    // --- Lumière indirecte, « triche » gratuite : la pyramide de flous de l'image (celle que
    // construisent déjà les reflets), lue à son niveau le plus grossier (1/32 de la résolution),
    // éclaire chaque surface selon sa couleur de base. Une surface claire prend ainsi le ton de ce
    // qui l'entoure (le néon sur le plancher, le bois sur les touches). Elle remplace un tracé de
    // rayons en espace écran et ses quatre débruitages (~3 ms par image). Mesuré sur sept plans
    // de la démo, elle rend le ton d'ensemble du tracé, pas son placement exact (le tracé voyait
    // les recoins) ; une version décalée selon la normale, ou qui ne gardait que les voisins plus
    // clairs, s'en éloignait davantage.
    const pyramid = colorPyramid(color, { levels: 5 });
    // Chute finale : la machine n'est plus éclairée que par les billes qui la traversent (rainLight.js). Une passe à elle : ses
    // six grilles et les lectures de la scène ne tiennent pas ensemble dans les seize textures d'un programme.
    this.rain = rtt(
      Fn(() => {
        const z = depthAt(uv()).toVar();
        const at = u.cameraWorld.mul(vec4(viewAt(uv(), z), 1)).xyz.toVar();
        const got = rainOn({ p: at, n: u.cameraWorld.mul(vec4(normalAt(uv()), 0)).xyz.toVar(), eye: normalize(u.eye.sub(at)).toVar(), albedo: scenePass.getTextureNode('albedo').sample(uv()).level(0).rgb, gloss: scenePass.getTextureNode('ssrSpecular').sample(uv()).level(0).toVar() });
        return vec4(got.mul(step(z, 0.9999999)), 1);
      })(),
      null,
      null,
      { type: HalfFloatType, depthBuffer: false },
    );
    // (Avant l'anticrénelage temporel : tout ceci se décide sur une profondeur en escalier, décalée à chaque image. Posé après,
    // il recréait les marches que le lissage venait d'effacer, et les plans larges se hachaient.)
    const staged = Fn(() => {
      const base = beauty.sample(uv()).toVar();
      const bare = base.rgb.toVar(); // (chute finale : plus personne à mettre en valeur, chaque bille garde sa pleine couleur)
      // Hors des surfaces opaques (fond, vitres seules) : ni ombre ni lumière.
      const solid = step(depthAt(uv()), 0.9999999);
      // (Lue en quatre points à un demi-pas : une seule lecture d'un niveau si grossier dessinait autour d'un point brûlant un carré aux bords droits.)
      const half5 = vec2(16).div(u.size);
      const bounce = [vec2(1, 1), vec2(-1, 1), vec2(1, -1), vec2(-1, -1)].map((d) => min(pyramid.sample(uv().add(d.mul(half5)), float(5)), u.giClamp)).reduce((a, b) => a.add(b)).mul(0.25);
      // Lumière ambiante comme une autre : l'occlusion l'éteint au fond des creux et au
      // contact des pièces (sans elle, ce voile uniforme aplatissait le modelé des contacts).
      const shade = mix(1, occlusion.getAONode().r.clamp(0, 1), u.ao);
      // (Plafonnée : le sol porte sa couleur dans son graphe et passerait ici pour du blanc.)
      const near = min(pyramid.sample(uv(), float(3)), 2).mul(min(scenePass.getTextureNode('albedo').sample(uv()).rgb.add(0.03), 0.14)).mul(solid.mul(shade)).mul(u.giNear);
      // Étagement : au fond d'une machine aussi dense, douze plans de rouages se cachent le jour les uns aux autres.
      // L'occlusion à l'écran n'en voit rien (elle ne porte qu'à un mètre) : le fond y était aussi clair que le
      // devant, et de loin tout se confondait en un treillis. Ce qui luit par soi-même n'y perd rien.
      const at = u.cameraWorld.mul(vec4(viewAt(uv(), depthAt(uv())), 1)).xyz.toVar();
      const { x: half, y: high, z: back, w: ahead } = u.frame;
      const inside = smoothstep(half.add(0.5), half, at.x.abs()).mul(smoothstep(high.add(0.6), high, at.y)).mul(smoothstep(0.02, 0.5, at.y)).mul(step(back.sub(0.4), at.z));
      const sunk = smoothstep(ahead, back, at.z).mul(inside).mul(u.frameDim).mul(smoothstep(0.5, 1.6, luminance(base.rgb)).oneMinus()).mul(solid);
      base.rgb.mulAssign(sunk.oneMinus());
      // Plan large : le chef opérateur pose sa lumière sur les instruments et la retire à ce qui les porte. À valeur
      // égale, rails, montants et cordes ne font qu'une dentelle où l'œil ne trouve rien.
      // (Distance au plus proche instrument, chacun une boîte : quelques opérations par boîte, et rien hors de la machine.)
      const body = smoothstep(half.add(0.5), half, at.x.abs()).mul(smoothstep(u.crest.add(2.4), u.crest.add(1.8), at.y)).mul(smoothstep(0.02, 0.4, at.y)).mul(step(back.sub(1.4), at.z)).mul(smoothstep(u.spotNear.add(0.3), u.spotNear.sub(0.3), at.z)).mul(solid).mul(u.spotGain).toVar();
      // (L'orchestre est rond : la boîte y mordait sur la conque, et y découpait un grand panneau noir.)
      body.mulAssign(mix(float(1), smoothstep(half.sub(0.1), half.sub(0.7), length(at.xz)), step(0.001, u.floorDim)));
      // (La rosace n'est la boîte de personne : prise pour un support, elle perdait les quatre cinquièmes de sa lumière.)
      body.mulAssign(smoothstep(u.wheel.w.add(0.35), u.wheel.w.add(0.9), length(at.sub(u.wheel.xyz))));
      If(body.greaterThan(0.004), () => {
        const off = float(1).toVar();
        // Là où deux boîtes se touchent, leurs réglages se fondent : choisir la plus proche traçait à leur jonction des
        // triangles sombres aux bords nets, sur le cylindre à picots.
        const blend = vec4(0, 0, 0, 1e-4).toVar(); // (qui joue, lumière d'en haut, peaux blanches déjà en pleine lumière) × poids, poids
        const hues = vec3(0).toVar();
        const deck = float(0).toVar();
        for (let i = 0; i < SPOTS; i++) {
          const b = u.spots.element(i);
          const from = u.spotFrom.element(i);
          const deep = u.spotDeep.element(i);
          // (Tournée comme l'instrument : d'aplomb, la boîte d'un instrument de biais prenait aussi ses voisins et leurs pieds.)
          const [dx, dz] = [at.x.sub(b.x), at.z.sub(deep.x)];
          const [lx, lz] = [dx.mul(from.w.add(1)).sub(dz.mul(from.x)), dx.mul(from.x).add(dz.mul(from.w.add(1)))];
          const gap = max(max(lx.abs().sub(b.z), at.y.sub(b.y).abs().sub(b.w)), lz.abs().sub(deep.y)).toVar();
          const share = smoothstep(0.3, -0.25, gap).toVar();
          // (Dans la salle, le plancher de l'estrade reste sombre : plus large que l'instrument, il prenait toute sa lumière.)
          deck.addAssign(smoothstep(0.16, 0.34, at.y.sub(b.y.sub(b.w))).mul(share));
          blend.addAssign(vec4(deep.z, from.y, from.z, 1).mul(share));
          hues.addAssign(u.spotHue.element(i).xyz.mul(share));
          off.assign(min(off, gap));
        }
        const live = blend.x.div(blend.w).toVar();
        live.assign(mix(live, live.pow(1.6), step(0.001, u.floorDim))); // (de si loin, l'écart entre celui qui mène et les autres doit sauter aux yeux)
        const fall = blend.y.div(blend.w).toVar();
        const pale = blend.z.div(blend.w).toVar();
        // (`fall` : une lumière qui vient d'en haut et se perd vers le bas, le long de l'élévateur.)
        const board = mix(float(1), deck.div(blend.w).clamp(0, 1).mul(0.72).add(0.28), step(0.001, u.floorDim)).toVar();
        const lead = smoothstep(0.14, -0.06, off).mul(board).mul(mix(float(1), smoothstep(-1, high, at.y).mul(0.95).add(0.05), fall)).toVar();
        const calm = smoothstep(0.45, 1.55, luminance(base.rgb)).oneMinus(); // ce qui brille déjà n'en a pas besoin
        const hold = body.mul(calm).toVar();
        // Un fil plus fin que le grain de l'image s'y fond dans ce qu'il cache, au lieu de s'y découper en pointillé
        // noir : vide des deux côtés, à moins de deux pixels, il prend pour part la couleur de ses voisins.
        // (Une bille, trois fois plus large, garde la sienne ; les cordes des instruments aussi.)
        const depthOf = (p) => viewAt(p, depthAt(p)).z.negate();
        const here = depthOf(uv()).add(0.3).toVar();
        const reach = u.size.y.mul(0.0021).div(u.size);
        const ghost = vec4(0).toVar();
        for (const way of [vec2(1, 0), vec2(0, 1)]) {
          const [a, b] = [uv().add(way.mul(reach)), uv().sub(way.mul(reach))];
          const alone = step(here, depthOf(a)).mul(step(here, depthOf(b)));
          ghost.addAssign(vec4(beauty.sample(a).rgb.add(beauty.sample(b).rgb).mul(0.5), 1).mul(alone));
        }
        base.rgb.assign(mix(base.rgb, ghost.rgb.div(ghost.w.max(1)), ghost.w.min(1).mul(lead.oneMinus()).mul(body).mul(u.faint).mul(smoothstep(u.focus.mul(0.6), u.focus.mul(0.9), here))));
        // Ce qui porte passe derrière : moins de lumière et moins de couleur, sauf les billes et les tubes allumés.
        base.rgb.assign(mix(base.rgb, vec3(luminance(base.rgb)), hold.mul(lead.oneMinus()).mul(0.45)));
        // (Jamais au-delà du blanc : un tuyau clair, dans la boîte d'un instrument, y brûlait et l'emportait sur ce qui joue.)
        const lift = mix(vec3(u.spotLow), u.spotTone.mul(u.spotHigh).mul(u.nightfall.mul(u.floorDim.oneMinus()).mul(0.5).add(1)).mul(pale.mul(-0.5).add(1)).mul(mix(u.spotRest, float(1), live)), lead);
        base.rgb.mulAssign(mix(vec3(1), min(lift, vec3(max(float(1), mix(mix(u.nightfall.mul(0.25).add(0.55), live.mul(live).mul(0.3).add(0.06), step(0.001, u.floorDim)), float(0.2).mul(mix(float(1), live, step(0.001, u.floorDim))), pale).div(luminance(base.rgb).max(1e-3))))), hold));
        // Dans la salle, un rail poli renvoie la poursuite et devient la chose la plus blanche de l'image : son éclat est
        // plié sous celui des instruments. (Ce qui a une couleur, une note, une bille allumée, garde la sienne.)
        const glare = luminance(base.rgb).toVar();
        const tinted = smoothstep(0.35, 0.65, max(base.r, max(base.g, base.b)).sub(min(base.r, min(base.g, base.b))).div(max(base.r, max(base.g, base.b)).max(1e-3)));
        const folded = min(glare, float(0.06).add(glare.sub(0.06).max(0).mul(0.14)));
        // (Et plafonné hors de ce qui joue : un toboggan laqué blanc, sous sa lampe, restait le point le plus clair du plateau.)
        const capped = min(folded, mix(float(0.13), float(1), lead.mul(live)));
        base.rgb.mulAssign(mix(float(1), capped.div(glare.max(1e-3)), body.mul(tinted.oneMinus()).mul(step(0.001, u.floorDim))));
        // Une douche à la couleur de sa voix sur l'instrument qui joue (ou que la rosace rejoue) : de si loin, ses notes ne sont que des points.
        // (Elle teinte la lumière déjà là, avec ses ombres et ses reflets ; ajoutée à plat, elle faisait du bois et des peaux un seul plastique.)
        const shower = hues.div(blend.w).toVar();
        base.rgb.mulAssign(shower.mul(2.4).mul(lead).mul(body).add(1));
        const facing = scenePass.getTextureNode('normal').sample(uv()).xyz.dot(vec3(-0.3, 0.72, 0.62)).max(0).mul(0.85).add(0.15);
        base.rgb.addAssign(scenePass.getTextureNode('albedo').sample(uv()).rgb.add(0.02).mul(shower).mul(0.22).mul(lead).mul(body).mul(facing).mul(shade));
      });
      const beyond = smoothstep(back.sub(1), back.sub(5), at.z).mul(u.hush).mul(u.spotGain).mul(solid);
      // (Moins de couleur et de lumière, jamais un voile : un décor laiteux ne ressemble plus à du carton éclairé.)
      base.rgb.assign(mix(base.rgb, vec3(luminance(base.rgb)).mul(0.62), beyond));
      // À la finale, tout ce qui est derrière la roue s'éteint : aussi clair que la machine, le mur l'avalait.
      // (De même les murs de côté ; et le sol, sauf là où les notes l'éclairent : leur couleur est vive, celle du sol ne l'est pas.)
      const behindRose = smoothstep(u.rosePlane.w, u.rosePlane.w.sub(1.2), at.dot(u.rosePlane.xyz));
      const aside = smoothstep(half.add(1), half.add(2.5), length(at.xz)).mul(smoothstep(0.1, 0.6, at.y));
      // (Dans la salle, le mur de lattes est la plus grande surface claire du cadre, et il ne raconte rien.)
      base.rgb.mulAssign(aside.mul(u.wallDim).mul(u.spotGain).mul(solid).oneMinus());
      const [top, low] = [max(base.r, max(base.g, base.b)), min(base.r, min(base.g, base.b))];
      const plain = smoothstep(0.72, 0.42, top.sub(low).div(top.max(1e-4))).mul(smoothstep(0.12, 0.03, at.y));
      // (Une lampe derrière le mur brûle les vitres et les fers qu'elle touche : rien, là-bas, ne luit plus que le vitrail.)
      const dull = smoothstep(0.75, 0.5, top.sub(low).div(top.max(1e-4)));
      base.rgb.mulAssign(mix(float(1), min(float(0.3).div(luminance(base.rgb).max(1e-3)), 1), behindRose.mul(u.nightfall.min(1)).mul(dull)));
      base.rgb.mulAssign(max(max(behindRose, aside).mul(0.56).mul(u.nightfall), plain.mul(max(u.nightfall.mul(0.6), u.floorDim.mul(u.spotGain)))).oneMinus());
      base.rgb.assign(mix(base.rgb, bare, u.falling));
      base.rgb.addAssign(this.rain.sample(uv()).rgb.mul(shade).mul(step(1e-6, rainGain.on))); // (chute finale, voir plus haut)
      return vec4(base.rgb.add(bounce.mul(scenePass.getTextureNode('albedo').sample(uv()).rgb).mul(solid.mul(shade)).mul(u.giIntensity)).add(near), base.a);
    });


    // --- Faisceaux des projecteurs dans la brume, au quart de la résolution.
    const vectors = () => Array.from({ length: BEAMS }, () => new Vector3());
    const beams = (this.beams = { apex: vectors(), axis: vectors(), color: vectors(), shape: vectors() }); // shape : cosinus du demi-angle, longueur, indice de carte d'ombres (−1 : aucune)
    const [apexes, axes, colors, shapes] = [beams.apex, beams.axis, beams.color, beams.shape].map((list) => uniformArray(list));
    // Cartes d'ombres des poursuites : créées par le moteur à leur premier rendu, branchées alors.
    this.shadows = Array.from({ length: SHADOWED }, () => {
      const blank = new DepthTexture(1, 1);
      blank.compareFunction = LessEqualCompare;
      return { map: texture(blank), matrix: uniform(new Matrix4()) };
    });
    // Gobo des poursuites : il découpe aussi leur faisceau dans la brume (mêmes coordonnées
    // que la projection de la lumière, la matrice d'ombre).
    const gobo = environment?.gobo ? texture(environment.gobo) : null;
    const slide = environment?.slide ? texture(environment.slide.texture) : null;
    const litBy = (slot, p) => {
      const visible = vec3(1).toVar();
      this.shadows.forEach(({ map, matrix }, index) => {
        If(slot.sub(index).abs().lessThan(0.5), () => {
          const c = matrix.mul(vec4(p, 1)).toVar();
          const sh = c.xyz.div(c.w).toVar();
          If(c.w.greaterThan(0).and(sh.x.greaterThanEqual(0)).and(sh.x.lessThanEqual(1)).and(sh.y.greaterThanEqual(0)).and(sh.y.lessThanEqual(1)).and(sh.z.lessThanEqual(1)), () => {
            visible.assign(map.sample(vec2(sh.x, sh.y.oneMinus())).compare(sh.z.sub(0.0005)));
            // (Le contre-jour, première tête à ombre, a traversé la rosace : lue floue, une couleur par plage de billes.)
            if (index === 0 && slide) {
              const pane = slide.sample(sh.xy).level(3).toVar();
              // (La lampe est large : dans l'air, un tube ou une corde n'y font pas d'ombre franche. Franches, ces ombres
              // hachaient la brume de traits verticaux devant toute la machine.)
              visible.assign(mix(vec3(1), visible, 0.3));
              visible.mulAssign(pane.rgb.mul(pane.a).mul(smoothstep(-0.1, 0.25, dot(p, u.rosePlane.xyz).sub(u.rosePlane.w)))); // (rien derrière la roue : la lumière y est encore blanche)
            }
            else if (gobo) visible.mulAssign(gobo.sample(sh.xy).level(0).r);
          });
        });
      });
      return visible;
    };
    // Lumière principale dans l'air : marche dans sa carte d'ombres et dans ce qu'elle traverse avant la
    // scène (nodes.cookie). Les trouées du feuillage et les rides de l'eau y deviennent des rayons, et la
    // machine y découpe son ombre.
    const sun = (this.sunShadow = (() => {
      const blank = new DepthTexture(1, 1);
      blank.compareFunction = LessEqualCompare;
      return { map: texture(blank), matrix: uniform(new Matrix4()) };
    })());
    const sunlit = (p) => {
      const c = sun.matrix.mul(vec4(p, 1)).toVar();
      const inside = c.x.greaterThan(0).and(c.x.lessThan(1)).and(c.y.greaterThan(0)).and(c.y.lessThan(1)).and(c.z.lessThan(1));
      const seen = sun.map.sample(vec2(c.x, c.y.oneMinus())).compare(c.z.sub(0.0008));
      return select(inside, seen, float(1)).mul(cookieAt(p, 2, u.airBroad).pow(1.8));
    };
    // (La carte des bancs est posée par setAir : cuite d'ici, en plein rendu, elle sortait noire, et le reste avec elle.)
    const mistMap = (this.mistMap = texture(new DataTexture(new Uint8Array([128, 128, 128, 128]), 1, 1)));
    // (Le filtre est figé dans le shader à la construction, d'après cette carte d'attente : au plus proche, réglage de DataTexture,
    // la vraie carte se lisait par pavés rectangulaires.)
    Object.assign(mistMap.value, { magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, wrapS: RepeatWrapping, wrapT: RepeatWrapping });
    mistMap.value.needsUpdate = true;
    const reachAt = (at) => length(viewAt(at, depthAt(at)));
    const marched = rtt(
      Fn(() => {
        const world = u.cameraWorld.mul(vec4(viewAt(uv(), depthAt(uv())), 1)).xyz;
        const reach = length(world.sub(u.eye)).toVar();
        const dir = world.sub(u.eye).div(max(reach, 1e-4)).toVar();
        // Départ de la marche : seize décalages en trame de quatre sur quatre, que l'agrandissement moyenne exactement (voir
        // `hazed`). Un bruit sans période laissait des croisillons sur les grands faisceaux de la finale.
        const cell = (a) => fract(a.x.mul(0.5).add(a.y.mul(a.y).mul(0.75)));
        const at = floor(screenCoordinate.xy).toVar();
        const noise = cell(floor(at.mul(0.5))).mul(0.25).add(cell(at)).add(1 / 32).toVar();
        const sum = vec3(0).toVar();
        If(u.airSun.greaterThan(0), () => {
          const far = min(reach, u.airFar).toVar();
          const pace = far.div(AIR_STEPS).toVar();
          const got = float(0).toVar();
          Loop({ start: 0, end: AIR_STEPS, name: 'q' }, ({ q }) => {
            const d = float(q).add(noise).mul(pace).toVar();
            got.addAssign(sunlit(u.eye.add(dir.mul(d))).mul(exp(d.mul(-0.03))).mul(smoothstep(u.airClear.mul(0.6), u.airClear.mul(1.12), d).mul(0.94).add(0.06)));
          });
          const g = u.airPhase;
          const toward = dot(dir, u.sunDirection);
          const phase = g.mul(g).oneMinus().div(g.mul(g).add(1).sub(g.mul(2).mul(toward)).pow(1.5));
          sum.addAssign(cookie.uColor.mul(u.airTint).mul(got.mul(pace).mul(u.airSun).mul(min(phase, 6).mul(0.6).add(0.4))));
        });
        Loop(BEAMS, ({ i }) => {
          const color = colors.element(i).toVar();
          If(color.r.add(color.g).add(color.b).lessThanEqual(0), () => {
            Continue();
          });
          const apex = apexes.element(i).toVar();
          const axis = axes.element(i).toVar();
          const shape = shapes.element(i).toVar();
          const cosEdge = shape.x;
          const len = shape.y;
          // Cône : (P − sommet)·axe ≥ |P − sommet|·cos. Le long du rayon, c'est un trinôme en t.
          const co = u.eye.sub(apex).toVar();
          const vd = dot(dir, axis).toVar();
          const cd = dot(co, axis).toVar();
          const c2 = cosEdge.mul(cosEdge).toVar();
          const a = vd.mul(vd).sub(c2).toVar();
          const b = vd.mul(cd).sub(c2.mul(dot(dir, co))).mul(2).toVar();
          const k = cd.mul(cd).sub(c2.mul(dot(co, co)));
          const t0 = float(0).toVar();
          const t1 = float(reach).toVar();
          const disc = b.mul(b).sub(a.mul(k).mul(4)).toVar();
          If(a.abs().lessThan(1e-5), () => {
            Continue();
          });
          If(disc.lessThan(0), () => {
            // Aucune racine : le rayon est tout entier hors du cône, ou tout entier dedans.
            If(a.lessThan(0), () => {
              Continue();
            });
          }).Else(() => {
            const root = sqrt(disc);
            const ra = b.negate().sub(root).div(a.mul(2));
            const rb = b.negate().add(root).div(a.mul(2));
            const lo = min(ra, rb).toVar();
            const hi = max(ra, rb).toVar();
            If(a.lessThan(0), () => {
              // Dans le cône entre les deux racines (si c'est bien la nappe du faisceau).
              If(cd.add(lo.add(hi).mul(0.5).mul(vd)).lessThanEqual(0), () => {
                Continue();
              });
              t0.assign(max(t0, lo));
              t1.assign(min(t1, hi));
            })
              .ElseIf(cd.add(lo.sub(1).mul(vd)).greaterThan(0), () => {
                t1.assign(min(t1, lo));
              })
              .Else(() => {
                t0.assign(max(t0, hi));
              });
          });
          // Tronqué le long de l'axe : de la lentille au bout du faisceau.
          If(vd.abs().greaterThan(1e-5), () => {
            const ta = float(0.25).sub(cd).div(vd).toVar();
            const tb = len.sub(cd).div(vd).toVar();
            t0.assign(max(t0, min(ta, tb)));
            t1.assign(min(t1, max(ta, tb)));
          }).ElseIf(cd.lessThan(0.25).or(cd.greaterThan(len)), () => {
            Continue();
          });
          If(t1.lessThanEqual(t0), () => {
            Continue();
          });
          const stepLength = t1.sub(t0).div(BEAM_STEPS).toVar();
          const gathered = vec3(0).toVar();
          Loop({ start: 0, end: BEAM_STEPS, name: 's' }, ({ s }) => {
            const p = u.eye.add(dir.mul(t0.add(float(s).add(noise).mul(stepLength)))).toVar();
            const rel = p.sub(apex).toVar();
            const along = dot(rel, axis).toVar();
            const cosine = along.div(max(length(rel), 1e-4));
            // Dense dans l'axe, fondu sur le bord ; la lumière se dilue en s'élargissant
            // et la brume l'éteint avant le bout du faisceau. Cœur serré et dilution rapide :
            // le faisceau est vif à la lentille et ne laisse pas un voile gris sur le sujet.
            const core = smoothstep(cosEdge, mix(cosEdge, 1, 0.7), cosine);
            const radial = core.mul(core);
            const spread = float(1).div(along.mul(along).mul(0.1).add(1));
            const fade = smoothstep(len.mul(0.55), len, along).oneMinus().mul(smoothstep(0, u.beamBirth, along));
            const visible = vec3(1).toVar();
            const dense = radial.mul(spread).mul(fade).toVar();
            If(shape.z.greaterThanEqual(0).and(dense.greaterThan(1e-4)), () => { // (nulle : inutile de chercher son ombre)
              visible.assign(litBy(shape.z, p));
            });
            // (La lampe de la rosace : pas de brume dans le volume de la machine ni devant elle, elle la noyait jusque dans ses vides.)
            const lamp = shape.z.abs().lessThan(0.5).and(u.roseHub.y.greaterThan(-1000));
            const own = select(lamp, 1, 0).mul(smoothstep(u.frame.x.add(1.2), u.frame.x.sub(0.6), length(p.xz))).mul(smoothstep(u.frame.y.add(1), u.frame.y.sub(0.5), p.y)).mul(smoothstep(u.frame.z.sub(1.2), u.frame.z.add(0.4), p.z));
            // Ses rayons naissent à la roue et meurent avant le sol : égaux partout, ils n'étaient que des nappes sans origine.
            const born = select(lamp, exp(max(length(p.sub(u.roseHub.xyz)).sub(u.roseHub.w), 0).div(u.roseHub.w).mul(-0.5)).mul(1.9), float(1));
            gathered.addAssign(visible.mul(dense).mul(mix(float(1), u.beamFront, own)).mul(born));
          });
          // Le vitrail reste net : la brume s'écarte de la ligne qui va de l'œil à la roue, et se densifie autour.
          If(shape.z.abs().lessThan(0.5), () => {
            const on = u.rosePlane.w.sub(dot(u.eye, u.rosePlane.xyz)).div(min(dot(dir, u.rosePlane.xyz), -1e-3));
            const off = length(u.eye.add(dir.mul(on)).sub(u.roseHub.xyz)).div(u.roseHub.w);
            gathered.mulAssign(smoothstep(0.75, 1.5, off).mul(0.78).add(0.22));
            // … et ce rayon qui finit sur la machine n'en a presque pas traversé : elle baigne derrière les étages et entre eux,
            // chaque pièce s'y découpe avec ses noirs. Devant, elle posait un calque laiteux sur les instruments.
            const [half, top, back, front] = [u.frame.x, u.frame.y, u.frame.z, u.frame.w];
            const body = smoothstep(half.add(1), half.add(0.2), length(world.xz)) // (en rond : la conque, derrière l'orchestre, n'en est pas)
              .mul(smoothstep(0.12, 0.5, world.y))
              .mul(smoothstep(top.add(1.2), top.add(0.4), world.y))
              .mul(smoothstep(back.sub(0.35), back.add(0.05), world.z))
              .mul(smoothstep(front.add(0.8), front.add(0.3), world.z));
            gathered.mulAssign(mix(float(1), u.beamFront, body));
          });
          // Diffusion vers l'avant (fonction de phase) : la brume renvoie la lumière surtout
          // dans le sens où elle va. Face au projecteur, le faisceau éclate ; de côté, il se lit ;
          // la lumière dans le dos (caméra derrière la poursuite), il ne voile plus le sujet.
          // Écrêté : dans l'axe exact, vd dépasse 1 d'un rien (arrondi) et la racine d'un
          // négatif donne NaN, que le halo étalait en un grand pan noir le temps d'une image.
          const facing = float(1).sub(vd).mul(0.5).clamp(0, 1);
          const phase = facing.mul(facing.sqrt()).mul(1.4).add(0.25);
          sum.addAssign(color.mul(gathered).mul(stepLength).mul(phase));
        });
        // La distance marchée accompagne la lumière : l'agrandissement s'en sert.
        return vec4(sum, reach);
      })(),
      null,
      null,
      { resolutionScale: 0.25, depthBuffer: false },
    );
    // Agrandissement : seuls comptent les voisins qui ont marché jusqu'à la même distance.
    const hazed = Fn(() => {
      const base = staged().toVar(); // (dans la même passe : personne d'autre ne lit l'image d'avant la brume)
      const reach = reachAt(uv()).toVar();
      const sum = vec3(0).toVar();
      const total = float(0).toVar();
      // (Quatre lectures par côté, à un texel l'une de l'autre : une période de la trame, jamais un morceau.)
      Loop(4, 4, ({ i, j }) => {
        const beam = marched.sample(uv().add(vec2(float(i), float(j)).sub(1.5).div(u.size.mul(0.25)))).level(0);
        const w = float(1).div(reach.mul(0.08).add(beam.a.sub(reach).abs()));
        sum.addAssign(beam.rgb.mul(w));
        total.addAssign(w);
      });
      // Assaini comme l'image d'origine (voir sanitized) : la brume est ajoutée après, et
      // c'est elle qui nourrit le halo, les traînées et la halation.
      // Le milieu absorbe chaque couleur à son rythme au-delà du sujet, et rend la sienne : le lointain
      // perd ses rouges sous l'eau, bleuit dans la forêt, et la machine s'en détache.
      // La brume dort au sol et passe par bancs ; égale partout, elle relevait tous les noirs d'un même voile.
      const far = u.cameraWorld.mul(vec4(viewAt(uv(), depthAt(uv())), 1)).xyz.sub(u.eye).toVar();
      const bank = u.eye.add(far.mul(min(float(1), u.airClear.add(5).div(max(length(far), 0.1))))).toVar();
      const mist = mistMap.sample(vec2(bank.x.sub(u.airDrift.mul(0.35)).mul(0.045).add(bank.z.mul(0.021)), bank.y.mul(0.07).add(bank.z.mul(0.013)))).level(5.4).r;
      const dense = mix(float(1), smoothstep(0.25, 0.7, mist).mul(1.3).add(0.25).mul(exp(max(bank.y, 0).mul(-0.13)).mul(1.1).add(0.35)), u.airClumps).toVar();
      const through = exp(u.airLoss.mul(dense).mul(max(select(reach.greaterThan(110), u.airSky, min(reach, 90)).sub(u.airClear), 0).add(min(reach, u.airClear).min(7).mul(u.airNear))).negate()).toVar();
      // Au ras du sol, des nappes : deux dessins très doux qui glissent l'un sur l'autre. Elles dérivent, et le vent les emporte
      // (core/gust.js). Derrière la scène seulement (`airStage` : au-delà de son fond ou de ses côtés, ou hors de son cercle) :
      // jamais une nappe sur ce qui joue.
      const spot = u.eye.add(far).toVar();
      const past = mix(length(spot.xz).sub(u.airStage.y), max(spot.z.negate().sub(u.airStage.y), spot.x.abs().sub(u.airStage.z)), u.airStage.x).toVar();
      const lie = u.eye.add(far.mul(min(float(1), max(min(reach, u.airClear.add(16)).sub(2.2), 0).div(max(reach, 0.1))))).toVar();
      const roll = lie.x.sub(u.airDrift).toVar();
      const wisp = mistMap.sample(vec2(roll.mul(0.031), lie.z.mul(0.043).add(lie.y.mul(0.09)).add(u.airDrift.mul(0.006)))).level(5.6).r.mul(0.6)
        .add(mistMap.sample(vec2(roll.mul(0.083).add(u.airDrift.mul(0.02)), lie.z.mul(0.071).sub(lie.y.mul(0.14)).add(0.37))).level(5).r.mul(0.4)).toVar();
      const sheet = smoothstep(0.32, 0.72, wisp).mul(exp(max(lie.y, 0).mul(-0.42))).mul(u.airLow).mul(smoothstep(0.3, 3, past)).toVar();
      through.mulAssign(sheet.mul(0.8).oneMinus());
      const off = uv().sub(vec2(0.5, 0.52)).mul(vec2(1.75, 1.9)).toVar();
      const pool = mix(float(1), exp(dot(off, off).mul(-1.7)).mul(1.35), u.airPool).toVar();
      const beyond = smoothstep(u.airClear, u.airClear.add(5), reach);
      const seen = base.rgb.mul(through).mul(mix(float(1), pool.min(1).mul(0.6).add(0.4), beyond)).add(u.airGlow.mul(through.oneMinus()).mul(pool));
      // (Comprimée pour l'anticrénelage, voir `lit` : il moyenne ce que l'œil verra. Moyenné tel quel, un reflet cent fois plus
      // clair que son voisin l'emportait à lui seul, et tout bord brillant redevenait un escalier, ou une file de tirets.)
      const clean = sanitized(vec4(seen.add(sum.div(max(total, 1e-6))), 1)).rgb.toVar();
      return vec4(clean.div(max(clean.r, max(clean.g, clean.b)).add(1)), base.a);
    })();
    // (Avant la mise au point : l'objectif photographie la brume avec le reste. Ajoutée après le flou, elle suivait
    // une profondeur restée nette et cernait d'un trait clair tout ce qui se découpait sur le lointain.)
    // (Et avant l'anticrénelage : comme l'étagement, elle se décide sur une profondeur en escalier.)
    const airy = (this.airy = rtt(hazed, null, null, { type: HalfFloatType, depthBuffer: false }));
    const smoothed = (this.taa = taau(airy, depth, speed, camera)).getTextureNode();
    // (Rendue à sa lumière là où on la lit : une passe entière ne servait qu'à cela.)
    const litAt = (at) => {
      const c = smoothed.sample(at).level(0).toVar();
      return vec4(c.rgb.div(max(c.r, max(c.g, c.b)).oneMinus().max(1 / 64)), c.a).toVar();
    };

    // --- Flou de mouvement. Vitesse en pixels pendant le temps de pose.
    const pixels = (v) => v.xy.mul(vec2(0.5, -0.5)).mul(u.shutter).mul(u.size);
    const fastest = (source, step, count, centre) =>
      Fn(() => {
        const best = vec2(0).toVar();
        const bestLength = float(0).toVar();
        Loop(count, count, ({ i, j }) => {
          const v = source.sample(uv().add(vec2(float(i), float(j)).sub(centre).mul(step))).level(0).xy;
          const l = dot(v, v);
          If(l.greaterThan(bestLength), () => {
            bestLength.assign(l);
            best.assign(v);
          });
        });
        return vec4(best, 0, 1);
      })();
    const nearest = { minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false };
    // Par pavé, la plus grande vitesse ; puis le maximum des pavés voisins.
    const tiles = (this.tiles = rtt(fastest(speed, u.tileTexel.div(TILE / 2), 8, 3.5), 1, 1, nearest));
    const spread = (this.spread = rtt(fastest(tiles, u.tileTexel, 3, 1), 1, 1, nearest));
    const blurred = Fn(() => {
      const base = litAt(uv());
      const result = base.toVar();
      // (Le tirage change à chaque image : figé, il laissait une trame sur ce qui file.)
      const noise = interleavedGradientNoise(screenCoordinate.xy.add(fract(u.time.mul(9.7)).mul(64).floor().mul(5.588238)));
      // Portée d'un pixel le long de la direction du flou : sa vitesse projetée sur cette
      // direction, pas sa longueur. Un disque qui tourne sur son axe a, au bord, une vitesse
      // tangente à sa silhouette : comptée en longueur, elle l'étalait hors du disque.
      const reach = (at, dir) => min(dot(pixels(speed.sample(at).level(0)), dir).abs().mul(0.5), u.maxBlur);
      const within = (d, r) => r.sub(d).add(0.5).clamp(0, 1);
      // Pavé lu avec un léger décalage aléatoire : pas de frontière visible entre pavés.
      const around = pixels(spread.sample(uv().add(vec2(noise, fract(noise.mul(7.13))).sub(0.5).mul(u.tileTexel))).level(0));
      const span = length(around).mul(0.5).toVar();
      If(span.greaterThanEqual(0.75), () => {
        const dir = around.div(span.mul(2));
        span.assign(min(span, u.maxBlur));
        const mine = reach(uv(), dir).toVar();
        const z = viewDist(uv()).toVar();
        const extent = z.mul(0.02).add(0.08);
        // Chaque prélèvement est un instant de la pose. Une bille qui file ne couvre un point qu'une part de
        // ce temps : le reste revient à ce qu'il y a derrière elle. (Pondérée par les seuls prélèvements
        // retenus, elle gardait son opacité sur toute sa traînée : une capsule pleine.)
        // (Tirage seulement où les prélèvements s'écartent de plus d'un pixel : ailleurs, il ne laissait que du poivre et sel.)
        const jitter = mix(float(0.5), noise, smoothstep(0.4, 1.4, span.mul(2 / BLUR_SAMPLES)));
        const total = float(0).toVar();
        const sum = vec3(0).toVar();
        Loop(BLUR_SAMPLES, ({ i }) => {
          const along = mix(-1, 1, float(i).add(jitter).div(BLUR_SAMPLES)).mul(span);
          const at = uv().add(dir.mul(along).div(u.size));
          const d = along.abs();
          const theirs = reach(at, dir);
          const zs = viewDist(at);
          const inFront = z.sub(zs).div(extent).add(0.5).clamp(0, 1);
          const w = mix(within(d, mine), within(d, theirs), inFront);
          sum.addAssign(litAt(at).rgb.mul(w));
          total.addAssign(w);
        });
        result.assign(vec4(sum.add(base.rgb.mul(float(BLUR_SAMPLES).sub(total))).div(BLUR_SAMPLES), base.a));
      });
      return result;
    })();
    const veiled = rtt(blurred);

    // --- Profondeur de champ.
    // Première passe : le disque de flou, tourné au hasard d'un pixel à l'autre ; elle laisse un
    // grain et, dans l'alpha, le rayon de flou (px) que lit la seconde.
    const coc = (z) => clamp(u.aperture.mul(z.sub(u.focus).abs()).div(max(z, 0.1)).mul(18), 0, u.maxCoc);
    // Distance, et contour d'un objet net devant un fond flou (y) : là, l'image lissée mêle déjà l'objet et le fond. Le pixel
    // la garde telle quelle (refait d'après la seule profondeur, ce bord redevenait un escalier), et le flou du fond ne
    // l'emploie pas (il y prenait la couleur de l'objet, et le cernait d'un peigne clair). Un objet un peu flou n'en a pas
    // besoin : ce pixel resté net l'aurait cerné d'un fil noir.
    const focal = rtt(
      Fn(() => {
        const z = viewDist(uv()).toVar();
        const own = coc(z).toVar();
        const edge = float(0).toVar();
        If(own.greaterThanEqual(0.6), () => {
          // (Deux couronnes : la profondeur bouge d'une image à l'autre d'un demi-pixel, pas l'image lissée. À un pixel seulement,
          // un point sur deux du contour passait pour du fond et le cernait d'un pointillé.)
          for (const [x, y, w] of [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1], [-1, 1, 1], [1, -1, 1], [-1, -1, 1], [2, 0, 0.7], [-2, 0, 0.7], [0, 2, 0.7], [0, -2, 0.7]]) {
            const zn = viewDist(uv().add(vec2(x, y).div(u.size))).toVar();
            edge.assign(max(edge, step(zn, z.mul(0.985)).mul(smoothstep(own.mul(0.55), own.mul(0.25), coc(zn))).mul(smoothstep(1.8, 0.7, coc(zn))).mul(w)));
          }
        });
        return vec4(z, edge, speed.sample(uv()).level(0).z, 1); // (z : poussières et verre flou, voir plus bas)
      })(),
      null,
      null,
      { type: HalfFloatType, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false },
    );
    const lensAt = (at) => focal.sample(at).level(0);
    // Premier plan : par pavé, son plus grand rayon de flou, étendu aux pavés voisins. Un objet flou devant un fond net
    // déborde sur lui ; sans cette lecture, il gardait une silhouette découpée au couteau.
    const most = (value, step, count, centre) =>
      Fn(() => {
        const best = float(0).toVar();
        Loop(count, count, ({ i, j }) => best.assign(max(best, value(uv().add(vec2(float(i), float(j)).sub(centre).mul(step))))));
        return vec4(best, 0, 0, 1);
      })();
    const ahead = (z) => coc(z).mul(step(z, u.focus));
    // (Un verre flou de premier plan n'écrit pas la profondeur : il dit son flou dans la vitesse, voir nodes.rimmed.)
    const paneOf = (lens) => min(lens.z.negate().max(0).mul(GLASS_BLUR), u.maxCoc);
    const fronts = (this.fronts = rtt(most((at) => { const lens = lensAt(at).toVar(); return max(ahead(lens.x), paneOf(lens)); }, u.tileTexel.div(TILE / 2), 8, 3.5), 1, 1, nearest));
    const front = (this.front = rtt(most((at) => fronts.sample(at).level(0).r, u.tileTexel, 3, 1), 1, 1, nearest));
    const scattered = Fn(() => {
      const base = veiled.sample(uv());
      const result = vec4(base.rgb, 0).toVar();
      // Les points lumineux pèsent plus lourd : hors du point, une source devient un disque net.
      const glint = (c) => min(luminance(c), 8).add(1);
      const lens = lensAt(uv()).toVar();
      const [z, edge] = [lens.x, lens.y];
      // (Le verre fait de même là où sa paroi se voit et tombe dans le plan net : voir nodes.rimmed.)
      // Poussières (canal z de la vitesse, voir nodes.dust) : elles n'écrivent pas la profondeur,
      // leur flou serait celui du décor derrière elles, nettes ici et effacées là. Elles restent
      // nettes, et n'entrent pas dans le flou de leurs voisins.
      const dustOf = (at) => at.z.clamp(0, 1);
      const own = coc(z).mul(dustOf(lens).oneMinus()).toVar();
      const spill = front.sample(uv()).level(0).r.toVar();
      const c = max(own, spill).toVar();
      If(c.greaterThanEqual(0.6), () => {
        const total = glint(base.rgb).toVar();
        const sum = base.rgb.mul(total).toVar();
        const cover = vec4(0).toVar(); // ce qui déborde de devant : couleur pondérée, poids
        const share = float(0).toVar(); // part du pixel qu'il couvre
        const turn = interleavedGradientNoise(screenCoordinate.xy).mul(6.2831853);
        // (Un petit disque se remplit de peu de points : vingt-six pour un flou de deux pixels se lisaient dix fois au même endroit.)
        const taps = clamp(c.mul(1.4).add(6), 8, DOF_TAPS).floor().toVar();
        Loop({ start: int(0), end: int(taps), type: 'int', condition: '<' }, ({ i }) => {
          const a = float(i).mul(2.39996).add(turn);
          const r = float(i).add(0.5).div(taps).sqrt().mul(c);
          // Disque de flou écrasé en largeur : le bokeh ovale d'une optique anamorphique.
          const at = uv().add(vec2(cos(a).mul(u.squeeze), sin(a)).mul(r).div(u.size));
          const there = lensAt(at).toVar();
          const zs = there.x;
          const cs = coc(zs).toVar();
          const s = veiled.sample(at).level(0).rgb.toVar();
          const g = glint(s).mul(dustOf(there).oneMinus()).toVar();
          const w = select(cs.greaterThanEqual(r.mul(0.9)).or(zs.greaterThan(z)), g, 0).mul(step(r, own)).mul(there.y.oneMinus());
          sum.addAssign(s.mul(w));
          total.addAssign(w);
          // Devant le pixel, flou, et assez pour l'atteindre : une part de son disque le recouvre.
          const solidOver = step(zs, u.focus).mul(step(zs, z.mul(0.94))).mul(cs.sub(r).add(1).clamp(0, 1)).mul(step(0.6, cs)).toVar();
          const pane = paneOf(there).toVar();
          const paneOver = pane.sub(r).add(1).clamp(0, 1).mul(step(0.6, pane)).toVar();
          cs.assign(select(paneOver.greaterThan(solidOver), pane, cs));
          const over = max(solidOver, paneOver).toVar();
          cover.addAssign(vec4(s, 1).mul(g.mul(over)));
          share.addAssign(over.mul(c.mul(c)).div(max(cs.mul(cs), 0.36)));
        });
        const veil = share.div(taps).clamp(0, 1).toVar();
        const rear = mix(sum.div(total), base.rgb, edge).toVar();
        result.assign(vec4(mix(rear, cover.rgb.div(max(cover.w, 1e-4)), veil), max(own.mul(edge.oneMinus()), c.mul(veil))));
      });
      return result;
    })();
    // Seconde passe : le grain se fond avec les voisins aussi flous que le pixel (un bord net
    // n'y entre pas, il baverait) ; sans elle, l'arrière-plan paraissait moucheté.
    const bokeh = rtt(scattered);
    const focused = Fn(() => {
      const base = bokeh.sample(uv());
      const result = vec4(base.rgb, 1).toVar();
      const c = base.a.toVar();
      If(c.greaterThanEqual(1), () => {
        const sum = base.rgb.toVar();
        const total = float(1).toVar();
        const reach = min(c.mul(0.38), 3.2);
        Loop(8, ({ i }) => {
          const a = float(i).mul(2.39996);
          const r = float(i).add(1).div(8).sqrt().mul(reach);
          const s = bokeh.sample(uv().add(vec2(cos(a), sin(a)).mul(r).div(u.size))).level(0);
          const w = smoothstep(0.45, 0.85, s.a.div(c));
          sum.addAssign(s.rgb.mul(w));
          total.addAssign(w);
        });
        result.assign(vec4(sum.div(total), 1));
      });
      // Au contour d'un objet net devant un fond flou, le pixel garde l'image lissée : là où elle tient encore de l'objet, il
      // restait en point isolé à chaque marche du bord. La médiane de la croix l'ôte, et un peu de sa moyenne adoucit la marche.
      If(lensAt(uv()).y.greaterThan(0.3), () => {
        const [e, w, n, s] = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, y]) => bokeh.sample(uv().add(vec2(x, y).div(u.size))).level(0).rgb.toVar());
        const f = max(min(e, w), min(n, s)).toVar();
        const g = min(max(e, w), max(n, s)).toVar();
        const middle = max(min(f, g), min(max(f, g), base.rgb));
        result.rgb.assign(mix(middle, e.add(w).add(n).add(s).add(base.rgb).div(5), 0.4));
      });
      return result;
    })();

    // Derniers escaliers. La mise au point tranche d'après une profondeur que rien ne lisse : là où un objet se découpe sur un
    // fond flou, on suit le bord et on le fond le long de sa pente (FXAA, version courte). Ailleurs, l'image reste telle quelle.
    const cut = rtt(focused);
    // (Tout est net : ni disque de flou ni rien de ce qui le prépare, voir `render`.)
    this.focusing = [focal, cut];
    const sharp = rtt(
      Fn(() => {
        const px = vec2(1).div(u.size);
        const result = vec4(veiled.sample(uv()).level(0).rgb, 1).toVar();
        If(u.aperture.greaterThan(0), () => {
        result.rgb.assign(cut.sample(uv()).level(0).rgb);
        const here = coc(lensAt(uv()).x).toVar();
        const [low, high] = [here.toVar(), here.toVar()];
        for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const c = coc(lensAt(uv().add(vec2(x, y).mul(px))).x).toVar();
          low.assign(min(low, c));
          high.assign(max(high, c));
        }
        If(high.greaterThan(0.8).and(high.sub(low).greaterThan(0.4)), () => {
          const tone = (c) => { const l = luminance(c); return l.div(l.add(0.4)); };
          const at = (x, y) => cut.sample(uv().add(vec2(x, y).mul(px))).level(0).rgb;
          const [nw, ne, sw, se, m] = [tone(at(-1, -1)), tone(at(1, -1)), tone(at(-1, 1)), tone(at(1, 1)), tone(result.rgb)].map((v) => v.toVar());
          const least = min(m, min(min(nw, ne), min(sw, se))).toVar();
          const most_ = max(m, max(max(nw, ne), max(sw, se))).toVar();
          If(most_.sub(least).greaterThan(most_.mul(0.08).max(0.015)), () => {
            const way = vec2(sw.add(se).sub(nw.add(ne)), nw.add(sw).sub(ne.add(se))).toVar();
            const small = float(1).div(min(way.x.abs(), way.y.abs()).add(max(nw.add(ne).add(sw).add(se).mul(0.03), 0.008)));
            way.assign(clamp(way.mul(small), vec2(-6), vec2(6)));
            const along = (k) => cut.sample(uv().add(way.mul(k).mul(px))).level(0).rgb;
            const near = along(-1 / 6).add(along(1 / 6)).mul(0.5).toVar();
            const wide = near.mul(0.5).add(along(-0.5).add(along(0.5)).mul(0.25)).toVar();
            const l = tone(wide).toVar();
            result.rgb.assign(select(l.lessThan(least).or(l.greaterThan(most_)), near, wide));
          });
        });
        });
        return result;
      })(),
    );

    this.stages = { veiled, focal, bokeh, cut, sharp, marched, linearDepth }; // (outils de mesure)
    // --- Halo, puis objectif.
    const halo = (image) => {
      const node = bloom(image, HALO, 0.75, 1.7);
      (this.halos ??= []).push(node);
      // Filtre adouci (voir l'en-tête) : moyenne de Karis, genou doux, plafond.
      node.highPassFn = ({ input, threshold }) =>
        Fn(() => {
          const knee = 0.5;
          const ceiling = 6;
          const weight = float(0).toVar();
          const c = vec3(0).toVar();
          for (const o of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) {
            const tap = input.sample(uv().add(vec2(...o).div(u.size))).rgb;
            const k = float(1).div(luminance(tap).add(1));
            c.addAssign(tap.mul(k));
            weight.addAssign(k);
          }
          c.divAssign(max(weight, 1e-4));
          const b = max(c.r, max(c.g, c.b));
          const soft = clamp(b.sub(threshold).add(knee), 0, 2 * knee);
          c.mulAssign(max(soft.mul(soft).div(4 * knee + 1e-4), b.sub(threshold)).div(max(b, 1e-4)));
          c.mulAssign(float(ceiling).div(luminance(c).add(ceiling)));
          return vec4(c, 1);
        })();
      return node;
    };
    // Traînées anamorphiques : les points très lumineux (lentilles, billes, lames frappées)
    // s'étirent en une strie horizontale fine et froide, comme à travers une optique
    // anamorphique. Seuil haut (seules les vraies sources), au quart de la résolution.
    const STREAK_TAPS = 24;
    const streak = (image) => {
      const options = { type: HalfFloatType, depthBuffer: false, resolutionScale: 0.25 };
      const bright = rtt(
        Fn(() => {
          // (Quatre lectures : un pixel sur quatre, seul, faisait d'un anneau brillant un peigne de traits.)
          const read = (x, y) => image.sample(uv().add(vec2(x, y).div(u.size))).rgb;
          const c = read(-1, -1).add(read(1, -1)).add(read(-1, 1)).add(read(1, 1)).mul(0.25).toVar();
          const b = max(c.r, max(c.g, c.b));
          // Seuil progressif, plafonné : un pixel isolé très vif ne fait pas une barre.
          return vec4(c.mul(smoothstep(u.streakThreshold, u.streakThreshold.mul(3), b)).div(luminance(c).mul(0.25).add(1)), 1);
        })(),
        null,
        null,
        options,
      );
      const stretched = rtt(
        Fn(() => {
          const sum = vec3(0).toVar();
          const rows = float(1.3).div(u.size.y.mul(0.25)); // (sur trois rangs : une traînée a une épaisseur)
          const step = float(1).div(u.size.x.mul(0.25)); // un texel : un pas plus grand laisse des pointillés
          for (let i = -STREAK_TAPS; i <= STREAK_TAPS; i++) {
            const w = Math.exp(-Math.abs(i) / (STREAK_TAPS * 0.35));
            sum.addAssign(bright.sample(uv().add(vec2(step.mul(i), rows.mul((((i % 3) + 3) % 3) - 1)))).rgb.mul(w));
          }
          return vec4(sum.mul(u.streakTint), 1);
        })(),
        null,
        null,
        options,
      );
      this.streaks = [bright, stretched];
      return stretched;
    };
    // Grain de film : granules d'environ deux pixels (bruit de valeur interpolé, renouvelé à
    // chaque image), plus marqués dans les tons moyens qu'en plein noir ou en plein blanc.
    const grain = Fn(([colour]) => {
      const cell = screenCoordinate.xy.div(1.8).add(fract(u.time.mul(7.13)).mul(vec2(113, 71))).toVar();
      const i = cell.floor();
      const f = cell.fract();
      const h = (o) => fract(sin(dot(i.add(vec2(...o)), vec2(12.9898, 78.233))).mul(43758.5453));
      const s = f.mul(f).mul(f.mul(-2).add(3));
      const n = mix(mix(h([0, 0]), h([1, 0]), s.x), mix(h([0, 1]), h([1, 1]), s.x), s.y);
      const l = min(luminance(colour), 1); // au-delà du blanc (HDR), le grain des hautes lumières
      const weight = l.mul(l.oneMinus()).mul(4).add(0.15);
      return colour.add(n.sub(0.5).mul(u.grain).mul(weight));
    });
    const lens = (image) =>
      Fn(() => {
        const centre = uv().sub(0.5);
        const lit = max(image.rgb.mul(smoothstep(0.12, 0.75, dot(centre, centre).mul(1.7)).mul(u.vignette).oneMinus()), 0);
        const toned = vec3(lit.toneMapping(AgXToneMapping, toneMappingExposure).rgb);
        // Éclat HDR, calculé sur la scène exposée avant la courbe (qui écrase tout vers 1).
        const over = max(luminance(lit.mul(toneMappingExposure)).sub(u.hdrKnee), 0);
        const boost = u.hdrPeak.sub(1).mul(over.div(over.add(u.hdrSoft))).add(1);
        // Étalonnage après la courbe, en valeurs perçues (gamma 2,2) comme un étalonneur.
        // Courbe en S autour du gris moyen : sous le gris, le pied (exposant `toe`) ; au-dessus,
        // une épaule qui rejoint le blanc en douceur (pente `contrast` au gris, 1 reste 1).
        // Un simple exposant au-dessus du gris écrêtait tout ce qui dépassait 0,8 de luminance
        // de scène : l'épaule d'AgX disparaissait, les couleurs vives viraient en aplats.
        // Puis des noirs virés au bleu-vert et des hautes lumières à peine chaudes : la
        // séparation vient de la couleur plutôt que d'un contraste qui écrase.
        const q = clamp(toned, 0, 1).pow(vec3(1 / 2.2));
        const pivot = Math.pow(0.18, 1 / 2.2);
        const low = q.div(pivot).pow(vec3(u.toe)).mul(pivot);
        const high = q.oneMinus().div(1 - pivot).pow(vec3(u.contrast)).mul(-(1 - pivot)).add(1);
        const p = mix(low, high, step(vec3(pivot), q)); // par canal (un select vectoriel n'existe pas en GLSL)
        const dark = p.oneMinus().mul(p.oneMinus());
        const split = p.add(u.shadowTint.mul(dark)).mul(mix(vec3(1), u.highlightTint, p.mul(p)));
        const tinted = clamp(split, 0, 1).pow(vec3(2.2));
        // Vibrance plutôt que saturation uniforme : le gain de saturation de la section porte
        // surtout sur les couleurs ternes (bois, peintures, ombres teintées) et s'efface sur
        // celles qui sont déjà vives (lames allumées, néons), qui viraient au fluo. Réglé pour
        // donner le gain d'origine à une saturation de 0,375 (une couleur de matière typique).
        const top = max(tinted.r, max(tinted.g, tinted.b));
        const chroma = top.sub(min(tinted.r, min(tinted.g, tinted.b))).div(max(top, 1e-4));
        const vibrance = u.saturation.sub(1).mul(chroma.oneMinus().mul(1.6)).add(1);
        const colour = clamp(mix(vec3(luminance(tinted)), tinted, vibrance), 0, 1);
        // L'image SDR reste celle de l'étalonnage ; seules les hautes lumières montent au-delà
        // du blanc, sans changer de teinte. sRVB étendu : la courbe vaut aussi au-delà de 1.
        return vec4(grain(workingToColorSpace(colour.mul(boost), SRGBColorSpace).rgb), 1);
      })();
    // Halation : sur la pellicule, la lumière vive traverse l'émulsion, se réfléchit sur le
    // support et revient voiler la couche rouge autour des hautes lumières. Le halo y gagne
    // une frange chaude, plus visible dans ses queues que dans son cœur.
    const finished = (image) => {
      const glow = halo(image).rgb;
      const fringe = glow.mul(u.halation).div(luminance(glow).mul(0.5).add(1));
      return lens(vec4(image.rgb.add(glow).add(fringe).add(streak(image).rgb.mul(u.streak)), 1));
    };

    const pipeline = (this.pipeline = new RenderPipeline(renderer));
    pipeline.outputColorTransform = false; // l'objectif applique lui-même courbe de tons et sRVB
    pipeline.outputNode = finished(sharp);
  }

  /**
   * Rend à l'image la lumière d'ensemble, ombrée. L'ombre est calculée un pixel sur quatre, jamais le même deux fois de suite
   * (l'anticrénelage temporel fait la moyenne), puis remontée contre la profondeur : jamais d'une pièce à une autre.
   */
  relight(scenePass, { depth, solidNormal, depthAt, viewAt, keyArea }) {
    const { uniforms: u } = this;
    const blank = new DepthTexture(1, 1);
    blank.compareFunction = LessEqualCompare;
    const key = (this.keyShadow = { map: texture(blank), raw: texture(blank), matrix: uniform(new Matrix4()), bias: uniform(0), normalBias: uniform(0), step: uniform(new Vector2()) });
    const sizeOf = () => vec2(depth.size(0));
    const shade = (this.keyShade = rtt(
      Fn(() => {
        const size = sizeOf().toVar();
        const px = min(floor(screenCoordinate.xy).mul(2).add(key.step), size.sub(1)).toVar();
        const at = px.add(0.5).div(size).toVar();
        const d = depth.load(ivec2(px)).r.toVar();
        const v = viewAt(at, d).toVar();
        const out = vec4(1, v.z.negate(), 0, 1).toVar(); // part de lumière, distance, valable ou non
        const n = solidNormal.load(ivec2(px)).xyz.toVar();
        n.assign(u.cameraWorld.mul(vec4(n.div(max(length(n), 1e-5)), 0)).xyz);
        If(d.lessThan(0.9999999).and(n.dot(u.sunDirection).greaterThan(-0.05)), () => {
          const world = u.cameraWorld.mul(vec4(v, 1)).xyz.add(n.mul(key.normalBias)).toVar();
          const p = key.matrix.mul(vec4(world, 1)).toVar();
          const c = vec3(p.x, p.y.oneMinus(), p.z.add(key.bias)).toVar();
          const across = (t) => key.matrix.mul(vec4(t, 0)).xyz.mul(vec3(1, -1, 1)).toVar();
          const side = normalize(cross(n, select(n.y.abs().lessThan(0.9), vec3(0, 1, 0), vec3(1, 0, 0)))).toVar();
          const inside = c.x.greaterThanEqual(0).and(c.x.lessThanEqual(1)).and(c.y.greaterThanEqual(0)).and(c.y.lessThanEqual(1)).and(c.z.lessThanEqual(1));
          out.z.assign(1);
          If(inside, () => {
            out.x.assign(penumbra(keyArea, { c, dx: across(side), dy: across(cross(n, side)), size: vec2(key.raw.size(0)), depthAt: (q) => key.raw.load(q).r, clears: (q, z) => key.map.sample(q).compare(z) }));
          });
        });
        return out;
      })(),
      null,
      null,
      { type: HalfFloatType, depthBuffer: false, magFilter: NearestFilter, minFilter: NearestFilter },
    ));
    const [bare, lamp] = [scenePass.getTextureNode('output'), scenePass.getTextureNode('key')];
    return (this.relit = rtt(
      Fn(() => {
        const px = ivec2(screenCoordinate.xy).toVar();
        const image = bare.load(px).toVar();
        const got = lamp.load(px).rgb.toVar();
        If(got.dot(vec3(1)).greaterThan(1e-6), () => {
          const far = viewAt(uv(), depth.load(px).r).z.negate().toVar();
          const q = vec2(px).sub(key.step).mul(0.5).toVar();
          const base = floor(q).toVar();
          const f = q.sub(base).toVar();
          const last = vec2(shade.size(0)).sub(1).toVar();
          const sum = vec2(0).toVar();
          for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
            const t = shade.load(ivec2(clamp(base.add(vec2(x, y)), vec2(0), last))).toVar();
            const near = (x ? f.x : f.x.oneMinus()).mul(y ? f.y : f.y.oneMinus()).add(0.01);
            const apartBy = t.y.sub(far).div(far).mul(90);
            const w = near.mul(t.z).div(apartBy.mul(apartBy).add(1e-2)).toVar();
            sum.addAssign(vec2(t.x.mul(w), w));
          }
          image.rgb.addAssign(got.mul(select(sum.y.greaterThan(0), sum.x.div(max(sum.y, 1e-9)), float(0.5))));
        });
        return image;
      })(),
      null,
      null,
      { type: HalfFloatType, depthBuffer: false },
    ));
  }

  setSize(w, h) {
    const ratio = this.renderer.getPixelRatio();
    const width = Math.max(1, Math.round(w * ratio));
    const height = Math.max(1, Math.round(h * ratio));
    const tw = Math.max(1, Math.ceil(width / TILE));
    const th = Math.max(1, Math.ceil(height / TILE));
    const u = this.uniforms;
    u.size.value.set(width, height);
    u.tileTexel.value.set(1 / tw, 1 / th);
    u.maxBlur.value = height * 0.03;
    u.maxCoc.value = 9 * ratio;
    this.tiles.setSize(tw, th);
    this.spread.setSize(tw, th);
    this.fronts.setSize(tw, th);
    this.front.setSize(tw, th);
  }

  /**
   * Mouvement depuis l'image précédente.
   * @param shutter temps de pose rapporté à la durée de l'image (0 : pas de flou)
   * @param dt temps musical écoulé (s) : vitesse propre des billes
   */
  setMotion(shutter, dt) {
    this.uniforms.shutter.value = shutter;
    motion.uDt.value = dt;
  }

  /** Pic HDR (multiples du blanc SDR) ; 1 : sortie SDR. */
  setHDRPeak(peak) {
    this.uniforms.hdrPeak.value = Math.max(1, peak);
  }

  /** Étalonnage de la section : virage des noirs et des hautes lumières, saturation. */
  setGrade({ shadow, high, sat }) {
    const u = this.uniforms;
    shadowLift(u.shadowTint.value, shadow.toArray());
    u.highlightTint.value.copy(high);
    u.saturation.value = sat;
  }

  /**
   * `filmed` : la machine unique, filmée comme un objet réel. Courbe de tons plus douce, grain plus fin,
   * ni traînées anamorphiques ni halation appuyée ; l'occlusion porte plus loin, une machine a de la profondeur.
   * `look` : ce que le monde en change (core/theme.js) ; `bloom` multiplie le halo.
   */
  setLook(filmed, look = {}) {
    const u = this.uniforms;
    u.contrast.value = look.contrast ?? (filmed ? 1.42 : 1.7);
    u.giNear.value = look.spill ?? 0;
    this.lampShare = look.lamps ?? 1;
    this.noteLook = look.note;
    const { tint = [0.42, 0.31, 0.2], share = 0.7, rub = 0.35 } = look.grime ?? {};
    u.grime.value.set(...tint);
    u.grimeShare.value = share;
    u.rub.value = rub;
    u.toe.value = look.toe ?? (filmed ? 1.16 : 1.25);
    u.grain.value = filmed ? 0.018 : 0.03;
    u.vignette.value = look.vignette ?? (filmed ? 0.36 : 0.3);
    for (const h of this.halos ?? []) h.strength.value = HALO * (look.bloom ?? 1);
    u.squeeze.value = filmed ? 0.9 : 0.62;
    u.streak.value = filmed ? 0 : 0.022;
    for (const pass of this.streaks ?? []) pass.autoUpdate = !filmed; // (la machine filmée n'en a pas : rien à calculer)
    u.halation.value.set(0.15, 0.035, 0.003).multiplyScalar(filmed ? 0.4 : 1);
    this.occlusion.radius.value = filmed ? 1.1 : 0.5;
    this.uniforms.beamBirth.value = filmed ? 9 : 0.3;
  }

  /** Encombrement de la machine unique (repère du monde), pour l'étager en profondeur ; null : l'orchestre. */
  setFrame(tower, look = {}, hall = null) {
    const u = this.uniforms;
    if (!tower && hall) return this.setHall(hall, look);
    u.spotNear.value = 3.2;
    u.floorDim.value = u.wallDim.value = 0;
    u.wheel.value.set(0, -1e4, 0, 1);
    u.frameDim.value = tower ? (look?.sunk ?? 0.35) : 0; // (décor clair derrière : moins, l'ombre y paraîtrait sans cause)
    this.spotted = Boolean(tower);
    u.spotLow.value = look?.low ?? 0.46;
    u.spotHigh.value = look?.high ?? 1.55;
    u.spotTone.value.set(...(look?.tone ?? [1, 1, 1]));
    u.hush.value = look?.hush ?? 0;
    for (let i = 0; i < SPOTS; i++) {
      const d = tower?.drum;
      const b = tower && i === tower.bays.length ? { x0: -d.half, x1: d.half, y: d.y - d.r + 0.12, height: 2 * d.r, z: d.z } : tower?.bays[i];
      // L'élévateur aussi a sa lumière : il porte toutes les billes, et ses chaînes n'étaient que des traits noirs.
      const lift = tower && i === tower.bays.length + 1 && tower.lanes.map((l) => l.chain);
      u.spotFrom.array[i].set(0, 0, 0, 0);
      u.spotDeep.array[i].set(0, 50, 1, 0);
      if (lift) {
        const [xs, high] = [lift.map((c) => c.x), Math.max(...lift.map((c) => c.top))];
        u.spots.array[i].set((Math.min(...xs) + Math.max(...xs)) / 2, high / 2, (Math.max(...xs) - Math.min(...xs)) / 2 + 0.12, high / 2);
        u.spotFrom.array[i].set(0, 1, 0, 0);
        u.spotDeep.array[i].x = tower.zl - 0.35 + 50;
      } else if (!b) u.spots.array[i].set(1e3, 0, 0, 0);
      else {
        u.spots.array[i].set((b.x0 + b.x1) / 2, b.y + b.height / 2 - 0.06, Math.abs(b.x1 - b.x0) / 2, b.height / 2 + 0.06);
        u.spotDeep.array[i].x = 50 + Math.min(b.z - (b.ring === -1 && b.level === 0 ? 1.3 : 0.5), ...(b.boxes ?? []).map((q) => q[0])) - 0.1; // (la batterie : jusqu'à l'éventail qui lui lance ses billes)
        u.spotFrom.array[i].z = b.ring === -1 && b.level === 0 ? 1 : 0;
      }
    }
    if (tower) u.frame.value.set(tower.half, tower.crest, tower.tray.z0, tower.tray.z1 + 0.15);
    if (tower) u.crest.value = tower.crest;
  }

  /** L'orchestre : même conduite dans un plan d'ensemble. Chaque instrument est une boîte posée sur son estrade ; pieds, rails et tapis reculent. */
  setHall({ instruments, stageRadius: R, rosace }, look) {
    const u = this.uniforms;
    if (rosace) u.wheel.value.set(...rosace.hub, rosace.R);
    else u.wheel.value.set(0, -1e4, 0, 1);
    this.spotted = true;
    u.frameDim.value = u.hush.value = 0;
    u.floorDim.value = 0.8;
    u.wallDim.value = 0.5;
    u.spotRest.value = 0.16; // (de si loin, un instrument au repos au tiers de sa lumière se perdait dans ses propres pieds)
    u.spotLow.value = look?.hallLow ?? 0.13;
    u.spotHigh.value = look?.hallHigh ?? 2.1;
    u.spotTone.value.set(...(look?.tone ?? [1, 1, 1]));
    u.spotNear.value = R + 1;
    // (Jusqu'au-dessus du plus haut : arrêtée à sept mètres, cette conduite ignorait les estrades du fond.)
    const crest = Math.max(7, ...instruments.map((ins) => ins.footprint?.top ?? 0));
    u.frame.value.set(R + 1, 7, -R - 1, R + 1);
    u.crest.value = crest;
    for (let i = 0; i < SPOTS; i++) {
      const f = instruments[i]?.footprint;
      const deck = instruments[i]?.riser ?? 0;
      u.spotFrom.array[i].set(0, 0, 0, 0);
      u.spotDeep.array[i].set(0, 50, 1, 0);
      if (!f) {
        u.spots.array[i].set(1e3, 0, 0, 0);
        continue;
      }
      u.spots.array[i].set(f.center[0], (deck + f.top) / 2 + 0.02, f.halfW, (f.top - deck) / 2 + 0.12);
      u.spotFrom.array[i].set(Math.sin(f.yaw), 0, instruments[i].kind === 'drums' ? 1 : 0, Math.cos(f.yaw) - 1); // sinus de l'angle, peaux blanches, et cosinus moins un
      u.spotDeep.array[i].set(f.center[1], f.halfD, 1, 0);
    }
  }

  /** Qui joue (0..1), instrument par instrument : dans un plan d'ensemble, les autres attendent dans la pénombre. */
  setPlaying(at, bays) {
    const u = this.uniforms;
    for (let i = 0; i < SPOTS; i++) {
      const s = at[bays ? bays[i]?.instrument : i];
      u.spotDeep.array[i].z = s?.playing ?? 1;
      const [c, glow] = [s?.hue, s?.glow ?? 0];
      u.spotHue.array[i].set((c?.r ?? 0) * glow, (c?.g ?? 0) * glow, (c?.b ?? 0) * glow, 0);
    }
  }

  /**
   * Le milieu : { loss: [r, v, b] absorption par mètre, glow: [r, v, b] sa lumière propre, sun: densité des
   * rayons, phase, far, clear: part de la distance du sujet laissée limpide }. Rien : l'air de l'atelier.
   */
  setAir(air = null, day = 1) {
    const u = this.uniforms;
    if (air?.clumps || air?.low) this.mistMap.value = leaves();
    u.airLoss.value.set(...(air?.loss ?? [0, 0, 0]));
    u.airGlow.value.set(...(air?.glow ?? [0, 0, 0])).multiplyScalar(day * (1 - 0.7 * u.nightfall.value)); // (la nuit tombée, la brume n'a plus de jour à renvoyer : elle voilait la machine de gris)
    u.airTint.value.set(...(air?.tint ?? [1, 1, 1]));

    u.airPhase.value = air?.phase ?? 0.55;
    u.airPool.value = air?.pool ?? 0;
    u.airClumps.value = air?.clumps ?? 0;
    u.airLow.value = air?.low ?? 0;
    u.airDrift.value = air?.drift ?? 0;
    if (air?.stage) u.airStage.value.set(...air.stage, 0);
    u.airSky.value = air?.sky ? u.focus.value * 1.05 + air.sky : 90;
    u.airFar.value = air?.far ?? 40;
    u.airBroad.value = air?.broad ?? 2.6;
    u.airNear.value = air?.near ?? 0;
    u.airClear.value = u.focus.value * (air?.clear ?? 1.05) + 0.5;
    // (Vus de loin, les rayons s'additionnent sur toute la distance : à densité égale, un voile.)
    u.airSun.value = (air?.sun ?? 0) * Math.min(0.5, 14 / u.airClear.value);
    const { key } = this.environment ?? {};
    if (!air || !key) return;
    u.sunDirection.value.copy(key.position).sub(key.target.position).normalize();
    const map = key.shadow.map?.depthTexture;
    if (map) this.sunShadow.map.value = map;
    this.sunShadow.matrix.value.copy(key.shadow.matrix);
  }

  aperture = 0;

  /** Mise au point : distance (m) et ouverture relative (0 = tout net). Appelée à chaque image. */
  setFocus(distance, aperture, snap = false, dt = 1 / 60) {
    const u = this.uniforms;
    u.focus.value += (distance - u.focus.value) * (snap ? 1 : 1 - Math.exp(-dt / 0.2)); // (en secondes : comptée en images, la bascule changeait de vitesse d'une machine à l'autre)
    this.aperture += (aperture - this.aperture) * (snap ? 1 : 1 - Math.exp(-dt / 0.24)); // (effacée dans un plan d'ensemble, voir render)
    glassFocus.value.x = u.focus.value;
  }

  /**
   * Part de l'image finale calculée par côté (1 : toute) : scène, occlusion, reflets et assemblage. L'anticrénelage
   * la reconstruit à la taille de sortie ; ce qui le suit travaille à cette taille.
   */
  setScale(scale) {
    for (const pass of [this.scenePass, this.linearDepth, this.beauty, this.airy, this.noteLight, this.rain]) pass.setResolutionScale(scale);
    this.relit?.setResolutionScale(scale);
    this.keyShade?.setResolutionScale(scale / 2);
  }

  /** Faisceaux de l'image : têtes du décor, et carte d'ombres de celles qui en ont une. */
  updateBeams() {
    const list = this.environment?.beams() ?? [];
    const { apex, axis, color, shape } = this.beams;
    let shadows = 0;
    for (let i = 0; i < BEAMS; i++) {
      const beam = list[i];
      if (!beam) {
        color[i].set(0, 0, 0);
        continue;
      }
      apex[i].copy(beam.apex);
      axis[i].copy(beam.axis);
      color[i].set(beam.color.r, beam.color.g, beam.color.b).multiplyScalar(beam.intensity);
      const map = beam.shadow?.map?.depthTexture;
      const slot = map && shadows < SHADOWED ? shadows++ : -1;
      if (slot >= 0) {
        this.shadows[slot].map.value = map;
        if (slot === 0 && beam.hub) this.uniforms.roseHub.value.set(...beam.hub.hub, beam.hub.R);
        if (slot === 0 && !beam.hub) this.uniforms.roseHub.value.set(0, -1e4, 0, 1);
        if (slot === 0) beam.pane ? this.uniforms.rosePlane.value.copy(beam.pane) : this.uniforms.rosePlane.value.set(0, 0, 0, -1);
        this.shadows[slot].matrix.value.copy(beam.shadow.matrix);
      }
      shape[i].set(Math.cos(beam.angle), beam.length, slot);
    }
  }

  render(wall = 0) {
    const { camera, uniforms: u } = this;
    // Caméra de l'image précédente et de celle-ci, pour les vitesses écrites à la main.
    camera.updateMatrixWorld();
    motion.uPrevViewProjection.value.copy(this._viewProjection);
    this._viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    motion.uViewProjection.value.copy(this._viewProjection);
    u.near.value = camera.near;
    u.far.value = camera.far;
    u.time.value = wall;
    u.tick.value = (u.tick.value + 1) % 64;
    u.projection.value.copy(camera.projectionMatrix);
    u.projectionInverse.value.copy(camera.projectionMatrixInverse);
    u.cameraWorld.value.copy(camera.matrixWorld);
    u.eye.value.setFromMatrixPosition(camera.matrixWorld);
    const wide = Math.min(1, Math.max(0, (u.focus.value - 11) / 11));
    u.spotGain.value = this.spotted ? wide * wide * (3 - 2 * wide) : 0;
    // Plan large : des centaines de tiges d'un pixel ou deux. Reconstruites aussi net que de près, elles se crénellent.
    this.taa.kernelSigma = 0.47 + 0.14 * u.spotGain.value;
    // À trente mètres, tout est au net : le moindre flou y mangeait des pièces de deux pixels, et le plateau semblait une maquette.
    const open = this.aperture * (1 - u.spotGain.value);
    u.aperture.value = glassFocus.value.y = open * 18 < 0.2 ? 0 : open; // (en dessous, aucun disque n'atteint un pixel : voir `coc`)
    for (const pass of this.focusing) pass.autoUpdate = u.aperture.value > 0;
    this.rain.autoUpdate = rainGain.on.value > 0;
    // (Il garde sans la borner l'image d'avant de tout détail plus fin que le grain : utile de loin seulement. De près, il laissait
    // derrière chaque bille rapide une trame de points de sa couleur.)
    this.taa.lockThreshold = 0.2 / Math.max(u.spotGain.value, 1e-4);
    setNoteGain(u.focus.value, wall, this.noteLook);
    // La bille porte la note : elle luit tout le long du trajet, un peu plus de loin (voir nodes.ballLight).
    realism.uCarry.value = 1.25 + ((this.noteLook?.carry ?? 2.6) - 1.25) * wideness(u.focus.value);
    this.updateBeams();
    if (this.keyShadow) {
      const { keyShadow: k } = this;
      const { shadow } = this.environment.key;
      if (shadow.map?.depthTexture) k.map.value = k.raw.value = shadow.map.depthTexture;
      k.matrix.value.copy(shadow.matrix);
      k.bias.value = shadow.bias;
      k.normalBias.value = shadow.normalBias;
      u.sunDirection.value.copy(this.environment.key.position).sub(this.environment.key.target.position).normalize();
      const turn = u.tick.value % 4;
      k.step.value.set(turn === 1 || turn === 2 ? 1 : 0, turn === 1 || turn === 3 ? 1 : 0);
    }
    if (this.scene.environment !== this.reflectedEnvironment) {
      this.reflectedEnvironment = this.scene.environment;
      this.beauty.node = this.shaded();
      this.pipeline.needsUpdate = true;
    }
    this.pipeline.render();
  }
}
