// Réalisateur caméra : module pur. Comme la partition est connue d'avance, la
// liste des plans est calculée une fois pour tout le morceau, en fonction de
// l'activité de chaque instrument. La caméra glisse ensuite d'un plan à l'autre,
// ou coupe franchement sur un temps fort.
//
// Le sujet d'un plan est la voix qu'on écoute : la mélodie (ligne la plus aiguë et la
// plus chantante), un instrument qui entre ou qui répond, un break de batterie. Quand
// deux instruments se répondent, un plan les cadre ensemble (dialogue). Les plans durent
// le temps d'une phrase : on coupe à la fin de la phrase plutôt qu'au milieu du geste.
// Un instrument qui joue pour la première fois du morceau est toujours à l'image quand il joue
// sa première note : le plan d'avant finit juste avant, aucun plan ne déborde dessus.
//
// Types de plans : large, rapproché, contre-plongée, travelling latéral, grue
// (montée ou descente), entrée (l'instrument qui sort du sol est cadré avant sa
// première note), dialogue (deux instruments qui se répondent), poursuite (la
// caméra suit une bille d'un rebond à l'autre) et vol (une bille lancée de loin est suivie
// jusqu'à la note qu'elle joue, qui sonne à l'image).
//
// Grosseurs : un instrument se montre d'abord en entier ; les plans suivants s'en approchent.
// Le très gros plan sur la frappe est réservé aux solos et aux moments forts.
//
// Main d'opérateur : le sujet est cadré sur un tiers de l'image, l'espace libre ouvert vers
// le reste de l'orchestre ; la caméra avance quand la musique monte, recule quand elle
// retombe, reste posée sur un passage calme ; le montage accélère quand ça joue dense. Chaque
// coupe passe à une autre caméra (son propre bougé), dont l'opérateur rattrape parfois son
// cadre ; un glissement dépasse à peine sa cible avant de se poser.
//
// La caméra ne traverse jamais un instrument : chacun déclare son encombrement
// (arranger.js), la caméra le survole si son chemin y passe, et chaque plan choisit un
// angle d'où le sujet n'est pas masqué par un autre instrument.

import { fromSite, rosePose } from './roseShots.js';
import { countOnsets, smoothstep, lerp, clamp, lowerBound, spreadOf } from './util.js';
import { ballPosition } from '../models/choreography.js';
import { strikesOf, hearStrikes, strikeAim, strikeSpot, strikeZone, operate, trackAt, plumbingOf, veil, flightsOf, planFlight, flightPose } from './shots.js';
import { skyIndex } from '../models/skyway.js';
import { listen, swellAt, heatAt, bestAccent } from './listen.js';
import { arcOf } from './arc.js';
import { planEvent } from './event.js';
import { planStir } from './stir.js';
import { groupShot, wheelShot } from './groupShot.js';
import { apexCuts, apexOf, insertApex } from './apex.js';
import { SECTION_DEFAULTS, introGrace, analyzeSong } from './sections.js';
import { planShow, strongBeats } from './show.js';
import { PROP_SIZES } from './props.js';
import { AIR_DEFAULTS } from '../models/air.js';
import { TRUNK_DEFAULTS } from '../models/trunks.js';

export const DIRECTOR_DEFAULTS = {
  heroChance: 0.24, // part des plans au ras de l'estrade, au grand-angle
  detailShare: 0.16, // … et au plus cette part du morceau
  detailChance: 0.5, // part des gros plans sur la frappe, dans un solo ou un moment fort (voir detailHeat)
  detailHeat: 0.42, // intensité de la musique à partir de laquelle un gros plan est permis hors d'un solo
  detailField: 0.72, // (m) demi-hauteur du champ, au moins : ≈ 2,6 m de large
  wholeEvery: 35, // (s) un instrument pas vu en entier depuis ce temps-là l'est d'abord
  whole: 1.12, // largeur du champ d'un plan entier, en largeurs apparentes de l'instrument
  part: 0.62, // … et d'un plan rapproché, au moins
  rideRest: 50, // (s) le même parcours ne revient pas à l'image avant
  showGap: 27, // (s) au moins entre deux réactions en chaîne ou un insert (voir nextShow)
  // Vols : une bille suivie jusqu'à la note qu'elle joue.
  flightGap: 20, // (s) au moins entre deux
  flightRest: 32, // (s) au moins avant de revoir voler les billes du même instrument
  flightLead: 0.6, // (s) le plan s'ouvre ce temps avant le départ de la bille…
  flightHold: 1.2, // … et reste au moins cela sur l'instrument après la note
  flightScore: 0.32, // qualité minimale de la note choisie (voir flightsOf)
  minShot: 3.6, // durée d'un plan au plus fort du morceau…
  maxShot: 8.5, // … et dans ses passages les plus calmes (voir listen.js)
  blend: 1.4, // durée du fondu de mouvement entre deux plans
  orbitSpeed: 0.06, // rad/s : lente rotation pendant un plan
  snap: 0.9, // une fin de plan se cale sur l'accent le plus marqué à ± snap s (premier temps de mesure d'abord)
  cutChance: 0.7, // probabilité d'une coupe franche quand le plan finit sur un temps fort
  rackChance: 0.35, // probabilité d'une bascule de point dans un plan rapproché assez long
  rackMin: 3.5, // (s) durée minimale d'un plan pour y loger une bascule de point
  rackTime: 0.9, // (s) durée de la bascule de point
  depthOfField: 0.85, // force du flou de profondeur de champ (ouverture de chaque plan × ce facteur)
  followChance: 0.4, // probabilité de suivre une bille quand les billes sont à l'honneur
  duoChance: 0.7, // probabilité d'un plan de dialogue quand deux instruments se répondent
  duoSpan: 9, // distance maximale (m) entre deux instruments cadrés ensemble
  phraseGap: 0.8, // silence (s) qui sépare deux phrases
  clearance: 0.6, // marge (m) au-dessus d'un instrument survolé
  // Tuyaux verticaux (descentes d'air, cuves, colonnes de verre) : la caméra ne les survole
  // pas, elle les tient à distance. Un tuyau peut passer dans le champ, pas contre l'objectif.
  pillarGap: 1.5, // (m) distance minimale de l'objectif à la paroi d'un tuyau

  // Partage de l'écran : chaque instrument a droit à un temps d'écran en rapport avec ce qu'il joue.
  fairness: 0.35, // poids du temps d'écran dû (par seconde due) dans le choix du sujet
  maxRepeat: 2, // plans consécutifs au plus sur un même sujet, s'il y a quelqu'un d'autre à montrer
  roseRest: 30, // (s) entre deux plans sur la rosace
  wideEvery: 6, // un plan d'ensemble tous les n plans cadrés
  // Ping-pong : revenir au sujet d'il y a deux plans (A, B, A) divise son score d'autant. Deux
  // instruments qui alternaient en plans semblables donnaient un montage en boucle.
  pingPong: 0.4,
  // Première note d'un instrument dans le morceau : il est à l'image quand il la joue. Le plan
  // d'avant finit un peu avant (coupe sur un temps), le nouveau tient après la note.
  debutLead: 1, // (s) avance du plan sur la première note
  debutHold: 2.2, // (s) au moins après la première note
  debutWindow: 6, // (s) un instrument entré sans être montré reste prioritaire ce temps-là
  // Un instrument retrouvé moins de `revisit` s après son dernier plan cadré : le nouveau plan
  // change d'axe et de type par rapport à celui-là (pas seulement au plan précédent).
  revisit: 150,
  // Structure : un changement de section (sections.js) termine le plan en cours ; la section
  // qui commence s'ouvre sur un plan d'ensemble s'il y en a eu au moins `sectionWide` plans cadrés avant.
  sectionWide: 3,
  reframe: 0.8, // deux plans de suite sur un même sujet : changement d'axe minimal (rad, ≈ 45°)
  // Ce qu'on entend le plus fort à l'instant passe devant : le score d'un instrument est
  // multiplié par (son niveau / celui de la piste la plus forte)^loudness, en amplitude
  // (−6 dB → ×0,35 avec loudness = 1,5).
  loudness: 1.5,
  missed: 0.08, // … plancher qui monte jusque-là pour une voix audible restée une minute hors champ
  tired: 0.01, // facteur d'un sujet déjà filmé `maxRepeat` fois de suite
  mixFloor: 0.02, // plancher de ces deux facteurs : la piste la plus discrète finit par être montrée
  audible: 2, // de même pour ses notes qui sortent du mix (une nappe forte ne masque pas la mélodie)
  // Lassitude : le temps d'écran récent d'un instrument (s, oublié à la constante fatigueTau)
  // divise son score par e tous les `fatigue` secondes. Il ne monopolise pas l'écran, même fort.
  fatigue: 8,
  fatigueTau: 25,
  // Solos (voir findSolos).
  soloWindow: 4,
  soloLead: 1.4, // le soliste a au moins 1,4 fois la puissance (+1,5 dB) de chaque autre ligne mélodique
  soloOver: 0.25, // … et pas moins du quart (−6 dB) d'un accompagnement en accords
  soloBridge: 4, // trou (s) comblé à l'intérieur d'un solo
  soloMin: 6, // durée minimale (s)
  soloJoin: 8, // pour la caméra, deux solos du même instrument à moins de 8 s n'en font qu'un
  soloMaxShare: 0.3,
  soloBoost: 3, // le soliste passe devant…
  soloRepeat: 3, // … jusqu'à 3 plans de suite, puis un contrechamp, puis on revient à lui
  forgotten: 2, // bonus maximal d'un instrument qui joue sans avoir été montré depuis longtemps

  // Passage d'un plan à l'autre : la caméra ne glisse que vers un cadrage voisin ; sinon on coupe,
  // comme une régie qui passe d'une caméra à une autre (une caméra ne traverse pas la scène en volant).
  // Un opérateur ne traverse pas 7 m en 2 s : au-delà de quelques mètres, on coupe.
  moveMax: 3.5, // distance (m) au-delà de laquelle on coupe
  aimMax: 0.7, // écart de visée (rad) au-delà duquel on coupe
  moveSpeed: 1.6, // vitesse (m/s) d'un glissement : sa durée s'allonge avec la distance
  blendMax: 3.2,
  // Plancher anti-traversée : relevé à l'échelle du plan (la caméra ne saute pas par-dessus un
  // instrument en cours de route). Une contre-plongée qu'il faudrait relever de plus de
  // `lowLift` m n'en est plus une : elle devient un plan rapproché.
  lowLift: 0.5,
  cutSnap: 0.7, // une coupe se cale sur le temps fort le plus proche à ± cutSnap s

  // Inserts sur les machines du réseau : de courts plans, rares ; les
  // instruments restent les vedettes, ce sont eux qui font suivre la musique.
  machineChance: 0.25, // probabilité d'un insert quand il est permis
  machineEvery: 8, // plans d'instruments au moins entre deux inserts
  rideGap: 21, // secondes au moins avant un spectacle de billes jamais montré (parcours, voie, échange, chaîne)
  machineGap: 38, // secondes au moins entre deux inserts
  machineMin: 2.4, // durée d'un insert (s)
  machineMax: 3.6,
  chainGap: 50, // (s) au moins entre deux réactions en chaîne montrées
  chainLead: 2.4, // réaction en chaîne : le plan s'ouvre ce temps avant le coup de gong…
  chainMax: 4, // … et dure au plus cela
  machineOnly: null, // essais : ne montrer que ces machines (['gate'], ['paint'], ['engine'])

  // Plans à travers le matériel de sonorisation posé sur l'estrade du sujet (micro, retour,
  // ampli, boîtier de scène) : l'objet net au premier plan, puis bascule de point sur
  // l'instrument qui joue derrière lui. Ces objets disent qu'on enregistre l'orchestre ;
  // sans ces plans, les cadrages serrés sur les instruments les laissaient hors champ.
  throughChance: 0.3, // probabilité, à la place d'un plan cadré, s'il y a du matériel à montrer
  // Vu de dos (caméra à plus de backAngle de la face de l'instrument, derrière le matériel posé
  // à l'arrière de l'estrade) : un contrechamp bienvenu, mais bref et espacé.
  edgeOn: 1.15, // rad : au-delà, une rangée est vue par la tranche (seulement faute de mieux)
  backAngle: 1.75, // rad (≈ 100°)
  backMax: 5, // (s) durée maximale d'un plan de dos (il est écourté)
  backGap: 40, // (s) au moins entre deux plans de dos

  // Main d'opérateur : ce qui distingue un cadreur d'une caméra posée sur un rail.
  // Composition : le sujet n'est pas au centre, il est sur un tiers de l'image ; l'espace
  // libre s'ouvre vers le reste de l'orchestre (on voit d'où vient la musique).
  thirds: 0.33, // décalage du sujet (part de la demi-largeur de l'image), réduit s'il remplit le cadre
  // Mouvement motivé : la caméra avance quand la musique monte, recule quand elle retombe,
  // reste posée sur un passage calme ; elle ne tourne plus autour du sujet à chaque plan.
  swell: 1.3, // rapport de puissance (seconde moitié / première) au-delà duquel on avance
  push: 0.15, // part de la distance gagnée (ou perdue) pendant un plan qui avance (ou recule)
  // Dans un plan sur un instrument, le cadre penche vers la zone jouée (0 : l'instrument entier,
  // 1 : la frappe) et se resserre sur elle.
  lean: 0.6,
  // Recadrage après une coupe : l'opérateur rattrape son cadre (léger écart qui s'amortit).
  settleChance: 0.4,
  settle: 0.05, // écart initial (part de la demi-largeur de l'image)
  // Fin de glissement : le cadre dépasse à peine et se pose.
  overshoot: 0.05,
  // Poursuite : l'opérateur suit la bille avec un temps de retard (s).
  followLag: 0.12,
};

/** Matériel de sonorisation que les plans « à travers » mettent au premier plan. */
const GEAR = new Set(['mic', 'wedge', 'amp', 'stagebox']);

/**
 * Objectif de chaque type de plan (champ vertical, degrés). Les distances des plans sont
 * réglées pour 40° ; un plan à l'objectif plus long recule d'autant (même cadrage du
 * sujet, arrière-plan écrasé et plus flou), un plan au grand-angle s'approche.
 */
export const LENS = { reveal: 30, wide: 30, close: 30, low: 48, dolly: 35, crane: 40, duo: 34, follow: 40, machine: 32, through: 30, detail: 14, hero: 44, finale: 40 };
const REFERENCE_FOV = 40;
const half = (fov) => Math.tan((fov * Math.PI) / 360);
/** Facteur de recul pour garder le cadrage de référence avec l'objectif d'un type de plan. */
const pullBack = (type) => half(REFERENCE_FOV) / half(LENS[type]);

/** Familles mélodiques : celles qui peuvent porter la mélodie. */
const MELODIC = new Set(['balls', 'marimba', 'keys', 'plucked', 'bowed', 'winds', 'laser', 'bells']);

/**
 * Obstacles pour la caméra : boîtes orientées (encombrement des instruments) et, pour
 * les billes, la tourelle, l'arc de lames et les tubes de retour.
 */
export function obstaclesOf(ensemble) {
  const out = [];
  // Coulisses posées sur le plateau : des boîtes, comme les estrades.
  if (ensemble.rosace && !ensemble.tower) {
    const { site, center, R } = ensemble.rosace;
    out.push({ type: 'box', cx: site.x, cz: site.z, c: Math.cos(site.yaw), s: Math.sin(site.yaw), hw: R + 2.5, hd: 0.9, top: center[1] + R });
  }
  for (const f of ensemble.props ?? []) out.push({ type: 'box', cx: f.center[0], cz: f.center[1], c: Math.cos(f.yaw), s: Math.sin(f.yaw), hw: f.halfW, hd: f.halfD, top: f.top });
  // Batteries de tubes, plantées dans le plancher (voir passes.js).
  for (const b of ensemble.passes?.batteries ?? []) {
    const top = Math.max(...b.launchers.map((i) => ensemble.passes.cannons[i].pivot[1] + ensemble.passes.cannons[i].barrel));
    out.push({ type: 'box', cx: b.center[0], cz: b.center[1], c: Math.cos(b.yaw), s: Math.sin(b.yaw), hw: b.halfW, hd: b.halfD + 0.3, top });
    // Tremplin : de ses lèvres à son rail, jusqu'en haut de l'ascenseur.
    if (b.ramp) {
      const g = b.ramp.box;
      out.push({ type: 'box', cx: g.center[0], cz: g.center[1], c: Math.cos(g.yaw), s: Math.sin(g.yaw), hw: g.halfW, hd: g.halfD, top: g.top });
    }
    // Relais : chaque lustre et sa potence, du plancher au bras.
    for (const c of b.relay?.chandeliers ?? []) {
      out.push({ type: 'disc', cx: c.hub[0], cz: c.hub[2], r: c.reach + 0.2, top: c.top });
      out.push({ type: 'disc', cx: c.gallows[0], cz: c.gallows[2], r: 0.2, top: c.top });
    }
    // Passerelle : toute la poutre, et ce qui pend dessous.
    if (b.bridge) {
      const [[ax, az], [bx, bz]] = b.bridge.ends;
      out.push({ type: 'box', cx: (ax + bx) / 2, cz: (az + bz) / 2, c: Math.cos(b.yaw), s: Math.sin(b.yaw), hw: Math.hypot(bx - ax, bz - az) / 2 + 0.3, hd: 0.7, top: b.bridge.y + b.bridge.depth + 0.3 });
    }
  }
  // Réactions en chaîne (chain.js).
  for (const m of ensemble.chains ?? []) out.push({ type: 'box', chain: m, cx: m.center[0], cz: m.center[1], c: Math.cos(m.yaw), s: Math.sin(m.yaw), hw: m.halfW, hd: m.halfD, top: 2.4 });
  // Machines à vapeur des salles des machines (agrandies : la caméra les contourne).
  for (const e of ensemble.trunks?.engines ?? []) {
    const b = e.box;
    if (b) out.push({ type: 'box', cx: (b.x0 + b.x1) / 2, cz: (b.z0 + b.z1) / 2, c: 1, s: 0, hw: (b.x1 - b.x0) / 2, hd: (b.z1 - b.z0) / 2, top: b.top });
  }
  for (const [owner, ins] of ensemble.instruments.entries()) {
    const f = ins.footprint;
    if (f) out.push({ type: 'box', owner, cx: f.center[0], cz: f.center[1], c: Math.cos(f.yaw), s: Math.sin(f.yaw), hw: f.halfW, hd: f.halfD, top: f.top });
    const w = f?.ride; // parcours de retour, derrière l'instrument
    if (w) out.push({ type: 'box', owner, cx: w.center[0], cz: w.center[1], c: Math.cos(w.yaw), s: Math.sin(w.yaw), hw: w.halfW, hd: w.halfD, top: w.top });
    if (ins.kind === 'balls') {
      const ch = ins.model;
      const o = ch.options;
      out.push({ type: 'disc', cx: 0, cz: 0, r: o.launcherRadius + o.loaderGap + o.loaderRadius + 0.1, top: o.launcherY + o.barrelLength + 0.3 });
      if (ch.bars.length) out.push({ type: 'ring', r0: ch.radius - o.barLengthMax / 2 - 0.15, r1: ch.radius + o.troughGap + 0.9, a: ch.arc / 2 + 0.35, top: o.troughY + 0.45 });
      for (const path of ch.returns ?? []) {
        // Grand huit : colonne et plongeon, looping, chargeur ; vasque au bout de la gouttière.
        const { lift, loader, vasque, points, loop } = path;
        const l = points[loop[0]];
        const top = points[(loop[0] + loop[1]) >> 1][1] + 0.3;
        out.push({ type: 'seg', ax: lift.x, az: lift.z, bx: l[0], bz: l[2], r: 0.4, top: lift.top + 0.25, coaster: path });
        out.push({ type: 'seg', ax: l[0], az: l[2], bx: loader.x, bz: loader.z, r: 0.65, top, coaster: path });
        out.push({ type: 'disc', cx: vasque.x, cz: vasque.z, r: 0.75, top: vasque.y + 0.2, coaster: path });
      }
    }
  }
  return out;
}

