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
  { a: 0x641e18, b: 0x46162a, key: 0xffe8d2, accent: 0xff7058, grade: { shadow: [0.014, 0.003, 0.004], high: [1.05, 1, 0.93], sat: 1.14 } },
];

// Champs d'un thème : notes (couleurs des pistes), script (ambiance de chaque rôle du scénario de
// couleurs, voir colorScript.js : souffle ; trois couleurs de corps ; sommet), moods (ambiances : horizon a/b,
// blanc des poursuites `key`, `accent`, étalonnage `grade`), haze, accents (lentilles des têtes),
// rimCool/rimWarm (contre-jours), sky/fill, keyLight/wash (lumière principale et rampe de face, facultatifs), studio (boîtes à lumière vues dans les reflets),
// shell (essence des lattes de la conque), floor (plancher, facultatif), deck (clarté du parquet des estrades, facultatif), recolor, wood, metals, et `light` : multiplicateurs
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
    script: [0, 1, 2, 3, 4], // nuit bleue ; ambre, sarcelle, violet ; rouge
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
   * Laiton et ambre : un salon de musique Art déco. Or clair et jaune miel, jamais d'orange
   * ni de rouge (c'est le domaine de Fonte et braise) : le laiton poli brille sur des
   * structures de bronze sombre, les laques deviennent ivoire, la conque est en bois de miel,
   * plus claire. Le contrepoint est le vert bouteille des émaux, le compagnon classique du
   * laiton. Les ambiances restent dorées et douces ; les notes vont du blanc crème au vieil
   * or, avec deux verts (sauge, vert d'eau) pour garder les huit pistes lisibles.
   */
  laiton: {
    name: 'Laiton et ambre',
    script: [2, 0, 1, 3, 4], // vert bouteille ; miel, champagne, vieil or ; or plein
    notes: ['#ffd25a', '#fff4d6', '#e8a830', '#8fd0b4', '#ffe9a0', '#c8962e', '#b8e0a0', '#f5c878'],
    moods: [
      // Miel : doré, poursuites crème.
      { a: 0x3a2a0e, b: 0x221a10, key: 0xfff6e4, accent: 0xffd27a, grade: { shadow: [-0.012, 0.007, 0.012], high: [1.03, 1.02, 0.95], sat: 1.16 } },
      // Champagne : le plus clair, nacré.
      { a: 0x40341a, b: 0x262018, key: 0xfffaf0, accent: 0xfff0c8, grade: { shadow: [-0.01, 0.006, 0.01], high: [1.02, 1.02, 0.97], sat: 1.08 } },
      // Vert bouteille : la respiration, les émaux dans l'ombre, laiton en contre-jour.
      { a: 0x0e2620, b: 0x1a1a10, key: 0xfff4e0, accent: 0x8fd0b4, grade: { shadow: [-0.012, 0.008, 0.008], high: [1.02, 1.01, 0.96], sat: 1.12 } },
      // Vieil or : plus sombre, plus dense.
      { a: 0x2c200a, b: 0x16120c, key: 0xfff0d8, accent: 0xe8a830, grade: { shadow: [-0.012, 0.007, 0.012], high: [1.03, 1.01, 0.94], sat: 1.2 } },
      // Or plein : le plus éclatant, pour les sections intenses.
      { a: 0x4a3410, b: 0x2a2010, key: 0xfff8e8, accent: 0xffd25a, grade: { shadow: [-0.01, 0.006, 0.01], high: [1.04, 1.02, 0.93], sat: 1.24 } },
    ],
    shell: [0.22, 0.15, 0.07], // lattes de bois de miel, plus claires que le noyer
    light: { env: 1.05, studio: 1.35, rim: 1.15 },
    haze: 0x0c0a06,
    accents: [0xffd27a, 0xfff0c8, 0xe8b850, 0x8fd0b4],
    // Contre-jour et liseré bleu pâle : le froid que le laiton n'a pas. Les silhouettes dorées se
    // détachent d'un filet bleuté, comme dans un film d'animation (crème, tout restait ambre).
    rimCool: 0xd4e6ff,
    rimWarm: 0xffd27a,
    // Contrepoint froid : ombres et remplissage vert-de-gris, comme la patine du laiton. Sans lui,
    // l'image n'était qu'ambre (aucun pixel froid mesuré) : les volumes ne se séparaient plus.
    sky: [0xe8d4a0, 0x0e1a16],
    fill: 0x8cc4b4,
    floor: 0x4c3a24, // chêne miel fumé
    keyLight: 0xfff0d4,
    wash: 0xfff0d0,
    studio: { top: 0xfff6e4, sides: 0xffe4b0, back: 0xffd27a },
    // Néons et LED de l'ancien thème → ampoules dorées et crème.
    recolor: {
      0x49d8ff: 0xfff0c8, // cyan
      0x3dc6ff: 0xffd890,
      0xff4fa3: 0xffd27a, // magenta
      0x8f7bff: 0xe8b850, // violet
      0x5cff8f: 0x8fd0b4, // vert → vert d'eau
      0x3dff72: 0x8fd0b4, // LED verte
      0xff8a3d: 0xffc860,
      0xffbf3a: 0xffd27a,
      0x58d0a8: 0x8fd0b4,
      // Bois orangés → noyer et acajou sombres, qui font briller les laitons.
      0xb5562a: 0x6a3a18,
      0x9a5a28: 0x704020,
      0x7a3012: 0x5a2e12,
      0x7a4524: 0x5c3820,
      // Laques et plastiques vifs → ivoire, vert bouteille, vieil or.
      0x8a1d16: 0x1e3c30, // émail rouge → vert bouteille
      0xb5332b: 0xd8c8a0, // boutons rouges → ivoire
      0x2c5aa0: 0x2a4a3e, // bleu → vert bouteille
      0x3a8448: 0x3a6a50,
      0xd7a326: 0xe8b850,
      0x0a0a0d: 0xe8dcc0, // laque noire des claviers → ivoire
      0x1a0d10: 0x1e2a22, // laque bordeaux des cadres de cordes → vert très sombre
      0x6b1420: 0x1e4a38, // feutre rouge des claviers → vert billard
      // Émaux verts (salle des machines, cartes, bâtis) : vert bouteille, plus profond.
      0x24453a: 0x163a2e,
      0x1f3a32: 0x16342a,
      // Bain de décapage et ses bulles → vert d'eau.
      0x3fae7c: 0x4a9a7a,
      0x9fffd0: 0xd8fff0,
      // Rubans de repérage au sol : vert et rose fluo → or et crème.
      0x8be05e: 0xe8c050,
      0xff5c9e: 0xfff0c8,
    },
    metals: {
      chrome: 0x7a6650, // bronze sombre poli : structures, cadres, rails
      steel: 0x5a5650, // acier bruni
      machined: 0xc8b890, // maillechort doré : petites pièces tournées
      brass: 0xf0c060, // laiton poli, plus jaune
      gold: 0xffe08a,
      copper: 0xe0b070, // pas de cuivre rouge : du laiton rose
      glass: 0xfff0c8, // verre doré
    },
  },

  /**
   * Verre et cristal : un écrin froid et clair, avec un contrepoint chaud franc (comme une
   * lampe dans une nuit d'hiver de film d'animation) : poursuites d'un blanc chaud sur le sujet,
   * lueurs ambrées de la machine en champagne, une lentille champagne. Tout bleu, l'image
   * semblait privée de rouge. Tous les métaux deviennent argentés (le laiton
   * passe au nickel, l'or au platine), le bois est un frêne blond presque blanc, les émaux
   * des gris ardoise. Les néons sont des blancs de glace et des bleus pâles ; les notes, des
   * bleus et des lilas de clartés très différentes, et trois notes chaudes (abricot, corail, champagne).
   * Les ambiances restent dans la nuit bleue, de la plus profonde à l'aube pâle.
   */
  verre: {
    name: 'Verre et cristal',
    script: [2, 0, 3, 1, 4], // abysse ; glacier, améthyste, givre ; champagne, la seule chaude
    // Trois notes chaudes sur huit (abricot, corail, champagne), réparties un rang sur trois :
    // quel que soit le morceau, des instruments chauds jouent parmi les froids.
    notes: ['#ffffff', '#ffb27a', '#2fc8ff', '#a77dff', '#ff8a80', '#2f6dff', '#3dffd8', '#ffc070'],
    moods: [
      // Glacier : bleu profond et franc.
      { a: 0x0a2a58, b: 0x0e1c48, key: 0xfff0dc, accent: 0x3dc6ff, grade: { shadow: [-0.006, 0, 0.014], high: [1, 1.01, 1.03], sat: 1.22 } },
      // Givre : le plus clair, turquoise.
      { a: 0x0c3448, b: 0x14204a, key: 0xfff4e6, accent: 0x7ff4ff, grade: { shadow: [-0.006, 0.003, 0.01], high: [1, 1.01, 1.02], sat: 1.16 } },
      // Abysse : le plus sombre, bleu électrique.
      { a: 0x06184a, b: 0x0c0a3a, key: 0xffecd6, accent: 0x2f6dff, grade: { shadow: [-0.007, -0.001, 0.016], high: [0.99, 1, 1.04], sat: 1.26 } },
      // Améthyste : la nuance violette.
      { a: 0x1a144e, b: 0x200e40, key: 0xfff0e4, accent: 0xa77dff, grade: { shadow: [0, -0.003, 0.014], high: [1.01, 0.99, 1.03], sat: 1.22 } },
      // Champagne : la chaleur, gardée pour le sommet du morceau.
      { a: 0x142446, b: 0x2a1c22, key: 0xfff4e4, accent: 0xffc070, grade: { shadow: [0.002, 0, 0.006], high: [1.04, 1.01, 0.98], sat: 1.14 } },
    ],
    shell: [0.035, 0.05, 0.1], // lattes laquées bleu nuit
    // Ambiance retenue (1,1 auparavant) : l'environnement neutre blanchissait l'argent et le
    // cristal, l'image paraissait laiteuse. Les reflets nets (studio) restent.
    light: { env: 0.9, studio: 1.6, rim: 1.35 },
    // Le verre se voit : plus opaque et plus réfléchissant (tuyaux d'orgue, tubes du réseau…),
    // et les lames de l'arche et les cloches tubulaires deviennent du cristal.
    glass: { opacity: 0.3, env: 2.7 },
    // Peu opaque de face : une matière claire (bois cérusé) diffuse la lumière, plus opaque elle
    // paraît laiteuse au lieu de transparente.
    // Cristal teinté (bleu glacier, bleu pâle pour les cloches) : incolore, il prenait le blanc
    // cérusé du bois et se lisait en gris laiteux.
    crystal: { bars: { opacity: 0.16, env: 3, tint: 0x8ccaff }, bells: { opacity: 0.16, env: 3, tint: 0xb8e0ff } },
    haze: 0x050a18,
    // Lumière principale chaude mais moins orangée que celle par défaut, rampe presque blanche,
    // plancher ardoise : le froid vient des ambiances et du cristal, pas de tout l'image.
    keyLight: 0xfff0e0,
    wash: 0xf2f2f6,
    floor: 0x3a424f,
    deck: 0.16, // estrades : frêne teinté ardoise (blanc cérusé, il éblouissait et les instruments s'y perdaient)
    accents: [0x3dc6ff, 0xffc888, 0x2f6dff, 0xa77dff], // une lentille champagne parmi les bleus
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
      0xffc46b: 0xffcf8a, // lueurs ambrées → champagne : les seules notes chaudes de la machine
      0xff8a3d: 0x5ab8ff,
      0x3dff72: 0x3dffd8,
      0xffbf3a: 0xffd8a0,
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
      chrome: 0xe4ecf8, // chrome à peine bleuté
      steel: 0xa6b0c0, // aluminium
      machined: 0xd0d8e4,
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
    script: [3, 1, 2, 0, 4], // noir chrome ; cyan, violet, magenta ; rose électrique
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
    floor: 0x2a2433, // plancher laqué prune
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
   * Fonte et braise : la forge. Fonte noire et acier noirci portent la machine, le cuivre
   * remplace le laiton, le bois est brûlé, les émaux sont gris fonte. Tout ce qui brille est
   * braise, du blanc de coulée au rouge sombre ; en face, une lumière d'acier froide
   * (contre-jours, verrière, fumée bleutée) : c'est ce contraste chaud/froid qui le distingue
   * de Laiton et ambre, doré et doux. Les notes vont du blanc chauffé au rouge, avec un
   * contrepoint acier.
   */
  fonte: {
    name: 'Fonte et braise',
    script: [1, 0, 4, 2, 3], // fumée ; forge, trempe, braise ; coulée
    notes: ['#fff1c8', '#ffb03a', '#ff5a1f', '#9fbcd8', '#e02c14', '#ff8a50', '#d8e4f0', '#b83a1c'],
    moods: [
      // Forge : rouge orangé sur noir, verrière froide.
      { a: 0x141c28, b: 0x2c0c06, key: 0xf0f4ff, accent: 0xff5a1f, grade: { shadow: [-0.002, 0, 0.008], high: [1.08, 0.98, 0.9], sat: 1.3 } },
      // Fumée : la respiration, gris acier bleuté.
      { a: 0x161c26, b: 0x0e1016, key: 0xe8eeff, accent: 0x9fbcd8, grade: { shadow: [-0.004, 0, 0.01], high: [1.01, 1, 1.02], sat: 1.06 } },
      // Braise sombre : le plus noir, rouge sourd.
      { a: 0x10141c, b: 0x280806, key: 0xffe8d8, accent: 0xe02c14, grade: { shadow: [0.006, -0.002, 0.004], high: [1.08, 0.96, 0.9], sat: 1.26 } },
      // Coulée : métal en fusion, le plus clair.
      { a: 0x1a2230, b: 0x3a1806, key: 0xfff4e4, accent: 0xffb03a, grade: { shadow: [0.006, 0.002, 0.002], high: [1.09, 1.01, 0.86], sat: 1.32 } },
      // Trempe : acier froid et étincelles.
      { a: 0x1a2230, b: 0x200c08, key: 0xeef4ff, accent: 0xff8a50, grade: { shadow: [-0.005, 0, 0.012], high: [1.04, 1, 0.98], sat: 1.18 } },
    ],
    shell: [0.05, 0.04, 0.038], // lattes brûlées, presque noires
    // Ambiance un peu relevée, émaux et fonte polie bleutés, plancher charbon chaud : le thème le
    // plus sombre sortait gris neutre (mi-tons sans couleur), sans le contraste acier/braise annoncé.
    light: { env: 1.1, studio: 1.3, rim: 1.35 },
    haze: 0x08080a,
    floor: 0x3c2a20,
    accents: [0xff5a1f, 0x9fbcd8, 0xffb03a, 0xe02c14],
    rimCool: 0x8fb0d8, // contre-jour d'acier : le froid qui fait ressortir les braises
    rimWarm: 0xff5a1f,
    sky: [0x8a9cb8, 0x140806],
    fill: 0x9aaac4,
    keyLight: 0xdce6ff, // jour de verrière, froid
    wash: 0xc8d6f0,
    studio: { top: 0xdce6f4, sides: 0x9fbcd8, back: 0xff4a1a },
    recolor: {
      // Néons et LED → braises (et quelques voyants d'acier).
      0x49d8ff: 0xff8a3a,
      0x3dc6ff: 0xff6a2a,
      0xff4fa3: 0xff3a1a,
      0x8f7bff: 0x9fbcd8,
      0x5cff8f: 0xffb03a,
      0x3dff72: 0xff8a3a,
      0xffc46b: 0xff7a30,
      0xffbf3a: 0xffb03a,
      0x58d0a8: 0x9fbcd8,
      // Émaux verts → gris fonte.
      0x24453a: 0x2a3038,
      0x1f3a32: 0x2c323a,
      // Laques et plastiques vifs → tons de forge.
      0x2c5aa0: 0x3a4658,
      0x3a8448: 0x4a4e54,
      0xd7a326: 0xc8601e,
      0xd9d0bf: 0x2a2624, // laque crème des claviers → fonte
      // Bain et bulles, rubans au sol.
      0x3fae7c: 0x6a7a8a, // bain de trempe, gris acier
      0x9fffd0: 0xd8e4f0,
      0x8be05e: 0xff8a3a,
      0xff5c9e: 0xe02c14,
    },
    wood: { color: 0x241a16, mix: 0.7 }, // bois brûlé
    metals: {
      chrome: 0x4a505a, // fonte polie, gris d'acier froid
      steel: 0x34363a, // acier noirci
      machined: 0x8a8e94,
      brass: 0xc9704a, // le cuivre remplace le laiton
      gold: 0xd88a5a,
      glass: 0xc8d4e0, // verre de verrière, froid
    },
  },
};

let active = THEMES.kaleidoscope;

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
