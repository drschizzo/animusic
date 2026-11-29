// Direction des couleurs : module pur. Un thème donne à tout un morceau une seule famille de
// couleurs (salle, lumières, néons, matières, notes) au lieu d'un assemblage de couleurs
// fétiches décidées instrument par instrument.
//
// Les vues et les matières continuent d'écrire leurs couleurs d'origine (celles du thème
// « kaléidoscope », celui d'origine) ; le thème actif les retraduit au moment de la construction de la scène :
//  - `tone(hex)` : néons, LED, plinthes, émaux, bois (table `recolor`) ;
//  - `metal(nom, hex)` : teinte d'un métal (chrome, acier…) ;
//  - `theme()` : le reste (notes, ambiances de section, lumières de la salle).
// Le thème est choisi avant de construire la scène, qui est reconstruite à chaque morceau.

/** Ambiances d'origine (voir environment.js) : nuit bleue, ambre, sarcelle, violet, rouge. */
const CURRENT_MOODS = [
  { a: 0x14294a, b: 0x1c1a3c, key: 0xffe9cc, accent: 0x4fb8e8, grade: { shadow: [-0.008, 0.003, 0.012], high: [1.03, 1, 0.955], sat: 1.15 } },
  { a: 0x40230f, b: 0x2c1524, key: 0xfff2e0, accent: 0xf0a550, grade: { shadow: [0.008, 0.002, -0.006], high: [1.05, 1, 0.9], sat: 1.22 } },
  { a: 0x0d3234, b: 0x151d3c, key: 0xffecd6, accent: 0x58d0a8, grade: { shadow: [-0.01, 0.006, 0.007], high: [1, 1.02, 0.98], sat: 1.04 } },
  { a: 0x281746, b: 0x111e40, key: 0xf3eeff, accent: 0x8a78f0, grade: { shadow: [0.004, -0.004, 0.014], high: [1.02, 0.99, 1], sat: 1.12 } },
  { a: 0x401016, b: 0x200e2e, key: 0xffe4cf, accent: 0xf06058, grade: { shadow: [0.011, -0.003, 0.003], high: [1.04, 0.98, 0.93], sat: 1.2 } },
];

// Champs d'un thème : notes (couleurs des pistes), moods (ambiances de section : horizon a/b,
// blanc des poursuites `key`, `accent`, étalonnage `grade`), haze, accents (lentilles des têtes),
// rimCool/rimWarm (contre-jours), sky/fill, studio (boîtes à lumière vues dans les reflets),
// shell (essence des lattes de la conque), recolor, wood, metals, et `light` : multiplicateurs
// de l'éclairage d'environnement (`env`), des boîtes à lumière vues dans les reflets (`studio`)
// et des contre-jours (`rim`). Pour faire briller les métaux, renforcer `studio` (des reflets
// nets) plutôt que `env` : l'environnement est neutre et blanchit tout, l'image se délave.
// Facultatifs : `glass` (opacité et reflets du verre de la scène) et `crystal` (familles de
// pièces qui deviennent du cristal, voir glassy dans materials.js).