/**
 * Tuyaux verticaux plantés sur la scène : descentes d'air et cuves (air.js), montées des
 * compresseurs, colonnes de verre des lignes de tapis et monte-billes (trunks.js). Chacun
 * est un cylindre { x, z, r, y0, y1 }. Trop fins pour être survolés comme une estrade, ils
 * sont contournés : la caméra s'en tient à `pillarGap`, et un tuyau proche ne doit pas
 * barrer la vue sur le sujet.
 */
export function pillarsOf(ensemble) {
  const out = [];
  const add = (a, b, r) => {
    if (Math.abs(b[1] - a[1]) < 0.6) return;
    out.push({ type: 'pillar', x: (a[0] + b[0]) / 2, z: (a[2] + b[2]) / 2, r, y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) });
  };
  const air = ensemble.air;
  if (air) {
    const ao = air.options ?? AIR_DEFAULTS;
    // Cuves de zone, au pied du mur, et leur descente du collecteur.
    for (const z of air.zones ?? []) {
      add(z.drop[0], z.drop[1], ao.branchR);
      out.push({ type: 'pillar', x: z.tank[0], z: z.tank[1], r: ao.tankR, y0: 0, y1: ao.tankH + 0.12 });
    }
    for (const k of air.compressors ?? []) add(k.path[0], k.path[1], ao.branchR * 1.3);
  }
  const R = ensemble.trunks?.options?.radius ?? TRUNK_DEFAULTS.radius;
  for (const line of ensemble.trunks?.lines ?? []) {
    // Colonne de la rigole vitrée, plaquée contre l'estrade.
    const k = line.channel?.climb;
    if (k) add([k.C[0], 0, k.C[1]], k.top, line.ballRadius + 0.04);
    // Colonnes : les tronçons presque verticaux du tracé de la colonne.
    const pts = line.riser?.points;
    if (!pts) continue;
    let start = 0;
    for (let i = 1; i <= pts.length; i++) {
      const steep = i < pts.length && Math.abs(pts[i][1] - pts[i - 1][1]) > 2 * Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]);
      if (steep) continue;
      if (i - 1 > start) add(pts[start], pts[i - 1], R + 0.02);
      start = i;
    }
  }
  return out;
}

/**
 * Conduites horizontales du réseau d'air : le collecteur le long du mur et les conduites des
 * compresseurs (celles des cuves de zone filent sous le plancher). Chacune est un segment
 * { type: 'pipe', a: [x, y, z], b, r }. Un tuyau peut traverser le champ, mais pas à
 * quelques dizaines de centimètres de l'objectif, où il barre l'image.
 */
export function pipesOf(ensemble) {
  const out = [];
  const add = (a, b, r) => {
    if (Math.hypot(b[0] - a[0], b[2] - a[2]) < 0.3) return; // vertical : un pilier
    out.push({ type: 'pipe', a, b, r });
  };
  const air = ensemble.air;
  if (!air) return out;
  const ao = air.options ?? AIR_DEFAULTS;
  for (const k of air.compressors ?? []) add(k.path[1], k.path[2], ao.branchR * 1.3);
  // Collecteur : il suit la courbe du mur, en tronçons de 2 m.
  if (air.span && air.headerY !== undefined && air.inner) {
    const wall = (x) => [x, air.headerY, -Math.sqrt(Math.max(1, air.inner * air.inner - x * x))];
    const [s0, s1] = [air.span[0] - 0.8, air.span[1] + 0.8];
    const n = Math.max(1, Math.ceil((s1 - s0) / 2));
    for (let i = 0; i < n; i++) add(wall(s0 + ((s1 - s0) * i) / n), wall(s0 + ((s1 - s0) * (i + 1)) / n), ao.headerR);
  }
  return out;
}

/** Point le plus proche de p sur l'axe d'une conduite (paramètre u dans [0, 1]). */
function onPipe(o, p) {
  const v = [o.b[0] - o.a[0], o.b[1] - o.a[1], o.b[2] - o.a[2]];
  const u = clamp(((p[0] - o.a[0]) * v[0] + (p[1] - o.a[1]) * v[1] + (p[2] - o.a[2]) * v[2]) / (v[0] * v[0] + v[1] * v[1] + v[2] * v[2] || 1), 0, 1);
  return [o.a[0] + u * v[0], o.a[1] + u * v[1], o.a[2] + u * v[2]];
}

/** Distance (m) de p à la paroi d'une conduite. */
export function pipeDistance(o, p) {
  const q = onPipe(o, p);
  return Math.max(0, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) - o.r);
}

/**
 * Écarte l'objectif des conduites horizontales, à la verticale : il passe au-dessus ou
 * au-dessous de la conduite (du côté où il est déjà), à `gap` de sa paroi. Les branches
 * forment un peigne à une même hauteur : un écart latéral pousserait d'une branche contre
 * la suivante, un écart vertical les dégage toutes ensemble. Jamais sous `floor` (le
 * plancher de survol des instruments) : à défaut, il passe au-dessus.
 */
export function clearOfPipes(pipes, p, gap, floor = -Infinity, side = 0) {
  const y = p[1];
  // Conduites horizontales : l'écart à l'aplomb ne dépend pas de la hauteur, donc le plus
  // haut des dessus (`up`) et le plus bas des dessous (`down`) les dégagent toutes ensemble.
  let up = -Infinity;
  let down = Infinity;
  let inside = false;
  for (const o of pipes) {
    const q = onPipe(o, p);
    const h = Math.hypot(p[0] - q[0], p[2] - q[2]);
    // Écart vertical requis : `need` à l'aplomb, nul à `wide` sur le côté, en parabole
    // (plus étalée qu'un cercle : une caméra qui arrive de côté monte ou descend en douceur).
    const need = o.r + gap;
    const wide = need * 1.4;
    if (h >= wide) continue;
    const dy = need * (1 - (h / wide) ** 2);
    up = Math.max(up, q[1] + dy);
    down = Math.min(down, q[1] - dy);
    if (Math.abs(y - q[1]) < dy) inside = true;
  }
  if (up === -Infinity) return p;
  // `side` : côté fixé pour tout le plan. Une grue qui monte à travers le peigne reste
  // dessous (ou dessus) tant qu'elle est à l'aplomb d'une branche, sans sauter d'un côté
  // à l'autre en cours de route. Sans côté fixé : le plus proche, si la caméra est dans
  // l'encombrement d'une conduite.
  const canDown = down >= floor;
  let out = y;
  if (side < 0 && canDown) out = Math.min(y, down);
  else if (side) out = Math.max(y, up);
  else if (inside) out = canDown && y - down < up - y ? down : up;
  return out === y ? p : [p[0], out, p[2]];
}

/** Distance (m) de l'objectif p à la paroi d'un tuyau vertical. */
function pillarDistance(o, p) {
  const dy = p[1] < o.y0 ? o.y0 - p[1] : p[1] > o.y1 ? p[1] - o.y1 : 0;
  return Math.hypot(Math.max(0, Math.hypot(p[0] - o.x, p[2] - o.z) - o.r), dy);
}

/**
 * Écarte l'objectif des tuyaux verticaux (horizontalement, au plus près) : il reste à
 * `gap` de leur paroi. Continu, donc sans à-coup quand la caméra glisse le long d'un tuyau.
 */
export function clearOfPillars(pillars, p, gap) {
  let [x, y, z] = p;
  for (let pass = 0; pass < 2; pass++)
    for (const o of pillars) {
      if (y < o.y0 - gap || y > o.y1 + gap) continue;
      const dx = x - o.x;
      const dz = z - o.z;
      const d = Math.hypot(dx, dz);
      // Au-dessus ou au-dessous du tuyau, l'écart horizontal requis se réduit.
      const dy = y < o.y0 ? o.y0 - y : y > o.y1 ? y - o.y1 : 0;
      const need = o.r + Math.sqrt(Math.max(0, gap * gap - dy * dy));
      if (d >= need) continue;
      const u = d > 1e-4 ? 1 / d : 0;
      x = o.x + (u ? dx * u : 1) * need;
      z = o.z + (u ? dz * u : 0) * need;
    }
  return x === p[0] && z === p[2] ? p : [x, y, z];
}

/**
 * Distance horizontale (m) d'un point à l'emprise d'un obstacle (0 dedans).
 */
export function outside(o, x, z) {
  if (o.type === 'box') {
    const dx = x - o.cx;
    const dz = z - o.cz;
    const lx = Math.abs(o.c * dx - o.s * dz) - o.hw;
    const lz = Math.abs(o.s * dx + o.c * dz) - o.hd;
    return Math.hypot(Math.max(0, lx), Math.max(0, lz));
  }
  if (o.type === 'disc') return Math.max(0, Math.hypot(x - o.cx, z - o.cz) - o.r);
  if (o.type === 'ring') {
    const r = Math.hypot(x, z);
    const a = Math.abs(Math.atan2(x, -z));
    const dr = Math.max(0, o.r0 - r, r - o.r1);
    const da = Math.max(0, a - o.a) * r;
    return Math.hypot(dr, da);
  }
  // Segment épaissi.
  const vx = o.bx - o.ax;
  const vz = o.bz - o.az;
  const u = clamp(((x - o.ax) * vx + (z - o.az) * vz) / (vx * vx + vz * vz || 1), 0, 1);
  return Math.max(0, Math.hypot(x - o.ax - u * vx, z - o.az - u * vz) - o.r);
}

/**
 * Hauteur minimale de la caméra au point (x, z) : au-dessus de tout instrument dont
 * elle approche, avec une rampe douce (la caméra monte en approchant, pas d'à-coup).
 */
const RAMP = 2.5;
const PILLAR_GAP = DIRECTOR_DEFAULTS.pillarGap;
const PILLAR_SIGHT = 4.5; // (m) un tuyau plus loin dans l'axe ne gêne plus
export function minCameraHeight(obstacles, x, z, margin = 0.6) {
  let h = 0;
  for (const o of obstacles) {
    if (o.type === 'pillar' || o.type === 'pipe') continue;
    // Rampe d'approche de 2,5 m : sur 1,5 m, une caméra qui glissait vers un instrument haut
    // montait de plusieurs mètres par seconde (un sursaut à l'image).
    const d = outside(o, x, z);
    if (d >= RAMP) continue;
    h = Math.max(h, (o.top + margin) * (1 - smoothstep(d / RAMP)));
  }
  return h;
}

/** Le segment p → q passe-t-il à travers un obstacle (sur sa première part, `upto`) ? */
function blocked(obstacles, p, q, skip, upto = 0.85) {
  const L = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
  for (const o of obstacles) {
    if (o.type === 'pillar' && pillarDistance(o, p) < PILLAR_GAP) return true;
    if (o.type === 'pipe' && pipeDistance(o, p) < PILLAR_GAP) return true;
  }
  for (let k = 1; k <= 20; k++) {
    const u = (k / 20) * upto;
    const x = p[0] + (q[0] - p[0]) * u;
    const y = p[1] + (q[1] - p[1]) * u;
    const z = p[2] + (q[2] - p[2]) * u;
    for (const o of obstacles) {
      if (o === skip) continue;
      if (o.type === 'pillar') {
        // Un tuyau proche de l'objectif, dans l'axe, barre l'image ; loin, il passe.
        if (u * L < PILLAR_SIGHT && y > o.y0 && y < o.y1 && Math.hypot(x - o.x, z - o.z) < o.r + 0.2 + 0.1 * u * L) return true;
        continue;
      }
      if (o.type === 'pipe') {
        if (u * L < PILLAR_SIGHT && pipeDistance(o, [x, y, z]) < 0.2 + 0.1 * u * L) return true;
        continue;
      }
      if (y < o.top && outside(o, x, z) === 0) return true;
    }
  }
  return false;
}

/** Spectacles de billes : parcours des rangées, voies aériennes, échanges ; chacun montré à son tour. */
const SHOWS = new Set(['ride', 'skyway', 'exchange', 'chain']);

/** Angle ramené dans [−π, π]. */
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Pseudo-aléatoire déterministe (même morceau → mêmes plans). */
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}


/**
 * @param ensemble résultat de buildEnsemble
 * @returns { shots: [{start,end,type,subject,angle,dist,height,center,cut,…}], options, balls }
 */
/**
 * Points de vue sur les machines du réseau : la porte d'échappement et la cabine de
 * peinture de chaque tapis d'alimentation (rattachées à leur instrument), la machine à
 * vapeur ; le grand huit du marimba (un par côté) ; le parcours de retour de chaque rangée
 * (`facing` : côté du public, `half` : demi-largeur). `along` : direction du tapis, ou de la voie, au sol.
 */
function machinePoints(ensemble) {
  const tr = ensemble.trunks;
  if (!tr) return [];
  const out = [];
  for (const l of tr.lines) {
    if (l.kind !== 'feed' || !l.balls?.length || l.gateAt === undefined) continue;
    for (const [kind, s] of [['gate', l.gateAt], ['paint', l.paintAt]]) {
      const [x, , z] = l.maze.pointAt(s);
      const d = l.maze.tangentAt(s);
      out.push({ kind, instrument: l.instrument, center: [x, kind === 'paint' ? 0.2 * (tr.options.boothScale ?? 1) : 0.2, z], along: [d[0], d[2]] });
    }
  }
  for (const e of tr.engines ?? [tr.engine]) {
    if (e?.kind !== 'steam') continue;
    out.push({ kind: 'engine', instrument: -1, center: e.center ?? [e.xe + e.side * 0.3, 0.45, e.z + e.dir * 0.45], along: [0, e.dir], scale: e.scale ?? 1 });
  }
  for (const l of tr.lines) {
    const ins = ensemble.instruments[l.instrument];
    // Retour d'une rangée, ou voie qui mène les billes à la batterie et aux cordes frottées.
    const crest = l.crest ?? (l.kind === 'back' ? ins?.model.row?.machines?.back?.crest : undefined);
    const f = ins?.footprint?.ride;
    if (!l.riser || !l.balls?.length || crest === undefined || !f) continue;
    const enter = l.kind === 'back' ? 0 : -l.riserSpan;
    const passes = l.balls.map((b) => b.time + enter + l.riser.clock[crest]).sort((x, y) => x - y);
    const [c, s] = [Math.cos(f.yaw), Math.sin(f.yaw)];
    out.push({ kind: 'ride', instrument: l.instrument, center: [f.center[0], f.top - 1.45, f.center[1]], along: [c, -s], facing: f.yaw, half: f.halfW, passes });
  }
  // Voies aériennes du réseau (skyway.js) : un point de vue par faisceau de voies côte à côte.
  const bundles = [];
  const speed = tr.options.speed;
  for (const l of tr.lines)
    for (const f of l.figures ?? []) {
      if (!l.balls?.length || f.pieces.length < 3) continue;
      const [a, z] = [f.world[f.lift - 1], f.world[f.world.length - 1]];
      const mid = [(a[0] + z[0]) / 2, (a[2] + z[2]) / 2];
      const enter = l.kind === 'feed' ? null : l.riserSpan + l.hidden + f.uTop / speed;
      const passes = l.balls.map((b) => (enter === null ? b.gate - (l.gateAt - f.uTop) / speed : b.time + enter));
      const reach = Math.hypot(z[0] - a[0], z[2] - a[2]) / 2 + 0.3;
      const same = bundles.find((q) => Math.abs(q.along[0] * f.dir[0] + q.along[1] * f.dir[2]) > 0.9 && Math.hypot(q.center[0] - mid[0], q.center[2] - mid[1]) < 1.6);
      const ride = { f, times: passes };
      if (same) {
        same.rides.push(ride);
        same.passes.push(...passes);
        same.half = Math.max(same.half, reach);
        same.lines.add(l);
      } else bundles.push({ kind: 'skyway', instrument: -1, key: `voie ${bundles.length}`, center: [mid[0], 0.35 + f.h * 0.36, mid[1]], along: [f.dir[0], f.dir[2]], half: reach, passes: [...passes], rides: [ride], lines: new Set([l]) });
    }
  for (const q of bundles) q.passes.sort((x, y) => x - y);
  // Les faisceaux les plus fournis suffisent : un réseau dense a des dizaines de voies.
  out.push(...bundles.sort((p, q) => q.lines.size - p.lines.size || q.passes.length - p.passes.length).slice(0, 5));
  // Réaction en chaîne (chain.js) : de profil, sur sa seconde moitié, jusqu'au coup de gong.
  for (const [n, m] of (ensemble.chains ?? []).entries()) {
    const [a, b] = [m.toWorld([5.6, 0, 0]), m.toWorld([10.3, 0, 0])];
    out.push({ kind: 'chain', instrument: -1, key: `chaîne ${n}`, center: [(a[0] + b[0]) / 2, 0.95, (a[2] + b[2]) / 2], along: [Math.cos(m.yaw), -Math.sin(m.yaw)], half: 3, passes: m.hits, owner: m });
  }
  // Échanges entre instruments (exchange.js) : derrière le mortier, la bille file vers l'autre estrade.
  for (const [n, x] of (tr.exchanges ?? []).entries()) {
    if (!x.balls.length) continue;
    const [hx, hz] = x.heading;
    if (x.rail) {
      // Voie directe (link.js) : ses obstacles, de profil, du côté du public.
      const seen = new Set();
      for (const p of x.rail.track.pieces) {
        if (!p.fig || seen.has(p.fig)) continue;
        seen.add(p.fig);
        const own = x.rail.track.pieces.filter((q) => q.fig === p.fig);
        const pts = x.points.slice(own[0].from, own[own.length - 1].to + 1);
        const [lo, hi] = [0, 1, 2].map((c) => pts.map((q) => q[c])).reduce(([l, h], v) => [[...l, Math.min(...v)], [...h, Math.max(...v)]], [[], []]);
        const d = [pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][2] - pts[0][2]];
        const L = Math.hypot(...d) || 1;
        const along = [d[0] / L, d[1] / L];
        const s = along[0] >= 0 ? 1 : -1;
        out.push({ kind: 'exchange', instrument: -1, key: `voie directe ${n} ${p.fig}`, center: lo.map((v, c) => (v + hi[c]) / 2), along, facing: Math.atan2(-along[1] * s, along[0] * s), half: Math.max(1, L / 2 + 0.3, (hi[1] - lo[1]) * 0.8), passes: x.balls.map((b) => b.fire + x.path.clock[own[0].from]), exchange: x });
      }
      continue;
    }
    out.push({ kind: 'exchange', instrument: -1, key: `échange ${n}`, center: [x.mortar[0] + hx * 0.9, 1.25, x.mortar[2] + hz * 0.9], along: [hx, hz], facing: Math.atan2(-hx, -hz), half: 1, passes: x.balls.map((b) => b.fire), exchange: x });
    // Ses tremplins, de côté : la bille tombe, la toile plie, elle repart.
    for (const [k, q] of (x.bounces ?? []).entries()) {
      const s = hx >= 0 ? 1 : -1; // du côté du public
      out.push({ kind: 'exchange', instrument: -1, key: `tremplin ${n}.${k}`, center: [q.at[0], 1.15, q.at[2]], along: [hx, hz], facing: Math.atan2(-hz * s, hx * s), half: 1.1, passes: x.balls.map((b) => b.fire + q.delay), exchange: x });
    }
  }
  const tower = ensemble.instruments.find((i) => i.kind === 'balls')?.model;
  tower?.returns?.forEach((path, side) => {
    const [a, b] = [path.points[path.loop[0]], path.points[path.rails[0]]];
    const d = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
    // Instants où une bille passe la crête.
    const crest = path.clock[path.rails[0]];
    const passes = tower.balls.filter((q) => q.path?.side === side).map((q) => q.path.t0 + crest - q.path.c0 + q.path.wait).sort((x, y) => x - y);
    if (passes.length) out.push({ kind: 'coaster', instrument: -1, center: [(a[0] + b[0]) / 2, 1.65, (a[2] + b[2]) / 2], along: [(b[0] - a[0]) / d, (b[2] - a[2]) / d], passes, path });
  });
  return out;
}

