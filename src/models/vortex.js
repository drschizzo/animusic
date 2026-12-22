// Vasque à vortex : la bille y entre par le bord, tourne en spirale sur la paroi et tombe
// dans le goulot, au centre. Module pur, sans Three.js ; sert au marimba (coaster.js) et aux
// machines des rangées (circuits.js).
//
// La courbe méridienne (hauteur du centre de la bille selon sa distance à l'axe) est une
// hyperbole : presque plate au bord, à pic au goulot. La paroi est cette courbe décalée d'un
// rayon de bille : la bille la touche partout, sans jamais y entrer.

const TAU = 2 * Math.PI;

/** Longueur du couloir d'entrée (m) et hauteur dont il domine le bord : la bille passe au-dessus de la lèvre. */
export const vortexLead = (b, rho0) => ({ length: Math.sqrt((rho0 + 0.75 * b + 0.02) ** 2 - rho0 ** 2) + 0.02, rise: 0.2 * b + 0.016 });

/**
 * @param b rayon de la bille ; rho0 rayon de sa première orbite ; rho1 celui de la dernière
 *   (dans le goulot) ; depth descente ; turns nombre de tours ; c adoucit le goulot
 * @returns `at(f)` → { a, rho, y } : angle parcouru, distance à l'axe, hauteur (0 au bord) ;
 *   `profile` : paroi [rayon, hauteur] du goulot au bord ; `lip` : [rayon, hauteur] du bord
 */
export function vortex({ b, rho0, rho1, depth, turns, c = rho0 / 4.2, play = 0.004 }) {
  const inv = (rho) => 1 / (rho + c);
  const K = depth / (inv(rho1) - inv(rho0));
  const y = (rho) => -K * (inv(rho) - inv(rho0));
  const wall = (rho) => {
    const m = K * inv(rho) ** 2;
    const l = Math.hypot(1, m);
    return [rho + ((b + play) * m) / l, y(rho) - (b + play) / l];
  };
  const N = 22;
  const end = rho0 + 0.35 * b;
  const profile = Array.from({ length: N + 1 }, (_, i) => wall(rho1 + (end - rho1) * (i / N) ** 1.6));
  return {
    profile,
    lip: profile[N],
    at(f) {
      const rho = rho0 + (rho1 - rho0) * f;
      return { a: TAU * turns * f, rho, y: y(rho) };
    },
  };
}
