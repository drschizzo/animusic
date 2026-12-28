// Fil de calcul de la chute finale (voir cascade.js).

import { simulateCascade, thickness } from './cascade.js';
import { tinkle } from './tinkle.js';

self.onmessage = ({ data }) => {
  const { tris, volume } = data;
  const run = simulateCascade(data, {}, (f) => self.postMessage({ progress: f }));
  const dense = thickness(tris, volume);
  const { bounds, start, pitches } = data;
  const sound = tinkle({ hits: run.hits, from: run.from, length: (run.frames - 1) / run.rate, pitches, radius: start.grown, half: (bounds[1] - bounds[0]) / 2 });
  self.postMessage({ run, dense, sound }, [run.track.buffer, run.glow.buffer, run.hits.buffer, dense.buffer, sound.left.buffer, sound.right.buffer]);
};
