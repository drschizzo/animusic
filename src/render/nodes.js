// Retouches de matériaux et effets en TSL (WebGPURenderer, sur WebGPU ou sur son moteur
// WebGL 2) : grain des matières, verre, métal tourné, lueurs, peaux, rayons, décor. Les
// explications de fond sont à côté de leurs appels, dans materials.js et dans les vues.

import { TRAIN } from '../stage/train.js';
import { Slots } from './slots.js';
import {
  MeshStandardNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshBasicNodeMaterial,
  NodeMaterial,
  PMREMNode,
  PointsNodeMaterial,
  QuadMesh,
  RenderTarget,
  CubeRenderTarget,
  InstancedBufferAttribute,
  Sprite,
  Matrix4,
  Vector3,
  Color,
  Vector2,
  Vector4,
  AdditiveBlending,
  CustomBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  DataTexture,
  RGBAFormat,
  FloatType,
} from 'three/webgpu';
import {
  Fn,
  If,
  uniform,
  uniformArray,
  uv,
  attribute,
  instancedBufferAttribute,
  mrt,
  texture,
  textureLoad,
  ivec2,
  varying,
  log2,
  select,
  float,
  uint,
  vec2,
  vec3,
  vec4,
  mix,
  max,
  min,
  smoothstep,
  step,
  sign,
  sin,
  cos,
  atan,
  exp,
  sqrt,
  floor,
  fract,
  mod,
  pow,
  length,
  dFdx,
  dFdy,
  fwidth,
  floatBitsToUint,
  positionGeometry,
  cameraPosition,
  modelWorldMatrixInverse,
  normalize,
  cross,
  dot,
  mat3,
  positionLocal,
  positionWorld,
  positionViewDirection,
  normalWorldGeometry,
  normalWorld,
  materialMetalness,
  interleavedGradientNoise,
  Loop,
  positionView,
  normalGeometry,
  normalLocal,
  normalView,
  time,
  modelScale,
  modelWorldMatrix,
  modelNormalMatrix,
  cameraViewMatrix,
  modelViewMatrix,
  viewportSize,
  screenDPR,
  materialColor,
  faceDirection,
  materialRoughness,
  materialOpacity,
  materialEmissive,
  diffuseColor,
  roughness,
  clearcoatRoughness,
  luminance,
  clearcoatNormalView,
  clearcoat,
  diffuseContribution,
  specularColor,
  screenCoordinate,
  screenUV,
  cameraProjectionMatrix,
  lightTargetDirection,
  materialReference,
  property,
  varyingProperty,
  velocity,
  screenSize,
  renderGroup,
} from 'three/tsl';

import { VOICE, VOICES, voiceLevels } from '../core/voices.js';

/**
 * Réglage commun à toute la scène : rangé dans le bloc que les pièces d'une passe se partagent, envoyé une fois. Dans le bloc
 * de chaque pièce, l'heure ou la caméra d'avant obligeaient à les réécrire tous à chaque image. (Il ne peut donc pas changer
 * d'une pièce à l'autre au cours d'une passe.)
 */
export const everywhere = (v) => uniform(v).setGroup(renderGroup);

/** Lueur propre d'une peinture de piste qui joue (part de sa couleur) ; un thème la règle (`voice.glow`). */
export const voiceGlow = everywhere(0.22);

export const standard = (o) => new MeshStandardNodeMaterial(o);

export const physical = (o) => new MeshPhysicalNodeMaterial(o);
export const basic = (o) => new MeshBasicNodeMaterial(o);

/**
 * Flou d'une corde qui vibre : elle passe vite au milieu et s'attarde aux bords de sa course, l'œil voit un
 * fuseau transparent bordé de deux traits. Plein, il faisait un tube de néon.
 */
export const swayColor = () => recipe('sway', () => materialColor.mul(positionViewDirection.dot(normalView).abs().clamp(0, 1).oneMinus().pow(3.4).mul(1.25).add(0.05)));

/**
 * Trou d'écoulement percé dans une tôle : un disque où l'on voit le puits, sa paroi éclairée du côté opposé au
 * regard et le noir au fond. Peint en noir uni, il faisait une pastille collée. (Disque couché, face en haut.)
 */
export const wellColor = (deep = 2.4) =>
  recipe(`well|${deep}`, () => {
    const p = uv().mul(2).sub(1);
    const ray = normalize(positionWorld.sub(cameraPosition));
    const d = vec2(ray.x, ray.z.negate()).toVar();
    const l = length(d).max(1e-3).toVar();
    const u = d.div(l);
    const along = dot(p, u);
    const reach = along.negate().add(sqrt(along.mul(along).add(float(1).sub(dot(p, p))).max(0))); // jusqu'à la paroi
    const sink = reach.mul(ray.y.abs()).div(l); // profondeur du point vu, en rayons
    return vec3(0.075, 0.055, 0.033).mul(exp(sink.mul(-deep))).mul(smoothstep(0.02, 0.2, sink).mul(0.6).add(0.4));
  });

/**
 * Uniformes partagés : { nom: { value } } → { nom: nœud uniforme }. Les nœuds gardent
 * l'interface `.value`, le code qui les pilote est donc le même pour les deux moteurs.
 */
export function uniforms(spec, make = uniform) {
  const out = {};
  for (const [name, u] of Object.entries(spec)) out[name] = make(u.value);
  return out;
}

export const scalar = (v) => everywhere(v);
export const vector = (x, y, z) => everywhere(new Vector3(x, y, z));

const refType = (v) =>
  typeof v === 'number' ? 'float' : v?.isColor ? 'color' : v?.isVector2 ? 'vec2' : v?.isVector3 ? 'vec3' : v?.isVector4 ? 'vec4' : null;

/**
 * Uniformes d'un graphe partagé : chacun est lu, au dessin, sur le matériau de l'objet
 * (`material.<path>.<nom>.value`). Le même graphe sert ainsi à tous les matériaux de la
 * recette, chacun avec ses valeurs. Renvoie { key, u } ; null si un type n'est pas pris en charge.
 */
function perMaterial(path, holders) {
  const entries = Object.entries(holders).map(([name, h]) => [name, refType(h.value)]);
  if (entries.some(([, type]) => !type)) return null;
  const key = entries.map(([name, type]) => `${name}:${type}`).join(',');
  return { key, make: () => Object.fromEntries(entries.map(([name, type]) => [name, materialReference(`${path}.${name}.value`, type)])) };
}

/** Image, dans le repère de la caméra, d'un vecteur de la pièce par la matrice des normales (non normalisée). */
const axisView = (v) => cameraViewMatrix.mul(vec4(modelNormalMatrix.mul(v), 0)).xyz;

const unit = (v, floor_ = 1e-4) => v.div(max(length(v), floor_));

/**
 * Nœuds partagés entre matériaux de même recette. three identifie chaque nœud par son
 * numéro : deux graphes identiques mais construits séparément font deux shaders à
 * générer (et à compiler) au lieu d'un. Le chargement passait l'essentiel de son temps
 * à fabriquer ainsi des centaines de copies d'une poignée de shaders.
 */
const recipes = new Map();
export function recipe(key, make) {
  let r = recipes.get(key);
  if (!r) recipes.set(key, (r = make()));
  return r;
}

/**
 * Taille apparente des lampes (voir materials.js) : rugosité minimale et part réduite pour
 * le reflet des lampes, et lui seul. Posé une fois sur tous les matériaux physiques.
 */
/**
 * Liseré (« rim light ») des films d'animation : un filet de lumière sur le pourtour de chaque
 * silhouette, côté opposé à la caméra, qui la détache du fond quel que soit l'axe de prise de
 * vue. Calculé dans le modèle d'éclairage de toutes les matières (Fresnel × côté de la
 * découpe), et non par une vraie lampe : une lampe à contre-jour éclaire aussi le plancher
 * vers la caméra et le voile de gris. Ici, les faces tournées vers le haut (plancher, dessus
 * d'estrade) n'en reçoivent pas. Réglé par la scène (environment.js, followCamera).
 */
export const rimLight = {
  uColor: everywhere(new Color(0, 0, 0)), // couleur × intensité
  uDir: everywhere(new Vector3(0.75, 0.35, -0.56).normalize()), // côté de la découpe (à cour, un peu haut), repère de la caméra
  uUp: everywhere(new Vector3(0, 1, 0)), // verticale, repère de la caméra
  uWidth: everywhere(2), // exposant de Fresnel : plus il est bas, plus le liseré est large
};

const rimTerm = () => {
  const n = normalView;
  const fresnel = pow(n.dot(positionViewDirection).clamp(0, 1).oneMinus(), rimLight.uWidth);
  const side = n.dot(rimLight.uDir).mul(0.85).add(0.15).clamp(0, 1);
  const notFloor = smoothstep(0.55, 0.9, n.dot(rimLight.uUp)).oneMinus();
  return rimLight.uColor.mul(fresnel.mul(side).mul(notFloor));
};

/** Lumière diffusée par la paroi de verre en cours de calcul (somme directe et indirecte). */
const glassBody = property('vec3', 'glassBody');

/**
 * Luminance du reflet d'environnement que la matière vient d'ajouter, occlusion et vernis compris.
 * Les reflets en espace écran le remplacent : sans cette mesure ils retranchaient le reflet
 * théorique, plus fort, et laissaient au sol la couleur complémentaire (le panneau rose de la
 * sonde y devenait de grandes taches vertes).
 */
export const environmentShare = property('float', 'environmentShare');
const bareReflection = property('vec3', 'bareReflection');

/**
 * La pièce que la sonde a filmée : sa boîte (m) et le point de vue. Une carte d'environnement est lue comme si tout y était
 * à l'infini : vingt cornets alignés sur douze mètres renvoyaient la même image, au même endroit. On lance donc le rayon
 * réfléchi jusqu'à la paroi, et on lit ce que la sonde voit là : chaque pièce a le reflet de sa place.
 */
export const room = { uLow: everywhere(new Vector3(-25, 0, -6)), uHigh: everywhere(new Vector3(25, 14, 46)), uEye: everywhere(new Vector3(0, 4, 6)), uShare: everywhere(0) };

const fromHere = Fn(([ray]) => {
  const d = normalize(ray).toVar();
  const safe = select(d.greaterThanEqual(0), max(d, 1e-4), min(d, -1e-4));
  const far = select(d.greaterThanEqual(0), room.uHigh, room.uLow).sub(positionWorld).div(safe).toVar();
  const reach = max(min(far.x, far.y, far.z), 0.3);
  return normalize(mix(d, normalize(positionWorld.add(d.mul(reach)).sub(room.uEye)), room.uShare));
});

function installRoom() {
  const setup = PMREMNode.prototype.setup;
  PMREMNode.prototype.setup = function (builder) {
    const { context } = builder;
    const { getUV, getTextureLevel } = context;
    // (La lumière ambiante, elle, vient de toute la pièce : sa rugosité est une constante, on la laisse.)
    if (this.uvNode !== null || !getUV || !getTextureLevel || getTextureLevel(this).isConstNode) return setup.call(this, builder);
    context.getUV = (...a) => fromHere(getUV(...a));
    try {
      return setup.call(this, builder);
    } finally {
      context.getUV = getUV;
    }
  };
}
installRoom();

/** Position dans la carte d'ombres de la lumière d'ensemble, d'un pixel au suivant (voir litOnly, areaShadow). */
const [keyDx, keyDy] = [property('vec3', 'keyDx'), property('vec3', 'keyDy')];
const keyTint = property('vec3', 'keyTint');

const FAINT = 1.2345e-7; // en dessous, une lumière n'éclaire rien

/**
 * Lumière d'ensemble mise à part : dans la passe de scène, une pièce opaque écrit ce qu'elle en reçoit sans ombre (`keyShare`,
 * sortie `key`). Son ombre, vingt-huit lectures par pixel, est calculée ensuite une fois, à demi-résolution (postfxNodes.js) :
 * dans les matières, elle l'était aussi pour les bords de chaque petit triangle. Verre, sonde et scène brute : comme avant.
 */
export const keyShare = property('vec3', 'keyShare');
// (Ce qui ne reçoit pas d'ombre, les billes, n'a rien à mettre à part.)
const setsKeyApart = ({ renderer, material, object }) => object.receiveShadow && Boolean(renderer.getMRT()?.has('key')) && !material.transparent && !(material.transmission > 0);

/**
 * Une lumière n'est calculée que là où elle peut arriver : face tournée vers elle, dans son cône, et allumée. Ailleurs tout
 * est multiplié par zéro, mais three lisait quand même sa carte d'ombres : vingt-huit lectures par pixel pour la
 * lumière d'ensemble, sur la moitié des pixels, pour rien. Même image, au bit près.
 * Ce qui compare un pixel à ses voisins (pente dans la carte, niveau de détail d'une image) se calcule avant la condition.
 */
function litOnly(model, input, run, builder) {
  const { lightNode, lightDirection, reflectedLight } = input;
  const { light } = lightNode;
  if (light.map) return run(input); // (projection lue avec son niveau de détail)
  const facing = normalView.dot(lightDirection).toVar();
  if (model.clearcoat === true) facing.assign(max(facing, clearcoatNormalView.dot(lightDirection)));
  let reached = facing.greaterThan(0);
  if (light.isSpotLight) reached = reached.and(lightDirection.dot(lightTargetDirection(light)).greaterThan(lightNode.coneCosNode));
  if (light.isPointLight) reached = reached.and(lightNode.colorNode.dot(vec3(1)).greaterThan(0));
  if (light.userData.area) {
    const at = positionWorld.add(normalWorld.mul(light.shadow.normalBias)).toVar();
    keyDx.assign(dFdx(at));
    keyDy.assign(dFdy(at));
    keyTint.assign(cookieLight());
    reached = reached.and(keyTint.dot(vec3(1)).greaterThan(FAINT));
  }
  // (Une somme naît à sa première écriture : dans la condition, chaque lumière effacerait les précédentes.)
  for (const sum of [reflectedLight.directDiffuse, reflectedLight.directSpecular, model.clearcoatSpecularDirect, model.sheenSpecularDirect]) sum?.addAssign(0);
  if (light.userData.apart && setsKeyApart(builder)) {
    lightNode.shadowNode?.build(builder); // (jamais lue ici, mais c'est elle qui fait redessiner la carte d'ombres : sans elle, three ne la dessine plus)
    const sums = [reflectedLight.directDiffuse, reflectedLight.directSpecular, model.clearcoatSpecularDirect, model.sheenSpecularDirect];
    const before = sums.map((sum) => sum?.toVar());
    If(reached, () => run({ ...input, lightColor: keyTint }));
    model.keyPart = sums.map((sum, i) => {
      if (!sum) return null;
      const part = sum.sub(before[i]).toVar();
      sum.assign(before[i]);
      return part;
    });
    return;
  }
  If(reached, () => {
    // Ce qui arrive vraiment, ombre comprise : dans l'ombre, la réponse de la matière (vernis, velours) n'a rien à multiplier.
    const lightColor = input.lightColor.toVar();
    If(lightColor.dot(vec3(1)).greaterThan(FAINT), () => run({ ...input, lightColor }));
  });
}

const HOTTEST = 3.5; // luminance que le reflet d'une lampe n'atteint jamais tout à fait

export function installLampModel(minRoughness, specular, minCoatRoughness = minRoughness) {
  installGlassOutput();
  for (const Material of [MeshStandardNodeMaterial, MeshPhysicalNodeMaterial]) {
    const setup = Material.prototype.setupLightingModel;
    Material.prototype.setupLightingModel = function (builder) {
      const model = setup.call(this, builder);
      const reflect = model.indirectSpecular;
      model.indirectSpecular = function (b) {
        reflect.call(this, b);
        bareReflection.assign(b.context.reflectedLight.indirectSpecular);
      };
      // Bilan de la lumière mise à part : ce que le vernis et le velours font à toute lumière (PhysicalLightingModel.finish).
      const close = model.finish;
      model.finish = function (b) {
        close.call(this, b);
        if (!this.keyPart) return;
        const [diffuse, shine, coat, velvet] = this.keyPart;
        let sum = diffuse.add(shine);
        if (this.clearcoat === true) {
          const glance = clearcoatNormalView.dot(positionViewDirection).clamp().oneMinus().pow(5);
          sum = sum.mul(clearcoat.mul(glance.mul(0.96).add(0.04)).oneMinus()).add(coat.mul(clearcoat));
        }
        keyShare.assign(this.sheen === true ? sum.add(velvet) : sum);
      };
      const occlude = model.ambientOcclusion;
      model.ambientOcclusion = function (b) {
        const { reflectedLight } = b.context;
        const before = luminance(reflectedLight.indirectSpecular).toVar();
        occlude.call(this, b);
        const kept = luminance(reflectedLight.indirectSpecular).div(max(before, 1e-5));
        let share = luminance(bareReflection).mul(kept);
        // Le vernis renvoie sa part avant la matière qu'il couvre (même loi que PhysicalLightingModel.finish).
        if (this.clearcoat === true) {
          const glance = clearcoatNormalView.dot(positionViewDirection).clamp().oneMinus().pow(5);
          share = share.mul(clearcoat.mul(glance.mul(0.96).add(0.04)).oneMinus());
        }
        environmentShare.assign(share);
      };
      // Fond de scène (conque, lattes) : pas de liseré. Sur les flancs de 7 cm des lattes, vus de
      // profil, il traçait un filet d'un pixel toutes les 42 cm, soit une trame qui moirait.
      if (this.noRim) {
        const plain = model.direct;
        model.direct = function (input, stack) {
          litOnly(this, input, (reaching) => plain.call(this, reaching, stack), stack);
        };
        return model;
      } // (`noRim` est une propriété propre : elle entre dans la clé de cache du programme, userData n’y entre pas.)
      // Liseré : diffus pour les matières peintes, spéculaire (teinté du métal) pour les métaux ;
      // ajouté à la lumière indirecte, il passe sous l'occlusion ambiante (rien au fond des creux).
      const indirectDiffuse = model.indirectDiffuse;
      model.indirectDiffuse = function (b) {
        indirectDiffuse.call(this, b);
        b.context.reflectedLight.indirectDiffuse.addAssign(rimTerm().mul(diffuseContribution));
      };
      const indirectSpecular = model.indirectSpecular;
      model.indirectSpecular = function (b) {
        indirectSpecular.call(this, b);
        b.context.reflectedLight.indirectSpecular.addAssign(rimTerm().mul(specularColor));
      };
      if (this.clearGlass) {
        const finish = model.finish;
        model.finish = function (b) {
          const { reflectedLight } = b.context;
          glassBody.assign(reflectedLight.directDiffuse.add(reflectedLight.indirectDiffuse));
          finish.call(this, b);
        };
      }
      // Plancher (`wornFloor`, propriété propre lui aussi) : de face, un projecteur bas y laisse une lueur, pas une nappe blanche.
      const [least, share] = this.wornFloor ? [Math.max(minRoughness, 0.55), specular * 0.3] : [minRoughness, specular];
      const direct = model.direct;
      model.direct = function (input, stack) {
        litOnly(this, input, (reaching) => {
          const { reflectedLight } = input;
          const rough = roughness.toVar();
          const before = reflectedLight.directSpecular.toVar();
          roughness.assign(max(rough, least));
          let coatRough = null;
          let coatBefore = null;
          if (this.clearcoat === true) {
            coatRough = clearcoatRoughness.toVar();
            coatBefore = this.clearcoatSpecularDirect.toVar();
            clearcoatRoughness.assign(max(coatRough, minCoatRoughness));
          }
          direct.call(this, reaching, stack);
          // Le reflet d'une lampe s'arrondit en haut, comme sur une pellicule : un tube chromé pris de face restait blanc sur toute
          // sa longueur, et le halo en faisait un néon.
          const flare = reflectedLight.directSpecular.sub(before).mul(share).toVar();
          reflectedLight.directSpecular.assign(before.add(flare.div(luminance(flare).div(HOTTEST).add(1))));
          roughness.assign(rough);
          if (this.clearcoat === true) {
            this.clearcoatSpecularDirect.assign(mix(coatBefore, this.clearcoatSpecularDirect, specular));
            clearcoatRoughness.assign(coatRough);
          }
        }, stack);
      };
      return model;
    };
  }
}

