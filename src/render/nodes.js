// Retouches de matériaux et effets en TSL (WebGPURenderer, sur WebGPU ou sur son moteur
// WebGL 2) : grain des matières, verre, métal tourné, lueurs, peaux, rayons, décor. Les
// explications de fond sont à côté de leurs appels, dans materials.js et dans les vues.

import {
  MeshStandardNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshBasicNodeMaterial,
  NodeMaterial,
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
  vogelDiskSample,
  Loop,
  positionView,
  normalGeometry,
  normalLocal,
  normalView,
  modelScale,
  modelWorldMatrix,
  modelNormalMatrix,
  cameraViewMatrix,
  modelViewMatrix,
  viewportSize,
  screenDPR,
  materialColor,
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
  materialReference,
  property,
} from 'three/tsl';

import { VOICE, VOICES, voiceLevels } from '../core/voices.js';

/** Lueur propre d'une peinture de piste qui joue (part de sa couleur) ; un thème la règle (`voice.glow`). */
export const voiceGlow = uniform(0.22);

export const standard = (o) => new MeshStandardNodeMaterial(o);

export const physical = (o) => new MeshPhysicalNodeMaterial(o);
export const basic = (o) => new MeshBasicNodeMaterial(o);

/**
 * Uniformes partagés : { nom: { value } } → { nom: nœud uniforme }. Les nœuds gardent
 * l'interface `.value`, le code qui les pilote est donc le même pour les deux moteurs.
 */
export function uniforms(spec) {
  const out = {};
  for (const [name, u] of Object.entries(spec)) out[name] = uniform(u.value);
  return out;
}

export const scalar = (v) => uniform(v);
export const vector = (x, y, z) => uniform(new Vector3(x, y, z));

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
  uColor: uniform(new Color(0, 0, 0)), // couleur × intensité
  uDir: uniform(new Vector3(0.75, 0.35, -0.56).normalize()), // côté de la découpe (à cour, un peu haut), repère de la caméra
  uUp: uniform(new Vector3(0, 1, 0)), // verticale, repère de la caméra
  uWidth: uniform(2), // exposant de Fresnel : plus il est bas, plus le liseré est large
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
      if (this.noRim) return model; // propriété propre : elle entre dans la clé de cache du programme (userData n'y entre pas)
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
        direct.call(this, input, stack);
        reflectedLight.directSpecular.assign(mix(before, reflectedLight.directSpecular, share));
        roughness.assign(rough);
        if (this.clearcoat === true) {
          this.clearcoatSpecularDirect.assign(mix(coatBefore, this.clearcoatSpecularDirect, specular));
          clearcoatRoughness.assign(coatRough);
        }
      };
      return model;
    };
  }
}

/** Niveaux des voix (core/voices.js), un par piste : le tableau même que la scène met à jour. */
const voices = uniformArray(voiceLevels, 'float');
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
 * pas faite de néons) ; uGlass : verre de laboratoire, aux bords épais ; uDust : poussière posée sur ce qui regarde le ciel.
 */
export const realism = { uGlow: uniform(1), uDust: uniform(0), uGlass: uniform(0) };

/** Luminosité propre des matières éclairées, mise à l'échelle commune (sauf `lamp` : une vraie ampoule). */
function installGlowScale() {
  for (const Material of [MeshStandardNodeMaterial, MeshPhysicalNodeMaterial]) {
    const setup = Material.prototype.setupLighting;
    Material.prototype.setupLighting = function (builder) {
      if (this.lamp || !(this.emissiveNode || this.emissive)) return setup.call(this, builder);
      const own = this.emissiveNode;
      this.emissiveNode = vec3(own ?? materialEmissive).mul(realism.uGlow);
      try {
        return setup.call(this, builder);
      } finally {
        this.emissiveNode = own;
      }
    };
  }
}
installGlowScale();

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
    let color = mix(deep, c.mul(1.12), smoothstep(0.35, 1.15, tone)).mul(tone.mul(0.45).add(0.6)).mul(t.a.mul(0.4).add(0.8)).mul(shade);
    let rough = materialRoughness.add(t.g.oneMinus().mul(0.35)).add(t.a.sub(0.5).mul(0.16));
    if (wear) {
      const k = curvature();
      const edge = smoothstep(wear.from ?? 14, wear.to ?? 50, k).mul(smoothstep(0.3, 0.7, t.a)).mul(wear.amount);
      color = mix(color, c.mul(1.5).add(0.05), edge).mul(smoothstep(-14, -70, k).mul(-0.4).add(1));
    }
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

