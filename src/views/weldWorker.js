// Fil de calcul de la soudure des sommets (voir weld.js).

import { weldArrays } from './weldCore.js';

self.onmessage = ({ data: { attributes, index, count } }) => {
  const welded = weldArrays(attributes, index, count);
  self.postMessage(welded, welded ? [...welded.arrays.map((a) => a.buffer), welded.index.buffer] : []);
};
