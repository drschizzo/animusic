// Les plans sur la rosace (models/rosace.js), pour les deux réalisateurs : la machine unique (towerShots.js) et
// l'orchestre (director.js). Module pur. Tout est réglé dans le repère de la roue, puis porté dans la scène.

import { lerp } from './util.js';

const tan = (fov) => Math.tan((fov * Math.PI) / 360);
export const ROSE_LENS = { rose: 36, arm: 34 };

/** Du repère de la rosace (x vers sa droite vue de la salle, z vers la salle) à la scène. */
export function fromSite({ site }, [x, y, z]) {
  const [c, s] = [Math.cos(site.yaw), Math.sin(site.yaw)];
  return [site.x + c * x + s * z, y, site.z - s * x + c * z];
}

/**
 * @param kind 'rose' : le vitrail entier, dont on s'approche ; 'arm' : au ras du bras, là où les billes se posent
 * @param u avancement du plan, 0..1
 * @param lift { high : hauteur au-dessus de l'axe ('rose') ; rise : au-dessus du bras, back : recul (m), least : hauteur minimale,
 *   take : combientième plan de cette sorte } (d'une fois à l'autre, le cadre change : revu à l'identique, il lassait)
 */
export function rosePose(rosace, kind, u, aspect, { rise = 6.6, back = 6.4, least = 0, high = 0.9, take = 0 } = {}) {
  const { center: c, arm, R, side } = rosace;
  let [target, position] = [];
  if (kind === 'arm') {
    // Les billes descendent leurs rigoles et se posent, l'une après l'autre.
    const along = (take % 2 ? lerp(0.92, 0.5, u) : lerp(0.4, 0.86, u)) * R;
    if (take % 2 === 0) back *= 0.8;
    target = [c[0] + Math.cos(arm) * along, c[1] + Math.sin(arm) * along + 0.15, c[2] + 0.2];
    position = [target[0] + side * lerp(1.9, 0.9, u), Math.max(least, target[1] + rise), target[2] + lerp(back, back - 0.6, u)];
  } else if (take % 2 === 0) {
    // En lumière rasante : du côté libre, presque dans le plan du verre, les billes en perles jusqu'au bras.
    const dist = ((R + 0.7) / tan(ROSE_LENS.rose)) * lerp(0.7, 0.62, u) * Math.max(1, 1.2 / aspect);
    const a = side * lerp(1.02, 0.84, u);
    target = [c[0] + Math.cos(arm) * R * 0.3 + side * R * 0.12, c[1] + Math.sin(arm) * R * 0.3, c[2]];
    position = [target[0] + Math.sin(a) * dist, c[1] + high + 0.5, target[2] + Math.cos(a) * dist];
  } else {
    // Du côté libre, un peu plus haut que l'axe.
    const dist = ((R + 0.7) / tan(ROSE_LENS.rose)) * lerp(1.12, 0.98, u) * Math.max(1, 1.2 / aspect);
    const a = side * lerp(0.42, 0.2, u);
    target = [c[0], c[1] - R * 0.12, c[2]];
    position = [target[0] + Math.sin(a) * dist, c[1] + high, target[2] + Math.cos(a) * dist];
  }
  return { position: fromSite(rosace, position), target: fromSite(rosace, target), aperture: kind === 'arm' ? 0.22 : 0.14, fov: ROSE_LENS[kind], rose: kind };
}
