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
// Elles forment une troupe de huit personnages (TROUPE) : même corps, mais chacun sa coiffure, sa
// tête et sa façon de vivre la note. L'identité tient à la note : une billote reste la même
// du tapis au cornet.
// La coiffure, les bras et les pieds dépassent de la bille : ils ne sortent qu'à l'air libre, et les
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

/** Les personnages ; `sway` : dandinement sur les tapis (1 : ordinaire). */
export const TROUPE = [
  { name: 'nigaud', sway: 1 }, // mouline des bras, finit sonné
  { name: 'trouillard', sway: 0.45 }, // tremble, se cache les yeux, risque un œil après
  { name: 'casse-cou', sway: 1.2 }, // fonce bras levés, fait des saltos
  { name: 'dormeur', sway: 0.7 }, // dort jusqu'au dernier moment, bâille, se rendort
  { name: 'vedette', sway: 0.35 }, // poings sur les hanches, prend la pose, clin d'œil
  { name: 'danseur', sway: 1.9 }, // ondule en vol, pirouette après la note
  { name: 'curieux', sway: 0.8 }, // un seul œil, qui regarde partout
  { name: 'farceur', sway: 1.4 }, // tire la langue, court dans le vide, éclate de rire
];
const [NIGAUD, TROUILLARD, CASSECOU, DORMEUR, VEDETTE, DANSEUR, CURIEUX, FARCEUR] = TROUPE.keys();

/** Personnage d'une billote. */
export const castOf = (id) => Math.min(TROUPE.length - 1, Math.floor(hash(id + 9.4) * TROUPE.length));

// Bras (armL, armR) : −1 pendant, 0 à l'horizontale, 1,3 en l'air. Au-delà, deux gestes, atteints sans
// saut : de 1,4 à 2,4 la main vient sur l'œil ; de −1 à −2 le poing se pose sur la hanche.
const HIDE = 2.4;
const HIPS = -2;
const mix = (a, b, k) => a + (b - a) * k;
/** 0 → 1 → 0 : monte à partir de a, redescend jusqu'à b, en w s. */
const window = (x, a, b, w = 0.1) => (x > a && x < b ? Math.min(ease((x - a) / w), ease((b - x) / w)) : 0);

/** Avancement 0..1 d'une figure sur un arc en l'air (a s depuis son départ, b s avant sa fin), 0 si l'arc est trop court. */
function figure(a, b, strikes) {
  const T = a + b;
  const from = 0.05;
  const to = T - (strikes ? 0.3 : 0.03); // avant une frappe, elle s'est remise face à la note
  return Number.isFinite(T) && to - from > 0.2 ? ease((a - from) / (to - from)) : 0;
}

/** Fermeture des paupières (0..1) d'un clignement spontané ; `id` décale chaque billote. */
export function blink(id, t) {
  const h = hash(id);
  const period = 1.6 + 2.2 * h;
  const u = (((t + h * 17) % period) + period) % period;
  return u < BLINK ? Math.sin((Math.PI * u) / BLINK) : 0;
}

/**
 * Mine d'une billote.
 * @param out { who, lidL, lidR, sleep, grin, wide, tuft, limbs, odd, squint, dizzyX, dizzyY, armL, armR,
 *   yaw, flip, roll, tongue } remplis ; who : rang dans TROUPE ; odd (−1..1, jamais près de 0) : quel
 *   œil est le plus gros ; squint : loucherie ; dizzyX, dizzyY : décalage des pupilles ; yaw, flip,
 *   roll (rad) : pirouette, salto, penchant ; tongue 0..1 : langue tirée
 * @param id nombre propre à la billote ; t instant musical
 * @param o since : temps depuis le dernier choc (Infinity : aucun) ; until : temps avant le
 *   prochain ; force 0..1 ; free, freeUntil : temps passé et restant à l'air libre ; grounded :
 *   posée sur une voie, sans bras ni pieds ; asleep 0..1 : sommeil ; woken : temps depuis le réveil ;
 *   glad 0..1 : sourire de fond ; room 0..1 : place autour d'elle pour les bras ;
 *   clear 0..1 : coiffure dégagée des tuyaux ; roll : dandinement
 *   de la voie ; who : personnage imposé
 */
