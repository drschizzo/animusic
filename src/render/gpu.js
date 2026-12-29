// Moteur de rendu : WebGPURenderer, sur WebGPU quand l'adaptateur le permet, sinon sur son
// moteur WebGL 2. Les deux exécutent les mêmes matériaux et la même chaîne d'effets, écrits
// en nœuds TSL (nodes.js, postfxNodes.js) : il n'y a qu'une version de chaque effet.
//
//   (par défaut)  WebGPU si l'adaptateur accepte la passe de scène, sinon WebGL 2
//   ?webgl        moteur WebGL 2 forcé (essais)
//   ?sdr          canevas 8 bits même sur un écran HDR (pas d'option HDR)
//   ?forward      ombre de la lumière d'ensemble calculée dans chaque matière, comme en WebGL 2 (pour comparer)
//   ?raw          scène « brute » : matériaux, lumières et ombres, sans post-traitement
//                 ni sonde de reflets (pour comparer)
//
// Hors navigateur (tests, outils sous Node), les matériaux à nœuds sont créés de même,
// sans moteur de rendu.

import { useBakery } from './bakery.js';
import { oneSubmit } from './oneSubmit.js';
import { drawVisibleRanges, groupUniformWrites, keepPrograms, skipAsleep } from './threeInternals.js';

const browser = typeof window !== 'undefined' && typeof document !== 'undefined';
const params = browser ? new URLSearchParams(location.search) : new URLSearchParams();

// La passe de scène (postfxNodes.js) écrit six cibles, 40 octets par pixel : au-delà des 32
// garantis par WebGPU (il faut un adaptateur qui en permet davantage), et six tampons de
// dessin en WebGL 2 (huit sur presque toutes les cartes, quatre garantis).
const SCENE_BYTES = 40;
const SCENE_TARGETS = 6;
const wanted = browser && !params.has('webgl');
const adapter = wanted ? await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }) : null;
const attachmentBytes = adapter?.limits.maxColorAttachmentBytesPerSample ?? 0;
/** Moteur WebGPU (sinon, WebGL 2). */
export const WEBGPU = attachmentBytes >= SCENE_BYTES;
if (wanted && !WEBGPU) console.warn('WebGPU absent ou trop limité sur cette machine : moteur WebGL 2.');

/**
 * Écran capable d'afficher plus lumineux que le blanc (HDR / EDR) au démarrage. Le canevas
 * est alors en flottants 16 bits : la sortie peut dépasser 1, et l'HDR s'active ou se coupe
 * ensuite sans rien recompiler (seul le mode du canevas change, voir setCanvasHDR).
 */
const hdrScreen = () => browser && matchMedia('(dynamic-range: high)').matches;
export const HDR_CANVAS = WEBGPU && hdrScreen() && !params.has('sdr');

/** Retouches de matériaux et effets en TSL. */
export const nodes = await import('./nodes.js');

/** Uniformes pilotés par les vues ({ nom: { value } }), en nœuds uniformes. */
export const shared = (spec) => nodes.uniforms(spec);

/** Moteur de rendu, déjà initialisé (null hors navigateur). */
export const gpuRenderer = browser ? await createRenderer() : null;
nodes.useRenderer(gpuRenderer);
useBakery(gpuRenderer);

/** Scène brute : demandée (?raw), ou chaîne d'effets impossible (WebGL 2 sans assez de tampons). */
export const RAW = params.has('raw') || (gpuRenderer !== null && !WEBGPU && drawBuffers(gpuRenderer) < SCENE_TARGETS);

/** Chaîne d'effets en nœuds (null en scène brute ou hors navigateur). */
export const NodePostFX = gpuRenderer && !RAW ? (await import('./postfxNodes.js')).PostFX : null;

async function createRenderer() {
  const { WebGPURenderer, HalfFloatType } = await import('three/webgpu');
  const renderer = new WebGPURenderer({
    antialias: true,
    powerPreference: 'high-performance',
    forceWebGL: !WEBGPU,
    ...(HDR_CANVAS && { outputType: HalfFloatType }),
    ...(WEBGPU && { requiredLimits: { maxColorAttachmentBytesPerSample: attachmentBytes } }),
  });
  await renderer.init();
  renderer.batch = oneSubmit(renderer);
  plainShadows(renderer);
  keepPrograms(renderer);
  drawVisibleRanges(renderer);
  groupUniformWrites(renderer);
  skipAsleep(renderer);
  return renderer;
}

/**
 * Ombres sans couleur. Pour découper l'ombre des matières trouées, three évalue dans la carte
 * d'ombres le canal alpha de `colorNode` : chaque matière opaque y traînait donc tout son graphe
 * (grain, patine, usure), avec un programme à elle. La moitié des programmes d'une scène, et du
 * calcul à chaque carte d'ombres, pour un alpha toujours égal à 1.
 */
function plainShadows(renderer) {
  const nodesOf = renderer._getShadowNodes;
  if (typeof nodesOf !== 'function') return; // (interne à three : absent, on garde le comportement d'origine)
  renderer._getShadowNodes = function (material) {
    const made = nodesOf.call(this, material);
    const cut = material.transparent || material.alphaTest > 0 || material.alphaTestNode || material.alphaHash || material.maskNode || material.maskShadowNode || material.castShadowNode;
    if (!cut) made.colorNode = null;
    return made;
  };
}

/**
 * Canevas en HDR étendu (valeurs au-delà de 1 plus lumineuses que le blanc, jusqu'à la marge
 * de l'écran) ou en SDR (écrêtées à 1). Même format : les pipelines restent valables.
 * Renvoie l'état effectif (faux si le canevas n'est pas en flottants).
 */
export function setCanvasHDR(on) {
  if (!HDR_CANVAS || !gpuRenderer) return false;
  const context = gpuRenderer.domElement.getContext('webgpu');
  context.configure({
    device: gpuRenderer.backend.device,
    format: 'rgba16float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    alphaMode: 'opaque',
    toneMapping: { mode: on ? 'extended' : 'standard' },
  });
  return on;
}

/** Suit l'écran courant (fenêtre déplacée d'un écran à l'autre) : `onChange(capable)`. */
export function watchHDRScreen(onChange) {
  if (!browser) return;
  matchMedia('(dynamic-range: high)').addEventListener('change', (e) => onChange(e.matches));
}

function drawBuffers(renderer) {
  const gl = renderer.backend?.gl;
  return gl ? gl.getParameter(gl.MAX_DRAW_BUFFERS) : Infinity;
}

/** Nom du moteur effectivement utilisé, pour l'affichage. */
export function backendName(renderer) {
  const name = renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL 2';
  return RAW ? `${name} (brut)` : name;
}
