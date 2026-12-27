// Accès au fonctionnement interne de three.js, regroupés ici. Ils ne font pas partie de
// l'API publique : une montée de version peut les casser sans erreur visible. La version
// de three est donc figée (package.json) et `checkInternals` vérifie au démarrage que
// chaque point d'accroche existe encore (le test de fumée échoue sinon).

/** Version de three pour laquelle ces accès ont été écrits et vérifiés. */
export const THREE_VERSION = '187';

/**
 * Vérifie les points d'accroche utilisés plus bas. Signale par console.error (que le test
 * de fumée relève) tout ce qui a disparu ou changé de forme.
 */
export function checkInternals(renderer, REVISION) {
  const problems = [];
  if (REVISION !== THREE_VERSION) problems.push(`three r${REVISION} au lieu de r${THREE_VERSION}`);
  const pipelines = renderer?._pipelines;
  if (renderer?.isWebGPURenderer && (typeof pipelines?.getForRender !== 'function' || typeof pipelines?.updateForRender !== 'function'))
    problems.push('Pipelines.getForRender / updateForRender introuvables');
  if (renderer?.isWebGPURenderer && (typeof pipelines?._releasePipeline !== 'function' || typeof pipelines?._releaseProgram !== 'function'))
    problems.push('Pipelines._releasePipeline / _releaseProgram introuvables');
  for (const p of problems) console.error(`threeInternals : ${p} (voir src/threeInternals.js)`);
  return problems;
}

/**
 * Garde les programmes compilés d'un morceau à l'autre. three détruit un pipeline dès que plus aucun
 * objet ne s'en sert : vider la scène les jetait tous, et le morceau suivant (ou le même) en
 * recompilait près de deux cents, pour dix secondes. Les scènes partagent leurs matières : on les garde.
 * Un pipeline n'est repris que pour un code identique, au caractère près. (Garder aussi
 * `nodeBuilderCache` ferait gagner deux secondes de plus, mais ses liaisons désignent les textures
 * et les nœuds de la scène d'avant : pas fait, faute d'avoir vérifié que c'est sans danger.)
 */
export function keepPrograms(renderer) {
  const pipelines = renderer._pipelines;
  if (!renderer.backend?.isWebGPUBackend || !pipelines) return;
  pipelines._releasePipeline = () => {};
  pipelines._releaseProgram = () => {};
}

/**
 * Pendant `run`, chaque pipeline de rendu nouveau est demandé de façon asynchrone
 * (createRenderPipelineAsync) au lieu d'être compilé sur le fil principal du processus GPU ;
 * un dessin dont le pipeline n'est pas prêt est sauté. Les promesses de compilation sont
 * ajoutées à `pending`. Voir Stage.warmUp.
 */
export async function withAsyncPipelines(renderer, pending, run) {
  // Moteur WebGL 2 de WebGPURenderer : ses programmes compilés en parallèle sont parfois
  // détruits avant d'être prêts, et leur promesse ne se résout jamais (rodage sans fin).
  // On y compile donc directement, derrière l'écran de chargement.
  if (!renderer.backend?.isWebGPUBackend) return run();
  const pipelines = renderer._pipelines;
  const update = pipelines.updateForRender;
  pipelines.updateForRender = (renderObject) => pipelines.getForRender(renderObject, pending);
  try {
    return await run();
  } finally {
    pipelines.updateForRender = update;
  }
}