/**
 * Puissance moyenne d'un instrument sur [a, b) : énergie de ses notes (volume, expression,
 * vélocité, voir `loud` dans arranger.js), par seconde.
 */
function loudnessMeter(inst) {
  const louds = inst.map((ins) => ins.loud ?? []);
  const times = louds.map((l) => l.map((x) => x.time));
  const longest = louds.map((l) => l.reduce((m, x) => Math.max(m, x.end - x.time), 0));
  return (k, a, b) => {
    const l = louds[k];
    let e = 0;
    for (let i = lowerBound(times[k], a - longest[k]); i < l.length && l[i].time < b; i++) {
      const d = Math.min(b, l[i].end) - Math.max(a, l[i].time);
      if (d > 0) e += l[i].energy * d;
    }
    return e / Math.max(1e-3, b - a);
  };
}

/**
 * Solos : passages où une voix mélodique sort du lot. Fenêtres de `soloWindow` s : la voix
 * domine les autres lignes mélodiques (`soloLead`), n'est pas couverte par les accompagnements
 * en accords (`soloOver`), joue une
 * ligne (peu d'accords) et tranche sur son propre jeu — plus fort ou plus dense que
 * d'habitude, ou c'est une piste qui ne joue que là. Fenêtres fusionnées, au moins `soloMin` s.
 * @returns [{k, start, end}] trié
 */
export function findSolos(ensemble, options = {}) {
  const o = { ...DIRECTOR_DEFAULTS, ...options };
  const inst = ensemble.instruments;
  const power = loudnessMeter(inst);
  const t0 = Math.min(ensemble.start, 0);
  const t1 = Math.max(ensemble.end, t0 + 1);
  const W = o.soloWindow;
  const step = 1;
  const melodic = inst.map((ins, k) => MELODIC.has(ins.kind) && (ins.loud?.length ?? 0) > 0 && (ins.line?.length ?? 0) > 0 ? k : -1).filter((k) => k >= 0);
  if (melodic.length < 2) return [];
  const slots = Math.max(1, Math.floor((t1 - t0 - W) / step) + 1);
  // Mesures par fenêtre : puissance, notes, attaques.
  const stats = new Map();
  for (const k of melodic) {
    const line = inst[k].line;
    const lt = line.map((n) => n.time);
    const rows = [];
    for (let i = 0; i < slots; i++) {
      const a = t0 + i * step;
      const notes = line.slice(lowerBound(lt, a), lowerBound(lt, a + W));
      const attacks = new Set(notes.map((n) => Math.round(n.time * 20))).size;
      rows.push({ p: power(k, a, a + W), notes: notes.length, attacks });
    }
    const active = rows.filter((r) => r.attacks >= 2);
    const median = (xs) => (xs.length ? xs.sort((x, y) => x - y)[Math.floor(xs.length / 2)] : 0);
    stats.set(k, { rows, active: active.length / slots, p: median(active.map((r) => r.p)), rate: median(active.map((r) => r.attacks)) });
  }
  const solos = [];
  for (const k of melodic) {
    const S = stats.get(k);
    const flag = S.rows.map((r, i) => {
      if (r.attacks < Math.max(3, W * 0.75)) return false; // assez de notes
      if (r.notes / r.attacks > 1.4) return false; // une ligne, pas des accords
      for (const j of melodic) {
        if (j === k) continue;
        // Une autre ligne mélodique est une concurrente : le soliste doit la dominer. Un
        // accompagnement en accords peut sonner plus fort (ses notes s'additionnent) sans
        // masquer la ligne.
        const q = stats.get(j).rows[i];
        const line = q.attacks >= 3 && q.notes / q.attacks <= 1.4;
        if (q.p * (line ? o.soloLead : o.soloOver) > r.p) return false;
      }
      const louder = r.p > S.p * 1.5; // ≈ +1,8 dB sur son niveau habituel
      const busier = r.attacks > S.rate * 1.35;
      const rare = S.active < 0.3; // une piste qui ne joue que pour ça
      return louder || busier || rare;
    });
    // Fenêtres retenues → intervalles : chaque fenêtre ne compte que pour son centre (les bords
    // d'une fenêtre à cheval sur le solo n'en font pas partie) ; trous de moins de soloBridge s comblés.
    let run = null;
    const runs = [];
    flag.forEach((f, i) => {
      if (!f) return;
      const a = t0 + i * step + (W - step) / 2;
      if (run && a <= run.end + o.soloBridge) run.end = a + step;
      else runs.push((run = { k, start: a, end: a + step }));
    });
    // Recale sur les notes : du premier au dernier son de l'intervalle.
    const lt = inst[k].line.map((n) => n.time);
    for (const r of runs) {
      const line = inst[k].line;
      const i0 = lowerBound(lt, r.start);
      const i1 = lowerBound(lt, r.end) - 1;
      if (i1 <= i0) continue;
      r.start = line[i0].time;
      r.end = Math.max(...line.slice(i0, i1 + 1).map((n) => n.time + n.duration));
    }
    // Morceaux d'un même solo, séparés par un court silence : on les recoud.
    const sewn = [];
    for (const r of runs) {
      const last = sewn[sewn.length - 1];
      if (last && r.start <= last.end + o.soloBridge) last.end = Math.max(last.end, r.end);
      else sewn.push({ ...r });
    }
    for (const r of sewn) if (r.end - r.start >= o.soloMin) solos.push(r);
  }
  // Une voix « en solo » plus d'un tiers du morceau, c'est la mélodie principale, pas un solo.
  const total = new Map();
  for (const r of solos) total.set(r.k, (total.get(r.k) ?? 0) + r.end - r.start);
  return solos.filter((r) => total.get(r.k) <= (t1 - t0) * o.soloMaxShare).sort((a, b) => a.start - b.start);
}

