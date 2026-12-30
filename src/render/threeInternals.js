// Accès au fonctionnement interne de three.js, regroupés ici. Ils ne font pas partie de
// l'API publique : une montée de version peut les casser sans erreur visible. La version
// de three est donc figée (package.json) et `checkInternals` vérifie au démarrage que
// chaque point d'accroche existe encore (le test de fumée échoue sinon).

import { Frustum, Matrix4 } from 'three';
import { backend as abilities, grainOf } from './visibleRanges.js';
import { versionOfInstances } from './lod.js';
import { visibleFlocks } from './herds.js';
import { frameNow } from './worldPoses.js';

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
  if (renderer?.backend?.isWebGPUBackend && typeof renderer.backend._draw !== 'function') problems.push('WebGPUBackend._draw introuvable');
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
 * Les maillages qui portent `userData.ranges` (voir visibleRanges.js) ne dessinent que ce que la caméra
 * de la passe peut voir, et de loin leurs versions simplifiées (`geometry.userData.lean`, voir lod.js), comme
 * les maillages répétés. L'état de la passe (matière, liaisons, sommets) est posé une fois par `_draw` ;
 * les suites suivantes ne coûtent qu'un ordre de dessin chacune.
 */
export function drawVisibleRanges(renderer) {
  const backend = renderer.backend;
  if (!backend?.isWebGPUBackend || typeof backend._draw !== 'function') return;
  const draw = backend._draw;
  abilities.muted = true;
  const frustum = new Frustum();
  const view = new Matrix4();
  const grain = {};
  // (Une carte d'ombres se lit en moyenne sur plusieurs de ses points : un écart d'un point n'y paraît pas, quand l'image montre le tiers d'un pixel.)
  const grainFor = ({ camera, context, material }) => {
    grainOf(camera, context.height, grain);
    if (material.isShadowPassMaterial) grain.size *= 3;
    return grain;
  };
  const buffers = new WeakMap(); // versions → leur index, chez la carte graphique
  const leanIndex = (geometry, lean) => {
    let buffer = buffers.get(lean);
    if (!buffer) {
      buffer = backend.device.createBuffer({ label: 'versions simplifiées', size: lean.array.byteLength, usage: GPUBufferUsage.INDEX, mappedAtCreation: true });
      new Uint32Array(buffer.getMappedRange()).set(lean.array);
      buffer.unmap();
      buffers.set(lean, buffer);
      lean.array = null; // (la carte en a sa copie)
      geometry.addEventListener('dispose', () => {
        buffer.destroy();
        geometry.userData.lean = null;
      });
    }
    return buffer;
  };
  backend._draw = function (renderObject, info, data, pipeline, bindings, attributes, params, pass, sets, ...rest) {
    const { object, geometry, camera } = renderObject;
    const { ranges } = object.userData;
    const { lean } = geometry.userData;
    // (Fil de fer, tranche partielle ou index refait : dessin ordinaire.)
    if (ranges && params.vertexCount === ranges.total) {
      if (ranges.alone) ranges.place(0, object.matrixWorld);
      frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
      const n = ranges.select(frustum, grainFor(renderObject), lean, renderObject.material.isShadowPassMaterial === true);
      if (!n) return;
      const { split, starts, counts } = ranges;
      // (Aucune suite dans l'index du maillage : l'état est posé par un dessin vide.)
      params.firstVertex = split ? starts[0] : 0;
      params.vertexCount = split ? counts[0] : 0;
      draw.call(this, renderObject, info, data, pipeline, bindings, attributes, params, pass, sets, ...rest);
      for (let i = 1; i < split; i++) pass.drawIndexed(counts[i], params.instanceCount, starts[i], 0, 0);
      if (split === n) return;
      pass.setIndexBuffer(leanIndex(geometry, lean), 'uint32');
      sets.index = null;
      for (let i = split; i < n; i++) pass.drawIndexed(counts[i], params.instanceCount, starts[i], 0, 0);
      return;
    }
    if (object.userData.flocks && params.instanceCount === object.instanceMatrix.count) {
      frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
      const runs = visibleFlocks(object, frustum);
      if (!runs.length) return;
      const { vertexCount, firstVertex } = params;
      params.vertexCount = 0;
      draw.call(this, renderObject, info, data, pipeline, bindings, attributes, params, pass, sets, ...rest);
      for (const { first, count } of runs) geometry.index ? pass.drawIndexed(vertexCount, count, firstVertex, 0, first) : pass.draw(vertexCount, count, firstVertex, first);
      return;
    }
    const version = lean && object.isInstancedMesh && versionOfInstances(object, lean, grainFor(renderObject));
    if (version) {
      params.vertexCount = 0;
      draw.call(this, renderObject, info, data, pipeline, bindings, attributes, params, pass, sets, ...rest);
      pass.setIndexBuffer(leanIndex(geometry, lean), 'uint32');
      sets.index = null;
      pass.drawIndexed(version.count, params.instanceCount, version.start, 0, 0);
      return;
    }
    draw.call(this, renderObject, info, data, pipeline, bindings, attributes, params, pass, sets, ...rest);
  };
}

