// Fil de calcul de la chute finale (voir cascade.js).

import { simulateCascade, thickness } from './cascade.js';

self.onmessage = ({ data }) => {
  const { tris, volume } = data;
  const run = simulateCascade(data, {}, (f) => self.postMessage({ progress: f }));
  const dense = thickness(tris, volume);
  self.postMessage({ run, dense }, [run.track.buffer, run.glow.buffer, run.hits.buffer, dense.buffer]);
};
