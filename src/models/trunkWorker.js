// Fil de calcul des essais de tracé du réseau de tapis (voir trunks.js et core/trunkPool.js).

import { drain } from '../core/util.js';
import { exploreSteps, gridOf } from './trunks.js';

let job = null;

self.onmessage = ({ data }) => {
  if (data.job) {
    job = { ...data.job, floor: gridOf(data.job.floor) };
    return;
  }
  const attempt = drain(exploreSteps(job, data.ti, data.oi));
  self.postMessage({ ticket: data.ticket, attempt }, [attempt.blocked.buffer, attempt.pipes.buffer]);
};