/**
 * Verre (materials.js, `rimmed`). L'opacité ne règle que ce que la paroi retient du décor : un
 * voile à peine teinté de face, un bord plus dense (on y traverse plus de matière). Les reflets,
 * eux, s'ajoutent entiers (setupOutput ci-dessous) : fondus avec l'opacité, comme le fait le
 * mélange ordinaire, il fallait épaissir la paroi pour qu'elle brille, et le verre devenait laiteux.
 */
export function rimmed(material, edge) {
  const r = recipe(`rimmed|${edge}`, () => {
    const glance = positionViewDirection.dot(normalView).abs().saturate().oneMinus();
    // Un vrai tube se lit à ses bords : on y traverse la paroi dans sa longueur, elle y fonce et verdit.
    const thick = realism.uGlass.mul(edge / 0.7);
    const opacity = mix(materialOpacity.mul(mix(float(0.35), float(0.8), thick)), mix(float(edge * 0.62), float(edge * 1.15), thick), glance.pow(mix(float(4), float(1.7), thick)));
    return { opacity: opacity.clamp(0, 1), color: mix(materialColor, mix(vec3(0.62, 0.74, 0.7), vec3(0.8, 0.95, 0.9), glance.pow(1.5)), thick) };
  });
  material.opacityNode = r.opacity;
  material.colorNode = r.color;
  material.clearGlass = 1; // propriété propre : elle entre dans la clé de cache du programme
  material.blending = CustomBlending;
  material.blendSrc = material.blendSrcAlpha = OneFactor;
  material.blendDst = material.blendDstAlpha = OneMinusSrcAlphaFactor;
  return material;
}

/** Parois de verre : lumière diffuse retenue par l'opacité, reflets ajoutés entiers (mélange prémultiplié). */
function installGlassOutput() {
  for (const Material of [MeshStandardNodeMaterial, MeshPhysicalNodeMaterial]) {
    const setupOutput = Material.prototype.setupOutput;
    Material.prototype.setupOutput = function (builder, outputNode) {
      if (!this.clearGlass || !this.transparent) return setupOutput.call(this, builder, outputNode);
      // `glassBody` : ce que la matière diffuse (voir installLampModel) ; le reste est reflet.
      const lit = setupOutput.call(this, builder, outputNode);
      const body = min(glassBody, lit.rgb);
      return vec4(body.mul(lit.a).add(lit.rgb.sub(body)), lit.a);
    };
  }
}

/** Métal tourné (materials.js, `lathed`). u : { uLathe, uShimmer }. */
export function lathed(material, u) {
  const p = varying(positionGeometry, 'vLatheP');
  const r = length(p.xz);
  const phase = r.mul(u.uLathe.x);
  material.roughnessNode = materialRoughness.add(sin(r.mul(71)).mul(sin(r.mul(23).add(1.3))).mul(0.07)).clamp(0.04, 1);
  const sharp = smoothstep(0.8, 2.4, fwidth(phase)).oneMinus();
  const out = unit(varying(axisView(vec3(positionGeometry.x, 0, positionGeometry.z)), 'vLatheOut'), 1e-5);
  const around = unit(varying(axisView(vec3(positionGeometry.z.negate(), 0, positionGeometry.x)), 'vLatheAround'), 1e-5);
  const dither = fract(fract(screenCoordinate.xy.dot(vec2(0.06711056, 0.00583715))).mul(52.9829189)).mul(2).sub(1);
  const angle = atan(p.z, p.x);
  const t = u.uShimmer.y;
  const wave = sin(angle.mul(5).add(t)).mul(sin(r.mul(38).sub(t.mul(0.6)))).add(sin(angle.mul(3).sub(t.mul(1.7))).mul(0.6));
  const bent = normalView
    .sub(out.mul(mix(dither, cos(phase), sharp)).mul(u.uLathe.y))
    .add(out.mul(0.5).add(around).mul(wave.mul(u.uShimmer.x).mul(0.22).mul(smoothstep(0.03, 0.3, r))));
  material.normalNode = unit(bent);
  return material;
}

