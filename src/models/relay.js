// Relais en vol (voir planPasses, mécanisme « relay ») : module pur, sans Three.js.
//
// Une tourelle au sol tire la bille presque à la verticale vers une palette suspendue ; la
// palette la renvoie (choc élastique) vers sa cible. Les palettes d'un groupe de cibles pendent
// en couronne sous un lustre, porté par une potence plantée derrière la tourelle. Un seul relais
// par trajectoire.

import { GRAVITY } from './ballistics.js';

/**
 * Cibles par lustre au plus (essais successifs) ; hauteurs essayées du moyeu ; rayons essayés de
 * la couronne ; chute des palettes sous le moyeu (bas, haut de la vague) ; ouverture de la
 * couronne (rad, face à la rangée) ; hauteurs de la rotule de la tourelle ; recul de la potence
 * derrière la tourelle ; palette (rayon, épaisseur) ; jeu entre pièces et billes ; incidence
 * minimale sur la palette (cosinus).
 */
export const RELAY = {
  per: [8, 6, 4],
  hubHeights: [4.6, 5.0, 4.2, 3.8],
  rings: [0.5, 0.65, 0.8],
  drop: [0.3, 0.75],
  arc: 2.4,
  turretHeights: [1.4, 1.8],
  gallows: 0.6,
  // Recul du moyeu derrière la tourelle (la tourelle est en avant, côté cible).
  lead: [0.9, 1.3, 0.6],
  paddle: 0.085,
  plate: 0.016,
  clear: 0.045, // les mains des billotes débordent de la bille
  incidence: 0.3,
  hubR: 0.09,
};

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Tir de la tourelle (rotule `pivot`, fût `barrel`) vers la palette, la bille y arrivant au
 * point `at` avec la vitesse |v0| de son lob (choc élastique : la vitesse se conserve), puis
 * renvoyée selon `v0`. Renvoie { from, v, T, at, normal, dir } (bouche, vitesse de sortie, durée
 * de la montée, point de renvoi, normale de la palette, axe du fût), ou null.
 */
export function relayKick(pivot, barrel, at, v0) {
  const s = len(v0);
  let dir = unit(sub(at, pivot));
  let out = null;
  for (let it = 0; it < 30; it++) {
    const from = [pivot[0] + dir[0] * barrel, pivot[1] + dir[1] * barrel, pivot[2] + dir[2] * barrel];
    const D = sub(at, from);
    // |v_arrivée| = s : (g²/4)u² − (s² + g·Dy)u + |D|² = 0, u = T² ; la plus petite racine (tir direct).
    const b = s * s + GRAVITY * D[1];
    const disc = b * b - GRAVITY * GRAVITY * dot(D, D);
    if (disc < 0) return null;
    const T = Math.sqrt((b - Math.sqrt(disc)) / (GRAVITY * GRAVITY / 2));
    if (!(T > 0.02)) return null;
    const v = [D[0] / T, D[1] / T + (GRAVITY * T) / 2, D[2] / T];
    dir = unit(v);
    const vIn = [v[0], v[1] - GRAVITY * T, v[2]];
    out = { from, v, T, at, vIn, dir };
  }
  const normal = unit(sub(v0, out.vIn));
  // Choc franc : la bille arrive sur la palette, pas en la frôlant.
  if (-dot(unit(out.vIn), normal) < RELAY.incidence) return null;
  // Fût vérifié après la dernière itération : la bouche est bien dans son axe.
  const from = [pivot[0] + out.dir[0] * barrel, pivot[1] + out.dir[1] * barrel, pivot[2] + out.dir[2] * barrel];
  if (len(sub(from, out.from)) > 1e-3) return null;
  return { from: out.from, v: out.v, T: out.T, at, normal, dir: out.dir };
}

/**
 * Plaque d'une palette : son centre (derrière la bille au point de renvoi, face tangente), la
 * direction « haut » dans son plan, et le point d'attache de sa tige (bord haut, derrière).
 */
export function paddlePlate(at, normal, ballRadius) {
  const center = at.map((v, m) => v - normal[m] * (ballRadius + 0.003 + RELAY.plate / 2));
  // « Haut » dans le plan de la palette (palette presque à plat : vers l'arrière de sa normale).
  const ny = normal[1];
  const upIn = Math.abs(ny) < 0.97 ? unit([0, 1, 0].map((v, m) => v - ny * normal[m])) : unit([-normal[0], 0, -normal[2]].map((v) => v || 1e-6));
  const hook = center.map((v, m) => v + upIn[m] * (RELAY.paddle - 0.012) - normal[m] * (RELAY.plate / 2 + 0.012));
  return { center, upIn, hook };
}

/** Distance du point p au segment [a, b]. */
export function segDist(p, a, b) {
  const ab = sub(b, a);
  const ap = sub(p, a);
  const L2 = dot(ab, ab);
  const f = L2 > 0 ? Math.max(0, Math.min(1, dot(ap, ab) / L2)) : 0;
  return Math.hypot(ap[0] - ab[0] * f, ap[1] - ab[1] * f, ap[2] - ab[2] * f);
}
