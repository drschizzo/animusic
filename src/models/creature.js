// Billotes : les billes vivantes.
//
// Une billote est une bille : même rayon, même trajectoire, même instant de frappe. Seule son
// humeur s'ajoute, et elle se lit dans la chorégraphie, comme la position : pas de hasard ni
// d'état, un même instant donne toujours la même mine.
// Elles sont gentiment nigaudes : yeux inégaux qui louchent, paupières tombantes, deux dents.
//   - Avant sa note : yeux écarquillés, bouche grande ouverte, bras qui moulinent.
//   - Au choc : yeux plissés, le temps que le corps s'écrase (squash.js) ; puis elle est sonnée,
//     les pupilles tournent, avec un grand sourire.
//   - Sur les tapis : la bille brute dort, la cabine de peinture la réveille en sursaut ; après la
//     note elle rentre avec le sourire, et se rendort quand le bac la décape.
//   - Le reste du temps : l'air ahuri, elle cligne d'un œil puis de l'autre.
// La houppe, les bras et les pieds dépassent de la bille : ils ne sortent qu'à l'air libre, et les
// bras et les pieds rentrent juste avant un choc.

export const SHUT_BEFORE = 0.055; // (s) les yeux se ferment juste avant le choc…
export const SHUT_AFTER = 0.13; // … et se rouvrent après
const WONDER = 0.45; // (s) avant la note, les yeux s'écarquillent
const HAPPY = 1.1; // (s) durée du sourire après la note
const BLINK = 0.17; // (s) durée d'un clignement
const DIZZY = 0.9; // (s) les pupilles tournent après le choc
const STARTLE = 0.9; // (s) sursaut au réveil
const DROOP = 0.22; // paupières au repos
const UNFOLD = 0.09; // (s) la houppe, les bras et les pieds sortent, ou rentrent

const clamp = (x) => Math.min(1, Math.max(0, x));
const ease = (x) => {
  const u = clamp(x);
  return u * u * (3 - 2 * u);
};
const hash = (a) => {
  const x = Math.sin(a * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};

/** Fermeture des paupières (0..1) d'un clignement spontané ; `id` décale chaque billote. */
export function blink(id, t) {
  const h = hash(id);
  const period = 1.6 + 2.2 * h;
  const u = (((t + h * 17) % period) + period) % period;
  return u < BLINK ? Math.sin((Math.PI * u) / BLINK) : 0;
}

/**
 * Mine d'une billote.
 * @param out { lidL, lidR, sleep, grin, wide, tuft, limbs, odd, squint, dizzyX, dizzyY, flail } remplis ;
 *   odd (−1..1, jamais près de 0) : quel œil est le plus gros ; squint : loucherie
 * @param id nombre propre à la billote ; t instant musical
 * @param o since : temps depuis le dernier choc (Infinity : aucun) ; until : temps avant le
 *   prochain ; force 0..1 ; free, freeUntil : temps passé et restant à l'air libre ; grounded :
 *   posée sur une voie, sans bras ni pieds ; asleep 0..1 : sommeil ; woken : temps depuis le réveil ;
 *   glad 0..1 : sourire de fond ; room 0..1 : place autour d'elle pour les bras
 */
export function mood(out, id, t, { since = Infinity, until = Infinity, force = 0.5, free = Infinity, freeUntil = Infinity, grounded = false, asleep = 0, woken = Infinity, glad = 0.12, room = 1 }) {
  const shut = Math.max(until < SHUT_BEFORE ? ease(1 - until / SHUT_BEFORE) : 0, since < SHUT_AFTER ? 1 : ease(1 - (since - SHUT_AFTER) / 0.09));
  const wonder = Math.max(until < WONDER ? ease((1 - until / WONDER) * 1.8) : 0, woken >= 0 && woken < STARTLE ? ease(2.5 * (1 - woken / STARTLE)) : 0);
  const h = hash(id + 3.1);
  out.odd = (h < 0.5 ? -1 : 1) * (0.55 + 0.45 * hash(id + 7.7));
  out.squint = 2 * hash(id + 5.3) - 1;
  // Pas de clignement quand elle vise. Un œil se ferme un peu après l'autre.
  const droop = DROOP * (1 - wonder);
  const calm = wonder > 0.2 ? 0 : 1;
  out.lidL = Math.max(shut, asleep, droop * (1 - 0.5 * out.odd), calm * blink(id, t));
  out.lidR = Math.max(shut, asleep, droop * (1 + 0.5 * out.odd), calm * blink(id, t - 0.11));
  out.sleep = asleep;
  out.grin = Math.max(glad * (1 - asleep), since < HAPPY ? 1 - ease((since / HAPPY - 0.6) / 0.4) : 0) * (1 - wonder);
  out.wide = wonder * (0.6 + 0.4 * force);
  const dizzy = since < DIZZY ? 1 - since / DIZZY : 0;
  out.dizzyX = dizzy && dizzy * Math.cos(since * 17);
  out.dizzyY = dizzy && dizzy * Math.sin(since * 17);
  out.flail = t * 27 + h * 6;
  out.tuft = ease(Math.min(free, freeUntil) / UNFOLD);
  out.limbs = grounded ? 0 : ease(Math.min(free, freeUntil, since, until) / UNFOLD) * ease(room);
  return out;
}

/** Penchant du corps et du regard : la direction de la vitesse v, d'autant plus marquée qu'elle va vite. */
export function lean(out, v, k = 1) {
  const s = k / (Math.hypot(v[0], v[1], v[2]) + 2.5);
  for (let i = 0; i < 3; i++) out[i] = v[i] * s;
  return out;
}