export function mood(out, id, t, { since = Infinity, until = Infinity, force = 0.5, free = Infinity, freeUntil = Infinity, grounded = false, asleep = 0, woken = Infinity, glad = 0.12, room = 1, clear = 1, roll = 0, who = castOf(id) }) {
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
  const flail = t * 27 + h * 6;
  out.armL = 0.55 + 0.75 * Math.sin(flail - 1.1);
  out.armR = 0.55 + 0.75 * Math.sin(flail + 1.1);
  out.who = who;
  out.yaw = out.flip = out.tongue = 0;
  out.roll = roll * TROUPE[who].sway;
  out.tuft = ease(Math.min(free, freeUntil) / UNFOLD) * ease(clear);
  out.limbs = grounded ? 0 : ease(Math.min(free, freeUntil, since, until) / UNFOLD) * ease(room);
  if (who !== NIGAUD && asleep < 1) {
    const s = scene;
    s.t = t;
    s.h = h;
    s.since = since;
    s.until = until;
    s.woken = woken;
    s.awake = 1 - asleep;
    s.shut = shut;
    // Elle voit venir la note, et met un instant à s'en remettre.
    s.near = Math.max(until < 1 ? ease((1 - until) / 0.5) : 0, since < 0.5 ? 1 - ease((since - 0.1) / 0.4) : 0);
    s.arc = figure(Math.min(free, since), Math.min(until, freeUntil), until <= freeUntil);
    PLAY[who](out, s);
    // Tête en bas, la coiffure passe où passent les mains : il lui faut la même place.
    if (out.flip) out.tuft *= mix(1, ease(room), Math.min(1, 3 * out.flip, 3 * (2 * Math.PI - out.flip)));
  }
  return out;
}