/** Niveaux des voix (core/voices.js), un par piste : le tableau même que la scène met à jour. */
const voices = uniformArray(voiceLevels, 'float').setGroup(renderGroup);
const voicedColors = new Map(); // graphe de couleur d'origine → le même, assourdi

/**
 * Peinture à la couleur d'une piste (attributs de sommet `color` et `voice`, le rang de la piste) :
 * sourde quand la piste se tait, vive et légèrement lumineuse quand elle joue. Un seul maillage
 * sert donc à toutes les pistes, et rien n'est recopié d'une image à l'autre.
 */
export function voiced(material) {
  const from = material.colorNode;
  if (!voicedColors.has(from)) {
    const level = voices.element(mod(attribute('voice', 'float').add(0.5), VOICES).toInt());
    const c = attribute('color', 'vec3');
    const gray = vec3(c.dot(vec3(0.2126, 0.7152, 0.0722)));
    const paint = mix(gray, c, mix(float(VOICE.rest), float(1), level)).mul(mix(float(VOICE.dim), float(1), level));
    const seen = varying(paint, 'vVoicePaint');
    voicedColors.set(from, { color: (from ?? materialColor).mul(seen), glow: varying(paint.mul(level.mul(level)).mul(voiceGlow), 'vVoiceGlow') });
  }
  const { color, glow } = voicedColors.get(from);
  material.colorNode = color;
  material.emissiveNode = glow;
  return material;
}

/**
 * Prise de vue réaliste (machine unique, voir Environment) : réglages communs à toutes les
 * matières. uGlow : part gardée de ce qui luit (cordes, lames, filets : une vraie machine n'est
 * pas faite de néons) ; struck : ce que regagne la lueur d'une pièce frappée (views/strikes.js) ; flash : éclat de la bille au choc, plus vif en plein jour ; uBall : lumière propre d'une bille qui n'a pas encore joué, pour la suivre des yeux dans chaque décor ; uCarry : ce qu'on y ajoute en plan large, où elle ne fait plus que quelques pixels ; uGlass : verre de laboratoire, aux bords épais ; uDust : poussière posée sur ce qui regarde le ciel.
 */
export const realism = { uFoot: everywhere(new Vector4(0, -1, 1, 0)), uGlow: everywhere(1), uAwake: everywhere(1), uDust: everywhere(0), uWet: everywhere(0), uRain: everywhere(0), uGlass: everywhere(0), uPane: everywhere(new Color(1, 1, 1)), uBall: everywhere(0), uCarry: everywhere(1), struck: 1, flash: 1 };

/**
 * Assise de la machine sur son sol (uFoot : demi-largeur, arrière, avant, force). L'occlusion à l'écran ne porte qu'à
 * 50 cm : sous douze mètres de charpente le sol restait aussi clair qu'en plein champ, et tout semblait posé dessus.
 * Ici, le ciel masqué sous la machine, et ce qui s'y ramasse (poussière, boue, vase) : un bord irrégulier, `n` 0..1.
 */
export const seated = (p, n) => {
  const { x: half, y: back, z: front, w: force } = realism.uFoot;
  const out = vec2(p.x.abs().sub(half), max(back.sub(p.y), p.y.sub(front)));
  const d = length(max(out, 0)).add(min(max(out.x, out.y), 0)).add(n.sub(0.5).mul(1.1));
  return smoothstep(1.5, -0.7, d).mul(force).oneMinus();
};

/** Luminosité propre des matières éclairées, mise à l'échelle commune (sauf `lamp` : une vraie ampoule). `burns` : brille encore quand tout s'éteint (uAwake), à la chute finale. */
function installGlowScale() {
  for (const Material of [MeshStandardNodeMaterial, MeshPhysicalNodeMaterial]) {
    const setup = Material.prototype.setupLighting;
    Material.prototype.setupLighting = function (builder) {
      if (this.lamp || !(this.emissiveNode || this.emissive)) return setup.call(this, builder);
      const own = this.emissiveNode;
      this.emissiveNode = vec3(own ?? materialEmissive).mul(this.burns ? realism.uGlow : realism.uGlow.mul(realism.uAwake));
      try {
        return setup.call(this, builder);
      } finally {
        this.emissiveNode = own;
      }
    };
  }
}
installGlowScale();

/**
 * Vécu d'un lieu (0..1) : deux pièces de la même matière, à un mètre l'une de l'autre, n'ont ni le même âge ni la même
 * teinte (planches de plusieurs arbres, laiton touché ici, oublié là). Lu dans le monde, sans motif qui revienne.
 */
const livedAt = () => {
  const w = positionWorld;
  const slow = sin(w.dot(vec3(1.9, 1.31, 2.3)).add(sin(w.dot(vec3(-0.83, 2.17, 0.71))).mul(1.7)));
  const quick = sin(w.dot(vec3(5.3, -3.7, 4.1)).add(sin(w.dot(vec3(3.1, 4.9, -2.3))).mul(1.9)));
  return slow.mul(0.32).add(quick.mul(0.2)).add(0.5);
};

/** Poussière (0..1) sur les faces tournées vers le ciel ; `veil` : nappes, pour qu'elle ne soit jamais égale. */
const dustOn = (veil) => smoothstep(0.55, 0.98, normalWorldGeometry.y).mul(smoothstep(0.25, 0.7, veil).mul(0.75).add(0.25)).mul(realism.uDust);
const DUST = vec3(0.36, 0.33, 0.29);

/**
 * Bois débité (materials.js, `wood`) : `map` est une planche de 2,4 m sur 60 cm (bakery.js), lue
 * par des coordonnées posées pièce par pièce, dans le fil (views/grain.js). Le bois d'été fonce et
 * rougit au lieu de noircir ; pores et cernes creusent le bois nu, le vernis les remplit.
 */
export function timber(material, map, { bump = 1, wear = null } = {}) {
  const r = recipe(`timber|${map.uuid}|${bump}|${wear ? JSON.stringify(wear) : ''}`, () => {
    // Une pièce plus large qu'un arbre est un panneau collé : des lames de 12 à 20 cm, aboutées en quinconce,
    // chacune tirée d'un autre endroit de la planche (grain.js marque ces pièces en décalant v de 64).
    const wide = step(32, uv().y);
    // Ton propre à la pièce, de 0 à 7 (grain.js) : deux planches ne sortent ni du même arbre, ni du même pot de vernis.
    const tree = fract(floor(uv().x.div(64)).mul(0.381966).add(0.1));
    const row = floor(uv().y.mul(4));
    const cell = vec2(floor(uv().x.mul(1.1).add(fract(sin(row.mul(12.9898)).mul(437.585)))), row);
    const jump = fract(sin(vec2(cell.dot(vec2(127.1, 311.7)), cell.dot(vec2(269.5, 183.3)))).mul(437.585));
    const t = texture(map, uv().add(jump.mul(wide))).grad(dFdx(uv()), dFdy(uv())).toVar();
    // Joint entre deux lames : un trait fin, qui s'efface de loin.
    const seam = fract(uv().y.mul(4));
    const width = fwidth(uv().y.mul(4)).max(0.006);
    const joint = smoothstep(width, 0, min(seam, seam.oneMinus())).mul(float(0.006).div(width)).mul(wide);
    const shade = jump.x.sub(0.5).mul(0.22).mul(wide).add(1).mul(joint.mul(0.6).oneMinus());
    const tone = t.r.mul(1.45);
    // Teinte : la couleur au carré, plus dense, dans les veines sombres.
    const c = materialColor;
    const deep = c.mul(c).mul(1.6).add(c.mul(0.12));
    let color = mix(deep, c.mul(1.12), smoothstep(0.35, 1.15, tone)).mul(tone.mul(0.45).add(0.6)).mul(t.a.mul(0.4).add(0.8)).mul(shade).mul(mix(vec3(0.7, 0.62, 0.55), vec3(1.16, 1.18, 1.2), tree));
    let rough = materialRoughness.add(t.g.oneMinus().mul(0.35)).add(t.a.sub(0.5).mul(0.16)).add(tree.sub(0.5).mul(0.14));
    if (wear) {
      const k = curvature();
      const edge = smoothstep(wear.from ?? 14, wear.to ?? 50, k).mul(smoothstep(0.3, 0.7, t.a)).mul(wear.amount);
      color = mix(color, c.mul(1.5).add(0.05), edge).mul(smoothstep(-14, -70, k).mul(-0.4).add(1));
    }
    const lived = livedAt().toVar();
    color = color.mul(mix(vec3(0.7, 0.66, 0.62), vec3(1.17, 1.12, 1.02), lived));
    rough = rough.add(lived.oneMinus().sub(0.5).mul(0.24));
    const dust = dustOn(t.a);
    // Relief : pente du bois lue à l'écran (la carte n'a pas de repère tangent commun aux pièces).
    const h = t.b.mul(0.0011 * bump);
    const [px, py] = [dFdx(positionView), dFdy(positionView)];
    const n = normalView;
    const [r1, r2] = [cross(py, n), cross(n, px)];
    const det = px.dot(r1);
    const lift = r1.mul(dFdx(h)).add(r2.mul(dFdy(h))).mul(sign(det));
    return { color: mix(color, DUST, dust), rough: mix(rough, float(0.95), dust).clamp(0.05, 1), normal: unit(n.mul(det.abs()).sub(lift), 1e-12) };
  });
  Object.assign(material, { colorNode: r.color, roughnessNode: r.rough, normalNode: r.normal });
  return material;
}

/** Grain de surface (materials.js, `detail`). */
export function detail(material, map, { scale, bump, rough, tarnish = 0, tint = [1, 1, 1], wear = null }) {
  const key = `detail|${map.uuid}|${scale}|${bump}|${rough}|${tarnish}|${tint}|${wear ? JSON.stringify(wear) : ''}`;
  const { roughnessNode, normalNode, colorNode, metalnessNode } = recipe(key, () => detailNodes(map, { scale, bump, rough, tarnish, tint, wear }));
  material.roughnessNode = roughnessNode;
  if (normalNode) material.normalNode = normalNode;
  if (colorNode) material.colorNode = colorNode;
  material.metalnessNode = metalnessNode;
  return material;
}

/**
 * Courbure de la surface (1/m), signée : positive sur une arête saillante, négative au fond
 * d'un creux. Tirée à l'écran de la variation de la normale d'un pixel à l'autre, rapportée à
 * celle de la position : sur un congé de rayon r, elle vaut 1/r dans le sens du congé.
 * Moyenne des deux directions de l'écran, ce qui suffit pour masquer arêtes et creux.
 */
export const curvature = (n = normalView) => {
  const p = positionView;
  const along = (dn, dp) => dn.dot(dp).div(max(dp.dot(dp), 1e-12));
  return along(dFdx(n), dFdx(p)).add(along(dFdy(n), dFdy(p))).mul(0.5);
};

function detailNodes(map, { scale, bump, rough, tarnish, tint, wear }) {
  const out = {};
  const p = varying(positionGeometry.mul(modelScale), 'vDetailP');
  const axis = varying(normalGeometry, 'vDetailN').abs();
  const basis = [vec3(1, 0, 0), vec3(0, 1, 0), vec3(0, 0, 1)].map((e, i) => varying(axisView(e), `vDetailBasis${i}`));
  const isX = axis.x.greaterThan(axis.y).and(axis.x.greaterThan(axis.z));
  const isY = axis.y.greaterThan(axis.z);
  const pick = (x, y, z) => select(isX, x, select(isY, y, z));
  const q = p.mul(scale);
  const dx = dFdx(p).mul(scale);
  const dy = dFdy(p).mul(scale);
  const uv = pick(q.yz, q.xz, q.xy);
  const gx = pick(dx.yz, dx.xz, dx.xy);
  const gy = pick(dy.yz, dy.xz, dy.xy);
  // Seconde lecture tournée de 37° et 2,7 fois plus large : relief large (pentes, canaux r et v).
  const turn = (v) => vec2(v.x.mul(0.2954).sub(v.y.mul(0.2225)), v.x.mul(0.2225).add(v.y.mul(0.2954)));
  const broadRelief = texture(map, turn(uv).add(vec2(0.37, 0.61))).grad(turn(gx), turn(gy));
  // Marbrures (canal b : rugosité, ternissement, plaques d'usure). Lues à part, à une période de
  // plusieurs mètres (11 fois celle du grain fin), en deux lectures tournées différemment dont
  // les périodes sont dans le rapport du nombre d'or : la somme ne se répète sur aucune pièce.
  // Lues avec le relief large (période de 60 cm sur la fonte), elles pavaient les grands plans
  // satinés (dessus d'estrade) d'un quadrillage de losanges bien visible dans les reflets.
  const wideA = (v) => turn(v).mul(0.25);
  const wideB = (v) => vec2(v.x.mul(0.111).add(v.y.mul(0.2003)), v.y.mul(0.111).sub(v.x.mul(0.2003))).mul(0.25);
  const smudgeA = texture(map, wideA(uv).add(vec2(0.37, 0.61))).grad(wideA(gx), wideA(gy)).a;
  const smudgeB = texture(map, wideB(uv).add(vec2(0.13, 0.83))).grad(wideB(gx), wideB(gy)).a;
  // Moyenne recentrée, écart rendu (deux bruits indépendants moyennés perdent un facteur √2).
  const broad = { b: smudgeA.add(smudgeB).sub(1).mul(0.72).add(0.5).clamp(0, 1), g: smudgeB };
  const fine = texture(map, uv).grad(gx, gy).toVar();
  // Rayures : au bord d'un reflet, elles accrochent la lumière ; ailleurs, on ne les voit pas.
  const scratched = fine.b.mul(smoothstep(0.35, 0.75, broad.g));
  let roughnessNode = materialRoughness.add(broad.b.sub(0.5).mul(2.6 * rough)).add(scratched.mul(0.22));
  // Usure de la teinte, par plaques (les mêmes marbrures) : laiton bruni, chrome voilé,
  // poussière claire sur les matières sombres.
  let colorNode = tarnish > 0 ? materialColor.mul(mix(vec3(1, 1, 1), vec3(...tint), smoothstep(0.42, 0.78, broad.b).mul(tarnish))) : null;
  // Vécu : les arêtes saillantes, frottées par les mains et les chiffons, s'éclaircissent et
  // se polissent (peinture usée jusqu'au métal, laiton qui brille) ; la crasse se loge dans
  // les creux. Masque tiré de la courbure (voir `curvature`), par plaques irrégulières.
  if (wear) {
    const k = curvature().toVar();
    const patchy = smoothstep(0.25, 0.75, broad.g).mul(0.6).add(0.4);
    const edge = smoothstep(wear.from ?? 14, wear.to ?? 50, k).mul(patchy).mul(wear.amount);
    const cavity = smoothstep(-(wear.from ?? 14), -(wear.to ?? 50) * 1.5, k).mul(wear.grime ?? 0);
    colorNode = mix(colorNode ?? materialColor, vec3(...wear.color), edge).mul(cavity.mul(-0.55).add(1));
    roughnessNode = roughnessNode.sub(edge.mul(wear.polish ?? 0)).add(cavity.mul(0.15));
    const lived = livedAt().toVar();
    colorNode = colorNode.mul(mix(vec3(0.68, 0.6, 0.5), vec3(1.08, 1.06, 1.03), lived));
    roughnessNode = roughnessNode.add(lived.oneMinus().sub(0.5).mul(0.2));
  }
  if (wear?.prints) {
    // Traces de doigts : des groupes d'empreintes ovales, mates, posées là où l'on a tenu la pièce ; le métal y brunit un peu.
    const at = pick(p.yz, p.xz, p.xy).div(0.052).toVar();
    const cell = floor(at).toVar();
    const luck = (k) => fract(sin(cell.dot(vec2(127.1 + k, 311.7 - k))).mul(437.585));
    const lean = luck(3).mul(3.1416).toVar();
    const off = fract(at).sub(0.5).sub(vec2(luck(5), luck(8)).sub(0.5).mul(0.35)).toVar();
    const oval = vec2(off.x.mul(cos(lean)).add(off.y.mul(sin(lean))).mul(3.4), off.y.mul(cos(lean)).sub(off.x.mul(sin(lean))).mul(2.3));
    const held = smoothstep(0.45, 0.62, broad.g);
    const print = smoothstep(1, 0.55, length(oval)).mul(step(0.35, luck(1))).mul(held).mul(fine.b.mul(0.6).add(0.6)).mul(wear.prints).toVar();
    roughnessNode = roughnessNode.add(print.mul(0.26));
    colorNode = colorNode.mul(print.mul(-0.2).add(1));
  }
  const dust = dustOn(broad.b).toVar();
  out.roughnessNode = mix(roughnessNode, float(0.92), dust).clamp(0.04, 1);
  out.metalnessNode = materialMetalness.mul(dust.oneMinus());
  out.colorNode = mix(colorNode ?? materialColor, DUST, dust);
  if (bump > 0) {
    const b = broadRelief.rg.sub(0.5);
    const broadSlope = vec2(b.x.mul(0.7986).add(b.y.mul(0.6018)), b.y.mul(0.7986).sub(b.x.mul(0.6018)));
    const slope = fine.rg.sub(0.5).add(broadSlope.mul(0.7)).mul(2 * bump);
    const u = pick(basis[1], basis[0], basis[0]).normalize();
    const v = pick(basis[2], basis[2], basis[1]).normalize();
    out.normalNode = unit(normalView.sub(u.mul(slope.x).add(v.mul(slope.y))));
  }
  return out;
}

