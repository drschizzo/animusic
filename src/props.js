// Coulisses sur le plateau : encombrement de chaque ensemble d'objets (module pur, sans
// Three.js), pour l'arrangeur, le réseau et la caméra. Leur construction est dans backstage.js.
//   halfW, halfD : demi-largeur et demi-profondeur (face avant vers +z) ; top : hauteur

export const PROP_SIZES = {
  rack: { halfW: 1.0, halfD: 0.35, top: 2.1 }, // étagère de pièces détachées
  cases: { halfW: 1.25, halfD: 0.5, top: 1.6 }, // flight cases
  crates: { halfW: 1.0, halfD: 0.6, top: 1.0 }, // palette de caisses de billes
  bench: { halfW: 1.1, halfD: 0.45, top: 1.6 }, // établi et tabouret
  // Petits ensembles et objets isolés, posés sur les estrades devant et derrière l'instrument.
  chest: { halfW: 0.45, halfD: 0.32, top: 1.1 }, // servante d'atelier à tiroirs, sur roulettes
  barrels: { halfW: 0.75, halfD: 0.34, top: 0.95 }, // deux fûts d'acier pleins de billes
  stack: { halfW: 0.75, halfD: 0.3, top: 1.0 }, // pile de caisses de billes
  drum: { halfW: 0.3, halfD: 0.3, top: 0.9 }, // un fût seul
  crate: { halfW: 0.31, halfD: 0.24, top: 0.32 }, // une caisse de billes
  case: { halfW: 0.45, halfD: 0.31, top: 0.55 }, // un petit flight case
  coil: { halfW: 0.24, halfD: 0.24, top: 0.15 }, // une bobine de câble
};

/** Ensembles des bouts de rangée, et objets des estrades (les plus fréquents répétés). */
export const BIG_PROPS = ['rack', 'cases', 'crates', 'bench'];
export const DECK_PROPS = ['chest', 'barrels', 'stack', 'drum', 'crate', 'crate', 'case', 'coil', 'drum'];