/**
 * Mouvement d'une image à l'autre, pour les vecteurs de vitesse écrits à la main (la chaîne
 * d'effets, postfxNodes.js, les tient à jour) : caméra de l'image courante et de la
 * précédente (sans le décalage de TAAU), temps musical écoulé.
 */
export const motion = { uViewProjection: uniform(new Matrix4()), uPrevViewProjection: uniform(new Matrix4()), uDt: uniform(0) };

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
 * Billes : chrome teinté légèrement lumineux, dans la couleur de l'instance (matériau
 * blanc). Leur vitesse à l'écran vient de l'attribut `instanceVelocity` (m/s), pas de la
 * comparaison de deux images : elles changent de rang dans leur réservoir.
 */
export function ballGlow(material) {
  const r = recipe('ballGlow', () => ({
    // Chauffée à blanc à sa naissance (couleur au-delà de 1), elle rayonne ; ensuite, c'est une bille.
    emissive: max(diffuseColor.rgb.sub(1.2), 0).mul(0.3),
    velocity: mrt({ velocity: screenVelocity(positionWorld, positionWorld.sub(attribute('instanceVelocity', 'vec3').mul(motion.uDt))) }),
  }));
  material.emissiveNode = r.emissive;
  return overrideVelocity(material, r.velocity);
}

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
    return { color: materialColor.mul(groove.mul(-0.72).add(1)), metal: steel, rough: mix(float(0.3), float(0.09), steel).add(s.a.sub(0.5).mul(0.22)).add(s.b.mul(0.3)).clamp(0.05, 1) };
  });
  material.colorNode = r.color;
  material.metalnessNode = r.metal;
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
const GLOW_H = 16;
const glowAtlas = { data: new Float32Array(GLOW_W * GLOW_H * 4), texture: null, next: 0, live: 0 };

/** Réserve `count` cases : { base, data, texture, release } ; null si la texture est pleine. */
export function glowSlots(count) {
  if (!glowAtlas.texture) {
    glowAtlas.texture = new DataTexture(glowAtlas.data, GLOW_W, GLOW_H, RGBAFormat, FloatType);
    glowAtlas.texture.needsUpdate = true;
  }
  if (glowAtlas.live === 0) glowAtlas.next = 0;
  if (glowAtlas.next + count > GLOW_W * GLOW_H) return null;
  const base = glowAtlas.next;
  glowAtlas.next += count;
  glowAtlas.live++;
  glowAtlas.data.fill(0, base * 4, (base + count) * 4);
  let released = false;
  const release = () => {
    if (!released) glowAtlas.live--;
    released = true;
  };
  return { base, data: glowAtlas.data, texture: glowAtlas.texture, release };
}

