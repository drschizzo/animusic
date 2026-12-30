// Cadence d'un calcul de fond : il partage la mémoire et le processeur avec l'image, qui y perdait 8 images par seconde.

/** Part du délai qu'il s'accorde : le reste est sa marge. */
const SAFE = 0.4;
/** Repos le plus long, rapporté au travail qui le précède. */
const LAZIEST = 6;

/**
 * Repos (ms) à prendre après `burst` ms de travail, pour finir dans les délais sans se presser.
 * @param done part faite (0..1) ; worked : ms de travail jusqu'ici ; left : ms avant qu'on en ait besoin
 */
export function restAfter(burst, done, worked, left) {
  if (!(left > 0) || !(done > 0)) return 0;
  const ahead = (worked * (1 - done)) / done;
  return burst * Math.min(LAZIEST, Math.max(0, (left * SAFE) / Math.max(1, ahead) - 1));
}