export function planShots(ensemble, options = {}) {
  const o = { ...DIRECTOR_DEFAULTS, ...options };
  const R = ensemble.radius;
  const inst = ensemble.instruments;
  // `seed` : une autre prise du même morceau (mêmes règles, autres tirages).
  const random = rng(Math.round(ensemble.end * 1000) + inst.length * 7919 + (o.seed ?? 0) * 104729);
  // Conduite lumière (show.js) : la lecture commence par l'allumage et finit par l'extinction.
  const song = analyzeSong(ensemble);
  const show = planShow(ensemble, song);
  const t0 = Math.min(ensemble.start, 0, show.start);
  const t1 = Math.max(ensemble.end, t0 + 1, show.end);
  const beats = strongBeats(ensemble);
  const ear = listen(ensemble);
  const ballsIndex = inst.findIndex((i) => i.kind === 'balls');
  const ballsModel = ballsIndex >= 0 ? inst[ballsIndex].model : null;
  const obstacles = [...obstaclesOf(ensemble), ...pillarsOf(ensemble), ...pipesOf(ensemble)];
  const own = inst.map((ins) => obstacles.find((ob) => ob.type === 'box' && ins.footprint && ob.cx === ins.footprint.center[0] && ob.cz === ins.footprint.center[1]));
  const stageR = ensemble.stageRadius ?? R + 6.2;

  // Rythme moyen de chaque instrument, pour repérer ses moments forts.
  const rate = inst.map((i) => i.onsets.length / Math.max(1, t1 - t0));
  // Un instrument joué par des billes se regarde, quel qu'il soit (batterie, basse, orgue compris).
  let detailTime = 0; // (s) déjà passées en très gros plan
  const showy = inst.map((i) => Boolean(i.model.row || i.kind === 'drums' || i.kind === 'balls'));
  /** Part du temps où l'instrument joue dans [a, b) : fenêtres de 2 s qui contiennent une attaque. */
  const playing = (k, a, b) => {
    let n = 0;
    let total = 0;
    for (let x = a; x < b; x += 2, total++) if (countOnsets(inst[k].onsets, x, x + 2)) n++;
    return total ? n / total : 0;
  };
  /**
   * Présence à l'oreille de l'instrument k sur [a, b), 0..1 : par demi-seconde, sa note qui sort le
   * mieux du mix. Une mélodie lente y vaut une basse bavarde ; une nappe noyée n'y est rien.
   */
  const heardTimes = ear.heard.map((l) => l.map((n) => n.time));
  const audible = (k, a, b) => {
    let sum = 0;
    let n = 0;
    for (let x = a; x < b - 0.1; x += 0.5, n++) {
      let top = 0;
      for (let i = lowerBound(heardTimes[k], x - 4); i < heardTimes[k].length && heardTimes[k][i] < x + 0.5; i++) {
        const n = ear.heard[k][i];
        if (n.time >= x) top = Math.max(top, n.heard);
        else if (n.end > x + 0.25) top = Math.max(top, 0.5 * n.heard); // une note tenue s'entend encore
      }
      sum += top;
    }
    return n ? sum / n : 0;
  };
  // Temps d'écran dû à chacun, en parts : ce qu'il joue sur tout le morceau (racine : le plus
  // bavard n'écrase pas les autres), un peu plus pour les voix mélodiques.
  // Un instrument sans billes à suivre (cordes frottées de l'orchestre) a droit à moitié moins.
  const weight = inst.map((ins, k) => Math.sqrt(playing(k, t0, t1)) * (MELODIC.has(ins.kind) ? 1.25 : showy[k] ? 1 : 0.5));
  const weights = weight.reduce((a, b) => a + b, 0) || 1;
  const due = inst.map((_, k) => weight[k] / weights);
  const shown = inst.map(() => 0); // temps d'écran déjà accordé (s)
  let framedTime = 0; // durée cumulée des plans cadrés (hors plans d'ensemble)
  const first = inst.map((i) => i.onsets[0] ?? Infinity);
  // Entrées en scène : l'instrument sort du sol (voir sections.js) ; on le cadre pendant sa montée.
  const { rise } = SECTION_DEFAULTS;
  const grace = introGrace(ensemble);
  const entries = inst
    .map((ins, k) => ({ k, time: (ins.busy?.[0]?.[0] ?? Infinity) - rise }))
    // (Machine d'un seul tenant : tout est en place dès le début, rien ne sort du sol.)
    .filter((e) => !ensemble.trunks && Number.isFinite(e.time) && e.time + rise > ensemble.start + grace)
    .sort((a, b) => a.time - b.time);

  // Plan large : le meneur et ses voisins qui jouent (voir groupShot.js), de plus en plus près à mesure que le morceau monte.
  // Le plateau entier ne se voit qu'à l'allumage, au sommet et à la finale.
  const spread = spreadOf(ensemble);
  const arc = arcOf(ensemble);
  const apex = apexOf(ensemble) ?? -Infinity;
  const grouped = []; // plans de groupe déjà faits
  const hides = (p, q, k, upto) => blocked(obstacles, p, q, own[k], upto);
  const stand = (p) => minCameraHeight(obstacles, p[0], p[2], o.clearance) + 0.05;
  /** Ce qu'on entend de chacun sur [a, b) ; si tout se tait, ce qui vient ensuite. */
  const sounding = (a, b) => {
    const now = inst.map((_, k) => Math.sqrt(power(k, a, b)) * (0.3 + audible(k, a, b)));
    if (now.some((h) => h > 0)) return now;
    const soon = Math.min(...inst.map((ins) => ins.onsets[lowerBound(ins.onsets, a)] ?? Infinity));
    return inst.map((ins) => Number((ins.onsets[lowerBound(ins.onsets, a)] ?? Infinity) < soon + 3));
  };
  const wide = (from = t, to = from + 4) => {
    if (ensemble.trunks && spread) {
      const shot = groupShot({ instruments: inst, heard: sounding(from, to), tension: arc(from), past: grouped, stand, hides, reach: stageR * 1.25, rosace: ensemble.rosace, fov: LENS.wide });
      if (shot) {
        grouped.push(shot);
        return { type: 'wide', subject: -1, ...shot };
      }
      const angle = (random() < 0.5 ? -1 : 1) * (0.28 + random() * 0.24);
      const across = spread.halfX * Math.cos(angle) + spread.halfZ * Math.abs(Math.sin(angle));
      const dist = (0.54 * across) / (half(LENS.wide) * (16 / 9)) + 0.3 * spread.halfZ;
      return { type: 'wide', subject: -1, center: [0, 1.6, spread.cz], dist, height: dist * 0.2, angle, fov: LENS.wide };
    }
    return {
      type: 'wide',
      subject: -1,
      center: [0, 1.5, -stageR * 0.42],
      dist: stageR * 1.15 + 4,
      height: stageR * 0.42 + 3,
      angle: (random() - 0.5) * 0.7,
    };
  };

  /** Position de caméra d'un plan cadré (sans la rotation lente). */
  const eye = (center, angle, dist, height) => [center[0] + Math.sin(angle) * dist, center[1] + height, center[2] + Math.cos(angle) * dist];

  /**
   * Angle de prise de vue : le plus proche de l'axe voulu d'où le sujet n'est masqué par
   * aucun autre instrument, au début comme à la fin du plan (rotation lente comprise), et le
   * moins couvert sur ses bords.
   */
  const clearAngle = (k, center, angle, dist, height, duration) => {
    let best = null;
    for (const da of [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.15, -1.15]) {
      const a = angle + da;
      const from = [a - 0.06 * duration, a, a + 0.06 * duration].map((b) => {
        const p = eye(center, b, dist, height);
        p[1] = Math.max(p[1], minCameraHeight(obstacles, p[0], p[2]));
        return p;
      });
      // D'abord le centre du sujet, du début à la fin ; puis ses bords (une vasque du voisin en amorce).
      // Aucun angle tout à fait dégagé : le moins gêné, plutôt que celui qu'on voulait.
      const barred = from.filter((p) => blocked(obstacles, p, center, own[k])).length;
      const w = (inst[k].focus.radius ?? 2) * 0.6;
      // (Au milieu de l'instrument, et là où les billes le frappent, plus bas : une rampe du voisin y cachait tout.)
      const hidden = [0, -0.8].flatMap((y) => [-1, -0.5, y ? 0 : null, 0.5, 1].filter((x) => x !== null && blocked(obstacles, from[1], [center[0] + Math.cos(a) * w * x, Math.max(0.4, center[1] + y), center[2] - Math.sin(a) * w * x], own[k]))).length;
      // Avant-plan : une potence ou une rampe tout près de l'objectif, sous l'axe, ne coupe pas la visée mais mange le bas de l'image.
      const low = center[1] - 0.14 * dist;
      const crowd = [-0.7, 0, 0.7].filter((x) => blocked(obstacles, from[1], [center[0] + Math.cos(a) * w * x, low, center[2] - Math.sin(a) * w * x], own[k], 0.6)).length;
      const cost = barred * 1.5 + crowd * 0.9 + hidden * 0.3 + Math.abs(da);
      if (!best || cost < best.cost - 1e-9) best = { a, cost };
      if (best.cost <= Math.abs(da)) break;
    }
    return best.a;
  };

  const shots = [];
  let lastType = null; // type du plan précédent
  const struck = new Map();
  const pipework = new Map();
  const plumbing = (k) => pipework.get(k) ?? pipework.set(k, plumbingOf(ensemble, k)).get(k);
  const strikes = (k) => struck.get(k) ?? struck.set(k, hearStrikes(strikesOf(ensemble, k), ear.heard[k])).get(k);

  /**
   * Plan cadré sur un instrument, d'un type tiré au sort. `prev` : le plan précédent s'il
   * filme déjà ce sujet. Couper entre deux cadrages presque pareils fait un saut à l'image
   * (faux raccord) : le nouveau plan change franchement d'axe (`reframe` rad au moins) et
   * de type ; si l'axe ne peut pas changer assez (un instrument masque l'autre côté), il
   * change de grosseur.
   */
  const framed = (k, duration, solo = false, prev = null, revisit = false, whole = false) => {
    const ins = inst[k];
    const { center, radius } = ins.focus;
    const cam = { distScale: 1.7, minHeight: 0, allowLow: true, ...ins.camera };
    // Un soliste : contre-plongée, travelling, gros plan ; pas de grue, on reste sur lui.
    const pick = (r) =>
      solo
        ? cam.allowLow && r < 0.3 ? 'low' : r < 0.6 ? 'dolly' : 'close'
        : cam.allowLow && r < 0.22 ? 'low' : r < 0.42 ? 'dolly' : r < 0.58 ? 'crane' : 'close';
    let type = pick(random());
    // Ni deux fois de suite le même type sur ce sujet, ni le même qu'au plan d'avant, quel qu'il soit.
    for (let n = 0; (type === prev?.type || type === lastType) && n < 4; n++) type = pick(random());
    // Distance pour 40°, puis recul (ou approche) propre à l'objectif du plan : le champ
    // libre est vérifié depuis la position réelle de la caméra.
    const framing = radius * cam.distScale + 1.5;
    let dist = (type === 'low' ? radius * 1.3 + 1.5 : type === 'dolly' ? framing * 0.9 : framing) * pullBack(type);
    const height = Math.max(cam.minHeight, radius * 0.45 + 0.8);
    const front = ins.front ?? 0;
    // Gros plan : au téléobjectif depuis le pied de l'estrade, sur l'endroit où les billes frappent.
    if (!whole && (solo || drive(t) >= o.detailHeat) && prev?.type !== 'detail' && lastType !== 'detail' && detailTime < o.detailShare * (t1 - t0) && random() < o.detailChance * (solo ? 1.4 : 1)) {
      const spot = strikeSpot(strikes(k), t, t + duration);
      if (spot) {
        const reach = clamp(framing * 0.85, 4, 7);
        const h = Math.max(0.7, cam.minHeight - 0.4) + random() * 0.8;
        const field = clamp(0.45 + spot.spread * 0.4, o.detailField, 1.3); // demi-hauteur du champ, selon l'étendue de ce qui se joue
        // De l'autre côté qu'au plan d'avant, et là où les tuyaux de l'instrument masquent le moins.
        const sign = prev?.angle !== undefined ? -Math.sign(wrap(prev.angle - front) || 1) : random() < 0.5 ? -1 : 1;
        const best = [0.2, 0.4, 0.6, 0.8, 1, -0.3, -0.6, -0.9]
          .flatMap((da) => [h, h + 0.9].map((y) => ({ a: front + sign * da, y, side: da < 0 ? 0.6 : 0 })))
          .map((v) => {
            const p = eye(spot.center, v.a, reach, v.y);
            p[1] = Math.max(p[1], minCameraHeight(obstacles, p[0], p[2], o.clearance));
            const free = Math.hypot(p[0], p[2]) < stageR - 0.5 && !blocked(obstacles, p, spot.center, own[k]);
            return { ...v, cost: free ? veil(plumbing(k), p, spot.center, field) + v.side + random() * 0.8 : Infinity };
          })
          .sort((x, y) => x.cost - y.cost)[0];
        if (best.cost < Infinity) return { subject: k, center: spot.center, angle: best.a, type: 'detail', dist: reach, height: best.y, strikes: strikes(k), fov: (Math.atan(field / Math.hypot(reach, best.y)) * 360) / Math.PI };
      }
    }
    // Au ras de l'estrade, au grand-angle : l'instrument se dresse, ou file en perspective.
    if (!whole && ensemble.trunks && !cam.allowLow && prev?.type !== 'hero' && lastType !== 'hero' && random() < o.heroChance) {
      const y = (ins.riser ?? 0) + 0.45;
      const sign = prev?.angle !== undefined ? -Math.sign(wrap(prev.angle - front) || 1) : random() < 0.5 ? -1 : 1;
      for (const da of random() < 0.5 ? [1.05, 0.55, -1.05, -0.55] : [0.5, 1, -0.5, -1])
        for (let dist = radius + 1.2; dist < 8.5; dist += 0.4) {
          const a = front + sign * da;
          const ok = [a - 0.06 * duration, a, a + 0.06 * duration].every((b) => {
            const p = eye(center, b, dist, y - center[1]);
            return minCameraHeight(obstacles, p[0], p[2], o.clearance) <= y + 0.05 && Math.hypot(p[0], p[2]) < stageR - 0.5 && !blocked(obstacles, p, center, own[k]);
          });
          // L'instrument remplit le cadre : le champ s'ajuste au recul qu'il a fallu prendre.
          if (ok) return { subject: k, center, angle: a, type: 'hero', dist, height: y - center[1], fov: clamp((Math.atan((radius * (0.55 + 0.25 * Math.cos(da))) / dist) * 360) / Math.PI, 24, LENS.hero) };
        }
    }
    const backOk = !cam.noBack && t - lastBack >= o.backGap;
    // Vu de dos à un moment du plan (rotation lente comprise).
    const behind = (a) => Math.abs(wrap(a - front)) + Math.abs(o.orbitSpeed * duration) > o.backAngle;
    let angle;
    let tight = false;
    if (prev?.angle !== undefined) {
      // Axe de fin du plan précédent ; on part de l'autre côté, vers la face de l'instrument.
      const last = prev.angle + (prev.spin ?? 0) * (prev.end - prev.start);
      const step = o.reframe + random() * 0.4;
      const sides = [last + step, last - step].sort((a, b) => Math.abs(wrap(a - front)) - Math.abs(wrap(b - front)));
      const apart = (a) => Math.abs(wrap(a - last));
      // Pas de dos, sauf contrechamp bref et espacé (voir backMax) ; à défaut, on se resserre.
      // Un instrument retrouvé après d'autres plans (revisit) n'est jamais repris de dos : le
      // contrechamp n'a de sens qu'enchaîné au plan de face.
      const options = sides.map((a) => clearAngle(k, center, a, dist, height, duration)).filter((a) => (backOk && !revisit) || !behind(a));
      // Une rangée se lit de face ou de trois quarts : par la tranche, ses frappes se cachent les unes les autres.
      const open = options.filter((a) => Math.abs(wrap(a - front)) < o.edgeOn);
      angle = (open.length ? open : options).sort((a, b) => apart(b) - apart(a))[0] ?? clearAngle(k, center, last + Math.sign(wrap(front - last)) * o.reframe * 0.5, dist, height, duration);
      if (apart(angle) < o.reframe * 0.75) tight = !whole && !prev.tight;
    } else angle = clearAngle(k, center, front + (random() - 0.5) * 1.1, dist, height, duration);
    if (tight) dist *= 0.7;
    const base = { subject: k, center, angle, type, dist, fov: LENS[type], ...(tight ? { tight } : {}), ...(behind(angle) ? { behind: true } : {}) };
    if (type === 'low') {
      const closeDist = (framing * pullBack('close')) * (tight ? 0.7 : 1);
      return { ...base, height: 0.6 - center[1] * 0.5, fallback: { type: 'close', dist: closeDist, height, fov: LENS.close } };
    }
    // Travelling : course à la mesure de la durée (≈ 0,45 m/s en moyenne), un plan court ne file pas.
    if (type === 'dolly') return { ...base, height, travel: (random() < 0.5 ? -1 : 1) * Math.min(3.5, radius * 1.4, 0.45 * duration) };
    if (type === 'crane') {
      const up = random() < 0.5;
      return { ...base, height: up ? Math.max(cam.minHeight, 0.4) : height + 2.2, height2: up ? height + 2.2 : Math.max(cam.minHeight, height * 0.7) };
    }
    return { ...base, height };
  };

  /**
   * Largeur apparente d'un instrument vu sous cet angle, parcours des billes compris. Une batterie est au milieu d'une couronne de rails : on cadre les fûts.
   */
  const breadth = (k, angle) => {
    const f = inst[k].footprint;
    const { radius } = inst[k].focus;
    if (!f) return radius * 2;
    const d = angle - f.yaw;
    const deck = 2 * (f.halfW * Math.abs(Math.cos(d)) + f.halfD * Math.abs(Math.sin(d)));
    return Math.min(deck, radius * (inst[k].kind === 'drums' ? 1.9 : 2.8));
  };
  /** Nombre d'étages d'une tour qui jouent dans [a, b). */
  const voicesIn = (k, a, b) => (inst[k].voices ?? []).filter((onsets) => countOnsets(onsets, a, b) > 1).length;
  /**
   * Grosseur du plan. `whole` : l'instrument entier tient dans l'image. Sinon le cadre se resserre
   * sur la zone jouée (un grand clavier dont on n'entend qu'une octave), mais il garde assez de
   * l'instrument pour qu'on le reconnaisse.
   */
  const size = (shot, a, b, whole) => {
    // Machine à étages : dès que deux voix se doublent, on montre la colonne entière.
    const { tall } = inst[shot.subject].focus;
    if (tall && voicesIn(shot.subject, a, b) > 1) whole = true;
    if (!['close', 'crane', 'dolly', 'low', 'hero'].includes(shot.type)) return;
    const wide = breadth(shot.subject, shot.angle);
    const { radius } = inst[shot.subject].focus;
    const spot = strikeZone(strikes(shot.subject), a, b);
    for (const q of [shot, shot.fallback]) {
      if (!q) continue;
      const now = half(q.fov ?? REFERENCE_FOV);
      const least = Math.max(((whole ? o.whole : o.part) * wide) / (q.dist * (32 / 9)), tall ? ((whole ? o.whole : o.part * 0.7) * tall) / (2 * q.dist) : 0);
      const need = whole || !spot ? 1 : clamp((spot.spread * 1.9 + 0.7) / Math.max(1, radius), 0.5, 1);
      let t = whole ? Math.max(now * 0.85, least) : Math.max(now * need, least);
      // Au-delà d'un objectif de 46°, on recule plutôt que de déformer.
      const most = half(46);
      if (t > most) {
        q.dist *= Math.min(tall ? 1.8 : 1.35, t / most);
        t = most;
      }
      q.fov = (Math.atan(t) * 360) / Math.PI;
    }
    if (whole) shot.whole = true;
  };

  /** Dialogue : deux instruments cadrés ensemble, de face, à mi-chemin. */
  const duo = (a, b, duration) => {
    const ca = inst[a].focus.center;
    const cb = inst[b].focus.center;
    const center = ca.map((v, i) => (v + cb[i]) / 2);
    const sep = Math.hypot(ca[0] - cb[0], ca[2] - cb[2]);
    const span = sep + Math.max(inst[a].focus.radius, inst[b].focus.radius) * 1.2;
    // Champ horizontal ≈ 1,2 × la distance (objectif 40°, image 16:9) : les deux tiennent.
    const framing = Math.max(6, span / 1.1 + 1);
    const dist = framing * pullBack('duo');
    const height = framing * 0.32 + 1;
    const toAudience = Math.atan2(-center[0], R * 0.8 - center[2]);
    const angle = clearAngle(a, center, toAudience + (random() - 0.5) * 0.4, dist, height, duration);
    return { type: 'duo', subject: a, partner: b, center, angle, dist, height, fov: LENS.duo };
  };

  // --- Écoute : ligne mélodique, phrases et réponses.
  const lines = inst.map((ins) => ins.line ?? []);
  const lineTimes = lines.map((l) => l.map((n) => n.time));
  /** Notes d'un instrument dans [a, b). */
  const notesIn = (k, a, b) => lines[k].slice(lowerBound(lineTimes[k], a), lowerBound(lineTimes[k], b));
  /**
   * Saillance mélodique d'un instrument sur [a, b) : on écoute la voix la plus aiguë, la
   * plus chantante (peu d'accords), jouée fort ; un break de batterie (plus dense que
   * d'habitude) passe devant ; la basse et l'orgue ne sont filmés que s'ils sont seuls.
   */
  const salience = (k, a, b) => {
    const ins = inst[k];
    const n = countOnsets(ins.onsets, a, b);
    if (!n) return 0;
    if (ins.kind === 'drums') {
      const ratio = n / (rate[k] * (b - a) + 1);
      return ratio > 1.3 ? 2.2 * (ratio - 0.8) : (showy[k] ? 0.9 : 0.25) * ratio;
    }
    if (!MELODIC.has(ins.kind)) return (showy[k] ? 0.9 : 0.35) * Math.sqrt(n / (rate[k] * (b - a) + 1));
    const notes = notesIn(k, a, b);
    if (!notes.length) return 0.3;
    let pitch = 0;
    let vel = 0;
    for (const x of notes) {
      pitch += x.midi;
      vel += x.velocity;
    }
    pitch /= notes.length;
    vel /= notes.length;
    const chords = notes.length / new Set(notes.map((x) => Math.round(x.time * 20))).size; // notes par attaque
    const register = clamp(0.6 + (pitch - 55) / 30, 0.4, 1.6);
    return Math.sqrt(Math.min(notes.length, 24)) * register * (0.5 + vel) / Math.sqrt(chords);
  };
  const power = loudnessMeter(inst);
  const louds = inst.map((ins) => ins.loud ?? []);
  /** Début de phrase dans [a, b) : une note après au moins `phraseGap` de silence. */
  const phraseStart = (k, a, b) => {
    const on = inst[k].onsets;
    for (let i = lowerBound(on, a); i < on.length && on[i] < b; i++) if (i === 0 || on[i] - on[i - 1] >= o.phraseGap) return on[i];
    return null;
  };
  /** Fin de la phrase en cours du sujet, si elle tombe dans [a, b]. */
  const phraseEnd = (k, a, b) => {
    const on = inst[k].onsets;
    for (let i = lowerBound(on, a); i < on.length && on[i] <= b; i++) if (i === on.length - 1 || on[i + 1] - on[i] >= o.phraseGap) return on[i];
    return null;
  };
  /** Les deux instruments jouent-ils en alternance (peu de recouvrement) dans [a, b) ? */
  const alternate = (p, q, a, b) => {
    const sp = notesIn(p, a, b);
    const sq = notesIn(q, a, b);
    if (sp.length < 2 || sq.length < 2) return false;
    const span = (ns) => [ns[0].time, ns[ns.length - 1].time + ns[ns.length - 1].duration];
    const [p0, p1] = span(sp);
    const [q0, q1] = span(sq);
    const overlap = Math.max(0, Math.min(p1, q1) - Math.max(p0, q0));
    return overlap < 0.35 * Math.min(p1 - p0, q1 - q0) + 0.3;
  };

  /** Bille à suivre : lancée dans les premières secondes du plan, la plus forte (note accentuée). */
  const followBall = (t) => {
    if (!ballsModel) return -1;
    const balls = ballsModel.balls;
    let best = -1;
    let bestScore = 0.8; // au moins 0,8 s de vol
    for (let i = lowerBound(balls, t + 0.2, (b) => b.launch); i < balls.length && balls[i].launch < t + 1.2; i++) {
      const b = balls[i];
      const score = b.lastImpact - b.launch + 0.5 * b.velocity;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    return best;
  };

  // Insert sur une machine : celle qui alimente l'instrument qu'on écoute, ou à défaut le
  // plus en vue de ceux qui jouent et ont une ligne (le marimba et les archets n'en ont pas).
  const machines = machinePoints(ensemble);
  // Matériel de sonorisation de chaque estrade, en coordonnées de la scène.
  const gear = inst.map((ins) => {
    const f = ins.footprint;
    if (!f || !ins.deckProps) return [];
    const c = Math.cos(f.yaw);
    const s = Math.sin(f.yaw);
    return ins.deckProps
      .filter((p) => GEAR.has(p.kind))
      .map((p) => {
        const [lx, lz] = p.center;
        // Face avant (+z de l'objet) ; un micro se lit sous tous les angles.
        const yaw = f.yaw + p.yaw;
        const facing = p.kind === 'mic' ? null : [Math.sin(yaw), Math.cos(yaw)];
        return { x: f.center[0] + lx * c + lz * s, z: f.center[1] - lx * s + lz * c, y: ins.riser ?? 0, top: PROP_SIZES[p.kind].top, facing };
      });
  });
  const gearShown = new Map(); // objet → nombre de plans à travers lui
  /**
   * Plan à travers un objet de l'estrade du sujet : caméra au long foyer, derrière l'objet
   * dans l'axe objet → instrument, assez loin pour ne pas survoler l'estrade ; visée entre
   * les deux, l'objet en bas du cadre, l'instrument au-dessus de lui. null si aucun objet
   * n'est visible de là.
   */
  const through = (k, t, duration) => {
    const { center } = inst[k].focus;
    const front = inst[k].front ?? 0;
    const backOk = !inst[k].camera?.noBack && t - lastBack >= o.backGap;
    const found = [];
    for (const g of gear[k]) {
      const anchor = [g.x, g.y + g.top * 0.6, g.z];
      const base = Math.atan2(g.x - center[0], g.z - center[2]);
      for (const da of [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1]) {
        const a = base + da;
        // Un ampli, un boîtier, un retour vus de dos ne sont qu'une boîte noire.
        if (g.facing && g.facing[0] * Math.sin(a) + g.facing[1] * Math.cos(a) < 0.25) continue;
        const back = 2.6 + random() * 0.8;
        const px = g.x + Math.sin(a) * back;
        const pz = g.z + Math.cos(a) * back;
        const py = Math.max(minCameraHeight(obstacles, px, pz, o.clearance), g.y + g.top + 0.3);
        if (py > g.y + g.top + 1.5) continue; // il faudrait survoler l'estrade : l'objet sortirait du cadre
        const position = [px, py, pz];
        const behind = Math.abs(wrap(Math.atan2(px - center[0], pz - center[2]) - front)) > o.backAngle;
        if (behind && !backOk) continue;
        if (blocked(obstacles, position, anchor, own[k])) continue;
        // Visée : l'objet dans le tiers bas de l'image, l'instrument au-dessus, dans le cadre.
        const half = (LENS.through * Math.PI) / 360;
        const pitch = (q) => Math.atan2(q[1] - py, Math.hypot(q[0] - px, q[2] - pz));
        const [pa, pc] = [pitch(anchor), pitch(center)];
        const view = clamp(pc, pa + 0.25 * half, pa + 0.55 * half);
        if (pc > view + half * 0.85) continue; // l'instrument sortirait par le haut
        const yaw = Math.atan2(lerp(anchor[0], center[0], 0.3) - px, lerp(anchor[2], center[2], 0.3) - pz);
        const reach = Math.hypot(center[0] - px, center[2] - pz);
        const target = [px + Math.sin(yaw) * reach, py + Math.tan(view) * reach, pz + Math.cos(yaw) * reach];
        found.push({ g, position, target, anchor, behind });
        break;
      }
    }
    if (!found.length) return null;
    // Le moins montré d'abord, à égalité au hasard.
    found.sort((p, q) => (gearShown.get(p.g) ?? 0) - (gearShown.get(q.g) ?? 0) || random() - 0.5);
    // De face d'abord : le contrechamp de dos reste l'exception.
    if (found.some((f) => !f.behind) && random() < 0.75) found.sort((p, q) => p.behind - q.behind);
    const pick = found[0];
    gearShown.set(pick.g, (gearShown.get(pick.g) ?? 0) + 1);
    return { type: 'through', subject: k, behind: pick.behind, center, position: pick.position, target: pick.target, anchor: pick.anchor, travel: (random() < 0.5 ? -1 : 1) * (0.3 + random() * 0.3), fov: LENS.through };
  };

  // Place d'une caméra au milieu du réseau : ni dans un instrument, ni sur le chemin d'une bille.
  let sky = null;
  let floorParts = null;
  const standing = (p) => {
    if (Math.hypot(p[0], p[2]) > stageR - 0.5 || minCameraHeight(obstacles, p[0], p[2], o.clearance) > p[1] + 0.05) return false;
    sky ??= skyIndex(ensemble);
    floorParts ??= [
      ...(ensemble.trunks?.lines ?? []).flatMap((l) => (l.figures ?? []).flatMap((f) => f.world.filter((_, i) => i % 4 === 0).map(([x, y, z]) => [x, y + 0.45, z, 0.5]))),
      ...(ensemble.trunks?.exchanges ?? []).flatMap((x) => [...(x.rail ? x.rail.world.filter((_, i) => i % 6 === 0).map((p) => [p[0], p[1] + 0.3, p[2], 0.5]) : [[x.mortar[0], 1.2, x.mortar[2], 0.7]]), [x.bowl[0], 2, x.bowl[2], 0.8], ...x.bounces.map((b) => [b.at[0], 1.1, b.at[2], 0.8]), ...x.gates.map((g) => [g.at[0], g.at[1] + 0.5, g.at[2], 0.5])]),
    ];
    return sky(p, 0.4) && floorParts.every((q) => p[1] > q[1] || Math.hypot(p[0] - q[0], p[2] - q[2]) > q[3]);
  };

  /** Côtés du grand huit où au moins trois billes dévalent pendant le plan. */
  const ridingAt = (t, duration) => machines.filter((m) => m.kind === 'coaster' && lowerBound(m.passes, t + duration - 0.8) - lowerBound(m.passes, t) >= 3);
  let coasterShown = false;
  // Parcours de retour des rangées : chacun son tour, le moins montré d'abord.
  const rideShown = new Map();
  const rideKey = (m) => m.key ?? m.instrument;
  const ridesAt = (t, duration) => machines.filter((m) => SHOWS.has(m.kind) && (m.kind === 'chain' ? lowerBound(m.passes, t + o.chainMax - 0.8) > lowerBound(m.passes, t + 1.2) : lowerBound(m.passes, t + duration - 0.8) - lowerBound(m.passes, t) >= (m.kind === 'exchange' ? 2 : 3)));
  const rideAt = new Map(); // dernier passage à l'écran de chaque spectacle
  const rested = (m, t) => t - (rideAt.get(rideKey(m)) ?? -Infinity) > o.rideRest;
  const freshRide = (t, duration) => ridesAt(t, duration).some((m) => !rideShown.has(rideKey(m)));
  const machineShot = (ranked, duration, t, skipCoaster = false, tried = new Set()) => {
    const k = ranked.find((i) => machines.some((m) => m.instrument === i)) ?? -1;
    const own = machines.filter((m) => m.instrument === k);
    const engine = machines.filter((m) => m.kind === 'engine');
    const r = random();
    // Le grand huit, quand des billes y dévalent : l'insert le plus spectaculaire.
    // La première occasion est toujours prise : tout morceau qui s'y prête le montre.
    const riding = skipCoaster ? [] : ridingAt(t, duration);
    let rides = skipCoaster ? [] : ridesAt(t, duration).filter((m) => !tried.has(m) && rested(m, t));
    // Le coup de gong n'attend pas : la réaction en chaîne passe avant le reste.
    if (rides.some((m) => m.kind === 'chain')) rides = rides.filter((m) => m.kind === 'chain');
    const least = Math.min(...rides.map((m) => rideShown.get(rideKey(m)) ?? 0));
    const pool = riding.length && (r < 0.2 || !coasterShown) ? riding : rides.length && r < (least ? 0.5 : 0.95) ? rides.filter((m) => (rideShown.get(rideKey(m)) ?? 0) === least) : r < 0.55 ? own.filter((m) => m.kind === 'gate') : r < 0.75 ? own.filter((m) => m.kind === 'paint') : engine;
    let choices = pool.length ? pool : own.length ? own : engine.length ? engine : riding;
    if (o.machineOnly) choices = machines.filter((x) => o.machineOnly.includes(x.kind) && (x.instrument === k || x.kind === 'engine' || riding.includes(x) || rides.includes(x)));
    if (!choices.length) return null;
    const m = choices[Math.floor(random() * choices.length)];
    // Reculs et hauteurs essayés dans l'ordre : de l'insert serré au plan un peu plus large
    // (une porte est au pied d'une estrade, que la caméra ne doit pas frôler).
    // Cabines et machine à vapeur sont agrandies (trunks.js) : le cadrage recule d'autant.
    const grow = m.kind === 'engine' ? m.scale ?? 1 : m.kind === 'paint' ? Math.sqrt(ensemble.trunks?.options.boothScale ?? 1) : 1;
    // Parcours d'une rangée : assez de recul pour que la crête et les figures tiennent dans l'image.
    const fit = m.kind === 'ride' || m.kind === 'skyway' || m.kind === 'chain' ? clamp((m.half + 0.3) / (half(LENS.machine) * (16 / 9)), m.kind === 'ride' ? 4.6 : 3.4, 9) : 0;
    const looks = {
      gate: [[2.2, 0.65], [2.8, 0.85], [1.8, 0.55]],
      paint: [[2.4, 1.05], [3, 1.2], [1.9, 0.95]],
      engine: [[2.3, 0.8], [2.9, 1.0], [3.6, 1.3]],
      coaster: [[5.6, 0.7], [6.2, 1.3], [5.2, 1.0], [6.2, 2.0], [5.4, 2.6], [4.6, 0.9], [4.6, 1.8]] /* la crête et le looping tiennent dans l'image */,
      ride: [[fit, 0.35], [fit * 1.15, 0.9], [fit * 0.85, 0.6], [fit * 1.15, 1.6], [fit * 0.8, 1.5], [fit * 1.3, 2.4]],
      chain: [[fit, 0.35], [fit * 1.1, 0.8], [fit * 0.9, 1.1], [fit * 1.2, 1.6]],
      exchange: [[5.2, 0.6], [6, 1], [4.4, 0.7], [4, 1.1]],
      skyway: [[fit * 1.2, 0.8], [fit * 1.2, 1.9], [fit, 0.6], [fit, 1.3]] /* de trois quarts : l'enfilade des loopings */,
    }[m.kind].map(([d, h]) => [d * grow, h * grow]);
    // De côté, un peu en aval : on voit la file de billes arriver vers la machine.
    const sideAngle = Math.atan2(m.along[1], -m.along[0]);
    let sides = random() < 0.5 ? [sideAngle, sideAngle + Math.PI] : [sideAngle + Math.PI, sideAngle];
    // Grand huit : toujours du côté du public, l'orchestre derrière (de l'autre, le fond est vide).
    if (m.kind === 'coaster') sides = sides.sort((p, q) => eye(m.center, q, 1, 0)[2] - eye(m.center, p, 1, 0)[2]).slice(0, 1);
    // Parcours d'une rangée : de face, à travers l'instrument, comme le voit le public.
    if (m.kind === 'ride' || m.kind === 'exchange') sides = [m.facing];
    // La voie elle-même ne masque pas la voie.
    const around = m.kind === 'coaster' ? obstacles.filter((q) => q.coaster !== m.path) : m.kind === 'ride' ? obstacles.filter((q) => q.owner !== m.instrument) : m.kind === 'chain' ? obstacles.filter((q) => q.chain !== m.owner) : obstacles;
    for (const [dist, height] of looks)
      for (const base of sides)
        for (const da of m.kind === 'exchange' ? [0.35, -0.35, 0.6, -0.6, 0.9, -0.9] : m.kind === 'skyway' ? [0.75, -0.75, 0.45, -0.45, 1, -1, 0.1] : m.kind === 'coaster' || m.kind === 'ride' ? [0.3, -0.3, 0, 0.6, -0.6, 0.9, -0.9] : [0.45, -0.45, 0.8, -0.8]) {
          const angle = base + da;
          const ok = [angle - 0.06 * duration, angle + 0.06 * duration].every((a) => {
            const p = eye(m.center, a, dist, height);
            const floor = minCameraHeight(obstacles, p[0], p[2], o.clearance);
            return floor <= p[1] + 0.05 && Math.hypot(p[0], p[2]) < stageR - 0.5 && !blocked(around, p, m.center);
          });
          if (ok) return { type: 'machine', machine: m.kind, subject: -1, owner: rideKey(m), center: m.center, angle, dist, height, fov: LENS.machine };
        }
    // Vue bouchée : un autre spectacle du même instant, s'il y en a.
    const others = SHOWS.has(m.kind) && !skipCoaster ? rides.filter((x) => x !== m && !tried.has(x)) : [];
    if (others.length) return machineShot(ranked, duration, t, false, tried.add(m));
    // Vue bouchée sur le grand huit : une autre machine, à la fréquence ordinaire.
    if ((m.kind === 'coaster' || SHOWS.has(m.kind)) && random() < o.machineChance) return machineShot(ranked, duration, t, true);
    return null;
  };

  // Solos : le soliste est le sujet, du début à la fin du solo.
  const solos = [];
  for (const so of findSolos(ensemble, o)) {
    const prev = solos.findLast((x) => x.k === so.k);
    if (prev && so.start - prev.end <= o.soloJoin) prev.end = Math.max(prev.end, so.end);
    else solos.push({ ...so });
  }
  /** Solo en cours sur [a, b) : celui qui en couvre la plus grande part (au moins la moitié). */
  const soloIn = (a, b) => {
    let best = null;
    let cover = Math.min(2, (b - a) / 2);
    for (const so of solos) {
      const c = Math.min(b, so.end) - Math.max(a, so.start);
      if (c >= cover) [best, cover] = [so, c];
    }
    return best;
  };

  const attacks = [...new Set(inst.flatMap((i) => i.onsets))].sort((a, b) => a - b);
  /** Intensité de la musique au début d'un plan (0 calme, 1 au plus fort). */
  const drive = (a) => (ear.intensity(a + 0.5) + ear.intensity(a + 2) + ear.intensity(a + 3.5)) / 3;
  /** Puissance de tout l'orchestre sur [a, b) (à défaut, densité d'attaques). */
  const energy = (a, b) => {
    let e = 0;
    for (let k = 0; k < inst.length; k++) e += power(k, a, b);
    return e || (lowerBound(attacks, b) - lowerBound(attacks, a)) / Math.max(1e-3, b - a);
  };
  /**
   * Mouvement de la caméra pendant un plan, motivé par la musique : la puissance monte
   * entre la première et la seconde moitié → on avance ; elle retombe → on recule ; passage
   * calme → caméra posée ; sinon une lente rotation, plus vive si ça joue dense. Un travelling
   * ou une grue ont déjà leur mouvement : ils ne tournent pas en plus.
   */
  const motion = (shot) => {
    const { start, end } = shot;
    const mid = (start + end) / 2;
    const [e0, e1] = [energy(start, mid), energy(mid, end)];
    const side = random() < 0.5 ? -1 : 1;
    shot.spin = 0;
    if (shot.type === 'dolly' || shot.type === 'crane' || shot.type === 'reveal' || shot.type === 'follow' || shot.type === 'through' || shot.type === 'machine' || shot.type === 'flight' || shot.type === 'detail') return;
    const busy = 0.6 + 0.9 * drive(start); // > 1 : plus intense que d'habitude
    const r = random();
    if (e0 > 0 && e1 > e0 * o.swell) shot.move = 'push';
    else if (e1 > 0 && e0 > e1 * o.swell) shot.move = 'pull';
    else if (busy < 0.85 ? r < 0.6 : r < 0.3) shot.move = 'still';
    else if (r < 0.42 && shot.type !== 'wide') shot.move = random() < 0.65 ? 'push' : 'pull';
    else {
      shot.move = 'orbit';
      shot.spin = side * o.orbitSpeed * clamp(busy, 0.6, 1.5);
    }
  };
  /**
   * Composition : sujet sur un tiers de l'image, l'espace libre du côté où l'on voit le reste
   * de l'orchestre (les autres instruments dans le champ, ou juste à côté) : l'image dit d'où
   * vient la musique. Personne d'un côté ni de l'autre : le côté opposé au plan précédent.
   * Un sujet qui remplit le cadre est moins décalé, pour ne pas le couper. Le travelling garde
   * son propre glissement du sujet dans l'image.
   */
  let lastFrame = 1;
  const compose = (shot) => {
    if (!['close', 'low', 'crane'].includes(shot.type) || shot.entry) return;
    const { radius, center } = inst[shot.subject].focus;
    const a = shot.angle;
    const p = eye(center, a, shot.dist, shot.height);
    // Caméra en (sin a, cos a) du sujet : elle regarde vers (−sin a, −cos a) ; sa droite est (cos a, −sin a).
    const f = [-Math.sin(a), -Math.cos(a)];
    const right = [Math.cos(a), -Math.sin(a)];
    const hw = half(shot.fov ?? REFERENCE_FOV) * (16 / 9);
    let lean = 0;
    inst.forEach((ins, j) => {
      if (j === shot.subject) return;
      const d = [ins.focus.center[0] - p[0], ins.focus.center[2] - p[2]];
      const z = d[0] * f[0] + d[1] * f[1];
      if (z < 1) return;
      const x = (d[0] * right[0] + d[1] * right[1]) / (z * hw);
      if (Math.abs(x) < 1.8) lean += Math.sign(x) / (0.5 + Math.abs(x));
    });
    // Deuxième plan de suite sur le même sujet : il passe sur l'autre tiers (recadrage franc).
    const before = shots.at(-1);
    const side = before?.subject === shot.subject && before.frame ? -Math.sign(before.frame) : Math.abs(lean) < 0.3 ? -lastFrame : lean > 0 ? -1 : 1;
    const mag = clamp(1.05 - radius / (hw * shot.dist), 0.1, o.thirds);
    shot.frame = side * mag * (0.85 + random() * 0.15);
    shot.fill = radius / shot.dist; // pour réduire le décalage sur une image moins large (voir shotPose)
    lastFrame = side;
  };

  let t = t0;
  let lastMachine = -Infinity;
  let lastBack = -Infinity; // fin du dernier plan de dos
  let sinceMachine = 0;
  let lastSubject = -2;
  let repeat = 0; // plans consécutifs sur le même sujet
  const wholeAt = inst.map(() => -Infinity); // fin de son dernier plan entier
  const seen = inst.map(() => t0); // dernier passage à l'écran de chaque instrument
  const recent = inst.map(() => 0); // temps d'écran récent (s), qui s'oublie avec fatigueTau
  let recentAt = t0;
  let sinceWide = 0;
  const paired = new Map(); // dernier dialogue filmé de chaque couple
  let entry = 0;
  // Premières notes : ceux qui ouvrent le morceau sont présentés par l'allumage et le plan
  // d'ensemble ; les autres le sont par un plan sur eux quand ils jouent pour la première fois.
  const introduced = first.map((f) => !(Number.isFinite(f) && f >= show.firstNote + 1));
  // Une première note que personne n'entend n'est pas une entrée : on n'y envoie pas la caméra.
  inst.forEach((_, k) => {
    if (Number.isFinite(first[k]) && audible(k, first[k], first[k] + 3) < 0.12) introduced[k] = true;
  });
  // Coup de lumière : un plan d'ensemble sur la machine qui s'embrase. Si un ou deux instruments
  // y entrent, on les cadre plutôt eux ; si c'est tout l'orchestre (trois et plus, ou la moitié), le plan
  // d'ensemble est bref et on coupe vite sur les nouveaux venus.
  const entering = (d) => first.filter((f, k) => !introduced[k] && f > d - 0.5 && f < d + 2).length;
  const drops = show.drops.filter((d) => entering(d) === 0 || entering(d) >= Math.min(3, inst.length / 2));
  const tutti = new Set(drops.filter((d) => entering(d) >= Math.min(3, inst.length / 2)));
  /** Fin de plan juste avant une première note : sur un temps fort s'il y en a un (coupe franche). */
  const beforeDebut = (f, t) => {
    const target = f - o.debutLead;
    const i = lowerBound(beats, target);
    const near = [beats[i - 1], beats[i]].filter((b) => b !== undefined && b > t + 1.5 && b > f - 2 && b < f - 0.4);
    return near.length ? { end: near.sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0], cut: true } : { end: Math.max(t + 1.5, target), cut: false };
  };
  /** Prochaine première note pas encore montrée dans ]a, b[, hors des instruments de skip. */
  const nextDebut = (a, b, skip = []) => first.reduce((m, f, k) => (!introduced[k] && !skip.includes(k) && f > a && f < b && f < m ? f : m), Infinity);
  let cutPending = false; // le plan précédent s'est terminé sur un temps fort : coupe franche
  const lastFramed = inst.map(() => null); // dernier plan cadré de chaque instrument (axe, type)
  // Débuts de section (sauf le premier) : le montage suit la structure du morceau.
  const sectionStarts = song.sections.slice(1).map((x) => x.start);
  // Une colonne en travers de l'axe, même loin : au téléobjectif, elle cache la bille suivie.
  const columns = obstacles.filter((q) => q.type === 'pillar');
  const columned = (p, q) => {
    const [dx, dz] = [q[0] - p[0], q[2] - p[2]];
    const L2 = dx * dx + dz * dz || 1;
    return columns.some((c) => {
      const u = ((c.x - p[0]) * dx + (c.z - p[2]) * dz) / L2;
      if (u < 0 || u > 0.93) return false;
      const y = p[1] + (q[1] - p[1]) * u;
      return y > c.y0 - 0.2 && y < c.y1 + 0.2 && Math.hypot(p[0] + dx * u - c.x, p[2] + dz * u - c.z) < c.r + 0.15;
    });
  };
  // Spectacles de billes et leurs départs : coups de gong, billes tirées, billes en haut d'une côte.
  const shows = o.machineOnly ? [] : machines.flatMap((m) => {
    if (m.kind === 'chain') return [{ m, starts: m.passes.map((x) => x - o.chainLead) }];
    return [];
  });
  // Vols : les notes jouées par une bille lancée d'assez loin pour qu'on la suive.
  const flights = o.machineOnly ? [] : inst.flatMap((ins, k) => flightsOf(ensemble, k, { heard: ear.heard[k], accents: ear.accents }).map((f) => ({ ...f, k })));
  const places = new Map(); // place de la caméra pour chaque lanceur (la même pour toutes ses billes)
  const placeOf = (f) => {
    if (places.has(f.station)) return places.get(f.station);
    const ins = inst[f.k];
    const around = obstacles.filter((q) => q !== own[f.k]);
    const place = planFlight(f, {
      front: ins.front ?? 0,
      center: ins.focus.center,
      side: flown[f.k].n % 2 ? -1 : 1, // pas deux fois de suite du même côté
      breadth: (a) => breadth(f.k, a),
      free: standing,
      sees: (p, q) => !blocked(around, p, q) && !columned(p, q),
      veiled: (p, q) => veil(plumbing(f.k), p, q, 0.8),
    });
    places.set(f.station, place);
    return place;
  };
  const filmed = new Map(); // lanceurs déjà filmés : le même, de la même place, ferait le même plan
  let lastFlight = -Infinity;
  const flown = inst.map(() => ({ at: -Infinity, n: 0 }));
  /** Le plus beau vol qui commence dans [a, b), hors de l'instrument `skip`. */
  const nextFlight = (a, b, skip) => {
    const list = [];
    for (const f of flights) {
      const start = f.time - f.span - o.flightLead;
      if (start < a || start >= b || f.k === skip || a - flown[f.k].at < o.flightRest) continue;
      if (start < apex && f.time + o.flightHold > apex) continue; // le sommet couperait la bille à peine arrivée
      const score = f.score - 0.12 * Math.min(4, flown[f.k].n) - 0.5 * (filmed.get(f.station) ?? 0);
      if (score >= o.flightScore) list.push({ flight: f, start, score });
    }
    list.sort((p, q) => q.score - p.score);
    for (const x of list.slice(0, 40)) {
      const journey = placeOf(x.flight);
      if (journey) return { ...x, journey };
    }
    return null;
  };
  const kindShown = new Map();
  let booking = null; // rendez-vous du plan qui commence
  const nextShow = (a, b) => {
    const list = [];
    for (const x of shows) {
      if (x.m.kind === 'chain' && a < lastChain + o.chainGap) continue;
      if (!rested(x.m, a)) continue;
      const start = x.starts[lowerBound(x.starts, a)];
      // Le moins montré, d'abord par genre, puis par machine ; la réaction en chaîne à égalité.
      if (start < b) list.push({ ...x, start, rank: (kindShown.get(x.m.kind) ?? 0) + (rideShown.get(rideKey(x.m)) ?? 0) * 2 - (x.m.kind === 'chain' ? 0.5 : 0) });
    }
    return list.sort((p, q) => p.rank - q.rank || p.start - q.start)[0] ?? null;
  };
  let lastChain = -Infinity;
  let sectionTurn = false; // le plan qui commence ouvre une section
  // Allumage : la caméra descend lentement sur la machine encore dans le noir, jusqu'au cadre
  // du plan d'ensemble, pendant que la salle s'allume (voir show.js).
  const reveal = (from, to) => {
    const w = wide(Math.max(t, show.firstNote), Math.max(t, show.firstNote) + 6);
    return { ...w, type: 'reveal', subject: -1, fov: w.fov ?? LENS.reveal, ...from(w), ...to(w) };
  };
  if (show.start < show.firstNote - 1) {
    // Il finit sur le premier temps fort après l'allumage : la coupe tombe avec la musique.
    const ready = show.start + show.options.opening - 0.4;
    const first = beats[lowerBound(beats, ready)];
    const endOpen = Math.min(t1, first !== undefined && first < ready + 4 ? first : show.firstNote >= ready && show.firstNote < ready + 4 ? show.firstNote : ready + 1);
    const shot = reveal((w) => ({ dist: w.dist * 1.9, height: w.dist * 1.9 * Math.tan(0.42) }), (w) => ({ dist2: w.dist, height2: w.height }));
    Object.assign(shot, { start: t, end: endOpen, spin: 0, move: 'still', cut: false });
    shots.push(shot);
    t = endOpen;
  }
  // Finale : le dernier plan commence juste avant la dernière note ; la caméra s'élève et
  // recule pendant que la machine s'éteint.
  const finaleAt = show.lastNote - 1;
  // La rosace (models/rosace.js) : de temps en temps, le vitrail entier ou le bras d'où tombent les billes.
  const { rosace } = ensemble;
  let [roses, roseSeen] = [0, t0 - 6];
  // Ce qu'un point de vue doit laisser voir de la roue : jusqu'à son bord.
  const rim = rosace ? [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [0.5, 0.92].map((r) => fromSite(rosace, [rosace.center[0] + Math.cos((i * Math.PI) / 4) * rosace.R * r, rosace.center[1] + Math.sin((i * Math.PI) / 4) * rosace.R * r, rosace.center[2]]))) : null;
  /** La roue et ceux qu'on entend sur [a, b), d'un point que la caméra peut rejoindre depuis la roue. */
  const wheelAt = (a, b, floor, whole = 0.55) => {
    const near = finaleNear(rosace, 16 / 9);
    const path = (eye) => [0.4, 0.55, 0.7, 0.85].every((u) => {
      const p = near.map((v, i) => lerp(v, eye[i], u));
      return minCameraHeight(obstacles, p[0], p[2], o.clearance) <= p[1] + 0.05;
    });
    const search = (q) => wheelShot({ instruments: inst, heard: sounding(a, b), rosace, rim, stand, hides, stageR, fov: LENS.finale, floor, whole, ...q });
    return search({ path }) ?? search({}) ?? { position: [0, 9.5, stageR], target: [0, 3, 0], group: [] };
  };
  /** La fin a la forme de la musique : un seul qui finit, on part de lui ; elle s'éteint, on va vers la roue ; elle éclate, on recule. */
  const finaleStyle = (last) => {
    const ending = inst.map((_, k) => power(k, last - 3, last + 0.2));
    const top = Math.max(...ending);
    if (ending.filter((p) => p > top * 0.12).length <= 2) return 'last';
    return energy(last - 3, last + 0.2) < 0.7 * energy(last - 16, last - 3) ? 'toward' : 'away';
  };
  /** Le dernier à jouer, de près, du côté d'où l'on découvrira la salle. */
  const lastWord = (last, eye) => {
    const heard = inst.map((_, k) => power(k, last - 1.5, last + 0.2));
    const k = heard.indexOf(Math.max(...heard));
    const { center, radius } = inst[k].focus;
    const dir = Math.atan2(eye[0] - center[0], eye[2] - center[2]);
    for (const da of [0, 0.25, -0.25, 0.5, -0.5])
      for (const d of [radius * 1.7 + 1.6, radius * 2.2 + 2]) {
        const p = [center[0] + Math.sin(dir + da) * d, center[1] + 0.5 + radius * 0.3, center[2] + Math.cos(dir + da) * d];
        const clear = [0, 0.2, 0.4, 0.6, 0.8].every((u) => stand(p.map((v, i) => lerp(v, eye[i], u))) <= lerp(p[1], eye[1], u) + 0.05);
        if (clear && !hides(p, center, k)) return { position: p, target: center };
      }
    return null;
  };
  let drop = 0;
  while (t < t1) {
    const cut = cutPending && shots.length > 0;
    cutPending = false;
    const heat = drive(t);
    const tempo = 1.3 - 0.6 * heat;
    const tension = arc(t);
    let end = Math.min(t1, t + lerp(o.maxShot, o.minShot, heat) * (0.82 + 0.36 * random()) * lerp(1.12, 0.84, tension));
    let shot = null;
    while (entry < entries.length && entries[entry].time < t - 0.6) entry++;
    const e = entries[entry];
    while (drop < drops.length && drops[drop] < t - 0.05) drop++;
    if (t >= finaleAt - 0.05) {
      shot = reveal((w) => ({ dist: w.dist * 0.9, height: w.height }), (w) => ({ dist2: w.dist * 1.45, height2: w.height * 2 + 3 }));
      end = t1;
      if (rosace) {
        // Elle reste seule allumée, tout près ; puis la caméra recule, de son côté, et découvre le plateau.
        shot.rosace = 'finale';
        shot.far = wheelAt(show.lastNote - 9, show.lastNote + 0.5, 0.6, 0.95);
        shot.style = finaleStyle(show.lastNote);
        if (shot.style === 'last') shot.last = lastWord(show.lastNote, shot.far.position);
      }
    } else if (drops[drop] !== undefined && Math.abs(drops[drop] - t) < 0.05) {
      // Coup de lumière : on coupe sur toute la machine qui s'embrase.
      shot = wide();
      shot.drop = true;
      sinceWide = 0;
      if (tutti.has(drops[drop])) {
        end = Math.min(end, t + 2.5);
        const near = beats.filter((b) => b > t + 1.8 && b < t + 3.2);
        if (near.length) end = near.sort((a, b) => Math.abs(a - t - 2.5) - Math.abs(b - t - 2.5))[0];
        cutPending = true;
      }
    } else if (e && e.time <= t + 0.6) {
      // Entrée en scène : l'instrument monte du sol, on le cadre jusqu'après sa première note.
      const ins = inst[e.k];
      const { center, radius } = ins.focus;
      shot = {
        type: 'crane',
        entry: true,
        subject: e.k,
        center,
        angle: (ins.front ?? 0) + (random() - 0.5) * 0.5,
        dist: radius * 1.5 + 2,
        height: Math.max(0.6, radius * 0.6 + 1.4),
        height2: Math.max(0.5, radius * 0.35 + 0.6),
      };
      end = Math.min(t1, Math.max(t + 3, e.time + rise + 2.2));
      entry++;
      // Entrées rapprochées : on enchaîne sur la suivante.
      const following = entries[entry];
      if (following && following.time < end) end = Math.max(t + 2.4, following.time);
      // Un solo qui commence pendant la montée : on coupe sur le soliste.
      const so = solos.find((x) => x.start > t + 2.4 && x.start < end);
      if (so) {
        end = so.start - 0.15;
        cutPending = true;
      }
    } else {
      // Une entrée imminente impose la fin du plan.
      const imminent = e && e.time < end + 1.5;
      // Un solo qui commence pendant le plan : on coupe sur le soliste juste avant sa première note.
      const soloNext = !imminent && solos.find((so) => so.start > t + 1.5 && so.start < end + 1);
      if (imminent) end = Math.max(t + 1.5, e.time);
      else if (soloNext) {
        end = Math.max(t + 1.5, soloNext.start - 0.15);
        cutPending = true;
      } else {
        // Fin de plan calée sur l'accent le plus marqué du voisinage : le montage respire avec les mesures.
        const near = bestAccent(ear.accents, end, o.snap, t + o.minShot * 0.6);
        if (near !== null) {
          end = Math.min(t1, near);
          cutPending = random() < lerp(o.cutChance - 0.25, 1, heat); // calme : on glisse volontiers ; intense : on coupe
        }
      }
      // Première note d'un instrument tard dans le plan : le plan finit juste avant (sur un
      // temps fort s'il y en a un), le suivant cadre celui qui entre.
      const upcoming = nextDebut(t + o.debutLead + 1.5, end + o.debutLead);
      if (Number.isFinite(upcoming)) ({ end, cut: cutPending } = beforeDebut(upcoming, t));
      // Ceux qui jouent leur première note pendant ce plan (ou viennent de la jouer sans être montrés).
      const newcomers = inst.map((_, k) => k).filter((k) => !introduced[k] && first[k] < end && first[k] > t - o.debutWindow);
      // Sujet : la voix qu'on écoute. Bonus d'entrée (premières notes) et de réponse
      // (début de phrase dans la première moitié du plan).
      const powers = inst.map((_, k) => power(k, t, end));
      const loudest = Math.max(...powers);
      const clear = inst.map((_, k) => audible(k, t, end));
      const clearest = Math.max(...clear);
      const fade = Math.exp(-(t - recentAt) / o.fatigueTau);
      for (let k = 0; k < recent.length; k++) recent[k] *= fade;
      recentAt = t;
      const solo = soloIn(t, end);
      const scores = inst.map((ins, k) => {
        // Première note : celui qui entre passe devant tout le reste (le plus en vue s'ils sont plusieurs).
        if (newcomers.includes(k)) return 1000 + salience(k, t, end) + (loudest > 0 && louds[k].length ? Math.sqrt(powers[k] / loudest) : 0.5);
        let score = salience(k, t, end);
        if (!score) return 0;
        if (first[k] >= t && first[k] < end) score += 2;
        const ph = phraseStart(k, t - 0.2, (t + end) / 2);
        if (ph !== null && ph > first[k]) score += 0.6;
        if (ins.kind === 'balls') score *= 1.25; // l'instrument vedette
        // Un instrument qui joue sans avoir été montré depuis longtemps finit par l'être.
        score += Math.min(o.forgotten, (t - seen[k]) / 18);
        // Temps d'écran dû : celui qui en a reçu moins que sa part passe devant, celui qui en a
        // reçu plus s'efface (sans disparaître s'il porte la mélodie).
        const owed = due[k] * framedTime - shown[k];
        if (solo?.k === k) {
          // Le soliste passe devant : ni lassitude, ni temps d'écran déjà consommé, ni volume
          // (une ligne seule sonne moins fort qu'un accompagnement en accords, et s'entend mieux).
          // Après quelques plans sur lui, un contrechamp.
          score *= o.soloBoost * Math.max(1, 1 + o.fairness * owed);
          if (k === lastSubject && repeat + 1 >= o.soloRepeat) score *= 0.002;
          return score;
        }
        score *= clamp(1 + o.fairness * owed, 0.35, 3);
        // Le plus fort passe devant (sans force connue, l'instrument n'est pas pénalisé).
        let mix = loudest > 0 && louds[k].length ? Math.sqrt(powers[k] / loudest) ** o.loudness : 1;
        if (clearest > 0) mix *= (clear[k] / clearest) ** o.audible;
        // Une voix discrète, pas vue depuis longtemps, a son plan quand on l'entend un peu.
        const missed = clear[k] > 0.08 ? clamp((t - seen[k] - 30) / 50, 0, 1) : 0;
        score *= Math.max(o.mixFloor, o.missed * missed, mix);
        score *= Math.exp(-recent[k] / o.fatigue); // lassitude
        // Il doit jouer dès l'ouverture du plan : on ne coupe pas vers un instrument qui se tait.
        if (louds[k].length && !power(k, t, t + 0.7)) {
          const x = ins.onsets?.[lowerBound(ins.onsets, t + 0.7)] ?? Infinity;
          score *= Math.max(0.04, Math.exp(-1.3 * (x - t - 0.7)));
        }
        if (k === lastSubject) score *= repeat + 1 >= o.maxRepeat ? o.tired : 0.8; // variété
        else if (k === shots.at(-2)?.subject) score *= o.pingPong; // pas de A, B, A
        return score;
      });
      let best = -1;
      let bestScore = 0;
      scores.forEach((score, k) => {
        if (score > bestScore) {
          bestScore = score;
          best = k;
        }
      });
      const onSoloist = best >= 0 && solo?.k === best;
      const debut = newcomers.includes(best);
      // On reste sur lui un moment après sa première note.
      if (debut && !imminent && !soloNext) end = Math.min(t1, Math.max(end, first[best] + o.debutHold));
      // Fin du solo pendant le plan : on la suit jusqu'à la dernière note.
      if (onSoloist && solo.end > t + o.minShot * 0.6 && solo.end < end + 1.5) {
        end = Math.min(t1, solo.end + 0.3);
        cutPending = true;
      } else if (best >= 0 && !cutPending && !imminent) {
        // Plan calé sur la phrase du sujet : il finit avec elle (si elle finit assez tard).
        const pe = phraseEnd(best, t + o.minShot * 0.8 * Math.min(1, tempo), end + 1.5);
        if (pe !== null) end = Math.min(t1, pe + 0.35);
      }

      // Insert sur une machine : rare, court, jamais sur une entrée ni à l'approche d'une entrée.
      // Tant qu'il reste des parcours jamais vus, les inserts sont plus rapprochés.
      const fresh = freshRide(t, o.machineMax);
      const insertOk =
        machines.length && best >= 0 && !solo && !imminent && !debut && !(first[best] >= t && first[best] < end) && t - lastMachine >= (fresh ? o.rideGap : o.machineGap) && sinceMachine >= (fresh ? 2 : o.machineEvery) && t > t0 + 12;
      const ranked = scores.map((sc, k) => [sc, k]).filter(([sc]) => sc > 0).sort((a, b) => b[0] - a[0]).map(([, k]) => k);
      const booked = booking && best >= 0 && !debut ? (booking.flight ? { type: 'flight', subject: booking.flight.k, strike: booking.flight.time, center: inst[booking.flight.k].focus.center, journey: { ...booking.journey, t0: booking.flight.time - booking.flight.span }, fov: booking.journey.fov } : machineShot([], o.machineMax, t, false, new Set(machines.filter((x) => x !== booking.m)))) : null;
      const insert = booked ? booked : insertOk && (random() < (fresh ? 2.7 * o.machineChance : o.machineChance) || (o.machineChance > 0 && !coasterShown && ridingAt(t, o.machineMax).length)) ? machineShot(ranked, o.machineMax, t) : null;
      // Pendant un solo, le plan d'ensemble attendra que la caméra quitte le soliste.
      if (best < 0 || (!debut && !booked && ((sinceWide >= o.wideEvery && !onSoloist) || (sectionTurn && sinceWide >= o.sectionWide && !onSoloist) || (shots.length === 0 && inst.length > 1)))) {
        shot = wide();
        sinceWide = 0;
      } else if (rosace && !debut && !booked && !onSoloist && !imminent && t - roseSeen > o.roseRest && t > t0 + 12) {
        shot = { type: 'rose', rosace: roses % 2 ? 'arm' : 'rose', take: roses++ >> 1, subject: -1 };
        end = Math.min(t1, Math.max(end, t + 5));
        roseSeen = end;
        cutPending = true;
      } else if (insert?.type === 'flight') {
        // La bille part, vole, frappe ; on reste sur l'instrument qui sonne, puis on coupe sur un temps.
        shot = insert;
        const least = shot.strike + o.flightHold;
        end = Math.min(t1, bestAccent(ear.accents, least + 0.5, 0.9, least, least + 1.4) ?? least + 0.4);
        shot.held = Math.min(least, end);
        lastFlight = t;
        filmed.set(booking.flight.station, (filmed.get(booking.flight.station) ?? 0) + 1);
        flown[shot.subject] = { at: t, n: flown[shot.subject].n + 1 };
        cutPending = true;
        sinceWide++;
      } else if (insert) {
        shot = insert;
        if (insert.machine === 'coaster') coasterShown = true;
        if (insert.owner !== undefined) rideAt.set(insert.owner, t);
        if (SHOWS.has(insert.machine)) rideShown.set(insert.owner, (rideShown.get(insert.owner) ?? 0) + 1);
        end = Math.min(t1, t + lerp(o.machineMin, o.machineMax, random()));
        // Fin calée sur un temps fort tout proche, puis coupe franche vers les instruments.
        const i = lowerBound(beats, end);
        const near = [beats[i - 1], beats[i]].filter((b) => b !== undefined && Math.abs(b - end) <= 0.5 && b > t + o.machineMin * 0.8);
        if (near.length) end = near.sort((a, b) => Math.abs(a - end) - Math.abs(b - end))[0];
        // Réaction en chaîne : jusqu'après le coup de gong.
        kindShown.set(insert.machine, (kindShown.get(insert.machine) ?? 0) + 1);
        if (insert.machine === 'chain') {
          lastChain = t;
          const m = machines.find((x) => x.key === insert.owner);
          end = Math.min(t1, t + o.chainMax, m.passes[lowerBound(m.passes, t + 1.2)] + 0.9);
        }
        cutPending = true;
        lastMachine = t;
        sinceMachine = 0;
      } else {
        sinceMachine++;
        const ball = best === ballsIndex && random() < o.followChance ? followBall(t) : -1;
        // Partenaire de dialogue : une autre voix mélodique presque aussi présente, qui alterne avec le sujet.
        let partner = -1;
        if (debut) {
          // Deux qui entrent ensemble, assez proches : un plan les présente tous les deux.
          for (const k of newcomers) {
            if (k === best || Math.abs(first[k] - first[best]) > 1) continue;
            const [ca, cb] = [inst[best].focus.center, inst[k].focus.center];
            if (Math.hypot(ca[0] - cb[0], ca[2] - cb[2]) > o.duoSpan) continue;
            if (partner < 0 || scores[k] > scores[partner]) partner = k;
          }
        }
        // Sinon, celui qui entre en répondant à une autre voix : un plan de dialogue.
        if (partner < 0 && MELODIC.has(inst[best].kind) && !onSoloist) {
          scores.forEach((score, k) => {
            // (Pour une entrée, le score du nouveau venu est hors d'échelle : il suffit que l'autre joue.)
            if (k === best || !MELODIC.has(inst[k].kind) || score <= (debut ? 0 : 0.2 * bestScore)) return;
            // Assez proches pour tenir dans un même plan sans devenir un plan d'ensemble.
            const [ca, cb] = [inst[best].focus.center, inst[k].focus.center];
            if (Math.hypot(ca[0] - cb[0], ca[2] - cb[2]) > o.duoSpan) return;
            if (partner < 0 || score > scores[partner]) partner = k;
          });
          if (partner >= 0 && !(alternate(best, partner, t, end) && random() < o.duoChance)) partner = -1;
          // Le même couple ne revient pas de sitôt : le cadre serait le même.
          if (partner >= 0 && t - (paired.get(Math.min(best, partner) * 100 + Math.max(best, partner)) ?? -Infinity) < o.revisit) partner = -1;
        }
        if (ball >= 0) {
          const b = ballsModel.balls[ball];
          shot = { type: 'follow', subject: best, ball, center: inst[best].focus.center, side: random() < 0.5 ? -1 : 1 };
          end = Math.min(t1, Math.max(t + 1.8, b.lastImpact + 1.1)); // la bille partie, il n'y a plus rien à suivre
          cutPending = false;
        } else if (partner >= 0) {
          shot = duo(best, partner, end - t);
          paired.set(Math.min(best, partner) * 100 + Math.max(best, partner), end);
        } else {
          const prevShot = shots.at(-1);
          const again = prevShot?.subject === best;
          // Dernier plan sur ce sujet, s'il est récent : le nouveau s'en démarque (axe, type),
          // même si d'autres plans les séparent. Pas deux plans à travers le matériel de suite
          // sur le même sujet.
          const last = again ? prevShot : lastFramed[best];
          const recentLast = last && t - last.end < o.revisit ? last : null;
          const throughOk = !(recentLast?.type === 'through');
          const reference = recentLast && recentLast.partner === undefined && recentLast.type !== 'through' && recentLast.angle !== undefined ? recentLast : null;
          // Du large au serré : l'instrument entier d'abord, puis on s'approche.
          const whole = t - wholeAt[best] > o.wholeEvery;
          shot = (throughOk && random() < o.throughChance && through(best, t, end - t)) || framed(best, end - t, onSoloist, reference, Boolean(reference) && !again, whole);
          size(shot, t, end, whole);
        }
        if (onSoloist) shot.solo = true;
        if (debut) shot.debut = first[best];
        sinceWide++;
      }
    }
    // Un coup de lumière ou la finale imposent la fin du plan : coupe franche sur le temps fort.
    const hit = drops.find((d) => d > t + 1.2 && d < end + 1);
    if (!shot.drop && shot.type !== 'reveal' && hit !== undefined && !(hit < shot.held)) {
      end = hit;
      cutPending = true;
    }
    // Changement de section pendant le plan : on coupe dessus (calé sur un temps fort tout
    // proche), et la section suivante s'ouvre sur un autre plan.
    sectionTurn = false;
    const turn = sectionStarts.find((b) => b > t + o.minShot * 0.6 && b < end + 1);
    if (turn !== undefined && hit === undefined && !shot.drop && shot.type !== 'reveal' && !shot.entry && !shot.solo && shot.type !== 'machine' && shot.type !== 'flight' && !(turn < shot.debut + o.debutHold)) {
      const j = lowerBound(beats, turn);
      const near = [beats[j - 1], beats[j]].filter((b) => b !== undefined && Math.abs(b - turn) <= 0.5 && b > t + o.minShot * 0.6);
      end = Math.min(t1, near.length ? near.sort((a, b) => Math.abs(a - turn) - Math.abs(b - turn))[0] : turn);
      cutPending = true;
      sectionTurn = true;
    }
    // Plan allongé (tenue, fin de phrase, coup de lumière) ou coupé sur un changement de section :
    // il finit avant la première note d'un autre instrument, pas dessus ni après.
    if (shot.type !== 'reveal' && !shot.entry) {
      const later = nextDebut(Math.max(t + 1.9, shot.debut ?? -Infinity), end + o.debutLead, [shot.subject, shot.partner]);
      const before = Number.isFinite(later) && later - o.debutLead < end ? beforeDebut(later, t) : null;
      if (before && before.end < end) ({ end, cut: cutPending } = before);
    }
    if (shot.type !== 'reveal' && end > finaleAt - 1.2) end = Math.max(Math.min(end, t + 1.2), finaleAt);
    // Rendez-vous avec un spectacle de billes (réaction en chaîne, échange, voie) : on coupe juste
    // avant qu'il commence. Chacun son tour, le moins montré d'abord.
    booking = null;
    if (shot.type !== 'reveal' && shot.type !== 'machine' && shot.type !== 'flight' && !shot.entry && !shot.solo && !shot.drop && o.machineChance > 0) {
      const soon = Math.max(t + o.minShot * 0.7, t0 + 12.5);
      const next = nextShow(Math.max(soon, lastMachine + o.showGap, lastFlight + 10), end + 1.5) ?? nextFlight(Math.max(soon, lastFlight + o.flightGap, lastMachine + 8), end + 1.5, shot.subject);
      if (next && next.start < finaleAt - 6 && nextDebut(t + 1.9, next.start + 5 + o.debutLead, [shot.subject, shot.partner]) === Infinity) {
        booking = next;
        end = next.start;
        cutPending = true;
      }
    }
    // Vu de dos : un contrechamp bref.
    if (shot.behind) {
      end = Math.min(end, t + o.backMax);
      lastBack = end;
    }
    lastType = shot.type;
    // (Un plan d'ensemble ou un parcours de bille entre deux ne fait pas un autre sujet.)
    if (shot.subject >= 0) repeat = shot.subject === lastSubject ? repeat + 1 : 0;
    for (const k of [shot.subject, shot.partner]) if (k >= 0) seen[k] = end;
    for (const k of [shot.subject, shot.partner]) if (k >= 0 && first[k] < end) introduced[k] = true;
    if (shot.subject >= 0) {
      framedTime += end - t;
      shown[shot.subject] += (end - t) * (shot.partner >= 0 ? 0.6 : 1);
      if (shot.partner >= 0) shown[shot.partner] += (end - t) * 0.6;
      recent[shot.subject] += (end - t) * (shot.partner >= 0 ? 0.6 : 1);
      if (shot.partner >= 0) recent[shot.partner] += (end - t) * 0.6;
    }
    shot.start = t;
    shot.end = end;
    if (shot.type === 'detail') detailTime += end - t;
    motion(shot);
    compose(shot);
    shot.cut = cut || Boolean(shot.rosace) || shot.type === 'machine' || shot.type === 'flight';
    if (shot.whole) wholeAt[shot.subject] = end;
    shots.push(shot);
    if (shot.subject >= 0 && shot.partner === undefined && shot.type !== 'follow' && shot.type !== 'flight') lastFramed[shot.subject] = shot;
    if (shot.subject >= 0) lastSubject = shot.subject;
    t = end;
  }
  // Deux plans d'ensemble de suite n'en font qu'un (une coupe entre eux ne ferait qu'un saut).
  for (let i = shots.length - 1; i > 0; i--) {
    if (shots[i].type !== 'wide' || shots[i - 1].type !== 'wide') continue;
    shots[i - 1].end = shots[i].end;
    shots.splice(i, 1);
  }
  // Un bout de plan de moins de 2 s, coincé avant une entrée ou à la fin du morceau, fait un
  // sursaut de montage : le plan précédent le garde.
  for (let i = shots.length - 1; i > 0; i--) {
    const [prev, cur] = [shots[i - 1], shots[i]];
    if (cur.end - cur.start >= 2 || cur.entry || cur.debut !== undefined || cur.type === 'machine' || prev.type === 'machine' || prev.type === 'follow' || prev.type === 'flight' || cur.type === 'flight') continue;
    if (prev.behind && cur.end - prev.start > o.backMax + 1) continue; // un plan de dos reste bref
    prev.end = cur.end;
    shots.splice(i, 1);
  }
  const finale = shots.findLast((s) => s.rosace === 'finale');
  if (finale && apexOf(ensemble) !== null) {
    const at = apexOf(ensemble);
    const cuts = apexCuts(ensemble, at);
    insertApex(shots, at, { ...finale, style: undefined, last: undefined, far: wheelAt(cuts[1], cuts[1] + 4, 0.2) }, cuts, inst);
  }
  const plan = { shots, solos, options: o, balls: ballsModel, obstacles, rosace };
  // Plancher à l'échelle du plan : la hauteur qu'il faut gagner pour survoler les instruments
  // sur tout le trajet du plan s'ajoute dès la première image, au lieu d'un saut en cours de
  // route. Marge pour le bougé de la caméra.
  const liftOf = (shot) => {
    let lift = 0;
    for (let k = 0; k <= 24; k++) {
      const pose = shotPose(plan, { ...shot, lift: 0 }, lerp(shot.start, shot.end, k / 24));
      const [x, y, z] = pose.position;
      lift = Math.max(lift, minCameraHeight(obstacles, x, z, o.clearance) + 0.1 - y);
    }
    return lift;
  };
  for (const shot of shots) {
    if (shot.type === 'reveal' || shot.type === 'wide') continue;
    shot.lift = liftOf(shot);
    if (shot.type === 'low' && shot.lift > o.lowLift && shot.fallback) {
      // Même axe et même côté de l'image ; seuls la grosseur et la hauteur changent.
      Object.assign(shot, shot.fallback);
      if (shot.fill !== undefined) shot.fill = inst[shot.subject].focus.radius / shot.dist;
      shot.lift = liftOf(shot);
    }
    if (shot.lift <= 0.01) delete shot.lift;
    delete shot.fallback;
  }
  const bare = { ...plan, obstacles: null };
  const overflies = (shot) => {
    for (let k = 0; k <= 16; k++) {
      const { position: [x, y, z] } = cameraAt(bare, shot.start + (shot.blend * k) / 16);
      if (minCameraHeight(obstacles, x, z, o.clearance) - y > 0.15) return true;
    }
    return false;
  };
  // Passages d'un plan à l'autre : glissement vers un cadrage voisin, coupe franche sinon.
  for (let i = 1; i < shots.length; i++) {
    const [prev, cur] = [shots[i - 1], shots[i]];
    const gap = () => {
      const a = shotPose(plan, prev, cur.start);
      const b = shotPose(plan, cur, cur.start);
      const move = Math.hypot(...a.position.map((v, k) => v - b.position[k]));
      const aim = (q) => {
        const d = q.target.map((v, k) => v - q.position[k]);
        const l = Math.hypot(...d) || 1;
        return d.map((v) => v / l);
      };
      const [da, db] = [aim(a), aim(b)];
      const turn = Math.acos(clamp(da[0] * db[0] + da[1] * db[1] + da[2] * db[2], -1, 1));
      // Durée d'un glissement tranquille. Le cadre arrive avant la caméra (voir reach) : le
      // panoramique est plus vif que le déplacement, on lui laisse le temps de rester sous ~70°/s.
      const glide = Math.max(o.blend * 0.7 + move / o.moveSpeed, turn * 1.9);
      return { a, b, move, turn, glide };
    };
    let { a, b, move, turn, glide } = gap();
    // Si le plan est trop court pour loger le glissement, on coupe aussi.
    if (cur.cut || move > o.moveMax || turn > o.aimMax || glide > Math.min(o.blendMax, (cur.end - cur.start) * 0.45)) cur.cut = true;
    else cur.blend = glide;
    // Un glissement qui devrait survoler un instrument en chemin : la caméra y ferait un bond.
    // On coupe.
    if (!cur.cut && overflies(cur)) {
      delete cur.blend;
      cur.cut = true;
    }
    if (cur.cut) {
      // Une coupe tombe sur l'accent le plus marqué du voisinage (premier temps, coup de caisse, tutti).
      // Une première note ou un parcours de bille à attraper n'attendent pas : là, on ne coupe que plus tôt.
      const waits = cur.debut === undefined && !cur.entry && !cur.journey && cur.machine !== 'chain';
      const at = cur.struck ? null : bestAccent(ear.accents, cur.start, o.cutSnap, Math.max(prev.start + 2, prev.held ?? -Infinity, cur.journey ? cur.end - 7 : -Infinity), Math.min(cur.end - 2, waits ? Infinity : cur.start));
      if (at !== null) prev.end = cur.start = at;
      // Coupe entre deux cadrages presque pareils (vérifiée à l'instant retenu) : elle ferait
      // sauter l'image. On glisse.
      ({ a, b, move, glide } = gap());
      if (jumpCut(a, b)) {
        // On glisse s'il y a le temps d'un glissement tranquille ; sinon (le comprimer ferait
        // filer la caméra), on garde la coupe et le nouveau plan se resserre franchement.
        const fits = move <= o.moveMax && glide <= Math.min(o.blendMax, (cur.end - cur.start) * 0.45);
        if (fits) {
          cur.cut = false;
          cur.blend = Math.max(0.6, glide);
          if (overflies(cur)) {
            cur.cut = true;
            delete cur.blend;
          }
        }
        if (cur.cut && cur.dist !== undefined && !cur.tight && cur.type !== 'wide' && cur.type !== 'reveal') {
          cur.dist *= 0.65;
          cur.tight = true;
          if (cur.fill !== undefined) cur.fill = inst[cur.subject].focus.radius / cur.dist;
          cur.lift = liftOf(cur);
        }
      }
    }
  }
  // Les coupes recalées sur un temps fort ont allongé ou raccourci des plans : le relevé suit.
  for (const shot of shots) if (shot.lift !== undefined) shot.lift = Math.max(shot.lift, liftOf(shot));
  // Conduites horizontales (branches d'air au-dessus de la scène) : un plan dont la caméra
  // passe à moins de `pillarGap` d'une conduite descend ou monte tout entier d'une même
  // hauteur, la plus petite qui la dégage sur tout le trajet. Le mouvement reste le même ; la
  // caméra n'est jamais repoussée en cours de plan (un saut d'un côté à l'autre du peigne).
  const pipes = obstacles.filter((ob) => ob.type === 'pipe');
  if (pipes.length)
    for (const shot of shots) {
      let samples;
      const sample = () => {
        samples = [];
        for (let k = 0; k <= 32; k++) {
          const p = shotPose(plan, shot, lerp(shot.start, shot.end, k / 32)).position;
          samples.push([p, minCameraHeight(obstacles, p[0], p[2], o.clearance)]);
        }
      };
      // Dégagé : hors de l'encombrement que la caméra respecte image par image (clearOfPipes).
      const clear = (d) =>
        samples.every(([p, floor]) => {
          const q = [p[0], p[1] + d, p[2]];
          return q[1] >= Math.min(p[1], floor) && clearOfPipes(pipes, q, o.pillarGap) === q;
        });
      sample();
      if (clear(0)) continue;
      const offset = () => {
        for (let n = 1; n <= 20; n++) {
          const d = [n * 0.2, -n * 0.2].find(clear);
          if (d !== undefined) return d;
        }
      };
      let d = offset();
      // Grue : elle traverse la hauteur du peigne ; sa course se raccourcit par le haut
      // jusqu'à rester dessous.
      if (d === undefined && shot.height2 !== undefined) {
        const top = shot.height2 > shot.height ? 'height2' : 'height';
        const low = Math.min(shot.height, shot.height2);
        while (d === undefined && shot[top] - 0.25 > low) {
          shot[top] -= 0.25;
          sample();
          d = clear(0) ? 0 : offset();
        }
      }
      if (d) shot.duck = d;
    }
  // Caméras de la régie : une coupe passe à une autre caméra (autre opérateur, autre bougé),
  // un glissement garde la même. Après certaines coupes, l'opérateur rattrape son cadre.
  let camera = 0;
  for (const s of shots) {
    if (s.cut) {
      camera++;
      if (s.type !== 'wide' && s.type !== 'follow' && s.type !== 'flight' && random() < o.settleChance) {
        const a = random() * Math.PI * 2;
        s.settle = [Math.cos(a) * o.settle, Math.sin(a) * o.settle * 0.6];
      }
    }
    s.camera = camera;
  }
  // Le geste des opérateurs : dans chaque plan sur un instrument, le cadre suit ce qui s'entend.
  plan.pulse = ear.pulse;
  for (const s of shots) {
    if (s.journey) {
      // Il connaît le parcours, il anticipe ; mais la bille accélère, rebondit, et bouge dans son cadre.
      s.track = operate((t) => flightPose(s.journey, t).target, s.start - 0.4, s.end + 0.2, { slack: 0.08, speed: 14, delay: -0.12, pull: 11, damping: 0.9 });
      continue;
    }
    if (s.dist === undefined || s.subject < 0 || s.type === 'reveal' || s.type === 'follow') continue;
    const list = s.partner >= 0 ? [...strikes(s.subject), ...strikes(s.partner)].sort((a, b) => a.time - b.time) : strikes(s.subject);
    if (!list.length) continue;
    // À quel point il penche : tout entier sur un gros plan, à peine dans un dialogue (les deux restent dans le champ).
    const lean = s.type === 'detail' ? 1 : s.type === 'duo' ? 0.25 : s.entry || s.whole ? 0.25 : inst[s.subject]?.focus.tall ? 0.85 : s.type === 'dolly' ? 0.35 : o.lean;
    const field = half(s.fov ?? REFERENCE_FOV) * s.dist;
    const want = (t) => strikeAim(list, t, s.center).map((v, k) => lerp(s.center[k], v, lean));
    s.track = operate(want, s.start - 0.4, s.end + o.blendMax + 0.2, { slack: field * 0.16, speed: Math.max(0.5, field * 1.1) });
  }
  planRacks(plan, inst, random);
  // Le grand événement du lieu passe pendant un plan d'ensemble (s'il y en a un, il y est préféré à tout autre).
  const top = apexOf(ensemble);
  const { frights, beats: accents } = planStir(ensemble, top === null ? [] : [top]);
  const wides = shots.map((s) => (s.type === 'wide' ? s : { ...s, rosace: true }));
  plan.event = planEvent({ shots: wides, start: Math.min(...inst.map((i) => i.onsets[0] ?? Infinity)), last: Math.max(...inst.map((i) => i.onsets.at(-1) ?? 0)), apex: top, frights, beats: accents, most: 6.4 });
  if (plan.event && ensemble.trunks) {
    // Tout le plateau, d'assez bas pour qu'il reste de l'air au-dessus ; il passe là. Puis le plan prévu reprend.
    const { index, start, end, side } = plan.event;
    const own = shots[index];
    if (own.end - end < 2.5) plan.event.end = own.end;
    const reach = Math.min(36, stageR * 1.25);
    const whole = { type: 'wide', below: true, subject: -1, start, end: plan.event.end, cut: true, center: [0, reach * 0.165, 0], dist: reach, height: -reach * 0.05, angle: side * 0.3, spin: (-side * 0.09) / (end - start), fov: 34 };
    const lift = liftOf(whole);
    if (lift > 0.01) whole.lift = lift;
    shots.splice(index, 1, whole, ...(plan.event.end < own.end ? [{ ...own, start: plan.event.end, cut: true }] : []));
    if (shots[index + 1]) shots[index + 1].cut = true;
  }
  return plan;
}