export const THEMES = {
  /**
   * Kaléidoscope : le rendu d'origine, multicolore. Une couleur fétiche par instrument,
   * des notes arc-en-ciel et des ambiances qui changent de teinte à chaque section.
   */
  kaleidoscope: {
    name: 'Kaléidoscope',
    notes: ['#ff8a3d', '#3dc6ff', '#b56bff', '#5cff8f', '#ff5c8a', '#ffe14d', '#4dffe1', '#ff4d4d'],
    moods: CURRENT_MOODS,
    haze: 0x070a14,
    accents: [0x49d8ff, 0xff4fa3, 0xffc46b, 0x8f7bff],
    rimCool: 0xbcd4ff,
    rimWarm: 0xff4fa3,
    sky: [0x8fa4ff, 0x1a120c],
    fill: 0x9fb6ff,
    studio: { top: 0xfff2e0, sides: 0x7fd4ff, back: 0xff5fae },
    recolor: {},
    metals: {},
  },

  /**
   * Laiton et ambre : une salle de concert ancienne. Le laiton brillant est réservé aux pièces
   * nobles, celles qui étaient déjà en laiton, or ou cuivre (pavillons, cadres, cymbales,
   * plaques) ; les structures (chrome et acier de l'ancien thème : cadres, rails, tubes)
   * passent en bronze sombre patiné, qui fait ressortir ce laiton au lieu de le noyer. Les
   * néons sont des ampoules à filament, les noirs sont bruns. Les sections changent d'intensité, pas de couleur ; une seule
   * ambiance plus froide, au clair de lune, sert de respiration. Les notes restent dans les
   * ambres et se distinguent surtout par leur clarté ; deux contrepoints plus froids
   * (argent froid, bronze pâle) gardent les huit pistes lisibles.
   */
  laiton: {
    name: 'Laiton et ambre',
    notes: ['#ffb040', '#ffe7b8', '#ff7a30', '#b4c4cc', '#d9583a', '#fff7ea', '#e8c060', '#c08a5a'],
    moods: [
      // Ambre de nuit : noirs bruns, poursuites crème.
      { a: 0x2c170b, b: 0x1d1010, key: 0xfff0d8, accent: 0xf0a550, grade: { shadow: [0.008, 0.003, -0.006], high: [1.05, 1, 0.9], sat: 1.22 } },
      // Miel : plus clair, plus doré.
      { a: 0x3c220c, b: 0x26160c, key: 0xfff4e0, accent: 0xffc46b, grade: { shadow: [0.009, 0.004, -0.007], high: [1.06, 1.01, 0.88], sat: 1.28 } },
      // Clair de lune : la respiration froide, retenue (argent sur noirs bruns).
      { a: 0x181c22, b: 0x1c1410, key: 0xfff2e2, accent: 0xb8c8d0, grade: { shadow: [0.001, 0, 0.004], high: [1.02, 1, 0.95], sat: 1.1 } },
      // Bronze : sombre et sourd.
      { a: 0x22140c, b: 0x170c0e, key: 0xffe6c8, accent: 0xd98a4a, grade: { shadow: [0.01, 0.002, -0.005], high: [1.04, 0.99, 0.9], sat: 1.18 } },
      // Braise : le plus chaud, pour les sections intenses.
      { a: 0x42190c, b: 0x2a1010, key: 0xffe2c4, accent: 0xff8a3d, grade: { shadow: [0.012, 0.001, -0.004], high: [1.07, 0.98, 0.86], sat: 1.3 } },
    ],
    light: { env: 1, studio: 1.3, rim: 1.15 },
    haze: 0x0b0806,
    accents: [0xf0a550, 0xffc46b, 0xff8a3d, 0xffd9a0],
    rimCool: 0xd8dcd4, // contre-jour de jardin : blanc à peine froid, pour détacher les laitons
    rimWarm: 0xff9a50,
    sky: [0xd8b88a, 0x1a100a],
    fill: 0xc8b49a,
    studio: { top: 0xfff0d8, sides: 0xffd2a0, back: 0xff9a50 },
    // Néons et LED de l'ancien thème → ampoules à filament.
    recolor: {
      0x49d8ff: 0xffc46b, // cyan
      0x3dc6ff: 0xffb04d,
      0xff4fa3: 0xff8a3d, // magenta
      0x8f7bff: 0xf0a550, // violet
      0x5cff8f: 0xffd06b, // vert
      0x3dff72: 0xffc46b, // LED verte
      0x58d0a8: 0xb8c8d0,
      // Bois orangés → noyer et acajou sombres, qui font briller les laitons.
      0xb5562a: 0x6a3418,
      0x9a5a28: 0x6e3c1c,
      0x7a3012: 0x5a2410,
      0x7a4524: 0x5c3420,
      // Laques et plastiques vifs → tons de la famille.
      0x8a1d16: 0x5a2014, // émail rouge → sang-de-bœuf
      0xb5332b: 0x8a3a1e,
      0x2c5aa0: 0x4a5560, // bleu → ardoise
      0x3a8448: 0x4a5a30,
      // Émaux verts (salle des machines, cartes, bâtis) → brun-noir chaud.
      0x24453a: 0x2a1d15,
      0x1f3a32: 0x2c1f16,
      // Bain de décapage et ses bulles → ambre.
      0x3fae7c: 0xb07a30,
      0x9fffd0: 0xffd9a0,
      // Rubans de repérage au sol : vert et rose fluo → ambre et rouille.
      0x8be05e: 0xd9a040,
      0xff5c9e: 0xc0603a,
    },
    metals: {
      chrome: 0x7a6650, // bronze sombre poli : structures, cadres, rails
      steel: 0x5e5346, // acier bruni
      machined: 0xa89880, // maillechort : petites pièces tournées
      glass: 0xffe2b8, // verre ambré
    },
  },

  /**
   * Verre et cristal : un écrin froid et clair. Tous les métaux deviennent argentés (le laiton
   * passe au nickel, l'or au platine), le bois est un frêne blond presque blanc, les émaux
   * des gris ardoise. Les néons sont des blancs de glace et des bleus pâles ; les notes, des
   * bleus et des lilas de clartés très différentes, avec un seul contrepoint chaud (champagne).
   * Les ambiances restent dans la nuit bleue, de la plus profonde à l'aube pâle.
   */
  verre: {
    name: 'Verre et cristal',
    notes: ['#ffffff', '#2fc8ff', '#a77dff', '#2f6dff', '#7ff4ff', '#3dffd8', '#6a4cff', '#ffc070'],
    moods: [
      // Glacier : bleu profond et franc.
      { a: 0x0a2a58, b: 0x0e1c48, key: 0xf2f8ff, accent: 0x3dc6ff, grade: { shadow: [-0.006, 0, 0.014], high: [0.99, 1.02, 1.07], sat: 1.22 } },
      // Givre : le plus clair, turquoise.
      { a: 0x0c3448, b: 0x14204a, key: 0xf6fcff, accent: 0x7ff4ff, grade: { shadow: [-0.006, 0.003, 0.01], high: [1, 1.03, 1.05], sat: 1.16 } },
      // Abysse : le plus sombre, bleu électrique.
      { a: 0x06184a, b: 0x0c0a3a, key: 0xe8f0ff, accent: 0x2f6dff, grade: { shadow: [-0.007, -0.001, 0.016], high: [0.98, 1, 1.08], sat: 1.26 } },
      // Améthyste : la nuance violette.
      { a: 0x1a144e, b: 0x200e40, key: 0xf4f0ff, accent: 0xa77dff, grade: { shadow: [0, -0.003, 0.014], high: [1.01, 0.99, 1.06], sat: 1.22 } },
      // Champagne : la respiration chaude, sur fond bleu.
      { a: 0x142446, b: 0x2a1c22, key: 0xfff4e4, accent: 0xffc070, grade: { shadow: [0.002, 0, 0.006], high: [1.04, 1.01, 0.98], sat: 1.14 } },
    ],
    shell: [0.035, 0.05, 0.1], // lattes laquées bleu nuit
    light: { env: 1.1, studio: 1.6, rim: 1.35 },
    // Le verre se voit : plus opaque et plus réfléchissant (tuyaux d'orgue, tubes du réseau…),
    // et les lames de l'arche et les cloches tubulaires deviennent du cristal.
    glass: { opacity: 0.3, env: 3.2 },
    // Peu opaque de face : une matière claire (bois cérusé) diffuse la lumière, plus opaque elle
    // paraît laiteuse au lieu de transparente.
    // Les tuyaux des billes de la batterie aussi : on y voit les billes circuler (buildCircuit).
    crystal: { bars: { opacity: 0.16, env: 3.5 }, bells: { opacity: 0.16, env: 3.5 }, tubes: { opacity: 0.18, env: 3.5 } },
    haze: 0x050a18,
    accents: [0x3dc6ff, 0x7ff4ff, 0x2f6dff, 0xa77dff],
    rimCool: 0xd6f0ff,
    rimWarm: 0x3dc6ff,
    sky: [0x7fa8ff, 0x0a1020],
    fill: 0x9fc0ff,
    studio: { top: 0xf4faff, sides: 0x3dc6ff, back: 0xa77dff },
    recolor: {
      // Néons et LED → cyan, bleu électrique, améthyste, givre.
      0x49d8ff: 0x3dc6ff,
      0x3dc6ff: 0x2fa8ff,
      0xff4fa3: 0xa77dff,
      0x8f7bff: 0x6a6cff,
      0x5cff8f: 0x3dffd8,
      0xffc46b: 0x9fe8ff,
      0xff8a3d: 0x5ab8ff,
      0x3dff72: 0x3dffd8,
      0xffbf3a: 0x9fe8ff,
      0x6b1420: 0x1a2a5a, // feutre rouge des claviers → bleu nuit
      // Laques, émaux et plastiques vifs → bleus profonds et argent.
      0x8a1d16: 0x1a2a5a,
      0xb5332b: 0x2f6dff,
      0x2c5aa0: 0x2f6dff,
      0x3a8448: 0x1a8ab0,
      0xd7a326: 0xc8d8f0,
      0x24453a: 0x142048,
      0x1f3a32: 0x142048,
      0x1a0d10: 0x0e1430, // laque bordeaux des cadres de cordes → bleu nuit
      // Bain et bulles, rubans au sol.
      0x3fae7c: 0x2fa8e0,
      0x9fffd0: 0xbff4ff,
      0x8be05e: 0x3dc6ff,
      0xff5c9e: 0xa77dff,
      0xe8c22a: 0xe6f4ff,
    },
    wood: { color: 0xe4ecf4, mix: 0.85 }, // bois cérusé, blanc bleuté
    metals: {
      chrome: 0xeef4ff, // chrome bleuté
      steel: 0xaab2c0, // aluminium
      machined: 0xd6dce4,
      brass: 0xd2d8e0, // nickel
      gold: 0xeef0f6, // platine
      copper: 0xc4c8d2,
      cymbal: 0xc8ccd4, // cymbales argentées
      glass: 0xc8e8ff, // cristal
    },
  },

  /**
   * Chrome et néon : la nuit électrique. Chrome miroir et noirs profonds (le bois devient une
   * laque d'ébène, les émaux du noir, le laiton du chrome), et deux néons complémentaires,
   * magenta et cyan, avec le violet entre eux. Les notes se partagent ces deux familles ;
   * les ambiances passent de l'une à l'autre sans jamais quitter la nuit.
   */
  chrome: {
    name: 'Chrome et néon',
    notes: ['#ff3d9a', '#3df0ff', '#b06bff', '#ff7ad8', '#7af7ff', '#ffffff', '#6a5cff', '#ffa8d8'],
    moods: [
      // Magenta : noirs pourpres.
      { a: 0x2a0c2a, b: 0x10081e, key: 0xf6eeff, accent: 0xff4fa3, grade: { shadow: [0.008, -0.004, 0.012], high: [1.03, 0.98, 1.03], sat: 1.22 } },
      // Cyan : noirs bleu pétrole.
      { a: 0x062a36, b: 0x0a0c22, key: 0xeef8ff, accent: 0x49d8ff, grade: { shadow: [-0.006, 0.002, 0.012], high: [0.99, 1.01, 1.05], sat: 1.2 } },
      // Violet : entre les deux.
      { a: 0x1e0c3c, b: 0x0c0a24, key: 0xf2eeff, accent: 0xb06bff, grade: { shadow: [0.004, -0.004, 0.014], high: [1.01, 0.98, 1.05], sat: 1.18 } },
      // Noir chrome : presque sans couleur, le plus sombre (respiration).
      { a: 0x0c0c16, b: 0x08080e, key: 0xf4f6ff, accent: 0xd8e0ff, grade: { shadow: [0, 0, 0.006], high: [1, 1, 1.02], sat: 1.04 } },
      // Rose électrique : le plus vif, pour les sections intenses.
      { a: 0x3a0a28, b: 0x160a2a, key: 0xfff0fa, accent: 0xff6ad5, grade: { shadow: [0.01, -0.004, 0.01], high: [1.04, 0.98, 1.02], sat: 1.26 } },
    ],
    shell: [0.035, 0.03, 0.045], // lattes laquées noires
    light: { env: 0.9, studio: 1.4, rim: 1.25 },
    haze: 0x07050e,
    accents: [0xff4fa3, 0x49d8ff, 0xb06bff, 0xff6ad5],
    rimCool: 0x49d8ff,
    rimWarm: 0xff4fa3,
    sky: [0x8a7cff, 0x0a0610],
    fill: 0xa89cff,
    studio: { top: 0xeef0ff, sides: 0x49d8ff, back: 0xff4fa3 },
    recolor: {
      0x6b1420: 0x3a0c2c, // feutre rouge des claviers → prune
      // Néons : tout dans le couple magenta / cyan, le violet entre eux.
      0xffc46b: 0xff6ad5,
      0xff8a3d: 0xff4fa3,
      0x5cff8f: 0x3df0ff,
      0x3dff72: 0x3df0ff,
      0xffbf3a: 0xff6ad5,
      0x3dc6ff: 0x49d8ff,
      // Laques, émaux et plastiques → noirs, avec des boutons néon.
      0x8a1d16: 0x1a1420,
      0xb5332b: 0xc02a7a,
      0x2c5aa0: 0x2a48d0,
      0x3a8448: 0x1a8ab0,
      0xd7a326: 0x9a5ae0,
      0x24453a: 0x121318,
      0x1f3a32: 0x14141c,
      0xd9d0bf: 0x0e0e12, // laque crème des claviers → noire
      // Bain et bulles, rubans au sol.
      0x3fae7c: 0x2ad0e0,
      0x9fffd0: 0x9ff8ff,
      0x8be05e: 0x3df0ff,
      0xe8c22a: 0xff6ad5,
    },
    wood: { color: 0x141018, mix: 0.85 }, // laque d'ébène
    metals: {
      chrome: 0xeef2f8, // chrome miroir
      steel: 0x5a606c, // acier noirci
      machined: 0xc8ced8,
      brass: 0xdfe3ec, // tout le métal noble devient chrome
      gold: 0xeef2fa,
      copper: 0xb8bfcc,
      cymbal: 0xc4c8d2,
      glass: 0xd8c8ff,
    },
  },

  /**
   * Fonte et braise : l'atelier et la forge. La fonte et l'acier noirci portent la machine,
   * le cuivre remplace le laiton, le bois est brûlé ; le vert d'émail des machines reste,
   * sombre, comme contrepoint. Les néons sont des braises, du jaune de coulée au rouge sombre ;
   * les notes vont du blanc chauffé au rouge, avec un seul vert d'émail pour la lisibilité.
   */
  fonte: {
    name: 'Fonte et braise',
    notes: ['#fff1c8', '#ffcc5a', '#ff9a3d', '#ff5a1f', '#c8321e', '#ffb07a', '#4ea88a', '#e07040'],
    moods: [
      // Forge : rouge orangé, noirs bruns.
      { a: 0x4a180a, b: 0x260e0a, key: 0xffeada, accent: 0xff6a2a, grade: { shadow: [0.012, 0.002, -0.006], high: [1.07, 0.99, 0.86], sat: 1.28 } },
      // Fumée : la respiration, gris chaud presque neutre.
      { a: 0x1c1816, b: 0x121012, key: 0xfff0e2, accent: 0xd8c0a8, grade: { shadow: [0.004, 0.002, 0], high: [1.02, 1, 0.96], sat: 1.08 } },
      // Braise sombre : le plus noir, rouge sourd.
      { a: 0x340c08, b: 0x1a0808, key: 0xffe4cc, accent: 0xff3a1a, grade: { shadow: [0.01, 0, -0.002], high: [1.06, 0.97, 0.88], sat: 1.22 } },
      // Coulée : jaune de métal en fusion, le plus clair.
      { a: 0x52280a, b: 0x2c160a, key: 0xfff4e0, accent: 0xffbf3a, grade: { shadow: [0.01, 0.004, -0.008], high: [1.08, 1.02, 0.84], sat: 1.3 } },
      // Atelier : vert d'émail dans l'ombre, poursuites chaudes.
      { a: 0x121c18, b: 0x1a100c, key: 0xffe8d0, accent: 0xff8a3d, grade: { shadow: [0.004, 0.002, 0], high: [1.05, 1, 0.9], sat: 1.14 } },
    ],
    shell: [0.09, 0.055, 0.04], // lattes de bois brûlé
    light: { env: 1, studio: 1.3, rim: 1.25 },
    haze: 0x0a0706,
    accents: [0xff6a2a, 0xffbf3a, 0xff3a1a, 0xffd9a0],
    rimCool: 0xc8d0d0,
    rimWarm: 0xff6a2a,
    sky: [0xb89070, 0x140a06],
    fill: 0xb0a090,
    studio: { top: 0xffe0c0, sides: 0xff9a50, back: 0xff5a1f },
    recolor: {
      // Néons et LED → braises.
      0x49d8ff: 0xffbf3a,
      0x3dc6ff: 0xff9a3d,
      0xff4fa3: 0xff5a1f,
      0x8f7bff: 0xff7a30,
      0x5cff8f: 0xffd06b,
      0x3dff72: 0xffbf3a,
      0xffc46b: 0xff9a3d,
      // Laques et plastiques vifs → tons de forge.
      0x2c5aa0: 0x3a4a48,
      0xd7a326: 0xc87a2a,
      0xd9d0bf: 0x2a2420, // laque crème des claviers → fonte
      // Bain et bulles, rubans au sol.
      0x3fae7c: 0x8a5a2a,
      0x9fffd0: 0xffc890,
      0x8be05e: 0xd9a040,
      0xff5c9e: 0xd84a2a,
    },
    wood: { color: 0x2e1c14, mix: 0.6 }, // bois brûlé
    metals: {
      chrome: 0x4a4440, // fonte polie
      steel: 0x3e3a36, // acier noirci
      machined: 0x8a8078,
      brass: 0xc9764e, // le cuivre remplace le laiton
      gold: 0xe09060,
      glass: 0xffd8b0,
    },
  },
};

