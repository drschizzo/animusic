// Registre des instruments (module pur) : ce que chaque genre d'instrument est pour le
// reste de l'application, en un seul endroit. Ajouter un instrument, c'est l'inscrire ici,
// lui donner une fabrique et une place (arranger.js) et une vue (instrumentViews.js).
//
//   label   nom dans le menu des pistes
//   voice   voix de synthèse de secours (audio.js) ; null : la batterie a ses propres sons
//   export  préfixe des noms d'objets dans l'export glTF
//   probe   état à l'instant t (nombres), pour les outils (tools/bench.mjs) : les mêmes
//           fonctions que les vues appellent à chaque image
//   summary description courte du modèle construit (outils)

import { activeBallRange, ballPosition, ballScale, launcherPose, barPulse } from '../models/choreography.js';
import { armAngles, hitPulse } from '../models/drums.js';
import { hammerAngle, bellState } from '../models/bells.js';
import { laserState } from '../models/laser.js';
import { bowPose, bowedString } from '../models/bowed.js';
import { archetPose, consortState } from '../models/consort.js';
import { keyDepth, keyHammerAngle, tineVibration } from '../models/keys.js';
import { carrierPose, stringVibration } from '../models/strings.js';
import { pipeState } from '../models/pipes.js';
import { windState } from '../models/winds.js';
import { glassState, fingerPose, leverLift } from '../models/glass.js';
import { voiceState, lipAngle } from '../models/choir.js';
import { coilState, arcPath } from '../models/tesla.js';
import { zoneState, malletAngle } from '../models/steelpan.js';
import { tineAngle, tineState, malletAngle as tineMallet } from '../models/kalimba.js';
import { barDip, barState, malletAngle as barMallet } from '../models/marimba.js';
import { boxState, devicePose } from '../models/foley.js';

const width = (m) => `largeur ${m.width.toFixed(1)} m`;

const stringed = {
  voice: 'mallet',
  probe: (m, t) => [...m.strings.map((s) => stringVibration(m, s, t).amp), ...m.carriers.flatMap((c) => Object.values(carrierPose(m, c, t)))],
  summary: (m) => `${m.strings.length} cordes, ${width(m)}`,
};