const RACK_TYPES = new Set(['close', 'dolly', 'duo', 'low']);

/**
 * Bascules de point (rack focus) : dans certains plans rapprochés, la netteté part d'un autre
 * instrument du champ — le partenaire d'un duo, sinon un instrument nettement plus près ou
 * plus loin que le sujet — puis glisse sur le sujet, pour arriver pile sur sa première note
 * après le premier tiers du plan : l'œil est conduit vers ce qui va jouer.
 */
function planRacks(plan, inst, random) {
  const o = plan.options;
  for (const shot of plan.shots) {
    if (shot.type === 'through') {
      // Net sur l'objet du premier plan, puis sur l'instrument, à une attaque du sujet.
      const dur = shot.end - shot.start;
      const ons = inst[shot.subject].onsets ?? [];
      let t1 = ons[lowerBound(ons, shot.start + Math.max(1.6, dur * 0.4))];
      if (!(t1 < shot.end - 0.8)) t1 = shot.start + dur * 0.5;
      shot.rack = { from: [...shot.anchor], t0: t1 - o.rackTime * 1.3, t1 };
      continue;
    }
    if (!RACK_TYPES.has(shot.type) || !(shot.subject >= 0)) continue;
    const dur = shot.end - shot.start;
    if (dur < o.rackMin || random() >= o.rackChance) continue;
    const pose = shotPose(plan, shot, shot.start + Math.min(1.5, dur * 0.3));
    const dir = pose.target.map((v, k) => v - pose.position[k]);
    const len = Math.hypot(...dir) || 1;
    for (let k = 0; k < 3; k++) dir[k] /= len;
    const rel = (p) => p.map((v, k) => v - pose.position[k]);
    const depth = (p) => rel(p).reduce((acc, v, k) => acc + v * dir[k], 0);
    const off = (p) => {
      const r = rel(p);
      const d = depth(p);
      return Math.hypot(r[0] - dir[0] * d, r[1] - dir[1] * d, r[2] - dir[2] * d) / Math.max(0.1, d);
    };
    const subject = depth(inst[shot.subject].focus.center);
    const half = Math.tan((((pose.fov ?? REFERENCE_FOV) * Math.PI) / 360));
    const pool = shot.partner >= 0 ? [shot.partner] : inst.map((_, k) => k).filter((k) => k !== shot.subject);
    const from = pool
      .map((k) => inst[k].focus.center)
      .filter((p) => depth(p) > 1.5 && Math.abs(depth(p) - subject) > Math.max(2.5, 0.3 * subject) && off(p) < half * 1.1)
      .sort((a, b) => off(a) - off(b))[0];
    if (!from) continue;
    const ons = inst[shot.subject].onsets ?? [];
    let t1 = ons[lowerBound(ons, shot.start + Math.max(1.2, dur * 0.3))];
    if (!(t1 < shot.end - 0.8)) t1 = shot.start + dur * 0.45;
    shot.rack = { from: [...from], t0: t1 - o.rackTime, t1 };
  }
}