export const GLASS_BLUR = 64; // (px) rayon de flou que vaut -1 dans le canal z de la vitesse
export const glassFocus = everywhere(new Vector2(10, 0)); // mise au point (m) et ouverture de l'image en cours (postfxNodes.js)

/**
 * Verre (materials.js, `rimmed`). L'opacité ne règle que ce que la paroi retient du décor : un
 * voile à peine teinté de face, un bord plus dense (on y traverse plus de matière). Les reflets,
 * eux, s'ajoutent entiers (setupOutput ci-dessous) : fondus avec l'opacité, comme le fait le
 * mélange ordinaire, il fallait épaissir la paroi pour qu'elle brille, et le verre devenait laiteux.
 */
export function rimmed(material, edge, fine = false, moved = null) {
  // (`fine` : verre de lampe, mince et sans couleur. Un tube à billes, lui, doit se voir : sinon ses billes flottent.)
  // (`moved` : vitesse d'une paroi que sa matière place elle-même, voir slotPose.)
  const r = recipe(`rimmed|${edge}|${fine}|${Boolean(moved)}`, () => {
    const glance = positionViewDirection.dot(normalView).abs().saturate().oneMinus();
    // Un vrai tube se lit à ses bords : on y traverse la paroi dans sa longueur, elle y fonce et verdit.
    const thick = realism.uGlass.mul(edge / 0.7);
    const opacity = mix(materialOpacity.mul(mix(float(0.35), float(0.5), thick)), mix(float(edge * 0.62), float(edge * 1.15), thick), glance.pow(mix(float(4), float(fine ? 2.1 : 1.7), thick)));
    // Le verre n'écrit pas la profondeur : la mise au point le croyait aussi loin que le mur, et floutait un tube net. Il dit
    // lui-même, dans le canal de la vitesse que lit le flou, combien sa paroi couvre le décor et si elle est dans le plan net.
    const away = positionView.z.negate();
    const blurred = glassFocus.y.mul(away.sub(glassFocus.x).abs()).div(max(away, 0.1)).mul(18);
    const kept = smoothstep(3.2, 0.8, blurred).mul(smoothstep(0.12, 0.42, opacity));
    // Devant le plan net et flou, il y annonce en négatif son propre rayon de flou (voir GLASS_BLUR) : sans quoi ses bords
    // restaient découpés au couteau sur un décor net, et l'on y voyait des dents d'engrenage cernées de noir.
    const adrift = blurred.div(GLASS_BLUR).min(1).mul(smoothstep(0.1, 0.36, opacity)).mul(smoothstep(0.8, 3.2, blurred)).mul(step(away, glassFocus.x));
    return { velocity: mrt({ velocity: vec4((moved ?? velocity).mul(kept), kept.sub(adrift), kept) }), opacity: opacity.clamp(0, 1), color: mix(materialColor, mix(vec3(0.62, 0.74, 0.7), vec3(0.8, 0.95, 0.9), glance.pow(1.5)).mul(smoothstep(0.62, 0.97, glance).mul(-0.82).add(1)).mul(fine ? 0.62 : 0.9), thick) };
  });
  material.opacityNode = r.opacity;
  material.colorNode = r.color;
  if (!Object.getOwnPropertyDescriptor(material, 'mrtNode')?.get) overrideVelocity(material, r.velocity);
  material.userData.rim = { edge, fine };
  material.clearGlass = 1; // propriété propre : elle entre dans la clé de cache du programme
  material.blending = CustomBlending;
  material.blendSrc = material.blendSrcAlpha = OneFactor;
  material.blendDst = material.blendDstAlpha = OneMinusSrcAlphaFactor;
  return material;
}

/**
 * Corde ou fil : à trois pixels de large, un cylindre éclairé de partout devient un trait plat. Le flanc, qui ne voit que
 * les pièces voisines, s'y assombrit franchement, et l'axe garde un filet de lumière : la corde reste ronde.
 */
const strands = new WeakMap();
const plainStrand = {};
export function strung(material) {
  const base = material.colorNode;
  let node = strands.get(base ?? plainStrand);
  if (!node) {
    const facing = positionViewDirection.dot(normalView).saturate();
    strands.set(base ?? plainStrand, (node = (base ?? materialColor).mul(mix(float(0.2), float(1), smoothstep(0.3, 0.98, facing)))));
  }
  material.colorNode = node;
  material.strand = true; // épaissie de loin, une fois fusionnée (slotPose)
  return material;
}

/**
 * Ce qu'on voit à travers le verre : l'image d'avant (posée par postfxNodes.js), relue de côté là où la paroi tourne.
 * Un tube creux ne dévie presque rien de face et beaucoup sur ses bords : le décor s'y tasse et s'y courbe.
 */
export const behind = { map: texture(new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)), uShare: everywhere(0) };
behind.map.value.needsUpdate = true;
/**
 * Un tube à billes vu de loin : de 0 (son bord se dessine) à 1 (il ne fait plus que deux ou trois pixels). Bord et filets y
 * prennent alors leur valeur moyenne : plus fins que la grille, ils s'allumaient et s'éteignaient le long du tube, en pointillés.
 * (Mesuré à la distance : les dérivées, sur si peu de pixels, sont elles-mêmes du bruit.)
 */
const TUBE = 0.058; // (m) rayon ordinaire d'un tube
const blurredTube = () => smoothstep(0.16, 0.5, positionView.z.negate().max(0.1).mul(2).div(cameraProjectionMatrix.element(1).element(1).mul(screenSize.y)).div(TUBE));

const bentGlass = (lit, body) => {
  const lost = blurredTube().toVar();
  const glance = mix(positionViewDirection.dot(normalView).abs().saturate().oneMinus(), float(0.42), lost).toVar();
  const rim = smoothstep(0.3, 0.66, glance).mul(realism.uGlass).mul(behind.uShare).toVar();
  const reach = float(0.1).div(max(positionView.z.negate(), 0.4)).mul(glance); // (m) à la distance de la paroi
  const shift = normalView.xy.mul(vec2(cameraProjectionMatrix.element(0).element(0), cameraProjectionMatrix.element(1).element(1).negate())).mul(reach).mul(0.5);
  const seen = min(behind.map.sample(screenUV.sub(shift)).level(0).rgb, vec3(4));
  const hold = rim.mul(0.92).toVar();
  // (Vu de loin, ce bord tient dans moins d'un pixel : il s'élargit alors, sans quoi le tube disparaît.)
  const wide = fwidth(glance).mul(1.6).clamp(0, 0.45);
  const edge = smoothstep(float(0.7).sub(wide), 0.95, glance).mul(-0.72).add(1); // au ras de la paroi, la lumière n'en ressort plus
  const own = body.mul(lit.a.mul(rim.mul(0.65).oneMinus())).add(lit.rgb.sub(body)).toVar();
  // L'image relue complète les reflets sans s'y ajouter : un tube qui se relit lui-même retombe sur sa propre
  // lumière. (Additionnée, elle s'amplifiait d'image en image et des tubes entiers viraient au blanc.)
  // Deux filets de jour couchés le long du tube, celui de la verrière et son rappel : c'est à eux qu'on reconnaît un verre.
  // (De près, ils s'affinent et s'effacent devant les vrais reflets ; la paroi du fond n'en porte pas, on en comptait quatre.)
  const nx = normalView.x;
  const far = wide.mul(7).clamp(0, 1).toVar();
  // (Jamais plus fins qu'un pixel : ils s'étalent alors en pâlissant d'autant. Trop fins, ils se hachaient en pointillés.)
  const pixel = fwidth(nx).clamp(0, 0.9).toVar();
  const core = wide.mul(0.12);
  const band = (at, soft) => {
    const spread = max(soft, pixel);
    return smoothstep(spread, 0, nx.sub(at).abs().sub(core)).mul(core.mul(2).add(soft).div(core.mul(2).add(spread)));
  };
  const strip = mix(band(-0.62, mix(float(0.045), float(0.1), far)).mul(0.34).add(band(0.74, mix(float(0.022), float(0.05), far)).mul(0.16)), float(0.04), lost);
  const broken = sin(positionWorld.y.mul(3.1).add(positionWorld.x.mul(5.7))).mul(0.3).add(sin(positionWorld.y.mul(7.7).sub(positionWorld.x.mul(2.3))).mul(0.2)).add(0.6);
  const front = select(faceDirection.greaterThan(0), float(1), float(0.15));
  own.addAssign(realism.uPane.mul(strip.mul(broken).mul(mix(float(0.3), float(1.5), far)).mul(front).mul(normalView.y.abs().oneMinus()).mul(realism.uGlass).mul(behind.uShare)));
  return vec4(own.add(max(seen.mul(vec3(0.88, 0.95, 0.92)).mul(edge).sub(own), vec3(0)).mul(hold)), max(lit.a, hold));
};

/** Parois de verre : lumière diffuse retenue par l'opacité, reflets ajoutés entiers (mélange prémultiplié). */
function installGlassOutput() {
  for (const Material of [MeshStandardNodeMaterial, MeshPhysicalNodeMaterial]) {
    const setupOutput = Material.prototype.setupOutput;
    Material.prototype.setupOutput = function (builder, outputNode) {
      if (!this.clearGlass || !this.transparent) return setupOutput.call(this, builder, outputNode);
      // `glassBody` : ce que la matière diffuse (voir installLampModel) ; le reste est reflet.
      const lit = setupOutput.call(this, builder, outputNode);
      const body = min(glassBody, lit.rgb);
      return bentGlass(lit, body);
    };
  }
}

/** Métal tourné (materials.js, `lathed`). u : { uLathe, uShimmer }. */
export function lathed(material, u) {
  const p = varying(positionGeometry, 'vLatheP');
  const r = length(p.xz);
  const phase = r.mul(u.uLathe.x);
  material.roughnessNode = materialRoughness.add(sin(r.mul(71)).mul(sin(r.mul(23).add(1.3))).mul(0.07)).clamp(0.04, 1);
  // Le tour laisse des bandes, plus claires ou plus brunes ; les doigts et les ans ont voilé le bronze par nappes, le bord surtout.
  const bands = sin(r.mul(190)).mul(sin(r.mul(57).add(0.8))).mul(0.5).add(sin(r.mul(410)).mul(0.25));
  const turnAt = atan(p.z, p.x);
  const veil = sin(turnAt.mul(2).add(r.mul(9))).mul(sin(turnAt.mul(3).sub(r.mul(21)).add(1.7))).mul(0.5).add(0.5);
  material.colorNode = materialColor.mul(bands.mul(0.16).add(1)).mul(mix(vec3(1.08, 1.06, 1), vec3(0.78, 0.68, 0.52), veil.mul(smoothstep(0.03, 0.3, r)).mul(0.5)));
  material.roughnessNode = material.roughnessNode.add(veil.mul(0.12)).add(bands.mul(0.05)).clamp(0.05, 1);
  const sharp = smoothstep(0.8, 2.4, fwidth(phase)).oneMinus();
  const out = unit(varying(axisView(vec3(positionGeometry.x, 0, positionGeometry.z)), 'vLatheOut'), 1e-5);
  const around = unit(varying(axisView(vec3(positionGeometry.z.negate(), 0, positionGeometry.x)), 'vLatheAround'), 1e-5);
  // De loin, un sillon passe sous le pixel : ses pentes deviennent du satiné. (Tirées au hasard d'un pixel à l'autre, elles
  // faisaient un semis de points noirs le long de chaque reflet.)
  material.roughnessNode = material.roughnessNode.pow(4).add(sharp.oneMinus().mul(u.uLathe.y.mul(u.uLathe.y)).mul(0.5)).pow(0.25).clamp(0.05, 1);
  const angle = atan(p.z, p.x);
  const t = u.uShimmer.y;
  const wave = sin(angle.mul(5).add(t)).mul(sin(r.mul(38).sub(t.mul(0.6)))).add(sin(angle.mul(3).sub(t.mul(1.7))).mul(0.6));
  const bent = normalView
    .sub(out.mul(cos(phase).mul(sharp)).mul(u.uLathe.y))
    .add(out.mul(0.5).add(around).mul(wave.mul(u.uShimmer.x).mul(0.22).mul(smoothstep(0.03, 0.3, r))));
  material.normalNode = unit(bent);
  // L'éventail d'une cymbale : chaque sillon renvoie la lumière principale tout au long d'un rayon, pas en un point. (Les
  // lampes n'y voient qu'une surface satinée : sans lui, le bronze était un disque brun.)
  const lamp = cameraViewMatrix.transformDirection(cookie.uRight.cross(cookie.uUp));
  const half = unit(lamp.add(positionViewDirection));
  const across = half.dot(around);
  const fan = pow(across.mul(across).oneMinus().max(0), 70).mul(0.7).add(pow(across.mul(across).oneMinus().max(0), 9).mul(0.12));
  const streaks = sin(phase.mul(0.31)).mul(sin(r.mul(263))).mul(0.3).add(0.85);
  material.emissiveNode = materialEmissive.add(cookie.uColor.mul(materialColor).mul(fan.mul(streaks).mul(half.dot(normalView).abs()).mul(smoothstep(0.02, 0.05, r))).mul(0.09));
  return material;
}

/**
 * Mouvement d'une image à l'autre, pour les vecteurs de vitesse écrits à la main (la chaîne
 * d'effets, postfxNodes.js, les tient à jour) : caméra de l'image courante et de la
 * précédente (sans le décalage de TAAU), temps musical écoulé.
 */
export const motion = { uViewProjection: everywhere(new Matrix4()), uPrevViewProjection: everywhere(new Matrix4()), uDt: everywhere(0) };

/** Vitesse à l'écran (écart en coordonnées normalisées, comme le nœud `velocity` de three) d'un point passé de `before` à `now`. */
function screenVelocity(now, before) {
  const clipNow = varying(motion.uViewProjection.mul(vec4(now, 1)));
  const clipBefore = varying(motion.uPrevViewProjection.mul(vec4(before, 1)));
  return clipNow.xy.div(clipNow.w).sub(clipBefore.xy.div(clipBefore.w));
}

let renderer = null;
/** Moteur WebGPU : les vitesses écrites à la main lui demandent quelle passe est en cours. */
export function useRenderer(r) {
  renderer = r;
}

/**
 * Remplace la vitesse calculée par three pour ce matériau, dans les seules passes qui
 * écrivent une vitesse : ailleurs (ombres, passe de normales, rendu direct), un MRT de
 * matériau sans cible correspondante donne un shader invalide.
 */
function overrideVelocity(material, node) {
  const override = node.isMRTNode ? node : mrt({ velocity: node });
  Object.defineProperty(material, 'mrtNode', { get: () => (renderer?.getMRT()?.has('velocity') ? override : null), set() {}, configurable: true });
  return material;
}

/**
 * Pièce déplacée par son `positionNode` : three calcule sa vitesse depuis la géométrie brute, restée à l'origine, et le flou de
 * mouvement étale alors le fond autour d'elle, par pavés. `before` : sa position à l'image précédente, dans le repère de l'objet.
 */
export function movedFrom(material, before) {
  if (material.coverage) {
    const { coverage } = material;
    return overrideVelocity(material, mrt({ velocity: vec4(screenVelocity(positionWorld, modelWorldMatrix.mul(vec4(before, 1)).xyz).mul(coverage), coverage, coverage) }));
  }
  if (Object.getOwnPropertyDescriptor(material, 'mrtNode')?.get) return material; // un effet garde la sienne (seeThrough)
  return overrideVelocity(material, screenVelocity(positionWorld, modelWorldMatrix.mul(vec4(before, 1)).xyz));
}

/**
 * Effets additifs (halos, faisceaux, poussières, souffles) : ils n'écrivent aucune
 * vitesse. La passe de scène additionne la vitesse avec le mélange du matériau
 * (postfxNodes.js) : un zéro de couverture nulle laisse intacte celle de l'objet vu au
 * travers. Sinon TAAU recalerait la bille qui passe derrière un faisceau sur le
 * mouvement du faisceau, et le flou de mouvement la traînerait avec lui.
 */
export function seeThrough(material) {
  return overrideVelocity(material, recipe('seeThrough', () => mrt({ velocity: vec4(0) })));
}

/**
 * Grains lumineux qui filent (étincelles, gouttes, bulles) : additifs, mais avec leur propre vitesse, à la mesure de ce qu'ils
 * couvrent (voir `dust`). Sans elle, l'anticrénelage temporel les cherche où ils ne sont plus, et les efface. À compléter par
 * `movedFrom`.
 */
export function grains(paint) {
  const material = new NodeMaterial();
  material.setValues({ transparent: true, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneMinusSrcAlphaFactor, depthWrite: false });
  material.fog = false;
  material.lights = false;
  const light = paint();
  material.outputNode = vec4(light, 0);
  material.coverage = max(light.x, max(light.y, light.z)).mul(4).clamp(0, 1);
  return material;
}

/** Répartition de l'éclat sur une bille allumée, 1 en moyenne à peu près. */
export const hotCore = () => positionViewDirection.dot(normalView).clamp(0, 1).pow(2.2).mul(1.75).add(0.12);

/**
 * Lumière d'une bille, dans la couleur de sa voix. Tant qu'elle n'a pas joué, elle en garde un fond (uBall), plus vif au
 * bord : c'est son contour qui la détache d'un décor de même valeur. Au choc (couleur au-delà de 1), elle rayonne.
 * La teinte est approfondie : ajoutée telle quelle à une bille éclairée, elle virait au pastel, puis au blanc.
 */
export const ballLight = () =>
  recipe('ballLight', () => {
    const c = varyingProperty('vec3', 'vInstanceColor');
    const top = max(max(c.r, max(c.g, c.b)), 1e-4).toVar();
    const hue = c.div(top).toVar();
    const alive = smoothstep(0.16, 0.3, float(1).sub(min(hue.r, min(hue.g, hue.b)))); // grise : elle a joué
    const deep = hue.max(1e-4).pow(2.3);
    const edge = positionViewDirection.dot(normalView).clamp(0, 1).oneMinus().pow(2);
    const own = deep.mul(edge.mul(1.1).add(0.55)).mul(alive).mul(realism.uBall).mul(realism.uCarry);
    // (Le cœur brûle, le bord garde sa couleur : d'un éclat égal, la sphère se lisait comme un disque découpé.)
    return own.add(mix(deep, hue, 0.25).mul(max(top.sub(1.2), 0)).mul(0.36).mul(hotCore()));
  });