const scene = {};
/** Jeu de chaque personnage, à partir de la mine ordinaire ; s : situation (voir mood). */
const PLAY = {
  [TROUILLARD](o, s) {
    // Un peu avant la note, les mains montent sur les yeux ; après, elle en écarte une, puis l'autre.
    const after = (w) => (s.since < w ? 1 - ease((s.since - w + 0.2) / 0.2) : 0);
    o.armL = mix(0.1 + 0.15 * Math.sin(s.t * 31), HIDE, Math.max(s.near, after(0.45)));
    o.armR = mix(0.1 + 0.15 * Math.sin(s.t * 31 + 2), HIDE, Math.max(s.near, after(0.85)));
    o.roll += 0.07 * Math.sin(s.t * 58) * s.awake * Math.max(0.3, s.near);
    const glance = Math.sin(s.t * 2.3 + s.h * 6);
    o.dizzyX = 0.75 * glance * Math.min(1, 3 * Math.abs(glance)) * s.awake;
    o.dizzyY *= 0.3;
    o.wide = Math.max(o.wide, 0.12 * s.awake);
    o.lidL = Math.max(s.shut, o.lidL * 0.5);
    o.lidR = Math.max(s.shut, o.lidR * 0.5);
    o.grin *= 0.45;
  },
  [CASSECOU](o, s) {
    o.armL = 1.15 + 0.15 * Math.sin(s.t * 19);
    o.armR = 1.15 + 0.15 * Math.sin(s.t * 19 + 2);
    o.flip = 2 * Math.PI * s.arc;
    o.grin = Math.max(o.grin, 0.75 * s.awake);
    o.wide *= 0.35;
    o.dizzyX *= 0.25;
    o.dizzyY *= 0.25;
  },
  [DORMEUR](o, s) {
    // Réveillée au tout dernier moment, elle bâille après la note et repique du nez.
    const up = Math.max(s.until < 0.3 ? ease((0.3 - s.until) / 0.1) : 0, s.since < 1.3 ? 1 - ease((s.since - 1) / 0.3) : 0, s.woken >= 0 && s.woken < 1.2 ? 1 - ease((s.woken - 0.8) / 0.4) : 0);
    const yawn = window(s.since, 0.4, 1.15, 0.2);
    o.lidL = Math.max(o.lidL, 1 - up, yawn);
    o.lidR = Math.max(o.lidR, 1 - up, yawn);
    o.sleep = Math.max(1 - up, yawn);
    o.wide = Math.max(o.wide * up, 0.75 * yawn, (1 - up) * 0.1 * (1 + Math.sin(s.t * 2.2 + s.h * 6)) * s.awake);
    o.grin *= up * (1 - yawn);
    o.dizzyX *= 0.4;
    o.dizzyY *= 0.4;
    const calm = mix(-0.75, 1.1, yawn);
    o.armL = mix(calm, o.armL, up * (1 - yawn));
    o.armR = mix(calm, o.armR, up * (1 - yawn));
    o.roll += 0.2 * (1 - up) * Math.sin(s.t * 1.7 + s.h * 6) * s.awake;
  },
  [VEDETTE](o, s) {
    const wink = window(s.since, 0.16, 0.95, 0.07);
    o.armL = HIPS;
    o.armR = mix(HIPS, 1 + 0.25 * Math.sin(s.t * 13), wink); // elle salue
    o.wide *= 0.2;
    o.lidL = Math.max(s.shut, 0.34 * s.awake + o.lidL * (1 - s.awake), wink);
    o.lidR = Math.max(s.shut, 0.34 * s.awake + o.lidR * (1 - s.awake));
    o.grin = Math.max(o.grin, 0.5 * s.awake);
    o.dizzyX = o.dizzyY = 0;
    o.yaw = 0.35 * Math.sin(s.t * 0.9 + s.h * 6) * s.awake * (1 - s.near);
  },
  [DANSEUR](o, s) {
    const beat = s.t * 7.5 + s.h * 6;
    o.armL = 0.45 + 0.8 * Math.sin(beat);
    o.armR = 0.45 - 0.8 * Math.sin(beat);
    o.roll += 0.2 * Math.sin(beat) * s.awake * (1 - s.near);
    o.yaw = 2 * Math.PI * s.arc;
    o.grin = Math.max(o.grin, 0.45 * s.awake * (1 - o.wide));
    o.dizzyX *= 0.4;
    o.dizzyY *= 0.4;
  },
  [CURIEUX](o, s) {
    // L'œil saute d'un point à un autre et s'y pose ; la tête suit.
    const k = s.t * 1.5 + s.h * 11;
    const n = Math.floor(k);
    const u = ease((k - n) * 5);
    const at = (c) => mix(2 * hash(n - 1 + c) - 1, 2 * hash(n + c) - 1, u);
    const free = s.awake * (1 - s.near);
    o.dizzyX = mix(o.dizzyX * 1.3, 0.85 * at(0.37), free * (s.since < DIZZY ? 0 : 1));
    o.dizzyY = mix(o.dizzyY * 1.3, 0.5 * at(0.71), free * (s.since < DIZZY ? 0 : 1));
    o.yaw = 0.5 * at(0.37) * free;
    o.roll += 0.22 * at(0.53) * free;
    o.lidL = Math.max(s.shut, Math.min(o.lidL, o.lidR));
    // Une main en visière, l'autre ballante.
    o.armL = mix(-0.6, 0.9, s.near);
    o.armR = mix(1.25, 0.9, s.near);
  },
  [FARCEUR](o, s) {
    const laugh = window(s.since, SHUT_AFTER, 1, 0.12);
    o.armL = 0.3 + 0.95 * Math.sin(s.t * 24 + s.h * 6); // les pieds suivent : elle court dans le vide
    o.armR = 0.6 - o.armL;
    o.tongue = s.awake * Math.max(0, 1 - 1.6 * o.wide) * (1 - laugh);
    o.grin = Math.max(o.grin, 0.55 * s.awake * (1 - o.wide), laugh);
    o.lidL = Math.max(o.lidL, laugh);
    o.lidR = Math.max(o.lidR, laugh);
    o.roll += 0.14 * laugh * Math.sin(s.t * 34);
    o.dizzyX *= 0.4;
    o.dizzyY *= 0.4;
  },
};

/** Penchant du corps et du regard : la direction de la vitesse v, d'autant plus marquée qu'elle va vite. */
export function lean(out, v, k = 1) {
  const s = k / (Math.hypot(v[0], v[1], v[2]) + 2.5);
  for (let i = 0; i < 3; i++) out[i] = v[i] * s;
  return out;
}
