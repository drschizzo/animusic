// Moteur de rendu : WebGPURenderer, sur WebGPU quand l'adaptateur le permet, sinon sur son
// moteur WebGL 2. Les deux exécutent les mêmes matériaux et la même chaîne d'effets, écrits
// en nœuds TSL (nodes.js, postfxNodes.js) : il n'y a qu'une version de chaque effet.
//
//   (par défaut)  WebGPU si l'adaptateur accepte la passe de scène, sinon WebGL 2
//   ?webgl        moteur WebGL 2 forcé (essais)
//   ?raw          scène « brute » : matériaux, lumières et ombres, sans post-traitement
//                 ni sonde de reflets (pour comparer)
//
// Hors navigateur (tests, outils sous Node), les matériaux à nœuds sont créés de même,
// sans moteur de rendu.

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

/** Retouches de matériaux et effets en TSL. */
export const nodes = await import('./nodes.js');

/** Uniformes pilotés par les vues ({ nom: { value } }), en nœuds uniformes. */
export const shared = (spec) => nodes.uniforms(spec);

/** Moteur de rendu, déjà initialisé (null hors navigateur). */
export const gpuRenderer = browser ? await createRenderer() : null;
nodes.useRenderer(gpuRenderer);

/** Scène brute : demandée (?raw), ou chaîne d'effets impossible (WebGL 2 sans assez de tampons). */
export const RAW = params.has('raw') || (gpuRenderer !== null && !WEBGPU && drawBuffers(gpuRenderer) < SCENE_TARGETS);

/** Chaîne d'effets en nœuds (null en scène brute ou hors navigateur). */
export const NodePostFX = gpuRenderer && !RAW ? (await import('./postfxNodes.js')).PostFX : null;

async function createRenderer() {
  const { WebGPURenderer } = await import('three/webgpu');
  const renderer = new WebGPURenderer({
    antialias: true,
    powerPreference: 'high-performance',
    forceWebGL: !WEBGPU,
    ...(WEBGPU && { requiredLimits: { maxColorAttachmentBytesPerSample: attachmentBytes } }),
  });
  await renderer.init();
  return renderer;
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