/** Lueur par pièce d'un maillage fusionné : case `glowSlot` de la texture. */
export function slotGlow(material, glow) {
  const own = material.emissiveNode ?? materialEmissive;
  if (glow === glowAtlas.texture) {
    material.emissiveNode = recipe(`slotGlow|${own.id}`, () => {
      const slot = attribute('glowSlot', 'float');
      const x = mod(slot, GLOW_W).add(0.5).toInt();
      const y = floor(slot.div(GLOW_W).add(0.5 / GLOW_W)).toInt();
      return own.add(textureLoad(glow, ivec2(x, y)).rgb);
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
const POSE_H = 16;
const POSE_TEXELS = 6;
const poseAtlas = { data: new Float32Array(POSE_W * POSE_H * 4), texture: null, next: 0, live: 0 };

/** Réserve `count` pièces : { base, data, texture, release } ; null si la texture est pleine. */
export function poseSlots(count) {
  if (!poseAtlas.texture) {
    poseAtlas.texture = new DataTexture(poseAtlas.data, POSE_W, POSE_H, RGBAFormat, FloatType);
    poseAtlas.texture.needsUpdate = true;
  }
  if (poseAtlas.live === 0) poseAtlas.next = 0;
  if ((poseAtlas.next + count) * POSE_TEXELS > POSE_W * POSE_H) return null;
  const base = poseAtlas.next;
  poseAtlas.next += count;
  poseAtlas.live++;
  poseAtlas.data.fill(0, base * POSE_TEXELS * 4, (base + count) * POSE_TEXELS * 4);
  let released = false;
  const release = () => {
    if (!released) poseAtlas.live--;
    released = true;
  };
  return { base, data: poseAtlas.data, texture: poseAtlas.texture, texels: POSE_TEXELS, release };
}

/**
 * Pièce mobile d'un maillage fusionné : sommet et normale passés par la matrice de sa
 * case (attribut `poseSlot`), vitesse à l'écran tirée de la matrice de l'image précédente.
 * Les sommets restent dans le repère de leur pièce : grain et relief collent à la pièce.
 */
export function slotPose(material) {
  const r = recipe('slotPose', () => {
    const slot = floor(attribute('poseSlot', 'float').add(0.5));
    const row = (k) => {
      const i = slot.mul(POSE_TEXELS).add(k);
      return textureLoad(poseAtlas.texture, ivec2(mod(i, POSE_W).toInt(), floor(i.div(POSE_W)).toInt()));
    };
    const apply = (k, p) => vec3(row(k).dot(p), row(k + 1).dot(p), row(k + 2).dot(p));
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
      const p = vec4(positionLocal, 1);
      return vec3(a.dot(p), b.dot(p), c.dot(p));
    })();
    const before = modelWorldMatrix.mul(vec4(apply(3, vec4(positionGeometry, 1)), 1)).xyz;
    return { position, velocity: mrt({ velocity: screenVelocity(positionWorld, before) }) };
  });
  material.positionNode = r.position;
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

/** Fil du bois lu lame par lame (chacune à sa place dans la texture), dérivées explicites. */
const boardGrain = (map, p, b, scale) => {
  const at = vec2(p.x.mul(0.42), b.across.mul(1.7)).mul(scale);
  const dx = vec2(dFdx(p.x).mul(0.55), dFdx(p.y).mul(1.7)).mul(scale);
  const dy = vec2(dFdy(p.x).mul(0.55), dFdy(p.y).mul(1.7)).mul(scale);
  return texture(map, at.add(b.shift)).grad(dx, dy).r;
};

/**
 * Dessus d'estrade et de socle (materials.js, `deck`) : parquet de lames étroites sous un vernis,
 * chaque lame d'une nuance, d'un fil et d'une inclinaison à elle (les reflets se brisent d'une
 * lame à l'autre, comme sur un vrai parquet). Repère de la pièce : les lames courent selon x.
 */
export function deckBoards(material, map) {
  const r = recipe(`deck|${map.uuid}`, () => {
    const g = varying(positionGeometry, 'vDeckP');
    const p = g.xz;
    const b = boards(p, 0.09, 1.35);
    const up = smoothstep(0.7, 0.95, varying(normalGeometry, 'vDeckN').y); // dessus seulement, pas le chant
    const grain = boardGrain(map, p, b, 1);
    const shade = b.tone.mul(0.7).add(0.62).mul(smoothstep(0.25, 0.9, grain).mul(0.8).add(0.35)).mul(b.seam.mul(0.8).oneMinus());
    const right = varying(axisView(vec3(1, 0, 0)), 'vDeckX');
    const front = varying(axisView(vec3(0, 0, 1)), 'vDeckZ');
    const lean = b.slope.add(b.tilt.mul(0.012)).mul(up);
    const bent = unit(normalView.add(unit(right).mul(lean.x)).add(unit(front).mul(lean.y)));
    return {
      color: materialColor.mul(mix(float(0.8), shade, up)),
      rough: materialRoughness.add(grain.sub(0.62).mul(-0.3)).add(b.seam.mul(0.3)).clamp(0.05, 1),
      normal: bent,
    };
  });
  material.colorNode = r.color;
  material.roughnessNode = r.rough;
  material.normalNode = r.normal;
  material.clearcoatNormalNode = r.normal;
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
  uShare: uniform(0),
  uSize: uniform(4),
  uTime: uniform(0),
  uColor: uniform(new Color(0, 0, 0)), // couleur × intensité de la lumière
  uRight: uniform(new Vector3(1, 0, 0)), // plan perpendiculaire à la lumière, repère du monde
  uUp: uniform(new Vector3(0, 1, 0)),
};

/** Direction du monde, vue de la caméra. */
export const viewDirection = (v) => cameraViewMatrix.transformDirection(v);

/** Couleur d'une lumière directionnelle vue à travers `cookie` (à poser sur `light.colorNode`). */
export const cookieLight = () =>
  recipe('cookieLight', () => {
    const p = vec2(positionWorld.dot(cookie.uRight), positionWorld.dot(cookie.uUp)).div(cookie.uSize);
    const t = cookie.uTime;
    const turned = vec2(p.x.mul(0.61).sub(p.y.mul(0.52)), p.x.mul(0.52).add(p.y.mul(0.61)));
    const one = cookie.map.sample(p.add(vec2(t.mul(0.031), t.mul(0.017)))).r;
    const two = cookie.map.sample(turned.add(vec2(t.mul(-0.023), t.mul(0.027)))).r;
    return cookie.uColor.mul(mix(float(1), min(one, two).mul(2.4), cookie.uShare));
  });

/**
 * Ombre d'une source étendue (une boîte à lumière, une verrière) : nette au contact, de plus en
 * plus large à mesure que ce qui la porte s'éloigne. Recherche de ce qui cache la lumière autour du
 * point, d'où la largeur de la pénombre, puis moyenne sur ce disque. Le tirage tourne d'une image à
 * l'autre, TAAU en fait la moyenne. Pour une lumière directionnelle.
 * u : { uSpread : demi-ouverture apparente de la source (tangente), uExtent : largeur, hauteur et profondeur (m)
 * du cadre d'ombre, uFrame }
 */
export function areaShadow(u) {
  const BLOCKERS = 12;
  const TAPS = 16;
  return ({ depthTexture, shadowCoord, shadow }) =>
    Fn(() => {
      const c = shadowCoord.toVar();
      const size = vec2(textureLoad(depthTexture, ivec2(0, 0)).size(0)).toVar();
      const toUV = vec2(1).div(u.uExtent.xy);
      const phi = interleavedGradientNoise(screenCoordinate.xy.add(u.uFrame.mul(5.588238))).mul(6.2831853).toVar();
      // Pente de la surface dans la carte : sans elle, une face inclinée s'ombre elle-même sous un disque large.
      const dx = dFdx(shadowCoord.xyz).toVar();
      const dy = dFdy(shadowCoord.xyz).toVar();
      const det = dx.x.mul(dy.y).sub(dx.y.mul(dy.x));
      const inv = select(det.abs().greaterThan(1e-14), float(1).div(det), float(0));
      const steep = float(2.2).mul(u.uExtent.x).div(u.uExtent.z); // (en profondeur de carte par largeur de carte)
      const slope = vec2(dy.y.mul(dx.z).sub(dx.y.mul(dy.z)), dx.x.mul(dy.z).sub(dy.x.mul(dx.z))).mul(inv).clamp(steep.negate(), steep).toVar();
      const reach = u.uSpread.mul(3.2); // (m) on cherche ce qui cache jusqu'à 3,2 m devant
      const sum = float(0).toVar();
      const count = float(0).toVar();
      Loop(BLOCKERS, ({ i }) => {
        const d = vogelDiskSample(i, BLOCKERS, phi).mul(reach).mul(toUV).toVar();
        const at = c.xy.add(d);
        const z = textureLoad(depthTexture, ivec2(at.mul(size).clamp(vec2(0), size.sub(1)))).r.toVar();
        const here = c.z.add(d.dot(slope).min(0)).sub(d.length().mul(steep).mul(0.12)).toVar();
        If(z.lessThan(here), () => {
          sum.addAssign(here.sub(z));
          count.addAssign(1);
        });
      });
      const lit = float(1).toVar();
      If(count.greaterThan(0), () => {
        const gap = sum.div(count).mul(u.uExtent.z); // (m)
        const r = gap.mul(u.uSpread).clamp(0.016, reach).toVar();
        lit.assign(0);
        Loop(TAPS, ({ i }) => {
          const d = vogelDiskSample(i, TAPS, phi).mul(r).mul(toUV).toVar();
          const here = c.z.add(d.dot(slope).min(0)).sub(d.length().mul(steep).mul(0.12));
          lit.addAssign(texture(depthTexture, c.xy.add(d)).compare(here));
        });
        lit.divAssign(TAPS);
      });
      return lit;
    })();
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

/** Relief d'une hauteur h (m) lue à l'écran, sur la normale géométrique. */
export const embossed = (h) => {
  const [px, py] = [dFdx(positionView), dFdy(positionView)];
  const n = normalView;
  const [r1, r2] = [cross(py, n), cross(n, px)];
  const det = px.dot(r1);
  return unit(n.mul(det.abs()).sub(r1.mul(dFdx(h)).add(r2.mul(dFdy(h))).mul(sign(det))), 1e-12);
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
    const foot = smoothstep(2.6, 0, p.y).mul(c.stain.mul(0.7).add(0.3));
    const tone = c.tone.mul(0.95).add(0.36).mul(hash(1).mul(0.16).add(0.92)).mul(c.broad.mul(0.35).add(0.8)).mul(drip.mul(-0.16).add(1)).mul(foot.mul(-0.35).add(1));
    return {
      color: materialColor.mul(tone).mul(seam.mul(-0.55).add(1)).mul(hole.mul(-0.75).add(1)),
      rough: materialRoughness.add(c.grain.oneMinus().mul(0.25)).sub(c.stain.sub(0.5).mul(0.2)).clamp(0.3, 1),
      normal: embossed(c.height.mul(0.004).sub(seam.mul(0.006)).sub(hole.mul(0.01)).add(hash(2).mul(0.002))),
    };
  });
  return Object.assign(material, { colorNode: r.color, roughnessNode: r.rough, normalNode: r.normal });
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
      color: materialColor.mul(tone),
      rough: materialRoughness.add(worn.sub(0.45).mul(0.34)).add(c.grain.oneMinus().mul(0.2)).sub(oil.mul(0.14)).add(joint.mul(0.4)).clamp(0.1, 1),
      normal: embossed(c.height.mul(0.0012).sub(joint.mul(0.004)).add(c.broad.mul(0.004))),
    };
  });
  return Object.assign(material, { colorNode: r.color, roughnessNode: r.rough, normalNode: r.normal });
}

