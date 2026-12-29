// Un seul envoi par image au processeur graphique. three envoie chaque passe à part : une soixantaine de tampons de commandes
// par image, que Metal ouvre, ferme et enchaîne un à un. Ici, les commandes attendent la fin de l'image et partent ensemble.
//
// Ce qu'on écrit dans un tampon (`writeBuffer`) prend effet avant l'envoi suivant. Réécrire un tampon qu'une passe en attente
// doit lire changerait donc cette passe après coup : dans ce cas, et lui seul, ce qui attend part d'abord.

/** Compteurs de la dernière image (outils de mesure). */
export const stats = { flushes: 0, held: 0, reasons: {} };

export function oneSubmit(renderer) {
  const device = renderer.backend?.isWebGPUBackend && renderer.backend.device;
  if (!device) return null;
  const { queue } = device;
  const submit = queue.submit.bind(queue);
  let held = []; // commandes en attente
  let age = 1; // change à chaque envoi : un tampon marqué de l'âge courant est lu par une commande en attente
  let queued = false;
  const state = { on: true, flush };

  function flush() {
    if (!held.length) return;
    const list = held;
    held = [];
    age++;
    stats.flushes++;
    stats.held += list.length;
    submit(list);
  }
  const used = (owner, buffer) => {
    if (buffer.__by === owner) return;
    buffer.__by = owner;
    owner.push(buffer);
  };

  // Ce que lit chaque commande : par ses liaisons, ses sommets, ses index.
  const createBindGroup = device.createBindGroup;
  device.createBindGroup = function (descriptor) {
    const group = createBindGroup.call(this, descriptor);
    const buffers = [];
    for (const { resource } of descriptor.entries) if (resource.buffer) buffers.push(resource.buffer);
    group.__buffers = buffers;
    return group;
  };
  const createCommandEncoder = device.createCommandEncoder;
  device.createCommandEncoder = function (descriptor) {
    const encoder = createCommandEncoder.call(this, descriptor);
    encoder.__reads = [];
    return encoder;
  };
  const watch = (proto, name, note) => {
    const own = proto[name];
    proto[name] = function (...args) {
      const made = own.apply(this, args);
      note(this, args, made);
      return made;
    };
  };
  for (const begin of ['beginRenderPass', 'beginComputePass']) watch(GPUCommandEncoder.prototype, begin, (encoder, _, pass) => (pass.__reads = encoder.__reads));
  watch(GPUCommandEncoder.prototype, 'copyBufferToBuffer', (encoder, args) => encoder.__reads && args.forEach((a) => a instanceof GPUBuffer && used(encoder.__reads, a)));
  watch(GPUCommandEncoder.prototype, 'finish', (encoder, _, commands) => (commands.__reads = encoder.__reads));
  for (const { prototype } of [GPURenderPassEncoder, GPUComputePassEncoder]) {
    const own = prototype.setBindGroup;
    prototype.setBindGroup = function (index, group, ...rest) {
      const reads = this.__reads;
      const buffers = group?.__buffers;
      if (reads && buffers) for (let i = 0; i < buffers.length; i++) used(reads, buffers[i]);
      return own.call(this, index, group, ...rest);
    };
  }
  watch(GPURenderPassEncoder.prototype, 'setVertexBuffer', (pass, args) => pass.__reads && args[1] && used(pass.__reads, args[1]));
  watch(GPURenderPassEncoder.prototype, 'setIndexBuffer', (pass, args) => pass.__reads && used(pass.__reads, args[0]));

  queue.submit = (commands) => {
    if (!state.on) return flush(), submit(commands);
    for (const c of commands) {
      if (!c.__reads) return flush(), submit(commands);
      for (const b of c.__reads) b.__held = age;
      held.push(c);
    }
    // Filet : rien ne reste en attente au-delà de la tâche en cours (image de l'écran, chargement).
    if (!queued) {
      queued = true;
      queueMicrotask(() => {
        queued = false;
        flush();
      });
    }
  };
  const because = (why) => {
    if (!held.length) return;
    stats.reasons[why] = (stats.reasons[why] ?? 0) + 1;
    flush();
  };
  const writeBuffer = queue.writeBuffer;
  queue.writeBuffer = function (buffer, ...rest) {
    if (buffer.__held === age) because(`écrit ${buffer.size}`);
    return writeBuffer.call(this, buffer, ...rest);
  };
  // Le reste est rare : on ne cherche pas à savoir qui lit quoi.
  for (const name of ['writeTexture', 'copyExternalImageToTexture', 'onSubmittedWorkDone']) {
    const own = queue[name];
    queue[name] = function (...args) {
      because(name);
      return own.apply(this, args);
    };
  }
  for (const [proto, names] of [[GPUBuffer.prototype, ['destroy', 'mapAsync']], [GPUTexture.prototype, ['destroy']]])
    for (const name of names) {
      const own = proto[name];
      proto[name] = function (...args) {
        because(name);
        return own.apply(this, args);
      };
    }
  return state;
}