let active = THEMES.kaleidoscope;

/** Thème actif. */
export const theme = () => active;

/** Couleur de la piste `i` (chaîne CSS) : palette des notes du thème actif. */
export const noteColor = (i) => active.notes[i % active.notes.length];

/** Choisit le thème (nom de THEMES) ; inconnu → Kaléidoscope. Rend le thème choisi. */
export function setTheme(name) {
  active = THEMES[name] ?? THEMES.kaleidoscope;
  return active;
}

// Changement de thème à chaud : au lieu de reconstruire la scène (arrangement, montage,
// rodage des matières : une dizaine de secondes), chaque pièce dont la couleur dépend du thème
// inscrit ici de quoi se recolorer ; `retheme` les rejoue. Seules des couleurs changent : aucun
// shader n'est recompilé. La scène efface ces inscriptions avant chaque construction.
const hooks = [];

/** Inscrit `apply`, rejoué à chaque changement de thème à chaud (dans l'ordre d'inscription). */
export function onRetheme(apply) {
  hooks.push(apply);
}

/** Applique `apply` tout de suite, et à chaque changement de thème à chaud. */
export function themed(apply) {
  apply();
  onRetheme(apply);
}

/** Couleur de matériau `hex` (couleur d'origine) retraduite dans le thème, maintenant et à chaque changement. */
export function themedColor(material, hex) {
  themed(() => material.color.setHex(tone(hex)));
  return material;
}