/**
 * Billes : chrome teinté légèrement lumineux, dans la couleur de l'instance (matériau
 * blanc). Leur vitesse à l'écran vient de l'attribut `instanceVelocity` (m/s), pas de la
 * comparaison de deux images : elles changent de rang dans leur réservoir.
 */
export function ballGlow(material) {
  const r = recipe('ballGlow', () => ({
    emissive: ballLight(),
    velocity: mrt({ velocity: screenVelocity(positionWorld, positionWorld.sub(attribute('instanceVelocity', 'vec3').mul(motion.uDt))) }),
  }));
  material.emissiveNode = r.emissive;
  return overrideVelocity(material, r.velocity);
}

/**
 * Teinte d'une laque : une lampe donne une couleur vive partout, un pigment en absorbe une part. Trop claire, la bille
 * semblait luire et ses reflets s'y perdaient ; plus profonde, c'est son vernis qui la fait briller.
 */
export const lacquer = (c, painted) => mix(c, c.max(1e-4).pow(1.4).mul(0.8), painted);

/**
 * Billes de la machine : laquées dans la couleur de leur voix sous un vernis tendu ; grises, celles
 * qui ont joué sont d'acier poli. Rayures et traces de graisse dans le repère de la bille.
 */
export function ballSurface(material, map) {
  const r = recipe(`ballSurface|${map.uuid}`, () => {
    const c = diffuseColor.rgb;
    const top = max(c.r, max(c.g, c.b));
    const steel = smoothstep(0.3, 0.16, top.sub(min(c.r, min(c.g, c.b))).div(max(top, 1e-4)));
    const q = varying(positionGeometry.mul(9), 'vBallP');
    const a = q.abs();
    const s = texture(map, select(a.x.greaterThan(max(a.y, a.z)), q.yz, select(a.y.greaterThan(a.z), q.xz, q.xy)));
    // Gorge tournée à l'équateur et trous de centre aux pôles : on voit rouler la bille.
    const y = varying(normalGeometry, 'vBallN').y.abs();
    const px = fwidth(y).max(0.02);
    const groove = smoothstep(float(0.085).add(px), float(0.085).sub(px), y).max(smoothstep(float(0.965).sub(px.mul(0.5)), float(0.965).add(px.mul(0.5)), y));
    // Une laque se lit en profondeur : elle fonce vers les bords, où le regard la traverse en biais, et une bille qui a servi
    // garde un voile de graisse. Au choc, sa couleur dépasse 1 : ce surcroît rayonne (ballGlow) sans l'éclaircir encore.
    const own = varyingProperty('vec3', 'vInstanceColor');
    const most = max(own.r, max(own.g, own.b));
    const least = min(own.r, min(own.g, own.b));
    const painted = smoothstep(0.16, 0.3, most.sub(least).div(max(most, 1e-4)));
    const deep = mix(float(1), positionViewDirection.dot(normalView).clamp(0, 1).mul(0.62).add(0.38).mul(s.a.mul(0.3).add(0.82)).mul(normalWorld.y.mul(0.32).add(0.68)), painted); // (le ventre, tourné vers la machine, reçoit moins de ciel)
    return { color: lacquer(materialColor, painted).mul(groove.mul(-0.72).add(1)).mul(deep).mul(min(float(1), float(1.25).div(max(most, 1e-4)))), metal: steel, rough: mix(float(0.3), float(0.09), steel).add(s.a.sub(0.5).mul(0.22)).add(s.b.mul(0.3)).clamp(0.05, 1) };
  });
  material.colorNode = r.color;
  material.metalnessNode = r.metal;
  material.roughnessNode = r.rough;
  return material;
}

/** Pavillon vieilli (style.js, `aged`) : là où sa teinte a bruni, le laiton est mat ; là où on l'a frotté, il brille. */
export function dulled(material) {
  const base = material.roughnessNode;
  const own = material.colorNode;
  const r = recipe(`dulled|${base ? base.uuid : material.roughness}|${own?.uuid ?? ''}`, () => {
    const c = attribute('color', 'vec3');
    const brown = smoothstep(1.0, 0.3, c.dot(vec3(0.4, 0.4, 0.2)));
    // Le dedans ne voit le jour que par l'ouverture, et aucun chiffon n'y passe : sombre au col, voilé jusqu'au bord.
    const inside = faceDirection.lessThan(0).select(float(1), float(0));
    const deep = inside.mul(smoothstep(1.1, 0.35, c.dot(vec3(0.4, 0.4, 0.2))).mul(0.5).add(0.22));
    return {
      color: (own ?? materialColor).mul(deep.oneMinus()),
      rough: (base ?? float(material.roughness)).add(brown.mul(0.34)).add(inside.mul(0.12)).clamp(0.05, 1),
    };
  });
  material.colorNode = r.color;
  material.roughnessNode = r.rough;
  return material;
}

/** Métal en fusion (materials.js, `moltenMaterial`). */
export function molten(material) {
  const r = recipe('molten', () => ({ color: attribute('color', 'vec3'), heat: attribute('heat', 'vec3') }));
  return Object.assign(material, { colorNode: r.color, emissiveNode: r.heat });
}

/** Notes de la partition (towerView.js) : chacune luit de sa couleur, à la force de son attribut `instanceGlow`. */
export function scoreGlow(material) {
  material.emissiveNode = recipe('scoreGlow', () => diffuseColor.rgb.mul(attribute('instanceGlow', 'float')));
  return material;
}

/**
 * Billotes (creatureSkin.js) : le corps est tourné vers la caméra et un peu vers là où il va,
 * toujours debout, avant l'écrasement et la position de l'instance. Le visage est dessiné
 * dans le repère du corps (x à droite, y en haut, z devant, rayon 1).
 */
export function creature(material, r) {
  const setupPosition = material.setupPosition;
  material.setupPosition = function (builder) {
    // Pas de matrice d'instance de l'image précédente : la vitesse est écrite à la main (ballGlow),
    // et ces quatre attributs de plus dépasseraient les seize permis (18 avec le reste) dès que le
    // réservoir ne tient plus dans un bloc d'uniformes.
    builder.needsPreviousData = () => false;
    const look = attribute('creatureLean', 'vec4');
    const center = attribute('creatureCenter', 'vec4');
    const roll = attribute('creatureMood', 'vec4').w;
    const kind = uv().x;
    const who = attribute('creatureEyes', 'vec4').w;
    const act = attribute('creatureAct', 'vec4'); // bras gauche, bras droit, pirouette, salto (voir models/creature.js)
    const { right, up, front } = creatureFrame(look, center);
    const tilted = up.mul(cos(roll)).add(right.mul(sin(roll)));
    // Pirouette autour de l'axe du corps, puis salto vers l'avant.
    const about = (v) => {
      const [cy, sy, cf, sf] = [cos(act.z), sin(act.z), cos(act.w), sin(act.w)];
      const z = v.z.mul(cy).sub(v.x.mul(sy));
      return vec3(v.x.mul(cy).add(v.z.mul(sy)), v.y.mul(cf).sub(z.mul(sf)), v.y.mul(sf).add(z.mul(cf)));
    };
    const turn = mat3(cross(tilted, front), tilted, front);
    // Repliés, coiffure, bras et pieds rentrent dans le corps ; la coiffure traîne derrière le mouvement.
    const hair = kind.greaterThan(0.5).and(kind.lessThan(1.5));
    const out = select(kind.greaterThan(1.5), center.w, select(hair, look.w, float(1)));
    const g = positionGeometry.div(r);
    const side = sign(g.x);
    // Bras : levé ou pendant (`swing`), main sur l'œil (`hide`) ou poing sur la hanche (`hips`).
    const arm = select(g.x.greaterThan(0), act.y, act.x);
    const along = g.x.abs().sub(0.85).div(0.67);
    const swing = arm.clamp(-1, 1.4);
    const hide = arm.sub(1.4).clamp(0, 1);
    const hips = arm.negate().sub(1).clamp(0, 1);
    const wrap = along.clamp(0, 1.25).sub(1).mul(smoothstep(0.75, 0.85, along).mul(0.9).add(1)).add(1).mul(1.15); // la main s'étale
    // Le bras tourne vers l'avant : son devant vient contre la tête (sinon la surface se retourne).
    const over = vec3(side.mul(cos(wrap)), 0, sin(wrap)).mul(g.z.negate().add(1.17)).add(vec3(0, g.y.mul(smoothstep(0.6, 0.9, along).mul(1.3).add(1)).add(along.mul(0.2)), 0));
    // Coude écarté : la section du bras reste d'équerre avec la courbe (dessus : `crown`, le long : `down`).
    const bend = cos(along.mul(2.6)).mul(1.09);
    const crown = normalize(vec3(side.mul(0.6), bend, 0));
    const down = normalize(vec3(side.mul(bend), -0.6, 0));
    const akimbo = vec3(side.mul(sin(along.mul(2.6)).mul(0.42).add(0.85)), along.mul(-0.6), g.z).add(crown.mul(g.y));
    const raised = vec3(g.x, g.y.add(along.mul(0.67).mul(swing)), g.z);
    const limb = mix(mix(raised, over, hide), akimbo, hips);
    // Les pieds courent à contretemps des bras.
    const foot = vec3(g.x, g.y, g.z.add(side.mul(act.x.sub(act.y)).clamp(-1.6, 1.6).mul(0.14)));
    // Hélice : elle tourne avec le chemin parcouru.
    const spin = center.x.add(center.y).add(center.z).mul(0.35 / r);
    const blade = vec3(g.x.mul(cos(spin)).add(g.z.mul(sin(spin))), g.y, g.z.mul(cos(spin)).sub(g.x.mul(sin(spin))));
    const worn = step(uv().y.sub(who).sub(0.1).abs(), 0.3); // la coiffure de ce personnage, pas celle des autres
    const top = select(fract(uv().y).greaterThan(0.1), blade, g).mul(worn);
    // Carrures : taille fine en haut (poire) ou en bas (costaud), toujours en dedans de la bille.
    const waist = pick(who, [0, 0.08, -0.16, 0.12, -0.08, 0.1, 0, -0.05]);
    const slim = float(1).sub(waist.max(0).mul(smoothstep(-0.2, 0.9, g.y))).sub(waist.negate().max(0).mul(smoothstep(-0.9, 0.3, g.y).oneMinus()));
    const trunk = vec3(g.x.mul(slim), g.y, g.z.mul(slim));
    const shape = select(hair, top, select(kind.greaterThan(2.5), limb, select(kind.greaterThan(1.5), foot, trunk)));
    const p = turn.mul(about(shape)).mul(mix(float(0.5), float(1), out)).mul(r);
    const drag = select(hair, smoothstep(0.9, 1.45, g.y).mul(look.w).mul(0.5 * r), float(0));
    positionLocal.assign(p.sub(look.xyz.mul(drag)));
    // Normales des bras pliés : sinon le liseré de lumière s'allume au mauvais endroit.
    const n0 = normalGeometry;
    const nx = n0.x.mul(side);
    const nOver = vec3(side.mul(sin(wrap)).negate(), 0, cos(wrap)).mul(nx).add(vec3(side.mul(cos(wrap)), 0, sin(wrap)).mul(n0.z.negate())).add(vec3(0, n0.y, 0));
    const nHips = down.mul(nx).add(crown.mul(n0.y)).add(vec3(0, 0, n0.z));
    const bent = normalize(mix(mix(n0, nOver, hide), nHips, hips));
    normalLocal.assign(turn.mul(about(select(kind.greaterThan(2.5), bent, n0))));
    setupPosition.call(this, builder);
    return positionLocal;
  };
  const n = recipe('creature', creatureFace);
  material.colorNode = n.color;
  material.roughnessNode = n.roughness;
  material.emissiveNode = n.emissive;
  return material;
}

/** Valeur propre au personnage `who` (rang dans TROUPE, models/creature.js). */
const pick = (who, values) => values.reduce((sum, v, k) => (v ? sum.add(step(who.sub(k).abs(), 0.5).mul(v)) : sum), float(0));

function creatureFrame(look, center) {
  const eye = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
  const toEye = normalize(eye.sub(center.xyz));
  const front = normalize(toEye.mul(vec3(1, 0.7, 1)).add(look.xyz.mul(vec3(0.5, 0.35, 0.5))));
  const right = normalize(cross(vec3(0, 1, 0), front));
  return { right, up: cross(front, right), front };
}

function creatureFace() {
  const look = attribute('creatureLean', 'vec4');
  const { right, up } = creatureFrame(look, attribute('creatureCenter', 'vec4'));
  const gaze = varying(vec2(dot(look.xyz, right), dot(look.xyz, up)));
  const m = varying(attribute('creatureMood', 'vec4'));
  const quirk = varying(attribute('creatureQuirk', 'vec4'));
  const eyes = varying(attribute('creatureEyes', 'vec4'));
  const grin = m.y;
  const wide = m.z;
  const kind = varying(uv().x);
  const own = varying(attribute('creatureColor', 'vec3'));
  const who = eyes.w;
  const cyclops = pick(who, [0, 0, 0, 0, 0, 0, 1, 0]);
  const q = normalize(normalGeometry);
  const x = q.x;
  const y = q.y;
  const side = select(x.greaterThan(0), float(1), float(-1));
  const lid = mix(select(x.greaterThan(0), eyes.x, m.x), m.x, cyclops);
  const px = max(fwidth(q.x), fwidth(q.y)).clamp(0.002, 0.2); // un pixel, en rayons
  // Intérieur d'une forme de distance signée d (en rayons), au pixel près.
  const inside = (d) => smoothstep(px.negate(), px, d).oneMinus();
  const oval = (cx, cy, rx, ry) => length(vec2(cx.div(rx), cy.div(ry))).sub(1).mul(min(rx, ry));

  // Deux gros yeux ronds, presque collés, l'un plus gros que l'autre ; le curieux n'en a qu'un.
  const big = side.mul(quirk.x).mul(cyclops.oneMinus()); // −1..1
  const rad = big.mul(0.055).add(pick(who, [0.3, 0.325, 0.26, 0.29, 0.28, 0.27, 0.43, 0.3])).add(wide.mul(0.045));
  const ex = x.sub(side.mul(pick(who, [0.335, 0.34, 0.32, 0.34, 0.33, 0.36, 0, 0.33])));
  const ey = y.sub(big.mul(0.03).add(0.2));
  const ball = oval(ex, ey, rad, rad.mul(1.06));
  const eye = inside(ball);
  const ring = inside(ball.sub(0.045)); // cerne : l'œil sort de la tête
  // Petite pupille : regard, loucherie propre à chacune, tournis après le choc.
  const reach = rad.mul(0.5);
  const gx = ex.sub(gaze.x.mul(0.13)).sub(side.mul(eyes.y).mul(cyclops.oneMinus()).mul(0.07)).sub(quirk.y.mul(reach));
  const gy = ey.sub(gaze.y.mul(0.12)).sub(big.mul(0.02)).sub(quirk.z.mul(select(who.lessThan(0.5), side, float(1))).mul(reach));
  const dot0 = wide.mul(-0.03).add(pick(who, [0.14, 0.085, 0.13, 0.13, 0.14, 0.16, 0.19, 0.13]));
  const pupil = inside(oval(gx, gy, dot0, dot0.mul(1.08)));
  const glint = inside(oval(gx.add(0.04), gy.sub(0.05), float(0.04), float(0.04)));
  // Paupière lourde, au bord marqué ; tout à fait fermée, l'œil se plisse en « > < ».
  // Elle tombe vers l'extérieur et s'arrondit : l'air ahuri, jamais méchant.
  const eo = ex.mul(side);
  const edge = ey.sub(rad.mul(lid.mul(-2.15).add(1.1))).add(eo.mul(cyclops.oneMinus()).mul(0.34)).add(ex.mul(ex).mul(0.9)).sub(0.03);
  const covered = smoothstep(px.negate(), px, edge);
  const shut = step(0.92, lid);
  const crease = inside(edge.abs().sub(0.013)).mul(eye).mul(shut.oneMinus()).mul(smoothstep(0.03, 0.12, lid));
  const w = eo.add(rad.mul(0.6));
  const squeeze = inside(max(ey.abs().sub(w.mul(0.55)).abs().mul(0.88).sub(0.036), max(w.negate().sub(0.03), w.sub(rad.mul(1.25)))));
  // Endormie : deux arcs paisibles au lieu des plis.
  const nap = inside(max(ey.add(rad.mul(0.42)).sub(ex.mul(ex).mul(1.6)).abs().sub(0.026), ex.abs().sub(rad.mul(0.8))));
  const closed = mix(squeeze, nap, step(0.5, eyes.z)).mul(shut);

  // Bouche : sourire béat, ou grand cri ; deux dents écartées et la langue.
  const cry = smoothstep(0.1, 0.6, wide);
  const mw = mix(grin.mul(0.12).add(0.2), float(0.21), cry);
  const mh = max(grin.mul(0.27), wide.mul(0.36)).add(0.02);
  const mx = x.sub(quirk.x.mul(0.05));
  const top = float(-0.2).add(mx.mul(mx).mul(mix(float(1.3), float(-1.2), cry))).add(mx.mul(quirk.x).mul(0.18));
  const my = y.sub(top);
  const mouth = inside(max(oval(mx, my, mw, mh), my.sub(0.012)));
  const lip = inside(max(my.abs().sub(0.024), mx.abs().sub(mw.add(0.04))));
  // Dents : deux écartées, une seule, une rangée entière, ou deux petits crocs du bas.
  const peg = (at, w, h) => max(mx.sub(at).abs().sub(w), max(my.sub(0.004), my.negate().sub(h)));
  const pair = max(mx.abs().sub(0.065).abs().sub(0.045), max(my.sub(0.004), my.negate().sub(0.105)));
  const row = max(oval(mx, my, mw, mh), max(my.sub(0.004), my.add(0.1).negate()));
  const fangs = max(mx.abs().sub(0.11).abs().add(my.mul(0.45)).sub(0.045), my.negate().sub(0.02));
  const teeth = [pair, float(1), peg(0.05, 0.06, 0.12), peg(-0.07, 0.055, 0.09), row, peg(0, 0.075, 0.07), fangs, pair];
  const tooth = inside(teeth.reduce((d, one, k) => mix(d, one, step(who.sub(k).abs(), 0.5)), float(1)));
  // Langue tirée, fendue d'un pli, qui pend hors de la bouche.
  const ly = my.add(0.13);
  const lick = inside(oval(mx.sub(0.05), ly, float(0.105), float(0.15).mul(quirk.w).add(0.001))).mul(step(0.05, quirk.w)).mul(step(my, 0.0));
  const tongue = inside(oval(mx, my.add(mh.mul(0.95)), mw.mul(0.62), mh.mul(0.5)));

  // Sourcils : inquiets, ravis ou un seul levé.
  const slant = pick(who, [0, 0.5, -0.12, 0, 0, 0, 0, 0]);
  const lift = pick(who, [0, 0.1, 0.09, 0, 0.09, 0, 0, 0]).add(pick(who, [0, 0, 0, 0, 0.07, 0, 0, 0]).mul(side)).add(wide.mul(0.05));
  const browY = ey.sub(rad).sub(lift).add(eo.mul(slant)).add(ex.mul(ex).mul(1.2));
  const brow = inside(max(browY.abs().sub(0.032), ex.abs().sub(rad.mul(0.62)))).mul(pick(who, [0, 1, 1, 0, 1, 0, 0, 0]));
  const blush = smoothstep(0.17, 0.03, length(vec2(x.abs().sub(0.6), y.add(0.17).mul(1.3)))).mul(pick(who, [0, 0.3, 0, 0, 0, 0.75, 0, 0]));
  const mole = inside(length(vec2(x.sub(0.34), y.add(0.2))).sub(0.03)).mul(pick(who, [0, 0, 0, 0, 1, 0, 0, 0]));

  const front = smoothstep(0, 0.12, q.z).mul(step(kind, 0.5));
  const ink = vec3(0.012, 0.01, 0.018);
  const coat = own.mul(own.mul(0.35).add(0.42)); // l'émail diffuse plus que le chrome : teinte plus profonde
  const cream = own.mul(0.22).add(vec3(0.6, 0.5, 0.36));
  let c = mix(coat, cream, inside(oval(x, y.add(1), float(0.62), float(0.42))).mul(front).mul(0.8));
  // Robes : bande de course, rayures ou pois, hors du visage.
  const back = max(smoothstep(0.72, 0.78, y), smoothstep(0.3, 0.2, q.z)).mul(step(kind, 0.5));
  const lane = inside(x.abs().sub(0.15)).mul(pick(who, [0, 0, 1, 0, 0, 0, 0, 0]));
  const hoops = smoothstep(-0.12, 0.12, sin(y.mul(15))).mul(pick(who, [0, 0, 0, 0.55, 0, 0, 0, 0]));
  const dots = smoothstep(0.3, 0.42, sin(q.x.mul(8)).mul(sin(q.y.mul(8).add(1))).mul(sin(q.z.mul(8).add(0.6))).abs()).mul(pick(who, [0, 0, 0, 0, 0, 0, 0.8, 0.8]));
  c = mix(c, cream, max(lane, max(hoops, dots)).mul(back).mul(0.85));
  c = mix(c, vec3(0.85, 0.2, 0.24), blush.mul(front));
  // Coiffure et pieds foncés, pompons et nœuds clairs.
  c = select(kind.greaterThan(0.5).and(kind.lessThan(2.5)), select(kind.greaterThan(1.2).and(kind.lessThan(1.5)), cream, coat.mul(0.3)), c);
  c = mix(c, ink, max(brow, mole).mul(front));
  c = mix(c, coat.mul(0.5), ring.mul(front));
  const white = mix(vec3(0.92, 0.9, 0.86), mix(ink, vec3(1), glint), max(pupil, glint));
  c = mix(c, mix(white, coat.mul(0.82), max(covered, shut)), eye.mul(front));
  c = mix(c, ink, max(crease, closed).mul(front));
  c = mix(c, ink, lip.mul(front));
  const inner = mix(vec3(0.13, 0.012, 0.02), vec3(0.75, 0.2, 0.24), tongue);
  c = mix(c, inner, mouth.mul(front));
  // Les dents dépassent même la bouche fermée.
  c = mix(c, vec3(0.93, 0.9, 0.8), tooth.mul(front));
  c = mix(c, vec3(0.8, 0.22, 0.27).mul(smoothstep(0.004, 0.02, mx.sub(0.05).abs()).mul(0.4).add(0.6)), lick.mul(front));
  const wet = eye.mul(max(covered, shut).oneMinus()).mul(front);
  return { color: c, roughness: mix(float(0.3), float(0.08), wet), emissive: diffuseColor.rgb.mul(0.05) };
}

