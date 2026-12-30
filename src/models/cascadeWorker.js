// Fil de calcul de la chute finale (voir cascade.js).

import { restAfter } from '../core/leisure.js';
import { cascadeSteps, thickness } from './cascade.js';
import { tinkle } from './tinkle.js';

const BURST = 6; // (ms) travail d'affilée
const EAR = 200; // (ms) pressé, il ne s'arrête que pour lire ses messages : le moindre repos en dure 4 (minimum du navigateur)
let due = 0; // instant (performance.now) où la chute doit être prête ; 0 : au plus tôt

self.onmessage = async ({ data }) => {
  if (data.left !== undefined) return void (due = data.left > 0 ? performance.now() + data.left * 1000 : 0);
  const { tris, volume } = data;
  const steps = cascadeSteps(data);
  let [run, worked, heard] = [null, 0, performance.now()];
  while (!run) {
    const from = performance.now();
    let [step, now] = [null, from];
    do {
      step = steps.next();
      now = performance.now();
    } while (!step.done && now - from < BURST);
    worked += now - from;
    if (step.done) {
      run = step.value;
      break;
    }
    const rest = restAfter(now - from, step.value, worked, due - now);
    if (rest < 2 && now - heard < EAR) continue;
    await new Promise((r) => setTimeout(r, rest));
    heard = performance.now();
  }
  const dense = thickness(tris, volume);
  const { bounds, start, pitches } = data;
  const sound = tinkle({ hits: run.hits, from: run.from, length: (run.frames - 1) / run.rate, pitches, radius: start.grown, half: (bounds[1] - bounds[0]) / 2 });
  self.postMessage({ run, dense, sound }, [run.track.buffer, run.glow.buffer, run.hits.buffer, dense.buffer, sound.left.buffer, sound.right.buffer]);
};