/**
 * Verre dépoli d'une verrière, éclairé par le jour : plus clair vers le ciel, sali vers les fers,
 * carreau par carreau d'une nuance. u : { uDay } (couleur × intensité) ; `size` : largeur et hauteur d'un carreau (m).
 */
export function skylight(u, map, size, side = false) {
  const material = new NodeMaterial();
  material.fog = true;
  material.lights = false;
  const p = side ? positionWorld.zy : positionWorld.xy;
  const pane = vec2(...size);
  const cell = floor(p.div(pane));
  const f = fract(p.div(pane)).sub(0.5).abs().mul(2);
  const h = fract(sin(cell.dot(vec2(41.3, 289.1))).mul(43758.5453));
  const dirt = texture(map, p.div(3.1)).r;
  const rim = max(f.x, f.y).pow(9);
  const level = h.mul(0.16).add(0.86).mul(dirt.mul(0.5).add(0.68)).mul(rim.mul(-0.4).add(1)).mul(smoothstep(-2, 16, positionWorld.y).mul(0.5).add(0.6));
  material.colorNode = u.uDay.mul(level);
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
  const px = min(max(float(16).div(max(distance, 0.05)), 1.6), 2.3).mul(seed.mul(0.5).add(0.75));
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
  const base = 0.45;
  let beams = vec3(0);
  for (let i = 0; u[`uApex${i}`]; i++) {
    const apex = u[`uApex${i}`];
    const v = p.sub(apex.xyz);
    const c = v.dot(u[`uAxis${i}`]).div(max(length(v), 1e-3));
    beams = beams.add(u[`uTint${i}`].mul(smoothstep(apex.w, mix(apex.w, 1, 0.6), c)));
  }
  const lit = vec3(0.75, 0.85, 1).mul(base).add(beams.div(beams.add(1)).mul(base * 1.8));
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
      const a = u.uLevel.mul(rings.mul(0.75).add(0.25)).mul(pow(along.oneMinus(), 1.6));
      return vec4(u.uColor.mul(a).mul(1.6), 1);
    },
    options,
  );
}
