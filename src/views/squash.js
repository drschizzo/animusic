// Écrasement et étirement des billes (« squash and stretch » des films d'animation).
//
// Rien n'est simulé : la déformation se lit dans la chorégraphie, comme la position.
//   - En vol, la bille s'allonge dans le sens de sa vitesse (d'autant plus qu'elle va vite) ;
//     l'étirement s'efface juste avant un choc et juste après, pour que la bille touche ronde.
//   - Au choc, elle s'écrase le long de la direction du rebond (changement de vitesse), puis
//     oscille et s'amortit en quelques images. Le point de contact reste sur la surface : le
//     centre descend d'autant que la bille s'aplatit.
// Volume conservé : ce qu'un axe perd, les deux autres le regagnent. Amplitudes bornées pour
// que le renflement de côté reste dans le jeu des pièces (cornets, coupelles).

import * as THREE from 'three';
import { GRAVITY } from '../models/ballistics.js';

const SQUASH_PER_MS = 0.05; // écrasement par m/s de changement de vitesse
const SQUASH_MAX = 0.36;
const SQUASH_DECAY = 0.05; // (s) amortissement de l'oscillation
const SQUASH_PERIOD = 0.12; // (s) période de l'oscillation
const SQUASH_LIFE = 0.3; // (s) au-delà, la bille est ronde
const STRETCH_PER_MS = 0.045; // allongement par m/s de vitesse
const STRETCH_MAX = 0.32;
const STRETCH_EASE = 0.035; // (s) l'étirement s'efface à moins de ce temps d'un choc

/** Machine unique : ses billes sont d'acier et de laque, elles ne se déforment pas (voir Stage.build). */
export const elastic = { on: true };

const _a = new THREE.Matrix4();
const _b = new THREE.Matrix4();
const _n = new THREE.Vector3();

/** Mise à l'échelle k le long de l'axe unitaire a, volume conservé (1/√k sur les deux autres). */
function axisScale(m, a, k) {
  const s = 1 / Math.sqrt(k);
  const d = k - s;
  return m.set(
    s + d * a.x * a.x, d * a.x * a.y, d * a.x * a.z, 0,
    d * a.y * a.x, s + d * a.y * a.y, d * a.y * a.z, 0,
    d * a.z * a.x, d * a.z * a.y, s + d * a.z * a.z, 0,
    0, 0, 0, 1,
  );
}

/** Lissage 0 → 1 sur [0, w]. */
const ease = (x, w) => {
  const u = Math.min(1, Math.max(0, x / w));
  return u * u * (3 - 2 * u);
};

/**
 * Taux d'écrasement (0 = rond, > 0 aplati, < 0 allongé au rebond) `since` s après un choc
 * dont le changement de vitesse vaut `dv` m/s. `max` borne l'écrasement (bille dans une coupelle).
 */
export function squashAmount(since, dv, max = SQUASH_MAX) {
  if (since < 0 || since >= SQUASH_LIFE) return 0;
  const a = Math.min(max, SQUASH_PER_MS * dv);
  return a * Math.exp(-since / SQUASH_DECAY) * Math.cos((2 * Math.PI * since) / SQUASH_PERIOD);
}

/**
 * Matrice d'une bille déformée.
 * @param m matrice à remplir
 * @param p centre (tableau) ; r rayon de la bille
 * @param v vitesse (tableau, m/s)
 * @param flight 0..1 : part d'étirement permise (0 dans un tuyau, près d'un choc)
 * @param hit { since, normal: [x,y,z] unitaire, dv, max } dernier choc, ou null
 * @param scale échelle d'ensemble (1 en général)
 */
export function ballMatrix(m, p, r, v, flight, hit, scale = 1) {
  m.makeScale(scale, scale, scale);
  if (!elastic.on) return m.setPosition(p[0], p[1], p[2]);
  let x = p[0];
  let y = p[1];
  let z = p[2];
  const speed = Math.hypot(v[0], v[1], v[2]);
  if (flight > 0 && speed > 1e-3) {
    const k = 1 + Math.min(STRETCH_MAX, STRETCH_PER_MS * speed) * flight;
    m.premultiply(axisScale(_a, _n.set(v[0] / speed, v[1] / speed, v[2] / speed), k));
  }
  if (hit) {
    const a = squashAmount(hit.since, hit.dv, hit.max);
    if (a !== 0) {
      const k = 1 - a;
      _n.fromArray(hit.normal);
      m.premultiply(axisScale(_b, _n, k));
      // Le point de contact reste sur la surface frappée (seulement quand la bille s'aplatit).
      if (a > 0) {
        x -= _n.x * r * scale * a;
        y -= _n.y * r * scale * a;
        z -= _n.z * r * scale * a;
      }
    }
  }
  return m.setPosition(x, y, z);
}

const spins = new WeakMap(); // bille (ou frappe) → son orientation
const _s = new THREE.Vector3();
const _q = new THREE.Quaternion();
/**
 * Roulement d'une bille rigide de rayon r : elle tourne autour de l'axe horizontal en travers de sa course,
 * d'un tour par circonférence parcourue ; portée à la verticale, elle ne tourne pas. L'orientation
 * se cumule d'une image à l'autre (un saut dans le morceau la laisse telle quelle). Tourne la matrice `m`.
 */
export function rolling(m, key, v, r, t) {
  let s = spins.get(key);
  if (!s) {
    // À sa naissance, une orientation quelconque : deux voisines ne se ressemblent pas.
    const a = p2(v, t);
    spins.set(key, (s = { q: new THREE.Quaternion().setFromEuler(new THREE.Euler(a * 7, a * 13, a * 5)), t }));
  }
  const dt = t - s.t;
  s.t = t;
  const flat = Math.hypot(v[0], v[2]);
  if (dt > 0 && dt < 0.1 && flat > 1e-3) s.q.premultiply(_q.setFromAxisAngle(_s.set(v[2] / flat, 0, -v[0] / flat), (flat * dt) / r)).normalize();
  const [x, y, z] = [m.elements[12], m.elements[13], m.elements[14]];
  return m.multiply(_a.makeRotationFromQuaternion(s.q)).setPosition(x, y, z);
}
const p2 = (v, t) => (Math.abs(Math.sin(t * 91.7 + v[0] * 13.1 + v[1] * 7.7 + v[2] * 3.3)) * 43.7) % 1;

/** Part d'étirement permise en vol, `t0` s après le départ et `t1` s avant l'arrivée. */
export const flightEase = (sinceStart, untilEnd) => Math.min(ease(sinceStart, STRETCH_EASE), ease(untilEnd, STRETCH_EASE));

/**
 * Choc d'une station de frappe (voir ballistics.js), mis en cache sur la station :
 * normale = direction du changement de vitesse, intensité = son module.
 */
export function stationImpacts(st) {
  if (st._squash) return st._squash;
  const unit = (d) => {
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    return [d[0] / l, d[1] / l, d[2] / l];
  };
  const diff = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dHit = diff(st.vOut, st.vIn);
  const hit = { normal: unit(dHit), dv: Math.hypot(...dHit) };
  let kick = null;
  if (st.kick) {
    // Palette de renvoi : la bille y arrive verticale (vitesse kick.v moins la gravité) et repart en v0.
    const arrive = [st.kick.v[0], st.kick.v[1] - GRAVITY * st.kick.T, st.kick.v[2]];
    const dKick = diff(st.v0, arrive);
    kick = { normal: unit(dKick), dv: Math.hypot(...dKick) };
  }
  return (st._squash = { hit, kick });
}
