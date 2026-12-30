// Ambiances : module pur. Un thème n'est pas une palette, c'est un monde : la même machine y est
// faite d'autres matières, dans un autre lieu, sous une autre lumière, avec d'autres formes.
//
//  - `world` nomme les matières (render/skins.js) et le lieu (stage/places/) ;
//  - `form` règle le dessin des pièces (views/style.js) : facettes, fûts, pavillons, roues ;
//  - `film` et `hall` : la lumière, pour la machine unique et pour l'orchestre. Ils complètent
//    FILM et SALLE (stage/environment.js), qui sont ceux de l'atelier ;
//  - `look` : l'objectif (courbe de tons, halo, grain, voir postfxNodes.js) ;
//  - `notes` : couleurs des pistes ; `moods` et `script` : ambiances de section et rôle de
//    chacune (colorScript.js) ;
//    dans `look`, `note` : ce que le monde change à la lumière des notes (render/noteLight.js) — glow, body,
//    tint, dusk (lumière du lieu qui se retire quand la musique monte), carry (lueur des billes en route) ;
//  - `recolor` : les vues écrivent leurs couleurs d'origine, celles de l'atelier ; `tone(hex)`
//    retraduit néons, laques, émaux et feutres.
//
// Tout est lu pendant la construction de la scène : changer de thème, c'est la reconstruire.

/** Ambiance de section : horizon a/b, blanc des poursuites, accent, étalonnage (noirs, hautes lumières, saturation). */
const mood = (a, b, key, accent, shadow = [0, 0, 0.006], high = [1, 1, 1], sat = 1.1) => ({ a, b, key, accent, grade: { shadow, high, sat } });