/**
 * Faux raccord : même point visé, axe de prise de vue à moins de 30° et grosseur de plan à
 * moins d'un tiers près. Couper entre ces deux cadrages ne montre rien de neuf, l'image saute.
 */
function jumpCut(a, b) {
  if (Math.hypot(a.target[0] - b.target[0], a.target[1] - b.target[1], a.target[2] - b.target[2]) > 1.5) return false;
  const va = a.position.map((v, k) => v - a.target[k]);
  const vb = b.position.map((v, k) => v - b.target[k]);
  const la = Math.hypot(...va) || 1;
  const lb = Math.hypot(...vb) || 1;
  const cos = (va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]) / la / lb;
  // 35° plutôt que 30° : marge pour le bougé et le recadrage qui rapprochent un peu les axes.
  if (cos < Math.cos((35 * Math.PI) / 180)) return false;
  // Grosseur de plan : largeur du champ au niveau du sujet.
  const size = (p, d) => d * Math.tan(((p.fov ?? REFERENCE_FOV) * Math.PI) / 360);
  const ratio = size(b, lb) / size(a, la);
  return ratio > 0.75 && ratio < 1.33;
}

/**
 * Bougé de caméra par type de plan : pos (m) et rot (rad, à 40° de champ ; au téléobjectif, la main
 * se retient d'autant) amplitudes de la dérive lente,
 * jitter = part des tremblements rapides (caméra à l'épaule).
 */