/** Lueur par instance (materials.js, `instanceGlow`) : attribut `instanceGlow` ajouté à l'émissif. */
export function instanceGlow(material) {
  // (Une matière qui luit déjà par elle-même, un tube au néon, garde sa lueur : voir skins.js.)
  const own = material.emissiveNode;
  material.emissiveNode = recipe(`instanceGlow|${own?.id ?? ''}`, () => (own ?? materialEmissive).add(attribute('instanceGlow', 'vec3')));
  return material;
}

/**
 * Lueurs des maillages fusionnés (materials.js, `slotGlow`) : une seule texture pour
 * tous, chaque maillage y reçoit une plage de cases. Avec une texture chacun, chaque
 * maillage aurait son propre shader. Les plages sont rendues quand leurs matériaux sont
 * libérés ; la scène suivante repart du début.
 */
const GLOW_W = 256;
const GLOW_H = 32;
const glowAtlas = { data: new Float32Array(GLOW_W * GLOW_H * 4), texture: null, slots: new Slots(GLOW_W * GLOW_H) };

/** Réserve `count` cases : { base, data, texture, release } ; null si la texture est pleine. */
export function glowSlots(count) {
  if (!glowAtlas.texture) {
    glowAtlas.texture = new DataTexture(glowAtlas.data, GLOW_W, GLOW_H, RGBAFormat, FloatType);
    glowAtlas.texture.needsUpdate = true;
  }
  const base = glowAtlas.slots.take(count);
  if (base === null) return null;
  glowAtlas.data.fill(0, base * 4, (base + count) * 4);
  const release = glowAtlas.slots.releaser(base);
  return { base, data: glowAtlas.data, texture: glowAtlas.texture, release };
}

/**
 * Tube lumineux et sa gorge, d'un seul tenant : l'attribut `spill` dit ce que chaque sommet donne de la lueur (1 : le tube ;
 * moins : le métal de la gorge, qui la renvoie et la perd vers son bord).
 */
export function tubeLight(material) {
  const r = recipe('tubeLight', () => {
    const spill = attribute('spill', 'float');
    const glassy = smoothstep(0.42, 0.5, spill);
    const look = positionViewDirection.dot(normalView).clamp(0, 1);
    return { glow: materialEmissive.mul(spill).mul(mix(float(1), look.mul(0.8).add(0.35), glassy)), color: mix(vec3(0.2, 0.13, 0.06), vec3(0.42, 0.42, 0.4), glassy), rough: mix(float(0.45), float(0.12), glassy), metal: glassy.oneMinus().mul(0.8) };
  });
  Object.assign(material, { emissiveNode: r.glow, colorNode: r.color, roughnessNode: r.rough, metalnessNode: r.metal });
  Object.assign(material.userData, { glows: true, spill: true });
  return material;
}

/** Lueur par pièce d'un maillage fusionné : case `glowSlot` de la texture. */
export function slotGlow(material, glow) {
  const own = material.emissiveNode ?? materialEmissive;
  if (glow === glowAtlas.texture) {
    const spill = material.userData.spill;
    material.emissiveNode = recipe(`slotGlow|${own.id}|${spill ? 1 : 0}`, () => {
      const slot = attribute('glowSlot', 'float');
      const x = mod(slot, GLOW_W).add(0.5).toInt();
      const y = floor(slot.div(GLOW_W).add(0.5 / GLOW_W)).toInt();
      const lit = textureLoad(glow, ivec2(x, y)).rgb;
      return own.add(spill ? lit.mul(attribute('spill', 'float')) : lit);
    });
    return material;
  }
  const slot = attribute('glowSlot', 'float').add(0.5).toInt();
  material.emissiveNode = own.add(textureLoad(glow, ivec2(slot, 0)).rgb);
  return material;
}

/**
 * Poses des pièces mobiles fusionnées (freeze.js, `batchMoving`) : une seule texture pour
 * tous les maillages, comme les lueurs. Chaque pièce y occupe six texels : les trois lignes
 * de sa matrice (repère de l'élévateur) à l'image courante, puis à l'image précédente (pour
 * la vitesse à l'écran : flou de mouvement, TAAU).
 */
const POSE_W = 1024;
const POSE_H = 32;
const POSE_TEXELS = 6;
const poseAtlas = { data: new Float32Array(POSE_W * POSE_H * 4), texture: null, slots: new Slots(Math.floor((POSE_W * POSE_H) / POSE_TEXELS)) };

/** Réserve `count` pièces : { base, data, texture, release } ; null si la texture est pleine. */
export function poseSlots(count) {
  if (!poseAtlas.texture) {
    poseAtlas.texture = new DataTexture(poseAtlas.data, POSE_W, POSE_H, RGBAFormat, FloatType);
    poseAtlas.texture.needsUpdate = true;
  }
  const base = poseAtlas.slots.take(count);
  if (base === null) return null;
  poseAtlas.data.fill(0, base * POSE_TEXELS * 4, (base + count) * POSE_TEXELS * 4);
  const release = poseAtlas.slots.releaser(base);
  return { base, data: poseAtlas.data, texture: poseAtlas.texture, texels: POSE_TEXELS, release };
}

/**
 * Pièce mobile d'un maillage fusionné : sommet et normale passés par la matrice de sa
 * case (attribut `poseSlot`), vitesse à l'écran tirée de la matrice de l'image précédente.
 * Les sommets restent dans le repère de leur pièce : grain et relief collent à la pièce.
 * Une corde (`strand`, voir strung) garde de loin un pixel et demi de large : plus fine que le grain de l'image, qui n'a
 * qu'un échantillon par point, elle s'y découpait en tirets. (Son cylindre est debout dans son repère.)
 */
const STRAND_PIXELS = 1.5;
export function slotPose(material) {
  const strand = Boolean(material.strand);
  const r = recipe(`slotPose|${strand}`, () => {
    const slot = floor(attribute('poseSlot', 'float').add(0.5));
    const row = (k) => {
      const i = slot.mul(POSE_TEXELS).add(k);
      return textureLoad(poseAtlas.texture, ivec2(mod(i, POSE_W).toInt(), floor(i.div(POSE_W)).toInt()));
    };
    const apply = (k, p) => vec3(row(k).dot(p), row(k + 1).dot(p), row(k + 2).dot(p));
    const radius = length(positionGeometry.xz);
    const away = strand ? modelViewMatrix.mul(vec4(apply(0, vec4(positionGeometry, 1)), 1)).z.negate().max(0.1) : null;
    const pixel = strand ? away.mul(2).div(cameraProjectionMatrix.element(1).element(1).mul(screenSize.y)) : null;
    const wider = strand ? vec3(positionGeometry.x, 0, positionGeometry.z).div(radius.max(1e-5)).mul(pixel.mul(STRAND_PIXELS / 2).sub(radius).clamp(0, 0.012)) : vec3(0);
    const position = Fn(() => {
      const a = row(0);
      const b = row(1);
      const c = row(2);
      // Normale : comatrice de la partie 3×3 (inverse transposée au déterminant près),
      // juste aussi pour une pièce étirée (colonne de lumière, corde).
      const c0 = vec3(a.x, b.x, c.x);
      const c1 = vec3(a.y, b.y, c.y);
      const c2 = vec3(a.z, b.z, c.z);
      const n = normalLocal;
      const turned = c1.cross(c2).mul(n.x).add(c2.cross(c0).mul(n.y)).add(c0.cross(c1).mul(n.z));
      normalLocal.assign(unit(turned.mul(sign(c0.dot(c1.cross(c2)))), 1e-12));
      const p = vec4(positionLocal.add(wider), 1);
      return vec3(a.dot(p), b.dot(p), c.dot(p));
    })();
    const before = modelWorldMatrix.mul(vec4(apply(3, vec4(positionGeometry.add(wider), 1)), 1)).xyz;
    const moved = screenVelocity(positionWorld, before);
    return { position, moved, velocity: mrt({ velocity: moved }) };
  });
  material.positionNode = r.position;
  const { rim } = material.userData;
  if (rim) {
    delete material.mrtNode; // (la copie d'un verre garderait la vitesse d'une paroi immobile)
    return rimmed(material, rim.edge, rim.fine, r.moved);
  }
  return overrideVelocity(material, r.velocity);
}

/** Peau qui vibre (drumsView.js, `membrane`). u : { uAmp, uSince, uRadius, uAngle }. */
export function membrane(material, u) {
  const modes = (p, s) => {
    const r = length(p).div(u.uRadius).clamp(0, 1);
    const th = atan(p.y, p.x).sub(u.uAngle);
    const edge = r.mul(r).oneMinus();
    return edge.mul(
      cos(s.mul(95))
        .add(r.mul(1.3).mul(cos(th)).mul(sin(s.mul(151))))
        .add(r.mul(r).mul(0.9).mul(cos(th.mul(2))).mul(sin(s.mul(204)))),
    );
  };
  // Comme l'ossature (skinning) de three : position et normale sont déformées dans le
  // repère de la pièce, avant tout le reste.
  const setupPosition = material.setupPosition;
  material.setupPosition = function (builder) {
    setupPosition.call(this, builder);
    const xy = positionGeometry.xy;
    const s = u.uSince;
    const env = u.uAmp.mul(exp(s.mul(-7)));
    const eps = u.uRadius.mul(0.02);
    const slopeX = modes(xy.add(vec2(eps, 0)), s).sub(modes(xy.sub(vec2(eps, 0)), s)).div(eps.mul(2));
    const slopeY = modes(xy.add(vec2(0, eps)), s).sub(modes(xy.sub(vec2(0, eps)), s)).div(eps.mul(2));
    normalLocal.assign(normalLocal.add(vec3(slopeX, slopeY, 0).mul(env).mul(9)).normalize());
    positionLocal.z.subAssign(env.mul(modes(xy, s)));
    return positionLocal;
  };
  return material;
}

/** Rayon laser qui se courbe et ondule (laserView.js). u : { uBend, uWave, uTime }. */
export function bendable(material, u) {
  // Uniformes lus sur le matériau (laserView.js les range dans userData.uniforms).
  if (material.userData.uniforms === u) {
    const shared = perMaterial('userData.uniforms', u);
    if (shared) {
      material.positionNode = recipe(`bendable|${shared.key}`, () => bendNode(shared.make()));
      return material;
    }
  }
  material.positionNode = bendNode(u);
  return material;
}

/** Gaine d'un rayon : dense de face, elle s'évanouit vers ses bords. D'une seule couleur, c'était un ruban de plastique. */
export function sheathed(material) {
  material.opacityNode = recipe('gaine', () => pow(normalView.dot(positionViewDirection).abs().clamp(0, 1), 2.6));
  return material;
}

/** Lueur qui monte d'un foyer (axe y) : la même gaine, qui se perd avec la hauteur. Sans cela, une colonne plate aux bords francs. */
export function rising(material) {
  material.opacityNode = recipe('lueur montante', () => pow(normalView.dot(positionViewDirection).abs().clamp(0, 1), 2.6).mul(exp(positionGeometry.y.mul(-0.45))));
  return material;
}

function bendNode(u) {
  const y = positionGeometry.y;
  const arch = y.mul(4).mul(y.oneMinus());
  const shift = arch.mul(u.uBend.add(u.uWave.mul(sin(y.mul(38).sub(u.uTime.mul(24))))));
  return positionLocal.add(vec3(shift, 0, 0));
}

/**
 * Rampe au pied de la conque (environment.js, StageShell). u : { uWashA, uWashB, uWash, uSlat }.
 * Derrière l'orchestre (`back`), fond calme : lattes et joints de la même teinte sombre, et une
 * seule lueur large à mi-hauteur, sur laquelle les silhouettes se découpent.
 * @param bare paroi nue entre les lattes (elle prend leur teinte, uSlat)
 */
export function wash(material, u, bare = false) {
  const p = positionWorld;
  const a = atan(p.x, p.z.negate());
  const tint = mix(u.uWashA, u.uWashB, sin(a.add(0.6)).mul(0.5).add(0.5));
  // Projecteurs encastrés au pied du mur, un tous les 4 m : chacun ouvre un éventail de lumière
  // qui s'élargit et se fond en montant. Le mur prend du rythme et du relief au lieu d'un à-plat.
  const bay = length(p.xz).mul(a).div(4);
  const d = fract(bay).sub(0.5).mul(4); // écart à l'axe du projecteur (m)
  const h = max(p.y, 0);
  const spread = h.mul(0.2).add(0.35);
  const fan = exp(d.div(spread).pow2().negate()).mul(float(1.15).div(h.mul(0.16).add(0.55)));
  const fans = exp(h.div(-7)).mul(0.4).add(fan.mul(exp(h.div(-9))).mul(2.6));
  const back = smoothstep(0.75, 1.45, a.abs()).oneMinus();
  const glow = exp(h.sub(4.5).div(5.5).pow2().negate()).mul(exp(a.div(0.75).pow2().negate())).mul(3.2).add(0.12);
  const level = mix(fans, glow, back);
  const calm = 0.5; // part de la teinte des lattes gardée derrière l'orchestre
  material.colorNode = bare ? mix(materialColor, u.uSlat.mul(calm), back) : materialColor.mul(mix(float(1), calm, back));
  material.emissiveNode = materialEmissive.add(diffuseColor.rgb.mul(tint).mul(u.uWash).mul(level));
  return material;
}

/** Cibles de rendu du moteur (les classes WebGL de three ne conviennent pas toutes à WebGPURenderer). */
export const target = (w, h, options) => new RenderTarget(w, h, options);
export const cubeTarget = (size, options) => new CubeRenderTarget(size, options);

/**
 * Passe plein écran (`material.uniforms.nom.value`, `render(renderer)`).
 */
function fullScreen(uniforms, fragment) {
  const material = new NodeMaterial();
  material.fragmentNode = fragment;
  material.depthTest = false;
  material.depthWrite = false;
  material.uniforms = uniforms;
  return new QuadMesh(material);
}

/**
 * Copie qui remplace les valeurs non finies et écrête les pics (sonde de reflets,
 * environment.js), fondue dans ce que la cible contient déjà avec l'opacité uBlend.
 */