export const THEMES = {
  /** L'atelier : la machine d'origine, filmée dans une halle de béton. Acier, laiton, bois ciré. */
  atelier: {
    name: 'L’atelier',
    about: 'Acier, laiton et bois ciré, dans une halle de béton',
    world: 'atelier',
    script: [0, 1, 2, 3, 4], // nuit bleue ; ambre, sarcelle, violet ; rouge
    notes: ['#ff8a3d', '#3dc6ff', '#b56bff', '#5cff8f', '#ff5c8a', '#ffe14d', '#4dffe1', '#ff4d4d'],
    moods: [
      mood(0x14294a, 0x1c1a3c, 0xffe9cc, 0x4fb8e8, [-0.008, 0.003, 0.012], [1.03, 1, 0.955], 1.15),
      mood(0x40230f, 0x2c1524, 0xfff2e0, 0xf0a550, [0.008, 0.002, -0.006], [1.05, 1, 0.9], 1.22),
      mood(0x0d3234, 0x151d3c, 0xffecd6, 0x58d0a8, [-0.01, 0.006, 0.007], [1, 1.02, 0.98], 1.04),
      mood(0x281746, 0x111e40, 0xf3eeff, 0x8a78f0, [0.004, -0.004, 0.014], [1.02, 0.99, 1], 1.12),
      mood(0x641e18, 0x46162a, 0xffe8d2, 0xff7058, [0.014, 0.003, 0.004], [1.05, 1, 0.93], 1.14),
    ],
    haze: 0x070a14,
    accents: [0x49d8ff, 0xff4fa3, 0xffc46b, 0x8f7bff],
    rimCool: 0xbcd4ff,
    rimWarm: 0xff4fa3,
    studio: { top: 0xfff2e0, sides: 0x7fd4ff, back: 0xff5fae },
    recolor: {},
    look: { lamps: 0.35, spill: 0.55, sunk: 0.46 }, // (de loin, le sol lissé faisait d'une lampe d'orgue une flaque plus vive que l'orgue)
  },

  /**
   * Les abysses : la machine a coulé avec son navire. Bronze vert-de-gris, coque de chêne noir,
   * instruments de nacre, billes de perle ; le soleil passe la surface en caustiques.
   */
  abysses: {
    name: 'Les abysses',
    about: 'Bronze vert-de-gris, nacre et corail, au fond de la mer',
    world: 'abysses',
    form: { column: 'twisted', horn: 'shell', wheel: 'helm' },
    script: [2, 0, 1, 3, 4],
    notes: ['#ff7a5c', '#d8f04a', '#ff5fa2', '#ffc23d', '#8dffd6', '#c58bff', '#ff9d4a', '#5cc8ff'],
    moods: [
      mood(0x0a5a6a, 0x083a52, 0xe4fff6, 0x4fe0d0, [-0.008, 0.004, 0.012], [0.98, 1.02, 1.02], 1.16),
      mood(0x0c4a72, 0x0a2c58, 0xe0f4ff, 0x4aa8ff, [-0.008, 0.001, 0.016], [0.98, 1.01, 1.04], 1.16),
      mood(0x06303e, 0x04202f, 0xdaf4f0, 0x2fb0a8, [-0.008, 0.003, 0.012], [0.98, 1.01, 1.02], 1.06),
      mood(0x1c3a72, 0x2a1c58, 0xf0ecff, 0xa98cff, [-0.002, -0.002, 0.016], [1, 1, 1.04], 1.16),
      mood(0x14707a, 0x5a2c4a, 0xfff2e4, 0xff8f7a, [0, 0.002, 0.01], [1.03, 1.01, 1], 1.22),
    ],
    haze: 0x063444,
    accents: [0x4fe0d0, 0xff8f7a, 0x4aa8ff, 0xa98cff],
    rimCool: 0x8fe8ff,
    rimWarm: 0x4fe0d0,
    studio: { top: 0xc8fff4, sides: 0x2f9ab8, back: 0x1c6a90 },
    film: {
      key: { from: [-0.34, 0.9, 0.42], power: 12.4, spread: 0.13, color: 0xb8f2f4 },
      env: 0.3, day: 1, tint: 0.2, glow: 0.8, ball: 0.55, dust: 0, haze: 0x083c55, fog: 0.006, volume: 0.13, rim: 26,
      face: { power: 1.3, color: 0xd8e6d0 },
      back: { power: 9, color: 0xa8ecff, angle: 0.5, rise: 2.2 },
      sat: 1.12,
      cookie: { pattern: 'caustics', size: 5.6, share: 0.72, speed: 1 },
      air: { loss: [0.15, 0.05, 0.032], glow: [0.001, 0.017, 0.038], tint: [0.25, 0.85, 1], sun: 0.0003, phase: 0.5, far: 60, clear: 1.05, near: 0.45, pool: 0.75, clumps: 0.4, low: 0.35 },
    },
    hall: { fog: 0.008 },
    look: { iris: 0.12, bloom: 1.05, vignette: 0.5, contrast: 1.6, toe: 1.26, high: 1.5, tone: [0.66, 0.95, 0.98], grime: { tint: [0.3, 0.5, 0.38], share: 0.8 } },
    recolor: {
      0x49d8ff: 0x5cf0e0, 0x3dc6ff: 0x4ad0ff, 0xff4fa3: 0xff8f7a, 0x8f7bff: 0xa98cff, 0x5cff8f: 0x7dffd0, 0xffc46b: 0x7ff0d8,
      0xff8a3d: 0xff9a78, 0x3dff72: 0x7dffd0, 0xffbf3a: 0xffd890, 0xffb866: 0x5cf0e0,
      0x8a1d16: 0x8a2f3a, 0xb5332b: 0xe0604e, 0x2c5aa0: 0x1f7a92, 0x3a8448: 0x2f8a74, 0xd7a326: 0xe8b45c, 0x24453a: 0x1a4a4c, 0x1f3a32: 0x163c42,
      0x0a0a0d: 0x123440, 0x6b1420: 0x7a2a44, 0x8a1a20: 0x7a2a44, 0x7a1f24: 0x7a2a44, 0xd9cfbd: 0xe0b890, 0xe6dcc6: 0xe0b890,
      0x3fae7c: 0x2fb0a8, 0x9fffd0: 0xd0fff4, 0x8be05e: 0x5cf0e0, 0xff5c9e: 0xff8f7a,
    },
  },

  /**
   * Théâtre de papier : un livre animé en plein jour. Tout est plié, découpé, collé : papiers
   * teintés dans la masse, carton ondulé, calque ; aucune matière ne brille, l'ombre fait tout.
   */
  papier: {
    name: 'Théâtre de papier',
    about: 'Papiers pliés et carton découpé, en plein jour',
    world: 'papier',
    form: { facets: 9, column: 'folded', horn: 'pleated', wheel: 'cutout' },
    script: [0, 1, 2, 3, 4],
    notes: ['#e8432e', '#1f8fc4', '#f2a516', '#2f9e6a', '#e0538c', '#6a4fb8', '#16a3a0', '#f0702a'],
    moods: [
      mood(0xbfd9dc, 0xf0dcc0, 0xfff8ea, 0x6fb7c4, [0.004, 0.004, 0.008], [1, 1, 0.99], 1.06),
      mood(0xf4d6ae, 0xf0bfa0, 0xfff4e0, 0xf0a04e, [0.008, 0.003, 0.004], [1.02, 1, 0.97], 1.1),
      mood(0xbfe0cc, 0xe8e2bc, 0xfffaec, 0x6fbf98, [0.002, 0.005, 0.005], [1, 1.01, 0.98], 1.06),
      mood(0xd8c8e4, 0xf0c8cc, 0xfff6f4, 0xa88cc8, [0.005, 0.002, 0.009], [1.01, 0.99, 1], 1.08),
      mood(0xf8c090, 0xf0958a, 0xfff2dc, 0xee6a4c, [0.01, 0.002, 0.004], [1.03, 1, 0.95], 1.14),
    ],
    haze: 0xd9dfd6,
    accents: [0xee6a4c, 0x3f9fb4, 0xf0a93a, 0x7a62b0],
    gears: [0x7f98ae, 0xb98f68, 0x86a89c, 0xc4a86c, 0x9a8cac, 0xb87a68], // roues de carton teinté : foncées, elles passaient pour de la fonte
    rimCool: 0xffffff,
    rimWarm: 0xffd9a8,
    studio: { top: 0xffffff, sides: 0xf4e6d0, back: 0xd8e8ec },
    film: {
      key: { from: [-0.84, 0.5, 0.42], power: 6.4, spread: 0.028, color: 0xffe2b8 },
      env: 0.24, day: 1, tint: 0.3, glow: 0.5, ball: 0.27, flash: 2.4, dust: 0, haze: 0xbfd2d2, fog: 0.004, volume: 0,
      face: { power: 0.12, color: 0xfff4e4 },
      air: { loss: [0.007, 0.005, 0.0035], glow: [0.17, 0.2, 0.22], sun: 0.0001, phase: 0.4, far: 45, pool: 0.4 },
      back: { power: 0.5, color: 0xeaf4ff, angle: 0.6, rise: 2 },
      sat: 1.18,
    },
    hall: { env: 0.32, key: { power: 2.9 } },
    look: { iris: 0.45, exposure: 0.84, bloom: 0.3, vignette: 0.4, contrast: 1.5, toe: 1.12, sunk: 0.26, low: 0.5, hush: 0.36, note: { dusk: 0.62, body: 0.95, tint: 1.45, carry: 5.5 }, grime: { tint: [0.62, 0.5, 0.4], share: 0.45, rub: 0.16 } },
    recolor: {
      0x49d8ff: 0x3f9fb4, 0x3dc6ff: 0x2f86b8, 0xff4fa3: 0xe0538c, 0x8f7bff: 0x7a62b0, 0x5cff8f: 0x4fae7c, 0xffc46b: 0xf0a93a,
      0xff8a3d: 0xee7a3c, 0x3dff72: 0x4fae7c, 0xffbf3a: 0xf0b43a, 0xffb866: 0xf4c878,
      0x8a1d16: 0xc8402e, 0xb5332b: 0xe05a40, 0x2c5aa0: 0x2f78a8, 0x3a8448: 0x4a9c6c, 0xd7a326: 0xf0b43a, 0x24453a: 0x2f7a78, 0x1f3a32: 0x2c6c74,
      0x0a0a0d: 0x2b3f63, 0x6b1420: 0xc8402e, 0x8a1a20: 0xc8402e, 0x7a1f24: 0xc8402e, 0x2c4a6e: 0x2f78a8, 0xd9cfbd: 0xf6ead2, 0xe6dcc6: 0xf6ead2,
      0x3fae7c: 0x6fc0b4, 0x9fffd0: 0xe8fff4, 0x8be05e: 0xf0a93a, 0xff5c9e: 0xee6a4c, 0x1f2a33: 0x34507a, 0x2c333d: 0x34507a, 0x3d5873: 0x3f7fa4, 0x8c2a22: 0xc8402e,
    },
  },

  /**
   * Nuit néon : une ruelle sous la pluie. Verre noir et métal anodisé ; tout ce qui est fin devient
   * un tube allumé, les billes sont des lampes, et le bitume mouillé double la machine.
   */
  neon: {
    name: 'Nuit néon',
    about: 'Verre noir et tubes lumineux, sur le bitume mouillé',
    world: 'neon',
    form: { column: 'rings', horn: 'plain', wheel: 'hoop' },
    script: [3, 1, 2, 0, 4],
    notes: ['#ff2f8e', '#22e6ff', '#ffb02e', '#8a5cff', '#3dff9a', '#ff5a3c', '#4a7dff', '#ff7ae0'],
    moods: [
      mood(0x3a0c3a, 0x120a2a, 0xf6eeff, 0xff3fa0, [0.008, -0.004, 0.012], [1.03, 0.98, 1.03], 1.18),
      mood(0x06303e, 0x0c0e2a, 0xeef8ff, 0x2fdcff, [-0.006, 0.002, 0.014], [0.99, 1.01, 1.04], 1.18),
      mood(0x240e4a, 0x0e0c2c, 0xf2eeff, 0x9a62ff, [0.004, -0.004, 0.016], [1.01, 0.98, 1.05], 1.16),
      mood(0x101830, 0x0a0a16, 0xf4f6ff, 0x5a78ff, [0, 0, 0.01], [1, 1, 1.03], 1.06),
      mood(0x4a0e30, 0x2c0e3a, 0xfff0fa, 0xff5ab0, [0.01, -0.004, 0.012], [1.04, 0.98, 1.02], 1.22),
    ],
    haze: 0x0c0a1c,
    accents: [0xff3fa0, 0x2fdcff, 0x9a62ff, 0xffb02e],
    rimCool: 0x2fdcff,
    rimWarm: 0xff3fa0,
    studio: { top: 0x8a7cff, sides: 0x2fdcff, back: 0xff3fa0 },
    film: {
      key: { from: [-0.9, 0.55, 0.35], power: 6.4, spread: 0.022, color: 0xc4d6ff },
      env: 0.78, day: 1, tint: 0.3, glow: 1, ball: 0.6, dust: 0, haze: 0x070814, fog: 0.005, volume: 0.12, rim: 16,
      face: { power: 1.2, color: 0xffd8f0 },
      air: { loss: [0.06, 0.065, 0.048], glow: [0.009, 0.006, 0.02], sun: 0.0004, phase: 0.6, pool: 0.9, low: 0.8 },
      back: { power: 12, color: 0xff6ec0, angle: 0.55, rise: 1.8 },
      sat: 1.06,
    },
    look: { iris: 0, exposure: 1.2, bloom: 1.45, vignette: 0.42, contrast: 1.62, toe: 1.5, spill: 1.1, grime: { tint: [0.35, 0.32, 0.42], share: 0.6, rub: 0.5 } },
    voice: { glow: 1.5, lights: true }, // les pistes se peignent en lumière, pas en pigment
    recolor: {
      0xffc46b: 0xff3fa0, 0xff8a3d: 0xff5a3c, 0x5cff8f: 0x3dff9a, 0x3dff72: 0x2fdcff, 0xffbf3a: 0xffb02e, 0x3dc6ff: 0x2fdcff, 0x49d8ff: 0x2fdcff, 0xffb866: 0x9a62ff,
      0x8a1d16: 0x24102a, 0xb5332b: 0xd02a7a, 0x2c5aa0: 0x2a48d0, 0x3a8448: 0x1a9a90, 0xd7a326: 0x9a5ae0, 0x24453a: 0x14141e, 0x1f3a32: 0x14141e,
      0x6b1420: 0x3a0c3c, 0x8a1a20: 0x3a0c3c, 0x7a1f24: 0x3a0c3c, 0x2c4a6e: 0x101c44, 0xd9cfbd: 0x2a2440, 0xe6dcc6: 0x2a2440, 0xe8dcc4: 0x2a2440,
      0x3fae7c: 0x2ad0e0, 0x9fffd0: 0x9ff8ff, 0x8be05e: 0x2fdcff, 0xff5c9e: 0xff3fa0, 0xe8c22a: 0xffb02e,
    },
  },

  /**
   * Le temple perdu : la machine est un autel que la forêt a repris. Calcaire gravé, or battu, jade
   * et pierres dures, mousse sur tout ce qui regarde le ciel ; le soleil tombe à travers les feuilles.
   */
  temple: {
    name: 'Le temple perdu',
    about: 'Pierre gravée, jade et or, repris par la jungle',
    world: 'temple',
    form: { column: 'totem', horn: 'petals', wheel: 'sun' },
    script: [2, 0, 1, 3, 4],
    notes: ['#ff5a2e', '#28c8e0', '#ffc928', '#e8408a', '#8ae04a', '#9a5cf0', '#ff9a3c', '#4a78f0'],
    moods: [
      mood(0x6a7a30, 0x2c5a34, 0xfff6dc, 0xc8e060, [-0.002, 0.006, 0], [1.03, 1.02, 0.93], 1.14),
      mood(0x9a7a34, 0x4a5a2c, 0xfff2d0, 0xffc050, [0.004, 0.004, -0.002], [1.05, 1.01, 0.9], 1.16),
      mood(0x3a6250, 0x1c4238, 0xf4ffee, 0x6fd0a0, [-0.006, 0.006, 0.004], [1, 1.02, 0.97], 1.06),
      mood(0x4a6a6a, 0x34405a, 0xfbfbee, 0xd4e6a8, [-0.002, 0.002, 0.008], [1, 1, 1], 1.08),
      mood(0xc07a34, 0x7a3a24, 0xfff0d0, 0xff8a40, [0.008, 0.002, 0], [1.06, 1, 0.88], 1.2),
    ],
    haze: 0x5d7348,
    accents: [0xffc050, 0x6fd0a0, 0xff8a40, 0xd4e6a8],
    gears: [0x7a5c30, 0x4f7462, 0x8a5a34, 0x6c6a40, 0x3f6a60, 0x936c36], // bronzes, plus ou moins verdis
    rimCool: 0xe8ffd0,
    rimWarm: 0xffc050,
    studio: { top: 0xfff0c8, sides: 0xb8d088, back: 0xe8d890 },
    film: {
      key: { from: [-0.82, 0.6, 0.12], power: 11, spread: 0.03, color: 0xffecc8 },
      env: 0.44, day: 1, tint: 0.25, glow: 0.35, ball: 0.5, dust: 0, haze: 0x3a4a34, fog: 0.003, volume: 0.17,
      face: { power: 1, color: 0xffecd0 },
      back: { power: 10, color: 0xfff0c0, angle: 0.52, rise: 2.4 },
      sat: 1.1,
      cookie: { pattern: 'leaves', size: 5.2, share: 0.72, speed: 0.12 },
      air: { loss: [0.06, 0.036, 0.05], glow: [0.011, 0.015, 0.009], sun: 0.00036, phase: 0.6, far: 55, pool: 0.55, clumps: 0.8, low: 0.9, clear: 0.9, sky: 1 },
    },
    look: { iris: 0.5, exposure: 1, spill: 0.7, bloom: 0.5, vignette: 0.36, contrast: 1.52, high: 1.65, low: 0.46, grime: { tint: [0.5, 0.46, 0.3], share: 0.4 } },
    recolor: {
      0x49d8ff: 0x4fe0c0, 0x3dc6ff: 0x3fd0c8, 0xff4fa3: 0xff8a40, 0x8f7bff: 0xffc050, 0x5cff8f: 0x9aec60, 0xffc46b: 0xffc050,
      0x3dff72: 0x9aec60, 0xffb866: 0xffc050,
      0x8a1d16: 0xa83a20, 0xb5332b: 0xd0542c, 0x2c5aa0: 0x1f8a92, 0x3a8448: 0x4a8a3c, 0xd7a326: 0xe0a02c, 0x24453a: 0x1f7a78, 0x1f3a32: 0x2a6a5c,
      0x0a0a0d: 0x14202a, 0x6b1420: 0x9a2c1c, 0x8a1a20: 0x9a2c1c, 0x7a1f24: 0x9a2c1c, 0x2c4a6e: 0x1f6a7a,
      0x3fae7c: 0x5aae6a, 0x8be05e: 0xffc050, 0xff5c9e: 0xff8a40, 0x1f2a33: 0x2a5a5a, 0x2c333d: 0x3a5a50, 0x3d5873: 0x2a7a80, 0x8c2a22: 0xa83a20,
    },
  },
};