const SHAKE = {
  wide: { pos: 0.12, rot: 0.004, jitter: 0 },
  dolly: { pos: 0.06, rot: 0.005, jitter: 0.15 },
  crane: { pos: 0.06, rot: 0.004, jitter: 0.1 },
  duo: { pos: 0.07, rot: 0.005, jitter: 0.15 },
  close: { pos: 0.04, rot: 0.005, jitter: 0.25 },
  low: { pos: 0.03, rot: 0.006, jitter: 0.3 },
  follow: { pos: 0.05, rot: 0.006, jitter: 0.3 },
  reveal: { pos: 0.12, rot: 0.004, jitter: 0 },
  machine: { pos: 0.02, rot: 0.003, jitter: 0.12 },
  through: { pos: 0.03, rot: 0.004, jitter: 0.2 },
  hero: { pos: 0.03, rot: 0.005, jitter: 0.25 },
  detail: { pos: 0.02, rot: 0.005, jitter: 0.22 },
  flight: { pos: 0.03, rot: 0.004, jitter: 0.2 },
};

/** Bruit lisse et déterministe (somme de sinus de fréquences sans rapport simple), ≈ −1..1. */
function wobble(t, seed, speed) {
  return (
    0.55 * Math.sin(t * 0.31 * speed + seed * 1.7) +
    0.3 * Math.sin(t * 0.73 * speed + seed * 4.1) +
    0.15 * Math.sin(t * 1.57 * speed + seed * 2.3)
  );
}

