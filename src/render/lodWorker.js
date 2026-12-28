// Fil de calcul des versions simplifiées (voir lod.js).

import { simplifyLots } from './lodCore.js';

self.onmessage = async ({ data }) => {
  const made = await simplifyLots(data).catch(() => null);
  self.postMessage(made, made ? [made.array.buffer] : []);
};