export const DEFAULT_THEME = 'atelier';

let active = THEMES[DEFAULT_THEME];

/** Thème actif. */
export const theme = () => active;

/** Ambiance du thème `t` pour un rôle du scénario de couleurs. */
export const moodFor = (t, role) => t.moods[t.script[role]];

const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (hex) => 0.2126 * linear((hex >> 16) / 255) + 0.7152 * linear(((hex >> 8) & 255) / 255) + 0.0722 * linear((hex & 255) / 255);

/**
 * Gain qui rapproche les ambiances d'une même clarté : un rouge ou un violet est bien plus sombre
 * qu'un ambre de même valeur, et c'est l'éclat de la section, pas la teinte, qui doit faire la
 * lumière. Compensation partielle : une ambiance sombre le reste un peu. Un souffle n'est jamais
 * rehaussé, un sommet jamais retenu.
 */
export const moodGain = (t, role) => {
  const g = (0.023 / luminance(moodFor(t, role).a)) ** 0.7;
  return Math.min(role === 0 ? 1 : 1.6, Math.max(role === 4 ? 1 : 0.75, g));
};

/** Couleur de la piste `i` (chaîne CSS) : palette des notes du thème actif. */
export const noteColor = (i) => active.notes[i % active.notes.length];

/** Choisit le thème (nom de THEMES) ; inconnu → l'atelier. Rend le thème choisi. */
export function setTheme(name) {
  active = THEMES[name] ?? THEMES[DEFAULT_THEME];
  return active;
}

/** Couleur (entier 0xRRGGBB) retraduite dans le thème actif ; les autres valeurs passent telles quelles. */
export function tone(color) {
  return typeof color === 'number' ? (active.recolor[color] ?? color) : color;
}

/** Construit quelque chose dans un autre thème que l'actif (la salle et l'atelier sont toujours ceux d'origine). */
export function withTheme(name, make) {
  const kept = active;
  setTheme(name);
  try {
    return make();
  } finally {
    active = kept;
  }
}