/** Oublie les inscriptions (la scène va être reconstruite). */
export function clearRetheme() {
  hooks.length = 0;
}

/** Passe au thème `name` et recolore tout ce qui s'est inscrit. Rend le thème choisi. */
export function retheme(name) {
  setTheme(name);
  for (const apply of hooks) apply();
  return active;
}

/** Couleur (entier 0xRRGGBB) retraduite dans le thème actif ; les autres valeurs passent telles quelles. */
export function tone(color) {
  return typeof color === 'number' ? (active.recolor[color] ?? color) : color;
}

/** Teinte propre de la texture de bois (voir woodTexture dans materials.js), multipliée à la couleur. */
const WOOD_GRAIN = [1, 0.8, 0.64];

/**
 * Bois dans le thème actif : couleur retraduite (table `recolor`), puis rapprochée de la
 * teinte du bois du thème (`wood.color`, dans la proportion `wood.mix`). Le mélange se fait
 * sur la couleur vue (texture comprise), puis la teinte brune de la texture est compensée :
 * un bois cérusé paraît vraiment gris, pas beige. Le veinage reste ; seule l'essence change.
 */
export function woodTone(color) {
  const c = tone(color);
  const w = active.wood;
  if (!w || typeof c !== 'number') return c;
  const seen = [16, 8, 0].map((sh, i) => (((c >> sh) & 255) * WOOD_GRAIN[i]) * (1 - w.mix) + ((w.color >> sh) & 255) * w.mix);
  const raw = seen.map((v, i) => v / WOOD_GRAIN[i]);
  const k = Math.min(1, 255 / Math.max(...raw));
  const [r, g, b] = raw.map((v) => Math.round(v * k));
  return (r << 16) | (g << 8) | b;
}

/** Teinte d'un métal dans le thème actif (sinon celle d'origine). */
export function metal(name, color) {
  return active.metals[name] ?? color;
}