/** Les branches de la scène où rien ne se dessine en propre (pools.js, `sleep`) ne sont plus parcourues à chaque passe. */
export function skipAsleep(renderer) {
  const pipeline = renderer.drawingPipeline;
  if (typeof pipeline?.project !== 'function') return;
  const project = pipeline.project;
  pipeline.project = function (object, ...rest) {
    if (object.userData.asleep !== true) project.call(this, object, ...rest);
  };
}

/**
 * Réglages d'un objet (couleurs, matrices) envoyés d'un bloc. three n'envoie que ceux qui ont changé, chacun par un ordre à
 * lui : deux mille cinq cents ordres d'une dizaine d'octets par image, qui coûtaient bien plus que les octets épargnés.
 * Les tableaux (`uniformArray`), eux, repartaient à chaque dessin sans qu'on regarde s'ils avaient changé.
 */
export function groupUniformWrites(renderer) {
  const backend = renderer.backend;
  if (!backend?.isWebGPUBackend || typeof backend.updateBinding !== 'function') return;
  const update = backend.updateBinding;
  backend.updateBinding = function (binding) {
    const { updateRanges: ranges, buffer: array } = binding;
    const { buffer } = this.get(binding);
    if (binding.isNodeUniformBuffer && ranges.length === 0 && array.length <= 64 && buffer) {
      const { sent } = binding;
      if (sent?.buffer === buffer) {
        let i = array.length;
        while (i > 0 && sent.array[i - 1] === array[i - 1]) i--;
        if (i === 0) return;
        sent.array.set(array);
      } else binding.sent = { buffer, array: array.slice() };
    }
    if (!(ranges?.length > 1) || !ArrayBuffer.isView(array) || !buffer) return update.call(this, binding);
    const { start } = ranges[0];
    const last = ranges[ranges.length - 1];
    this.device.queue.writeBuffer(buffer, start * array.BYTES_PER_ELEMENT, array, start, last.start + last.count - start);
  };
}

/**
 * Matrices de l'image d'avant (flou de mouvement) : three recopie puis renvoie toute la réserve de chaque série répétée, même
 * quand une centaine de places vivent sur treize mille. Cela faisait plus de la moitié de ce qu'une image envoie à la carte
 * graphique. Ici, seules partent celles qui se dessinent, et rien quand la série n'a pas bougé.
 */
export function leanPrevious(root) {
  root.traverse((mesh) => {
    const matrices = mesh.isInstancedMesh && mesh.instanceMatrix;
    if (!matrices || Object.hasOwn(matrices, 'clone')) return;
    // (three garde la copie qu'il tire de `clone`, et y recopie les matrices par `array.set` après chaque dessin.)
    matrices.clone = function () {
      const previous = Object.getPrototypeOf(this).clone.call(this);
      const { array } = previous;
      const copy = array.set;
      let last = 0;
      previous.version = -1;
      previous.drawnAt = 0;
      matrices.previous = previous; // (voir inView.js)
      array.set = (from) => {
        const n = mesh.count * 16;
        previous.drawnAt = frameNow();
        if (previous.version === matrices.version && n <= last) return;
        last = n;
        copy.call(array, n < from.length ? from.subarray(0, n) : from);
        previous.clearUpdateRanges();
        if (n < from.length) previous.addUpdateRange(0, n);
      };
      return previous;
    };
  });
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