export function sanitizeQuad(ceiling) {
  const u = { tSource: texture(), uClamp: uniform(ceiling), uBlend: uniform(1) };
  const quad = fullScreen(u, vec4(min(finite(u.tSource.sample(uv()).rgb), u.uClamp), u.uBlend));
  quad.material.transparent = true;
  return quad;
}

const nonFinite = (x) => floatBitsToUint(x).bitAnd(uint(0x7f800000)).equal(uint(0x7f800000));
/**
 * Protection contre les valeurs non finies (NaN, ±Inf). Un seul pixel NaN suffit à noircir
 * toute l'image : le préfiltrage de la sonde de reflets et le halo l'étalent, puis chaque
 * matériau qui lit l'environnement le recopie. Le test se fait sur les bits de l'exposant
 * (tous à 1 ⇔ NaN ou infini) plutôt qu'avec isnan()/isinf(), que certains compilateurs
 * (Metal en « fast math ») suppriment en supposant qu'aucun NaN n'existe.
 */
const finite = (c) => select(nonFinite(c.r).or(nonFinite(c.g)).or(nonFinite(c.b)), vec3(0), c);

/**
 * Lames de parquet : pour un point du plan (mètres), le numéro de la lame, sa teinte tirée au
 * hasard, la distance à ses joints et la pente de ses chanfreins. `width`, `length` : lame (m).
 */
function boards(p, width, length) {
  const hash = (x) => fract(sin(x).mul(43758.5453));
  const lane = p.y.div(width);
  const laneId = floor(lane);
  const run = p.x.div(length).add(hash(laneId.mul(91.7)).mul(7));
  const id = laneId.mul(13.1).add(floor(run).mul(57.3));
  const across = fract(lane).sub(0.5).mul(width); // −w/2 à w/2
  const along = fract(run).sub(0.5).mul(length);
  const toLane = across.abs().negate().add(width / 2);
  const toEnd = along.abs().negate().add(length / 2);
  const pixel = max(fwidth(p.x), fwidth(p.y));
  // Joint de 1,6 mm élargi à un pixel, puis effacé quand la lame elle-même devient trop fine pour l'image.
  const line = (d) => smoothstep(float(0.0008).add(pixel.mul(0.2)), float(0.0008).add(pixel.mul(1.2)), d).oneMinus();
  const near = smoothstep(width * 0.12, width * 0.45, pixel).oneMinus();
  const seam = max(line(toLane), line(toEnd)).mul(near);
  // Chanfrein de 4 mm : c'est lui qui prend la lumière et dessine chaque lame.
  const bevel = (d) => smoothstep(0, 0.005, d).oneMinus().mul(smoothstep(0.0015, 0.004, pixel).oneMinus());
  const slope = vec2(bevel(toEnd).mul(sign(along)), bevel(toLane).mul(sign(across))).mul(0.35);
  return { tone: hash(id), tilt: vec2(hash(id.add(3.7)), hash(id.add(9.1))).sub(0.5), across, along, seam, slope, shift: vec2(hash(id.add(1.3)), hash(id.add(5.9))) };
}

/**
 * La même chose pour une vraie planche, qui porte son numéro et son milieu (attribut `board`) : ses joints et ses chanfreins
 * sont dans la géométrie. (Le parquet dessiné par-dessus ne tombait pas en face : on voyait deux lattages mélangés.)
 */
function plankOf(p) {
  const board = varying(attribute('board', 'vec2'), 'vBoard');
  const id = floor(board.x.add(0.5)); // (l'interpolation ne rend pas toujours un entier)
  const hash = (x) => fract(sin(x.mul(12.9898).add(4.1)).mul(43758.5453));
  return { tone: hash(id).mul(0.6).add(0.2), tilt: vec2(hash(id.add(0.37)), hash(id.add(0.91))).sub(0.5), across: p.y.sub(board.y), seam: float(0), slope: vec2(0), saw: hash(id.add(0.77)), shift: vec2(hash(id.add(0.13)), hash(id.add(0.59))) };
}

/** Fil du bois lu lame par lame (chacune à sa place dans la texture), dérivées explicites. */
const boardGrain = (map, p, b, scale) => {
  const at = vec2(p.x.mul(0.42), b.across.mul(1.7)).mul(scale);
  const dx = vec2(dFdx(p.x).mul(0.55), dFdx(p.y).mul(1.7)).mul(scale);
  const dy = vec2(dFdy(p.x).mul(0.55), dFdy(p.y).mul(1.7)).mul(scale);
  return texture(map, at.add(b.shift)).grad(dx, dy).r;
};

/**
 * Fil d'une vraie planche. Le débit change d'une planche à l'autre : cernes droits et serrés (sur quartier) ou flammes
 * larges (sur dosse), et des fibres fines par-dessus. (Lues toutes à la même échelle, elles semblaient imprimées.)
 */
const sawnGrain = (map, p, b) => {
  const quarter = smoothstep(0.35, 0.65, b.saw);
  const read = (sx, sy, move) => {
    const k = vec2(sx, sy);
    return texture(map, vec2(p.x, b.across).mul(k).add(move)).grad(dFdx(p).mul(k), dFdy(p).mul(k));
  };
  const rings = read(mix(float(0.42), float(0.11), quarter), mix(float(1.25), float(1.75), quarter), b.shift);
  const fibre = read(0.9, 5.3, b.shift.yx);
  return rings.r.mul(0.5).add(fibre.g.mul(0.3)).add(rings.a.mul(0.2)).add(0.02);
};

/**
 * Dessus d'estrade et de socle (materials.js, `deck`) : parquet de lames étroites sous un vernis,
 * chaque lame d'une nuance, d'un fil et d'une inclinaison à elle (les reflets se brisent d'une
 * lame à l'autre, comme sur un vrai parquet). Repère de la pièce : les lames courent selon x.
 */
export function deckBoards(material, map, marks, planks = false) {
  const r = recipe(`deck|${map.uuid}|${planks}`, () => {
    const g = varying(positionGeometry, 'vDeckP');
    const p = g.xz;
    const b = planks ? plankOf(p) : boards(p, 0.09, 1.35);
    const up = smoothstep(0.7, 0.95, varying(normalGeometry, 'vDeckN').y); // dessus seulement, pas le chant
    const grain = planks ? sawnGrain(map, p, b) : boardGrain(map, p, b, 1);
    // Vécu : le vernis a fondu là où l'on passe, par plages qui ignorent les lames ; le bois nu y grise, des rayures fines
    // le traversent, un peu de poussière dort dans les joints. Et chaque lame vient d'un autre arbre.
    // (De vraies planches ont vieilli chacune pour soi : une tache qui enjambe un joint se lisait comme un calque.)
    const own = planks ? b.shift.sub(0.5).mul(0.45) : vec2(0);
    const broad = texture(marks, p.mul(0.23).add(0.17).add(own)).grad(dFdx(p).mul(0.23), dFdy(p).mul(0.23)).a;
    const speck = texture(marks, p.mul(1.7)).r;
    const worn = smoothstep(0.42, 0.7, broad.add(speck.sub(0.5).mul(0.35)).add(b.tone.sub(0.5).mul(0.14))).mul(up).toVar();
    const scratch = smoothstep(0.7, 0.9, texture(marks, vec2(p.x.mul(0.9).add(p.y.mul(0.5)), p.y.mul(7).sub(p.x.mul(2.6)))).g).mul(worn.mul(0.7).add(0.3)).mul(up);
    const tree = mix(mix(planks ? vec3(1.08, 0.97, 0.86) : vec3(1.12, 0.94, 0.8), vec3(0.94, 1.02, 1.04), b.shift.x), vec3(1), 0.25);
    const shade = b.tone.mul(b.tone).mul(0.85).add(0.62).mul(smoothstep(0.25, 0.9, grain).mul(0.8).add(0.35)).mul(b.seam.mul(0.8).oneMinus());
    // Bords d'une vraie planche : la crasse s'y tient, l'arête elle-même est usée au bois clair, par longueurs.
    const rim = planks ? smoothstep(0.045, 0.078, b.across.abs().add(speck.sub(0.5).mul(0.03))).mul(up) : float(0);
    const right = varying(axisView(vec3(1, 0, 0)), 'vDeckX');
    const front = varying(axisView(vec3(0, 0, 1)), 'vDeckZ');
    // Une vraie planche tuile en séchant : son dessus se creuse ou se bombe, chacune à sa façon, et le reflet s'y casse.
    const cup = planks ? vec2(0, b.across.mul(b.shift.x.sub(0.35)).mul(0.7)) : vec2(0);
    const lean = b.slope.add(b.tilt.mul(planks ? 0.03 : 0.012)).add(cup).mul(up);
    const bent = unit(normalView.add(unit(right).mul(lean.x)).add(unit(front).mul(lean.y)));
    // Semelles et pieds traînés : des traits de gomme sombres et courbes. Et la poussière que le balai laisse, par nappes.
    let scuff = float(0);
    if (planks)
      for (const [size, k] of [[0.62, 2.3], [0.41, 7.9]]) {
        const cell = floor(p.div(size).add(k));
        const luck = (n) => fract(sin(cell.dot(vec2(127.1, 311.7)).add(n + k)).mul(43758.5453));
        const at = fract(p.div(size).add(k)).sub(0.5).mul(size);
        const turn = luck(1).mul(6.2832);
        const run = at.x.mul(cos(turn)).add(at.y.mul(sin(turn)));
        const off = at.y.mul(cos(turn)).sub(at.x.mul(sin(turn))).sub(run.mul(run).mul(luck(2).sub(0.5).mul(5)));
        const long = smoothstep(size * 0.36, size * 0.12, run.abs());
        scuff = max(scuff, smoothstep(0.007, 0.0015, off.abs()).mul(long).mul(step(0.5, luck(3))).mul(speck.mul(0.9).add(0.15)));
      }
    // (La semelle ne marque que les planches qui dépassent un peu : le trait s'interrompt aux joints.)
    scuff = scuff.mul(planks ? smoothstep(0.3, 0.6, b.shift.y) : 1).mul(up).toVar();
    const powder = planks ? smoothstep(0.5, 0.85, texture(marks, p.mul(0.31).add(0.63)).a.mul(0.75).add(speck.mul(0.3))).mul(0.34).mul(up).toVar() : float(0);
    // (Le vernis qui reste n'est qu'un peu plus chaud que le bois nu : bien plus rouge, il faisait des taches de lumière sans source.)
    const base = planks ? mix(materialColor, vec3(luminance(materialColor)).mul(vec3(1.42, 0.98, 0.66)), 0.55) : materialColor;
    const wood = mix(base.mul(mix(vec3(0.8), tree.mul(shade), up)), vec3(luminance(materialColor)).mul(vec3(1.5, 1.38, 1.22)).mul(shade), worn.mul(0.42)).mul(scratch.mul(0.35).add(1)).mul(rim.mul(broad.mul(-0.75).add(0.12)).add(1)).mul(scuff.mul(-0.55).add(1));
    return {
      color: mix(wood, vec3(0.12, 0.105, 0.088), powder.mul(0.55)),
      rough: materialRoughness.add(grain.sub(0.62).mul(-0.3)).add(b.seam.mul(0.3)).add(rim.mul(0.14)).add(worn.mul(0.16)).add(b.shift.y.sub(0.5).mul(planks ? 0.3 : 0.14)).add(scuff.mul(0.12)).add(powder.mul(0.3)).clamp(0.05, 1),
      gloss: float(0.22).mul(powder.oneMinus()).mul(worn.mul(0.85).oneMinus()).mul(b.shift.y.mul(0.5).add(0.75)),
      normal: bent,
    };
  });
  material.colorNode = r.color;
  material.roughnessNode = r.rough;
  material.normalNode = r.normal;
  material.clearcoatNormalNode = r.normal;
  material.clearcoatNode = r.gloss;
  return material;
}

/**
 * Plancher de scène (environment.js, StageFloor) : lames, joints et usure. Ses reflets
 * viennent des reflets en espace écran (postfxNodes.js).
 * u : { uStageRadius }.
 */
export function stageFloor(material, u, wood) {
  const p = positionWorld;
  const onStage = smoothstep(u.uStageRadius.sub(0.05), u.uStageRadius.add(0.05), length(p.xz)).oneMinus();
  const hash = (x) => fract(sin(x).mul(43758.5453));
  // Les lames filent vers le public (z) : elles mènent l'œil au fond de la scène.
  const q = vec2(p.z, p.x);
  const b = boards(q, 0.16, 2.6);
  const grain = boardGrain(wood, q, b, 0.6);
  const wear = materialRoughness.mul(2).clamp(0, 1);
  // Éraflures de semelles et de roulettes : un trait court, au hasard, dans une case de 70 cm
  // sur deux. Le vernis y est râpé : plus clair et mat (sur un plancher sombre, l'usure se lit en clair).
  const cell = floor(p.xz.div(0.7));
  const h1 = hash(cell.x.mul(12.9898).add(cell.y.mul(78.233)));
  const h2 = hash(cell.x.mul(39.346).add(cell.y.mul(11.135)));
  const h3 = hash(cell.x.mul(73.156).add(cell.y.mul(52.235)));
  const angle = h2.mul(6.2832);
  const dir = vec2(cos(angle), sin(angle));
  const local = p.xz.sub(cell.add(vec2(h1.mul(0.6).add(0.2), h3.mul(0.6).add(0.2))).mul(0.7));
  const along = local.dot(dir).clamp(h1.mul(-0.16).sub(0.04), h1.mul(0.16).add(0.04));
  const off = local.sub(dir.mul(along)).length();
  const scuff = smoothstep(0.012, 0.003, off).mul(step(0.5, h3)).mul(onStage);
  // Vernis de scène entretenu : assez poli pour porter le reflet des machines (reflets en espace
  // écran), usé par plaques. Les lampes, elles, voient une surface satinée (installLampModel).
  const varnish = mix(0.2, 0.42, wear).add(b.tone.sub(0.5).mul(0.06)).add(scuff.mul(0.3)).add(b.seam.mul(0.35));
  const dull = mix(1, 0.86, smoothstep(0.5, 0.95, wear));
  const plank = b.tone.mul(0.55).add(0.7).mul(smoothstep(0.25, 0.9, grain).mul(0.75).add(0.4)).mul(b.seam.mul(0.7).oneMinus());
  material.colorNode = materialColor.mul(mix(0.3, plank.mul(dull).mul(scuff.mul(0.5).add(1)), onStage));
  material.roughnessNode = mix(0.88, varnish, onStage);
  const lean = b.slope.mul(0.7).add(b.tilt.mul(0.006)).mul(onStage);
  material.normalNode = cameraViewMatrix.mul(vec4(unit(vec3(lean.y, 1, lean.x)), 0)).xyz.normalize();
  return material;
}

/**
 * Ce que la lumière principale traverse avant la scène : l'eau et ses caustiques, le feuillage et ses
 * trouées (stage/places/). Le motif (`cookie.texture`) est lu deux fois, à deux échelles qui glissent
 * l'une sur l'autre : il bouge sans jamais défiler ni se répéter. `cookie.uShare` à 0 : rien.
 */
export const cookie = {
  map: texture(new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)),
  uShare: everywhere(0),
  uSize: everywhere(4),
  uTime: everywhere(0),
  uColor: everywhere(new Color(0, 0, 0)), // couleur × intensité de la lumière
  uRight: everywhere(new Vector3(1, 0, 0)), // plan perpendiculaire à la lumière, repère du monde
  uUp: everywhere(new Vector3(0, 1, 0)),
  uBays: everywhere(new Vector4(-20, 0, 6, 0)), // la verrière d'où vient le soleil : abscisse, premier trumeau (z), travée (m), part d'ombre
  // Le grand événement d'un lieu (stage/life/omen.js). Ce qui passe entre le soleil et la scène : centre et direction, vus du soleil ;
  // puis demi-longueur, demi-largeur, force, hauteur le long du rayon. Un train derrière la verrière : avance (m), force, ligne (m), sens.
  uPassA: everywhere(new Vector4(0, 0, 1, 0)),
  uPassB: everywhere(new Vector4(1, 1, 0, 0)),
  uTrain: everywhere(new Vector4(0, 0, 0, 1)),
  // Le même, vu à travers la verrière du fond (`viaduct`) : hauteur des rails (m), abscisse du tampon de tête (m), présence, échelle.
  uRail: everywhere(new Vector4(0, -1e3, 0, TRAIN.scale)),
  train: texture(new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)),
};

/** Le train, à l'abscisse `x` de la voie : part de jour qu'il laisse passer (des voitures de 11 m, trois fenêtres chacune). */
const trainAt = (x, soft) => {
  const car = fract(x.div(11)).mul(11).toVar();
  const body = smoothstep(0.45, float(0.45).add(soft), min(car, float(11).sub(car)));
  const window = smoothstep(float(0.85).add(soft), float(0.85).sub(soft), fract(car.sub(0.45).div(3.37)).sub(0.5).abs().mul(3.37));
  return { body, window };
};

/** Direction du monde, vue de la caméra. */
export const viewDirection = (v) => cameraViewMatrix.transformDirection(v);

/** Part de la lumière principale qui atteint le point `at` (monde). `level` : niveau réduit imposé (hors des matériaux) ; `broad` : motif élargi. */
export const cookieAt = (at, level = null, broad = 1) => {
  const p = vec2(at.dot(cookie.uRight), at.dot(cookie.uUp)).div(cookie.uSize).div(broad).toVar();
  const t = cookie.uTime;
  const turned = vec2(p.x.mul(0.61).sub(p.y.mul(0.52)), p.x.mul(0.52).add(p.y.mul(0.61)));
  const read = (q) => (level === null ? cookie.map.sample(q) : cookie.map.sample(q).level(level)).r;
  const one = read(p.add(vec2(t.mul(0.031), t.mul(0.017))));
  const two = read(turned.add(vec2(t.mul(-0.023), t.mul(0.027))));
  // L'atelier : on remonte vers le soleil jusqu'au plan des vitres. À cette distance les petits fers ont fondu dans la
  // pénombre ; il reste les trumeaux et, à peine, un gros fer sur trois.
  const sun = cookie.uRight.cross(cookie.uUp).toVar();
  const far = cookie.uBays.x.sub(at.x).div(min(sun.x, -0.05)).toVar();
  const soft = max(far, 0).mul(0.011).add(0.05).toVar();
  const pierced = at.add(sun.mul(far)).toVar();
  const z = fract(pierced.z.sub(cookie.uBays.y).div(cookie.uBays.z).add(0.5)).sub(0.5).abs().mul(cookie.uBays.z);
  const pier = smoothstep(float(0.55).add(soft), float(0.55).sub(soft), z);
  const row = fract(pierced.y.div(3.9)).sub(0.5).abs().mul(3.9);
  const bar = smoothstep(soft.add(0.04), 0, row).mul(float(0.06).div(soft.add(0.06)));
  const window = max(pier, bar).mul(cookie.uBays.w).oneMinus();
  // Une grande ombre douce : un fuseau, à l'aplomb de ce qui passe.
  const d = vec2(at.dot(cookie.uRight), at.dot(cookie.uUp)).sub(cookie.uPassA.xy).toVar();
  const long = d.dot(cookie.uPassA.zw).div(cookie.uPassB.x);
  const across = d.x.mul(cookie.uPassA.w).sub(d.y.mul(cookie.uPassA.z)).div(cookie.uPassB.y);
  const under = smoothstep(0.6, -0.6, at.dot(sun).sub(cookie.uPassB.w));
  const pass = smoothstep(1.6, 0.5, vec2(long, across).length()).mul(cookie.uPassB.z).mul(under).oneMinus();
  const car = trainAt(mix(at.x, pierced.z, cookie.uTrain.w).add(cookie.uTrain.x), float(0.45));
  const train = car.body.mul(car.window.mul(-0.7).add(1)).mul(cookie.uTrain.y).mul(0.66).oneMinus();
  return mix(float(1), min(one, two).mul(2.4), cookie.uShare).mul(window).mul(pass).mul(train);
};