/** Changement d'appui : l'opérateur se tient quelques secondes, puis se replace d'un geste. */
function stance(t, seed) {
  const x = t / 4.7 + seed * 0.37;
  const i = Math.floor(x);
  const at = (n) => Math.sin(n * 127.1 + seed * 311.7) * 0.9;
  return lerp(at(i), at(i + 1), smoother((x - i - 0.55) / 0.45));
}

/**
 * Applique le bougé d'un corps : dérive lente, changements d'appui, respiration (un cycle en 3 à 4 s,
 * surtout vertical) et tremblements fins ; plus vif quand la musique s'anime (`heat` 0..1).
 */
function handheld(pose, t, { pos, rot, jitter }, camera = 0, heat = 0.5) {
  const p = pose.position;
  const q = pose.target;
  const dist = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) || 1;
  // Chaque caméra de la régie a son propre bougé : il ne continue pas à travers une coupe.
  const c = camera * 3.7;
  rot *= half(pose.fov ?? REFERENCE_FOV) / half(REFERENCE_FOV);
  const live = 0.7 + 0.6 * heat;
  const n = (seed) => (1 - jitter) * (0.6 * wobble(t, seed + c, 1) + 0.6 * stance(t, seed + c)) + jitter * live * wobble(t, seed + c + 10, 7.3);
  const breath = Math.sin(t * 1.75 + 0.6 * Math.sin(t * 0.23 + c) + c);
  const position = [p[0] + pos * n(1), p[1] + pos * (0.7 * n(2) + 0.12 * breath), p[2] + pos * n(3)];
  // Le cadrage bouge un peu (petite rotation de la tête), surtout en panoramique.
  const target = [q[0] + dist * rot * n(4), q[1] + dist * rot * (0.6 * n(5) + 0.22 * breath), q[2] + dist * rot * n(6)];
  return { ...pose, position, target };
}

/** Interpolation 0 → 1 à vitesse et accélération nulles aux deux bouts. */
const smoother = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (x * (6 * x - 15) + 10));

/**
 * Panoramique d'opérateur : le cadre va un peu trop loin (`over`, part du trajet) en fin de
 * glissement, puis se pose ; vitesse nulle aux deux bouts. Même horaire que la caméra
 * (un cadre en avance sur la caméra ferait balayer la visée pendant le déplacement).
 */
const reach = (x, over) => {
  const b = clamp((x - 0.7) / 0.3, 0, 1);
  return smoother(x) + over * Math.sin(Math.PI * b) ** 2;
};

/**
 * Décale la visée dans le plan de l'image : `sx`, `sy` en parts de la demi-largeur (le sujet
 * visé passe de −sx côté écran). Sert à la composition et au rattrapage de cadre.
 */
function offsetAim(pose, sx, sy, aspect = 16 / 9) {
  const p = pose.position;
  const q = pose.target;
  const dx = q[0] - p[0];
  const dz = q[2] - p[2];
  const l = Math.hypot(dx, dz) || 1;
  const d = Math.hypot(dx, q[1] - p[1], dz);
  const hw = half(pose.fov ?? REFERENCE_FOV) * aspect * d;
  const right = [-dz / l, dx / l];
  return { ...pose, target: [q[0] - sx * hw * right[0], q[1] - sy * hw, q[2] - sx * hw * right[1]] };
}

const tmp = [0, 0, 0];
/** Position lissée d'une bille (moyenne sur ±0,25 s, bornée à sa durée de vie). */
function smoothBall(ch, b, t, out) {
  out[0] = out[1] = out[2] = 0;
  const n = 7;
  for (let k = 0; k < n; k++) {
    const tk = clamp(t + (k - 3) * 0.08, b.launch, b.end);
    ballPosition(ch, b, tk, tmp);
    out[0] += tmp[0] / n;
    out[1] += tmp[1] / n;
    out[2] += tmp[2] / n;
  }
  return out;
}

/** Où la caméra regarde le vitrail de près, avant de reculer. */
function finaleNear(rosace, aspect, push = 1) {
  const { center: c, R, side } = rosace;
  const near = ((R + 0.9) / half(LENS.finale)) * 1.12 * Math.max(1, 1.2 / aspect) * push;
  return fromSite(rosace, [c[0] + side * near * 0.42, c[1] + 0.4, c[2] + near * 0.92]);
}

/** Finale de l'orchestre : le vitrail de près, où la lampe rejoue le morceau, puis tout le plateau. */
function finalePose(rosace, shot, t, aspect) {
  const pose = wheelPose(rosace, shot, t, aspect);
  if (!rosace.fall || shot.part || shot.at !== undefined) return pose;
  // Les billes tombent : la caméra gagne sa place au plateau, puis le regard descend avec elles, de la roue au sol.
  const s = t - rosace.last;
  const back = smoothstep(clamp((s - 7.2) / 3, 0, 1));
  const low = smoothstep(clamp((s - 9.4) / 7, 0, 1));
  const { position: p, target: q } = shot.far;
  const eye = [p[0] * (1 - 0.06 * low), lerp(p[1], Math.max(1.6, p[1] * 0.8), low), p[2] * (1 - 0.06 * low)];
  const aim = [q[0] * (1 - 0.6 * low), lerp(q[1], 1.6, 0.75 * low), lerp(q[2], q[2] * 0.4, low)];
  return { ...pose, position: pose.position.map((v, k) => lerp(v, eye[k], back)), target: pose.target.map((v, k) => lerp(v, aim[k], back)) };
}

function wheelPose(rosace, shot, t, aspect) {
  const { center: c, R, last } = rosace;
  // (Au sommet, deux plans qui avancent ; voir towerShots.js.)
  const u = shot.part ? clamp((t - shot.start) / (shot.end - shot.start), 0, 1) : 0;
  const w = shot.part === 'near' ? 0 : shot.part === 'far' ? lerp(1, 0.86, u) : shot.at !== undefined ? smoothstep(clamp((t - shot.at - 1.2) / 4.6, 0, 1)) : smoothstep(clamp((t - last - 2.4) / 6.2, 0, 1));
  if (shot.style === 'last' && shot.last) {
    // Le dernier à jouer garde l'image jusqu'à sa note ; puis la caméra le quitte, et découvre la roue qui l'a écrit.
    return { position: shot.last.position.map((v, k) => lerp(v, shot.far.position[k], w)), target: shot.last.target.map((v, k) => lerp(v, shot.far.target[k], w)), aperture: lerp(0.5, 0.1, w), fov: LENS.finale };
  }
  if (shot.style === 'toward') {
    // La musique s'éteint : on va vers la roue, seule lampe encore allumée.
    const x = 1 - 0.9 * w;
    const near = finaleNear(rosace, aspect);
    return { position: near.map((v, k) => lerp(v, shot.far.position[k], x)), target: fromSite(rosace, [c[0], c[1] - R * 0.1, c[2]]).map((v, k) => lerp(v, shot.far.target[k], x)), aperture: 0.1, fov: LENS.finale };
  }
  const position = finaleNear(rosace, aspect, shot.part === 'near' ? lerp(1, 0.86, u) : 1);
  const target = fromSite(rosace, [c[0], c[1] - R * 0.1, c[2]]);
  return { position: position.map((v, k) => lerp(v, shot.far.position[k], w)), target: target.map((v, k) => lerp(v, shot.far.target[k], w)), aperture: 0.1, fov: LENS.finale };
}

function shotPose(plan, shot, t, aspect = 16 / 9) {
  const u = clamp((t - shot.start) / Math.max(1e-3, shot.end - shot.start), 0, 1);
  if (shot.rosace === 'finale') return finalePose(plan.rosace, shot, t, aspect);
  if (shot.rosace) {
    const pose = rosePose(plan.rosace, shot.rosace, smoothstep(u) * 0.5 + u * 0.5, aspect, { rise: 1.5, back: 6, high: 2.4, take: shot.take });
    pose.position[1] += (shot.lift ?? 0) + (shot.duck ?? 0);
    return pose;
  }
  if (shot.type === 'follow' && plan.balls) {
    const ch = plan.balls;
    const b = ch.balls[shot.ball];
    const target = smoothBall(ch, b, clamp(t - (plan.options.followLag ?? 0), b.launch, b.lastImpact + 0.5), [0, 0, 0]);
    // Caméra fixe, derrière la tourelle et un peu de côté, dans l'axe du tir : la bille part
    // devant elle et s'éloigne vers sa lame. Elle la suit d'un panoramique lent, au lieu de
    // pivoter d'un coup comme si la bille lui passait sous le nez.
    const [bx, , bz] = b.target;
    const l = Math.hypot(bx, bz) || 1;
    const back = ch.options.launcherRadius + 1.5;
    const position = [(-bx / l) * back + (-bz / l) * shot.side * 1.3, 2.9 + (shot.lift ?? 0) + (shot.duck ?? 0), (-bz / l) * back + (bx / l) * shot.side * 1.3];
    return { position, target, aperture: 1, fov: LENS.follow };
  }
  if (shot.journey) {
    const pose = flightPose(shot.journey, t);
    pose.position[1] += (shot.lift ?? 0) + (shot.duck ?? 0);
    if (shot.track) pose.target = trackAt(shot.track, t);
    return pose;
  }
  if (shot.type === 'through') {
    // Caméra posée, léger glissement latéral : l'objet du premier plan défile devant l'instrument.
    const u2 = smoothstep(u) - 0.5;
    const dx = shot.target[0] - shot.position[0];
    const dz = shot.target[2] - shot.position[2];
    const l = Math.hypot(dx, dz) || 1;
    const position = [shot.position[0] + (dz / l) * u2 * shot.travel, shot.position[1] + (shot.lift ?? 0) + (shot.duck ?? 0), shot.position[2] - (dx / l) * u2 * shot.travel];
    return { position, target: shot.target, aperture: 0.9, fov: shot.fov };
  }
  const [cx, cy, cz] = shot.center;
  // Rotation lente, mais pas mécanique : elle démarre et s'achève en douceur (moitié
  // linéaire, moitié en S), comme un opérateur qui accompagne le sujet.
  const D = shot.end - shot.start;
  // Le mouvement avance avec la musique : plus vif quand elle s'anime, presque arrêté quand elle respire.
  const w = plan.pulse ? swellAt(plan.pulse, shot.start, shot.end, t) : u;
  const ease = 0.5 * w + 0.5 * smoothstep(w);
  const a = shot.angle + shot.spin * D * ease;
  let height = shot.height;
  // Avancer ou reculer pendant le plan : la caméra se rapproche quand la musique monte.
  const k = plan.options.push ?? 0;
  // Plan de révélation (allumage, extinction) : la caméra glisse d'une distance à l'autre.
  const range = shot.dist2 !== undefined ? lerp(shot.dist, shot.dist2, smoothstep(u)) : shot.dist;
  const dist = range * (shot.move === 'push' ? 1 - k * ease : shot.move === 'pull' ? 1 - k * (1 - ease) : 1);
  let px = cx + Math.sin(a) * dist;
  let pz = cz + Math.cos(a) * dist;
  let target = shot.track ? trackAt(shot.track, t) : shot.type === 'detail' ? strikeAim(shot.strikes, t, shot.center) : shot.center;
  if (shot.type === 'dolly') {
    // Travelling : la caméra glisse sur un rail perpendiculaire à l'axe de visée.
    const s = (smoothstep(u) - 0.5) * shot.travel;
    px += Math.cos(a) * s;
    pz -= Math.sin(a) * s;
    target = [target[0] + Math.cos(a) * s * 0.3, target[1], target[2] - Math.sin(a) * s * 0.3];
  } else if (shot.type === 'crane' || shot.type === 'reveal') {
    height = lerp(shot.height, shot.height2, smoothstep(u));
  }
  // Insert sur une machine : faible profondeur de champ, la machine se détache du décor.
  const aperture = shot.type === 'wide' || shot.type === 'reveal' ? 0.25 : shot.type === 'duo' ? 0.35 : shot.type === 'low' || shot.type === 'hero' || shot.type === 'machine' || shot.type === 'detail' ? 0.9 : 0.7;
  const pose = { position: [px, cy + height + (shot.lift ?? 0) + (shot.duck ?? 0), pz], target, aperture, fov: shot.fov ?? REFERENCE_FOV };
  if (!shot.frame) return pose;
  // Le décalage est une part de la largeur de l'image : sur une image moins large (fenêtre
  // carrée, téléphone), il diminue, jusqu'à recentrer un sujet qui remplirait le cadre.
  const room = Math.max(0, 1.05 - (shot.fill ?? 0) / (half(pose.fov) * aspect));
  return offsetAim(pose, Math.sign(shot.frame) * Math.min(Math.abs(shot.frame), room), 0, aspect);
}

/**
 * Pose de la caméra à l'instant t, pour une image de rapport largeur/hauteur `aspect` : position, point visé, distance de mise au point
 * (`focus`) et ouverture relative du diaphragme (`aperture`, 0 = tout net).
 */
export function cameraAt(plan, t, aspect = 16 / 9) {
  if (plan.poseAt) return plan.poseAt(t, aspect); // machine unique : sa conduite à elle (voir towerShots.js)
  const { shots, options } = plan;
  if (!shots.length) return { position: [0, 8, 14], target: [0, 1, 0], focus: 15, aperture: 0, fov: REFERENCE_FOV };
  let i = shots.findIndex((s) => t < s.end);
  if (i < 0) i = shots.length - 1;
  let pose = shotPose(plan, shots[i], t, aspect);
  const blend = shots[i].blend ?? options.blend;
  if (i > 0 && !shots[i].cut && t < shots[i].start + blend) {
    // Glissement depuis le plan précédent (qui continue son mouvement pendant le fondu) :
    // départ et arrivée très doux, comme un opérateur qui recadre.
    const prev = shotPose(plan, shots[i - 1], t, aspect);
    const x = (t - shots[i].start) / blend;
    const s = smoother(x);
    const mix = (a, b, w) => a.map((v, k) => lerp(v, b[k], w));
    // L'objectif glisse avec le reste : un zoom lent accompagne le changement de plan. Le
    // cadre, lui, arrive un peu en avance et dépasse à peine avant de se poser.
    // La visée tourne comme une tête de caméra (direction interpolée sur la sphère) : mélanger
    // les points visés ferait balayer la visée quand la caméra se déplace beaucoup.
    const position = mix(prev.position, pose.position, s);
    const look = (q) => {
      const d = q.target.map((v, k) => v - q.position[k]);
      const l = Math.hypot(...d) || 1;
      return [d.map((v) => v / l), l];
    };
    const [[da, la], [db, lb]] = [look(prev), look(pose)];
    const w = reach(x, options.overshoot ?? 0);
    const theta = Math.acos(clamp(da[0] * db[0] + da[1] * db[1] + da[2] * db[2], -1, 1));
    const [ka, kb] = theta < 1e-4 ? [1 - w, w] : [Math.sin((1 - w) * theta) / Math.sin(theta), Math.sin(w * theta) / Math.sin(theta)];
    const dir = da.map((v, k) => ka * v + kb * db[k]);
    const dl = Math.hypot(...dir) || 1;
    const range = lerp(la, lb, s);
    const target = position.map((v, k) => v + (dir[k] / dl) * range);
    pose = { position, target, aperture: lerp(prev.aperture, pose.aperture, s), fov: lerp(prev.fov, pose.fov, s) };
  }
  // Caméra portée : steadicam (dérive lente) ou épaule (plus nerveuse), selon le plan.
  {
    const cur = SHAKE[shots[i].type] ?? SHAKE.close;
    let amp = cur;
    if (i > 0 && !shots[i].cut && t < shots[i].start + blend) {
      const prev = SHAKE[shots[i - 1].type] ?? SHAKE.close;
      const s = smoother((t - shots[i].start) / blend);
      amp = { pos: lerp(prev.pos, cur.pos, s), rot: lerp(prev.rot, cur.rot, s), jitter: lerp(prev.jitter, cur.jitter, s) };
    }
    pose = handheld(pose, t, amp, shots[i].camera ?? 0, plan.pulse ? heatAt(plan.pulse, t) : 0.5);
  }
  // Après une coupe, l'opérateur rattrape son cadre : petit écart qui s'amortit en ~1 s.
  const settle = shots[i].settle;
  if (settle && t >= shots[i].start) {
    const tau = t - shots[i].start;
    const w = Math.exp(-tau / 0.3) * Math.cos(tau * 5.5);
    if (Math.abs(w) > 1e-3) pose = offsetAim(pose, settle[0] * w, settle[1] * w, aspect);
  }
  // Jamais à travers un instrument : la caméra le survole (rampe douce à l'approche).
  if (plan.obstacles) {
    // Ni contre un tuyau vertical : l'objectif s'en écarte (glisse autour de lui).
    const pillars = (plan.pillars ??= plan.obstacles.filter((ob) => ob.type === 'pillar'));
    const cleared = clearOfPillars(pillars, pose.position, options.pillarGap ?? PILLAR_GAP);
    if (cleared !== pose.position) pose = { ...pose, position: cleared };
    const [x, y, z] = pose.position;
    const floor = minCameraHeight(plan.obstacles, x, z, options.clearance);
    if (y < floor) pose = { ...pose, position: [x, floor, z] };
    // Ni contre une conduite horizontale (les branches d'air au-dessus de la scène) : il
    // passe au-dessus ou au-dessous.
    const pipes = (plan.pipes ??= plan.obstacles.filter((ob) => ob.type === 'pipe'));
    const lifted = clearOfPipes(pipes, pose.position, options.pillarGap ?? PILLAR_GAP, floor);
    if (lifted !== pose.position) pose = { ...pose, position: lifted };
  }
  let focus = Math.hypot(...pose.position.map((v, k) => v - pose.target[k]));
  // Bascule de point : netteté sur l'autre instrument, puis glissement vers le sujet ; le
  // diaphragme s'ouvre un peu pendant le plan, pour que la bascule se voie.
  const rack = shots[i].rack;
  if (rack && t < rack.t1 + 0.6) {
    const dir = pose.target.map((v, k) => (v - pose.position[k]) / (focus || 1));
    const from = Math.max(0.5, rack.from.reduce((acc, v, k) => acc + (v - pose.position[k]) * dir[k], 0));
    focus = lerp(from, focus, smoother((t - rack.t0) / (rack.t1 - rack.t0)));
    pose = { ...pose, aperture: Math.max(pose.aperture, 1) };
  }
  // Instruments mis en avant par le plan : la régie lumière leur garde une poursuite.
  const featured = [shots[i].subject, shots[i].partner].filter((k) => k !== undefined && k >= 0);
  return { ...pose, focus, aperture: pose.aperture * (options.depthOfField ?? 1), featured, rose: shots[i].rosace, below: Boolean(shots[i].below) };
}