export const INSTRUMENTS = {
  balls: {
    label: 'Grande tourelle (arc de lames)',
    voice: 'mallet',
    export: 'billes',
    probe: (m, t) => {
      const [s, e] = activeBallRange(m, t);
      const out = [];
      for (let i = s; i < e; i++) out.push(...ballPosition(m, m.balls[i], t), ballScale(m.balls[i], t));
      for (const L of m.launchers) out.push(...Object.values(launcherPose(m, L, t)));
      for (const b of m.bars) out.push(...Object.values(barPulse(m, b, t)).filter((v) => v !== Infinity));
      return out;
    },
    summary: (m) => `${m.bars.length} lames, rayon ${m.radius.toFixed(1)} m, ${m.maxConcurrent} billes max`,
  },
  bells: {
    label: 'Carillon',
    voice: 'mallet',
    export: 'carillon',
    probe: (m, t) => m.bells.flatMap((b) => [hammerAngle(m, b, t), bellState(m, b, t).angle, bellState(m, b, t).pulse]),
    summary: (m) => `${m.bells.length} cloches, ${width(m)}`,
  },
  keys: {
    label: 'Clavier',
    voice: 'mallet',
    export: 'clavier',
    probe: (m, t) => m.played.flatMap((k) => [keyDepth(m, k, t), keyHammerAngle(m, k, t), tineVibration(m, k, t).amp]),
    summary: (m) => `${m.keys.length} touches, ${width(m)}`,
  },
  plucked: { ...stringed, label: 'Cordes pincées', export: 'cordes_pincees' },
  bass: { ...stringed, label: 'Basse', voice: 'bass', export: 'basse' },
  bowed: {
    label: 'Cordes frottées',
    voice: 'pad',
    export: 'cordes_frottees',
    probe: (m, t) => (!m.bows ? [...m.archets.flatMap((a) => Object.values(archetPose(m, a, t))), ...m.strings.flatMap((s) => Object.values(consortState(m, s, t)))] : [...m.bows.flatMap((b) => Object.values(bowPose(m, b, t))), ...m.strings.flatMap((s) => Object.values(bowedString(m, s, t)))]),
    summary: (m) => `${m.strings.length} cordes, ${(m.bows ?? m.archets).length} archets`,
  },
  winds: {
    label: 'Vents',
    voice: 'pad',
    export: 'vents',
    probe: (m, t) => m.pipes.flatMap((p) => Object.values(windState(m, p, t))),
    summary: (m) => `${m.pipes.length} tuyaux (${m.style}), ${width(m)}`,
  },
  pads: {
    label: 'Orgue',
    voice: 'pad',
    export: 'orgue',
    probe: (m, t) => m.pipes.flatMap((p) => Object.values(pipeState(m, p, t))),
    summary: (m) => `${m.pipes.length} tubes, ${width(m)}`,
  },
  glass: {
    label: 'Harmonica de verre',
    voice: 'pad',
    export: 'harmonica_de_verre',
    probe: (m, t) => m.bowls.flatMap((b, i) => [glassState(m, b, t).level, ...Object.values(fingerPose(m, b, leverLift(m, i, t)))]),
    summary: (m) => `${m.bowls.length} bols, ${width(m)}`,
  },
  choir: {
    label: 'Chœur de pavillons',
    voice: 'pad',
    export: 'choeur',
    probe: (m, t) => m.voices.flatMap((v) => [voiceState(m, v, t).level, voiceState(m, v, t).valve, lipAngle(m, v, t)]),
    summary: (m) => `${m.voices.length} voix (${m.vowel}), ${width(m)}`,
  },
  tesla: {
    label: 'Bobines Tesla',
    voice: 'pad',
    export: 'bobines_tesla',
    probe: (m, t) => m.coils.flatMap((c) => [coilState(m, c, t).level, coilState(m, c, t).valve, ...arcPath(m, c, t, 4).flat()]),
    summary: (m) => `${m.coils.length} bobines, ${width(m)}`,
  },
  steelpan: {
    label: 'Steelpans',
    voice: 'mallet',
    export: 'steelpans',
    probe: (m, t) => m.zones.flatMap((z) => [zoneState(m, z, t).pulse, malletAngle(m, z, t)]),
    summary: (m) => `${m.zones.length} zones sur ${m.pans.length} pans, ${width(m)}`,
  },
  kalimba: {
    label: 'Kalimba',
    voice: 'mallet',
    export: 'kalimba',
    probe: (m, t) => m.tines.flatMap((x) => [tineAngle(m, x, t), tineState(m, x, t).pulse, tineMallet(m, x, t)]),
    summary: (m) => `${m.tines.length} lames, ${width(m)}`,
  },
  marimba: {
    label: 'Marimba',
    voice: 'mallet',
    export: 'marimba',
    probe: (m, t) => m.bars.flatMap((b) => [barDip(m, b, t), barState(m, b, t).pulse, barMallet(m, b, t)]),
    summary: (m) => `${m.bars.length} lames, ${width(m)}`,
  },
  foley: {
    label: 'Cabinet de bruitage',
    voice: 'mallet',
    export: 'bruitage',
    probe: (m, t) => m.boxes.flatMap((b) => [boxState(m, b, t).level, ...Object.values(devicePose(m, b, t)).flat()]),
    summary: (m) => `${m.boxes.length} casiers (${m.effect}), ${width(m)}`,
  },
  laser: {
    label: 'Harpe laser',
    voice: 'pad',
    export: 'harpe_laser',
    probe: (m, t) => m.emitters.flatMap((e) => Object.values(laserState(m, e, t))),
    summary: (m) => `${m.emitters.length} rayons, ${width(m)}`,
  },
  drums: {
    label: 'Batterie',
    voice: null,
    export: 'batterie',
    probe: (m, t) => m.pieces.flatMap((p) => [p.arm ? armAngles(m, p, t) : 0, hitPulse(m, p, t).pulse]),
    summary: (m) => `${m.pieces.length} éléments`,
  },
};

/** Rôles proposés pour une piste : un instrument, ou bien entendue seulement, ou masquée. */
export const ROLES = {
  ...Object.fromEntries(Object.entries(INSTRUMENTS).map(([kind, i]) => [kind, i.label])),
  sound: 'Son seul (sans instrument)',
  off: 'Masquée',
};