/** Couleur de la lumière d'ensemble vue à travers `cookie`. */
const cookieLight = () => recipe('cookieLight', () => cookie.uColor.mul(cookieAt(positionWorld)));

/** Lumière d'ensemble : sa couleur à travers `cookie`, calculée une fois par pixel (litOnly), et son ombre de source étendue. */
export function keyLight(light, area) {
  light.userData.area = true;
  light.colorNode = keyTint;
  if (!area) return;
  light.shadow.matrixNode = everywhere(light.shadow.matrix);
  light.shadow.filterNode = areaShadow(area);
  light.userData.apart = true;
}

/**
 * Ombre d'une source étendue (une boîte à lumière, une verrière) : nette au contact, de plus en
 * plus large à mesure que ce qui la porte s'éloigne. Recherche de ce qui cache la lumière autour du
 * point, d'où la largeur de la pénombre, puis moyenne sur ce disque. Le tirage tourne d'une image à
 * l'autre, TAAU en fait la moyenne. Pour une lumière directionnelle.
 * u : { uSpread : demi-ouverture apparente de la source (tangente), uExtent : largeur, hauteur et profondeur (m)
 * du cadre d'ombre, uFrame }
 */
const GOLDEN = [Math.cos(2.399963229728653), Math.sin(2.399963229728653)];
function areaShadow(u) {
  return ({ depthTexture, shadowCoord, shadow }) =>
    Fn(() => {
      const c = shadowCoord.toVar();
      const across = (d) => shadow.matrixNode.mul(vec4(d, 0)).xyz.mul(vec3(1, -1, 1)).toVar();
      // (Lumière parallèle : l'écart entre deux pixels passe tel quel par la matrice. Il est mesuré par litOnly.)
      return penumbra(u, {
        c,
        dx: across(keyDx),
        dy: across(keyDy),
        size: vec2(textureLoad(depthTexture, ivec2(0, 0)).size(0)),
        depthAt: (at) => textureLoad(depthTexture, at).r,
        clears: (at, z) => texture(depthTexture, at).compare(z),
      });
    })();
}

/** Part de lumière (0..1) au point `c` de la carte d'ombres ; `dx`, `dy` : deux directions de la surface, dans la carte. À appeler dans une `Fn`. */
export function penumbra(u, { c, dx, dy, size: mapSize, depthAt, clears }) {
  const BLOCKERS = 12;
  const TAPS = 16;
  const size = mapSize.toVar();
  const toUV = vec2(1).div(u.uExtent.xy);
  const phi = interleavedGradientNoise(screenCoordinate.xy.add(u.uFrame.mul(5.588238))).mul(6.2831853).toVar();
  // Pente de la surface dans la carte : sans elle, une face inclinée s'ombre elle-même sous un disque large.
  const det = dx.x.mul(dy.y).sub(dx.y.mul(dy.x));
  const inv = select(det.abs().greaterThan(1e-14), float(1).div(det), float(0));
  const steep = float(2.2).mul(u.uExtent.x).div(u.uExtent.z); // (en profondeur de carte par largeur de carte)
  const slope = vec2(dy.y.mul(dx.z).sub(dx.y.mul(dy.z)), dx.x.mul(dy.z).sub(dy.x.mul(dx.z))).mul(inv).clamp(steep.negate(), steep).toVar();
  // (m) On cherche ce qui cache jusqu'à 3,2 m devant ; plus loin pour une source étroite, dont le disque reste petit.
  const reach = max(u.uSpread.mul(3.2), min(u.uSpread.mul(9), 0.11)).toVar();
  const sum = float(0).toVar();
  const count = float(0).toVar();
  // Disque de Vogel : chaque point est le précédent tourné de l'angle d'or, sans cosinus ni sinus par lecture.
  const first = vec2(cos(phi), sin(phi)).toVar();
  const arm = first.toVar();
  const onDisk = (i, n) => {
    const d = arm.mul(sqrt(float(i).add(0.5).div(n))).toVar();
    arm.assign(vec2(arm.x.mul(GOLDEN[0]).sub(arm.y.mul(GOLDEN[1])), arm.x.mul(GOLDEN[1]).add(arm.y.mul(GOLDEN[0]))));
    return d;
  };
  Loop(BLOCKERS, ({ i }) => {
    const d = onDisk(i, BLOCKERS).mul(reach).mul(toUV).toVar();
    const at = c.xy.add(d);
    const z = depthAt(ivec2(at.mul(size).clamp(vec2(0), size.sub(1)))).toVar();
    const here = c.z.add(d.dot(slope).min(0)).sub(d.length().mul(steep).mul(0.12)).toVar();
    If(z.lessThan(here), () => {
      sum.addAssign(here.sub(z));
      count.addAssign(1);
    });
  });
  const lit = float(1).toVar();
  If(count.greaterThan(0), () => {
    lit.assign(0);
    // (Tout le disque caché : pleine ombre, le disque plus petit de la moyenne n'y trouverait pas de jour.)
    If(count.lessThan(BLOCKERS - 0.125), () => {
      const gap = sum.div(count).mul(u.uExtent.z); // (m)
      const r = gap.mul(u.uSpread).clamp(0.016, reach).toVar();
      arm.assign(first);
      Loop(TAPS, ({ i }) => {
        const d = onDisk(i, TAPS).mul(r).mul(toUV).toVar();
        const here = c.z.add(d.dot(slope).min(0)).sub(d.length().mul(steep).mul(0.12));
        lit.addAssign(clears(c.xy.add(d), here));
      });
      lit.divAssign(TAPS);
    });
  });
  return lit;
}

/**
 * Béton de l'atelier (stage/workshop.js) : la carte lue à deux échelles sans rapport, tournées l'une
 * par rapport à l'autre, si bien qu'aucun motif ne revient sur un mur de cinquante mètres. p : point du plan (m).
 */
const concreteAt = (map, p) => {
  const q = vec2(p.x.mul(0.79).sub(p.y.mul(0.61)), p.x.mul(0.61).add(p.y.mul(0.79)));
  const far = texture(map, q.div(15.7).add(0.31)).toVar();
  // (Le motif de 4 m, seul, se lisait en damier sur un grand mur : un second, tourné, le relaie par plages.)
  const near = mix(texture(map, p.div(4)), texture(map, q.div(5.3).add(0.67)), smoothstep(0.4, 0.6, far.a)).toVar();
  return { tone: near.r.mul(0.35).add(far.r.mul(0.65)), grain: near.g, height: near.b, broad: far.a, stain: near.a };
};

/**
 * Normale `n` inclinée par une pente déjà connue : `dh` = variation de hauteur (m) d'un pixel au
 * suivant, en x et en y. Venue d'une carte cuite (reliefs.js), elle reste nette en gros plan et
 * se lisse avec les niveaux réduits, là où `embossed` ne voit qu'un carré de 2 × 2 pixels.
 */
export const bumped = (dh, n = normalView) => {
  const [px, py] = [dFdx(positionView), dFdy(positionView)];
  const [r1, r2] = [cross(py, normalView), cross(normalView, px)];
  const det = px.dot(r1);
  return unit(n.mul(det.abs()).sub(r1.mul(dh.x).add(r2.mul(dh.y)).mul(sign(det))), 1e-12);
};

/** Relief d'une hauteur h (m) lue à l'écran, sur la normale géométrique ou sur un relief déjà posé (`over`). */
export const embossed = (h, over = normalView) => {
  const [px, py] = [dFdx(positionView), dFdy(positionView)];
  const n = normalView;
  const [r1, r2] = [cross(py, n), cross(n, px)];
  const det = px.dot(r1);
  return unit(over.mul(det.abs()).sub(r1.mul(dFdx(h)).add(r2.mul(dFdy(h))).mul(sign(det))), 1e-12);
};

/**
 * Mur de béton banché : panneaux de 1,25 × 2,5 m, chacun d'une nuance, joints creux, trous
 * des tiges de coffrage, coulures sous les joints, crasse au pied. `side` : mur dans le plan (z, y).
 */
export function castWall(material, map, side = false) {
  const r = recipe(`castWall|${map.uuid}|${side}`, () => {
    const p = side ? positionWorld.zy : positionWorld.xy;
    const c = concreteAt(map, p);
    const panel = vec2(2.5, 1.25);
    const cell = floor(p.div(panel));
    const f = fract(p.div(panel)).sub(0.5).mul(panel).toVar();
    const hash = (k) => fract(sin(cell.dot(vec2(127.1, 311.7)).add(k)).mul(43758.5453));
    const px = max(fwidth(p.x), fwidth(p.y));
    const toEdge = min(float(1.25).sub(f.x.abs()), float(0.625).sub(f.y.abs()));
    const seam = smoothstep(float(0.004), px.add(0.012), toEdge).oneMinus().mul(smoothstep(0.35, 0.03, px));
    const tie = length(vec2(f.x.abs().sub(0.78), f.y.abs().sub(0.34)));
    const hole = smoothstep(px.add(0.024), float(0.017), tie).mul(smoothstep(0.06, 0.012, px));
    const drip = smoothstep(0.5, 0.95, texture(map, vec2(p.x.mul(0.9), p.y.mul(0.05))).r).mul(smoothstep(-0.6, 0.6, f.y));
    // Cinquante ans de halle : la pluie a coulé sous les verrières, les fers ont rouillé et pleuré, on a rebouché des
    // panneaux d'un enduit plus clair, une inondation a laissé sa ligne.
    const soak = texture(map, vec2(p.x.mul(0.21).add(0.4), p.y.mul(0.018))).a.toVar();
    const thread = texture(map, vec2(p.x.mul(1.7), p.y.mul(0.03).add(0.2))).r;
    const runs = smoothstep(0.4, 0.66, soak.add(thread.sub(0.5).mul(0.4))).mul(smoothstep(1.5, 8.5, p.y)).toVar();
    const weep = smoothstep(0.05, 0.008, f.x.abs().sub(0.78).abs().add(thread.sub(0.5).mul(0.03))).mul(smoothstep(-0.42, 0.3, f.y.abs().sub(0.34).mul(sign(f.y)))).mul(step(f.y, 0.34)).mul(step(0.68, hash(5))).mul(smoothstep(0.06, 0.012, px)).toVar();
    const mend = step(0.86, hash(7)).mul(smoothstep(0.02, 0.14, toEdge.add(c.stain.sub(0.5).mul(0.3)))).toVar();
    const tide = p.y.sub(1.35).add(c.broad.sub(0.5).mul(0.35));
    const flood = smoothstep(0.02, -0.05, tide).mul(0.14).add(exp(tide.div(0.035).pow(2).negate()).mul(0.16));
    const foot = smoothstep(2.6, 0, p.y).mul(c.stain.mul(0.7).add(0.3));
    const tone = c.tone.mul(0.95).add(0.36).mul(hash(1).mul(0.52).add(0.72)).mul(c.broad.mul(0.7).add(0.6)).mul(drip.mul(-0.16).add(1)).mul(foot.mul(-0.35).add(1)).mul(runs.mul(-0.62).add(1)).mul(mend.mul(0.24).add(1)).mul(flood.oneMinus());
    return {
      color: materialColor.mul(tone).mul(mix(vec3(1), vec3(1.15, 0.72, 0.46), weep.mul(0.7))).mul(mix(vec3(1), vec3(0.94, 1.02, 0.94), runs)).mul(seam.mul(-0.55).add(1)).mul(hole.mul(-0.75).add(1)),
      rough: materialRoughness.add(c.grain.oneMinus().mul(0.25)).sub(c.stain.sub(0.5).mul(0.2)).sub(runs.mul(0.14)).add(hash(4).sub(0.5).mul(0.26)).clamp(0.3, 1),
      // (Les banches n'étaient jamais d'aplomb : chaque panneau prend le jour sous un angle à lui, et le béton y fait des ventres.)
      normal: embossed(c.height.mul(0.007).sub(seam.mul(0.009)).sub(hole.mul(0.012)).add(c.broad.mul(0.05)).add(f.x.mul(hash(2).sub(0.5)).add(f.y.mul(hash(3).sub(0.5))).mul(0.07))),
    };
  });
  // Le jour des verrières rebondit dans la halle : une ombre portée sur le mur reste froide et lisible, jamais noire.
  // Et l'air de la halle : des mètres de poussière éclairée par les verrières de jardin, entre la machine et le mur. Le
  // fond pâlit avec la distance, ses ombres aussi ; la machine s'en détache.
  const bounce = recipe(`castWall:jour|${map.uuid}|${side}`, () => {
    const depth = float(1).sub(exp(max(length(positionWorld.sub(cameraPosition)).sub(7), 0).mul(-0.055)));
    const lit = exp(max(positionWorld.x.add(20), 0).div(-17)).mul(0.8).add(0.35).mul(smoothstep(-2, 9, positionWorld.y).mul(0.6).add(0.4));
    return r.color.mul(vec3(0.92, 1, 1.12)).add(vec3(0.04, 0.045, 0.053).mul(depth).mul(lit));
  });
  return Object.assign(material, { colorNode: r.color, roughnessNode: r.rough, normalNode: r.normal, emissiveNode: bounce });
}

/** Sol de béton lissé à la machine : flaques de cire, joints de dilatation, traces de pneus, taches d'huile. */
export function trowelFloor(material, map) {
  const r = recipe(`trowelFloor|${map.uuid}`, () => {
    const p = positionWorld.xz;
    const c = concreteAt(map, p.mul(0.8));
    const px = max(fwidth(p.x), fwidth(p.y));
    const bay = fract(p.div(6).add(0.5)).sub(0.5).abs().mul(6);
    const joint = smoothstep(px.mul(0.4).add(0.003), px.mul(1.2).add(0.006), min(bay.x, bay.y)).oneMinus().mul(smoothstep(0.3, 0.02, px));
    const track = texture(map, vec2(p.x.mul(0.031).add(p.y.mul(0.004)), p.y.mul(0.17))).a;
    const worn = smoothstep(0.45, 0.8, track).mul(0.6).add(c.broad.mul(0.4)).toVar();
    const oil = smoothstep(0.72, 0.86, texture(map, p.mul(0.071).add(0.4)).a);
    const tone = c.tone.mul(0.85).add(0.36).mul(c.broad.mul(0.4).add(0.76)).mul(joint.mul(-0.7).add(1)).mul(oil.mul(-0.45).add(1));
    return {
      color: materialColor.mul(tone).mul(seated(p, c.broad)),
      rough: materialRoughness.add(worn.sub(0.45).mul(0.34)).add(c.grain.oneMinus().mul(0.2)).sub(oil.mul(0.14)).add(joint.mul(0.4)).clamp(0.1, 1),
      normal: embossed(c.height.mul(0.0012).sub(joint.mul(0.004)).add(c.broad.mul(0.004))),
    };
  });
  return Object.assign(material, { colorNode: r.color, roughnessNode: r.rough, normalNode: r.normal });
}

/**
 * Le viaduc qui passe derrière la halle, et son train (stage/train.js), à contre-jour : ce qu'on en voit au point `q` (m) du mur
 * de verre. Le tablier, son garde-corps et les poteaux du télégraphe sont là toute l'année ; le train entre par un bord et sort par
 * l'autre, sa vapeur reste derrière lui et s'effiloche.
 */
