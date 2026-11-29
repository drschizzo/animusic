// Coulisses sur le plateau : encombrement de chaque ensemble d'objets (module pur, sans
// Three.js), pour l'arrangeur, le réseau et la caméra. Leur construction est dans backstage.js.
//   halfW, halfD : demi-largeur et demi-profondeur (face avant vers +z) ; top : hauteur

export const PROP_SIZES = {
  rack: { halfW: 1.0, halfD: 0.35, top: 2.1 }, // étagère de pièces détachées
  cases: { halfW: 1.25, halfD: 0.5, top: 1.6 }, // flight cases
  bench: { halfW: 1.1, halfD: 0.45, top: 1.6 }, // établi et tabouret
  desk: { halfW: 1.2, halfD: 0.72, top: 1.25 }, // régie : console, rack, tabouret
  // Petits ensembles et objets isolés, posés sur les estrades devant et derrière l'instrument.
  chest: { halfW: 0.49, halfD: 0.32, top: 1.1 }, // servante d'atelier à tiroirs, sur roulettes
  stack: { halfW: 0.75, halfD: 0.3, top: 1.0 }, // pile de caisses de billes
  drum: { halfW: 0.3, halfD: 0.3, top: 0.9 }, // un fût seul
  crate: { halfW: 0.31, halfD: 0.24, top: 0.32 }, // une caisse de billes
  case: { halfW: 0.47, halfD: 0.33, top: 0.55 }, // un petit flight case
  coil: { halfW: 0.24, halfD: 0.24, top: 0.15 }, // une bobine de câble
  // Sonorisation ; `aim` : l'objet se tourne vers l'instrument (sa face +z vers lui).
  mic: { halfW: 0.29, halfD: 0.34, top: 1.35, aim: true }, // pied de micro à perche
  wedge: { halfW: 0.5, halfD: 0.34, top: 0.41, aim: true }, // retour de scène
  amp: { halfW: 0.39, halfD: 0.3, top: 0.86 }, // ampli de guitare, tête et baffle
  stagebox: { halfW: 0.47, halfD: 0.34, top: 0.45 }, // boîtier de scène et touret de multipaire
};

/** Ensembles des bouts de rangée, et objets des estrades (les plus fréquents répétés). */
export const BIG_PROPS = ['rack', 'cases', 'desk', 'bench'];
// Fûts, caisses isolées et bobines de câble ne sont plus tirés : du décor sans fonction, qui brouillait la lecture.
export const DECK_PROPS = ['chest', 'mic', 'stack', 'wedge', 'amp', 'mic', 'case', 'stagebox'];