function viaduct(q, sky, map) {
  const { uRail, train } = cookie;
  const K = uRail.w;
  const h = q.y.sub(uRail.x).div(K).toVar(); // hauteur au-dessus des rails, en vraie grandeur
  const fine = fwidth(positionWorld.x).div(K).toVar();
  const soft = max(fine, 0.07).toVar(); // (le dépoli)
  const bar = (d, half) => smoothstep(soft, soft.negate(), d.abs().sub(half));
  const x = q.x.div(K).toVar();
  // La vapeur : elle sort de la cheminée, monte en s'étalant, et ne suit pas le train.
  const s = uRail.y.div(K).sub(x).toVar(); // recul depuis le tampon de tête
  const d = s.sub(2.35).toVar();
  const back = max(d, 0).toVar();
  const puff = texture(map, vec2(q.x.mul(0.13), q.y.mul(0.17).sub(back.mul(0.011)))).a.mul(0.65).add(texture(map, vec2(q.x.mul(0.41), q.y.mul(0.5).sub(back.mul(0.03)))).a.mul(0.35)).sub(0.5).toVar();
  const rise = float(4.45).add(exp(back.mul(-0.22)).oneMinus().mul(0.95));
  const wide = back.sqrt().mul(0.3).add(0.2);
  const steam = smoothstep(0.05, 0.8, float(1).sub(h.sub(rise).abs().div(wide)).add(puff.mul(2.6))).mul(exp(back.mul(-0.022))).mul(smoothstep(-0.1, 0.25, d)).mul(uRail.z).toVar();
  const lit = smoothstep(-0.9, 1.1, h.sub(rise).div(wide).add(puff.mul(2)));
  const air = mix(sky, sky.mul(mix(vec3(0.3, 0.28, 0.3), vec3(1.25, 1.12, 1.02), lit)), steam.mul(0.86));
  // Le train.
  const TOTAL = TRAIN.loco + TRAIN.car;
  const long = TRAIN.loco + TRAIN.car * TRAIN.cars;
  const u = select(s.lessThan(TRAIN.loco), s, mod(s.sub(TRAIN.loco), TRAIN.car).add(TRAIN.loco));
  const here = step(0, s).mul(step(s, long)).mul(step(0, h)).mul(step(h, TRAIN.tall)).mul(uRail.z);
  const t = train.sample(vec2(u.div(TOTAL), h.div(TRAIN.tall))).level(max(log2(fine.mul(4096 / TOTAL)), 2.6));
  const body = t.r.mul(here).toVar();
  const night = sky.mul(0.045).add(vec3(0.02, 0.018, 0.022)).add(sky.mul(vec3(0.42, 0.4, 0.42)).mul(t.b));
  // Le fanal perce la brume devant la machine ; le foyer rougit la vapeur qui passe au-dessus de la cabine.
  const beam = exp(vec2(s.sub(0.9), h.sub(3.32)).length().mul(-1.9)).mul(uRail.z).mul(1.5);
  const fire = exp(vec2(s.sub(12.2).mul(0.5), h.sub(4.6)).length().mul(-1.5)).mul(uRail.z).mul(steam);
  const seen = mix(air, night.add(vec3(3.5, 1.85, 0.62).mul(t.g)), body).add(vec3(2.4, 1.6, 0.8).mul(beam)).add(vec3(1.6, 0.5, 0.12).mul(fire));
  // Le tablier : une poutre à treillis, sa main courante, un poteau tous les 18 m et ses fils qui pendent.
  const cell = fract(x.div(1.6)).sub(0.5).mul(1.6);
  const deck = smoothstep(soft, soft.negate(), h.add(0.02)).mul(max(max(bar(h.add(0.13), 0.12), bar(cell.abs().sub(h.add(0.95).abs()), 0.05)), bar(cell.abs().sub(0.8), 0.05)));
  const rail = max(bar(h.sub(0.62), 0.025).mul(0.8), bar(fract(x.div(1.6)).sub(0.5).mul(1.6), 0.03).mul(step(0, h)).mul(step(h, 0.62))).mul(0.75);
  const pole = fract(x.div(18).add(0.31)).sub(0.5).mul(18).toVar();
  const arms = bar(h.sub(4.55), 0.05).add(bar(h.sub(4.95), 0.05)).mul(step(pole.abs(), 0.75));
  const sag = pole.abs().div(9).oneMinus().pow2();
  const wires = bar(h.sub(sag.mul(0.5).add(4.15)), 0.004).add(bar(h.sub(sag.mul(0.5).add(4.55)), 0.004)).mul(0.5);
  const iron = max(max(deck, rail), max(bar(pole, 0.09).mul(step(0, h)).mul(step(h, 5.2)), max(arms, wires))).clamp(0, 1);
  return mix(seen, sky.mul(0.05).add(vec3(0.03, 0.03, 0.036)), iron.mul(0.92));
}

/**
 * Verre dépoli d'une verrière, éclairé par le jour : plus clair vers le ciel, sali vers les fers,
 * carreau par carreau d'une nuance. u : { uDay } (couleur × intensité) ; les UV comptent les carreaux
 * (workshop.js, `sheet`).
 */
export function skylight(u, map, side = false) {
  const material = new NodeMaterial();
  material.fog = true;
  material.lights = false;
  const p = side ? positionWorld.zy : positionWorld.xy;
  const pane = uv();
  const cell = floor(pane);
  const f = fract(pane).sub(0.5).abs().mul(2);
  const h = fract(sin(cell.dot(vec2(41.3, 289.1))).mul(43758.5453));
  const dirt = texture(map, p.div(3.1)).r;
  const rim = max(f.x, f.y).pow(14);
  // Dehors, flou derrière le dépoli : un ciel qui se couche à gauche, des nuages, la ligne des toits.
  // Chaque carreau, posé un rien de travers, en montre un morceau un peu décalé.
  const q = p.add(vec2(h.sub(0.5), fract(h.mul(57.3)).sub(0.5)).mul(0.22)).toVar();
  const cloud = smoothstep(0.35, 0.7, texture(map, q.div(vec2(23, 9))).a);
  // (À jardin, c'est là que le soleil se couche : la clé, chaude et rasante, vient de ce côté, et le verre le dit.)
  const sunward = side
    ? smoothstep(-10, 6, q.x).mul(0.7).add(0.3).mul(exp(q.y.sub(8.5).div(7).pow2().negate()))
    : exp(q.x.add(7).div(11).pow2().negate()).mul(exp(q.y.sub(11).div(7).pow2().negate()));
  // En face, d'autres ateliers : des masses de hauteurs inégales, une cheminée ici et là, fondues par le dépoli.
  const block = (wide, seed, soft) => {
    const u = q.x.div(wide).add(seed).toVar();
    const tall = (k) => fract(sin(floor(u).add(k).mul(127.1).add(seed)).mul(43758.5453));
    return mix(tall(0), tall(1), smoothstep(float(1).sub(soft), 1, fract(u)));
  };
  const stack = smoothstep(0.3, 0.12, fract(q.x.div(5.3).add(0.37)).sub(0.5).abs().mul(5.3)).mul(block(5.3, 3.7, 0.01)).mul(2.6);
  const line = max(block(4.1, 1.3, 0.09).mul(2.4), stack).add(side ? 3.9 : 7.6).toVar();
  const roofs = smoothstep(-0.12, 0.5, q.y.sub(line));
  const sky = mix(vec3(0.72, 0.8, 1), vec3(1.15, 1, 0.9), cloud);
  // (uDay est bleu : l'or du couchant se donne d'autant plus rouge pour rester de l'or une fois filtré.)
  const outsideAt = side
    ? mix(vec3(0.62, 0.32, 0.2), sky.mul(vec3(0.5, 0.45, 0.26)).add(vec3(4.4, 1.6, 0.22).mul(sunward)), roofs)
    : mix(vec3(0.3, 0.33, 0.42), sky.add(vec3(1.9, 1.25, 0.6).mul(sunward)), roofs);
  const outside = side ? outsideAt : viaduct(q, outsideAt, map);
  // Un verre coulé d'avant-guerre : chaque carreau penche à sa façon et accroche le ciel d'un bord plus que de l'autre ; la
  // pluie a laissé des coulures, la poussière s'est tassée en bas, contre le fer ; quelques-uns, changés depuis, sont
  // d'un autre verre, plus vert et plus sombre.
  const other = fract(h.mul(91.7));
  const lean = fract(pane).sub(0.5).dot(vec2(fract(h.mul(13.3)), fract(h.mul(29.9))).sub(0.5)).mul(0.9).add(1);
  const runs = texture(map, vec2(p.x.mul(0.9), p.y.mul(0.07))).g.sub(0.5).mul(0.28).add(1);
  const settled = smoothstep(0.34, 0, fract(pane).y.add(dirt.sub(0.5).mul(0.3))).mul(0.14).oneMinus();
  const swapped = step(0.965, other);
  const cast = mix(mix(vec3(1.02, 1, 0.97), vec3(0.98, 1, 1.02), other), vec3(0.7, 0.8, 0.74), swapped);
  // Le soleil lui-même, derrière : le dépoli l'étale en une tache qui brûle.
  const blaze = side ? exp(vec2(q.x.sub(3.2), q.y.sub(8.6)).length().div(1.5).pow2().negate()).mul(roofs).mul(7) : float(0);
  const level = h.mul(0.11).add(0.89).mul(dirt.mul(0.6).add(0.62)).mul(rim.mul(-0.4).add(1)).mul(lean).mul(runs).mul(settled);
  material.colorNode = u.uDay.mul(level).mul(outside.add(vec3(1.5, 0.85, 0.24).mul(blaze))).mul(cast);
  return material;
}

// --- Effets (rayons, halos, poussières, ombres de contact, décor) en nœuds.

/**
 * Matériau d'effet, à la place d'un ShaderMaterial : `uniforms` garde l'interface
 * { nom: { value } } que pilotent les vues ; `color(u)` donne ce qu'écrivait
 * gl_FragColor. Ni éclairage, ni brouillard, ni occlusion : la sortie est posée telle quelle.
 */
export function effect(spec, color, options = {}) {
  const u = uniforms(spec);
  const material = new NodeMaterial();
  material.fog = false;
  material.lights = false;
  material.setValues(options);
  material.uniforms = u;
  const shared = perMaterial('uniforms', u);
  material.outputNode = shared ? recipe(`effect|${shared.key}|${color}`, () => color(shared.make())) : color(u);
  return material.blending === AdditiveBlending ? seeThrough(material) : material;
}

/** Lointain : brume d'horizon et colonnes de lumière (environment.js, makeBackdrop). */
export function backdrop(spec, options) {
  return effect(
    spec,
    (u) => {
      const p = positionGeometry;
      const h = p.y.div(45).clamp(0, 1);
      const fall = h.oneMinus();
      const a = atan(p.x, p.z.negate());
      const glow = mix(u.uA, u.uB, sin(a.add(0.6)).mul(0.5).add(0.5));
      const lobe = (k, phase, sharp) => pow(max(0, cos(a.mul(k).add(phase)).mul(0.5).add(0.5)), sharp);
      const bars = lobe(28, 0, 40).add(lobe(12, 1.3, 90).mul(0.5));
      const haze = u.uHaze.add(glow.mul(u.uPulse.mul(0.1).add(0.3)).mul(pow(fall, 5)));
      const columns = glow.mul(bars).mul(u.uPulse.mul(0.2).add(0.3)).mul(smoothstep(0, 0.08, h)).mul(pow(fall, 2.2));
      return vec4(haze.add(columns), 1);
    },
    options,
  );
}

/** Cône d'un projecteur : dense dans l'axe, éteint en s'éloignant (environment.js, beamFragment). */
export function beam(spec, options) {
  return effect(
    spec,
    (u) => {
      const facing = unit(normalView, 1e-5).dot(unit(positionViewDirection, 1e-5)).abs().clamp(0, 1);
      const a = pow(facing, 2.5).mul(pow(uv().y.clamp(0, 1), 1.6));
      return vec4(u.uColor.mul(u.uIntensity).mul(a), 1);
    },
    options,
  );
}

/**
 * Poussières en suspension (environment.js) : lutins instanciés, WebGPU ne dessinant les
 * points qu'à un pixel. positions (0..1 sur les trois axes), seeds : une entrée par grain.
 * Les grains remplissent un cube de côté uBox centré sur uCenter (devant la caméra) : fixes
 * dans le monde, ils sont recyclés d'un bord du cube à l'autre (en fondu), si bien que la
 * densité ne dépend ni de la taille de la scène ni du plan.
 * spec : { uTime, uCenter, uBox, uCeiling, uOpacity, uApexN, uAxisN, uTintN } (N = faisceau).
 */
export function dust(positions, seeds, spec) {
  const u = uniforms(spec);
  // Mélange « prémultiplié » : chaque sortie de la passe de scène se mélange avec son propre
  // alpha. La couleur sort avec un alpha nul (addition pure, comme AdditiveBlending) ; la
  // vitesse sort avec la couverture du grain et remplace celle du décor derrière lui (voir
  // plus bas). Les autres sorties (normales, couleur de base) ajoutent un zéro.
  const material = new PointsNodeMaterial({
    transparent: true,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    blendSrcAlpha: OneFactor,
    blendDstAlpha: OneMinusSrcAlphaFactor,
    depthWrite: false,
    sizeAttenuation: false,
  });
  material.fog = false;
  material.lights = false;
  material.uniforms = u;
  const seed = instancedBufferAttribute(new InstancedBufferAttribute(seeds, 1));
  const start = instancedBufferAttribute(new InstancedBufferAttribute(positions, 3));
  const t = u.uTime;
  const B = u.uBox;
  // Position libre (dérive lente, chute très lente), puis ramenée dans le cube autour du centre.
  const free = vec3(
    start.x.mul(B).add(sin(t.mul(0.21).add(seed.mul(40))).mul(0.4)),
    start.y.mul(B).sub(t.mul(seed.mul(0.05).add(0.03))),
    start.z.mul(B).add(cos(t.mul(0.17).add(seed.mul(70))).mul(0.4)),
  );
  const local = mod(free.sub(u.uCenter).add(B.mul(0.5)), B).sub(B.mul(0.5));
  const p = u.uCenter.add(local);
  material.positionNode = p;
  const distance = modelViewMatrix.mul(vec4(p, 1)).z.negate();
  // Taille à l'écran en part de la hauteur de la cible (juste aussi quand TAAU rend plus
  // petit), bornée en pixels d'une image de 720 de haut : la perspective joue un peu, mais un
  // grain proche ne devient pas une tache, ni un grain lointain une poussière d'un pixel.
  const px = min(max(float(16).div(max(distance, 0.05)), 1.3), 2.1).mul(seed.mul(0.5).add(0.75));
  material.sizeNode = viewportSize.y.mul(px).div(720).div(screenDPR);
  // Fondu aux bords du cube (recyclage invisible), au sol et sous le gril.
  const edge = max(max(local.x.abs(), local.y.abs()), local.z.abs()).div(B.mul(0.5));
  const fade = smoothstep(1, 0.7, edge)
    .mul(smoothstep(0, 1, p.y))
    .mul(smoothstep(u.uCeiling.sub(3), u.uCeiling, p.y).oneMinus())
    .mul(smoothstep(1, 4, distance))
    .mul(seed.mul(0.6).add(0.4));
  // Lumière reçue : un grain qui traverse un faisceau du pont (uApexN, uAxisN, uTintN : sommet,
  // axe, teinte déjà pondérée par l'intensité du faisceau) s'allume de sa couleur ; ailleurs, il reste
  // une poussière à peine devinée. uApexN.w = cosinus du demi-angle du faisceau.
  // L'apport des faisceaux est comprimé (x / (1 + x)) : au plus, un grain dans une poursuite
  // à pleine puissance (ou au croisement de deux faisceaux) brille un peu plus de deux fois
  // plus qu'ailleurs, quel que soit le niveau des projecteurs.
  const base = 0.24; // (hors d'un faisceau, à peine : un point blanc isolé passait pour un pixel mort)
  let beams = vec3(0);
  for (let i = 0; u[`uApex${i}`]; i++) {
    const apex = u[`uApex${i}`];
    const v = p.sub(apex.xyz);
    const c = v.dot(u[`uAxis${i}`]).div(max(length(v), 1e-3));
    beams = beams.add(u[`uTint${i}`].mul(smoothstep(apex.w, mix(apex.w, 1, 0.6), c)));
  }
  const lit = vec3(0.75, 0.85, 1).mul(base).add(beams.div(beams.add(1)).mul(0.8));
  // Paillettes qui tournent sur elles-mêmes : de temps en temps, un reflet un peu plus vif.
  const turn = sin(t.mul(seed.mul(1.3).add(0.7)).add(seed.mul(90))).mul(0.5).add(0.5);
  const glint = pow(turn, 3).mul(0.6).add(0.55);
  const light = varying(lit.mul(fade).mul(glint).mul(u.uOpacity), 'vDustLight');
  // Coin du quad (−0,5 à 0,5) : la géométrie des lutins n'a pas d'uv pour WebGPU. Cœur
  // net et bord doux, comme un grain hors du plan de netteté.
  const d = length(positionGeometry.xy);
  const disc = smoothstep(0, 0.5, d).oneMinus();
  const glow = light.mul(disc.mul(disc).mul(0.6).add(disc.mul(0.4)));
  material.outputNode = vec4(glow, 0);
  // Vitesse à l'écran du grain lui-même (fixe dans le monde : seul le mouvement de la caméra
  // compte), pondérée par sa visibilité. Sans elle, TAAU et le flou de mouvement le recalaient
  // sur le décor vu derrière : traînées et glissements quand la caméra bouge.
  // Le canal z, que les opaques laissent à 0, reçoit la couverture du grain : la profondeur de
  // champ, qui ne connaît que la distance du décor derrière lui, ne le floute pas (postfxNodes.js).
  const cover = max(glow.x, max(glow.y, glow.z)).mul(4).clamp(0, 1);
  const vel = screenVelocity(p, p);
  overrideVelocity(material, mrt({ velocity: vec4(vel.mul(cover), cover, cover) }));
  const sprites = new Sprite(material);
  sprites.count = seeds.length;
  return sprites;
}

/** Rectangle arrondi signé, en mètres, sur un carré de sol de côtés `size` (parts.js). */
const roundedRect = (size, half, radius, inset = 0) => {
  const q = uv().sub(0.5).mul(size).abs().sub(half).add(inset);
  return length(max(q, 0)).add(min(max(q.x, q.y), 0)).sub(radius);
};

/** Ombre de contact au sol (parts.js, contactShadow). spec : { uSize, uHalf, uShape }. */
export function contactShadow(spec, options) {
  return effect(
    spec,
    (u) => {
      const a = smoothstep(0, u.uShape.y, roundedRect(u.uSize, u.uHalf, u.uShape.x)).oneMinus();
      return vec4(0, 0, 0, u.uShape.z.mul(a).mul(a));
    },
    options,
  );
}

/** Trappe lumineuse au sol (parts.js, floorHalo). spec : { uSize, uHalf, uColor, uIntensity }. */
export function floorHalo(spec, options) {
  return effect(
    spec,
    (u) => {
      const d = roundedRect(u.uSize, u.uHalf, 0.12, 0.12);
      // Halo diffus vers l'extérieur seulement : le sol sous l'instrument ne se teinte pas.
      const glow = select(d.lessThan(0), float(0), exp(d.mul(-9)).mul(0.35));
      const line = exp(d.abs().mul(-40)).add(glow);
      return vec4(u.uColor.mul(u.uIntensity).mul(line), 1);
    },
    options,
  );
}

/** Souffle visible des vents (windsView.js, plumeMaterial). spec : { uColor, uLevel, uTime }. */
export function plume(spec, options) {
  return effect(
    spec,
    (u) => {
      const along = uv().y.clamp(0, 1);
      const rings = pow(sin(along.mul(22).sub(u.uTime.mul(26))).mul(0.5).add(0.5), 3);
      const a = u.uLevel.mul(rings.mul(0.75).add(0.25)).mul(pow(along.oneMinus(), 1.6))
        .mul(pow(normalView.dot(positionViewDirection).abs().clamp(0, 1), 1.8)) // (un souffle n'a pas de bord)
        // (Vu dans l'axe, le cône n'est plus qu'un disque posé sur le pavillon.)
        .mul(smoothstep(0.92, 0.5, modelViewMatrix.mul(vec4(0, 1, 0, 0)).xyz.normalize().z.abs()));
      return vec4(u.uColor.mul(a).mul(1.6), 1);
    },
    options,
  );
}
