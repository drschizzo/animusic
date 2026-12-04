// Tremplins (voir planPasses, mécanisme « ramp ») : géométrie pure, sans Three.js.
//
// Un ascenseur de verre monte les billes en haut d'un rail de distribution qui longe la
// rangée, derrière elle. Sous chaque cible, un aiguillage lâche la bille dans sa piste : un
// virage à plat, un palier, une bosse, une descente, puis une remontée en tremplin qui la
// lance vers sa cible ; une molette pinceuse, sur la lèvre, lui donne sa vitesse de tir.
// Les pistes sont de deux fils, sous la bille de part et d'autre ; aux aiguillages et là où une
// piste en croise une autre, les fils s'interrompent (l'aiguille mobile y guide la bille).
//
// Coordonnées : x et z dans le repère de l'instrument visé (z vers l'arrière, à l'opposé de la
// cible), y en hauteur absolue.

/**
 * hauteurs essayées du rail de distribution ; hauteurs des lèvres (bas, haut de la vague) ;
 * vitesse de la bille dans l'ascenseur et sur le rail ; pente de la descente (rad) ; rayons du
 * tremplin, de la bosse, du coude en haut de l'ascenseur ; lèvre (de la rotule à la bouche) ;
 * fil des pistes (rayon) et jeu entre bille et fil ; molette pinceuse (rayon) ; part des notes
 * qu'il peut sacrifier (billes trop serrées sur le rail commun).
 */
export const RAMP = {
  heights: [3.6, 4.0, 4.4, 4.8],
  // Écarts permis d'une lèvre à la ligne des lèvres (m, vers l'arrière > 0).
  stagger: [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8, 1.1],
  lip: [1.25, 2.3],
  vTop: 2.4,
  alpha: 1.05,
  R: 0.7,
  rhoV: 0.7,
  rhoLift: 0.3,
  barrel: 0.3,
  wire: 0.008,
  play: 0.003,
  wheel: 0.07,
  loss: 0.03,
  // Virage à plat sous l'aiguillage : au plus ce rayon, et moins que l'écart à la cible voisine.
  turn: 0.26,
};

const lerp = (a, b, f) => a + (b - a) * f;

/**
 * Piste d'une cible, de l'aiguillage à la rotule (repère local, y absolu). `x` abscisse de la
 * cible, `s` sens de marche sur le rail (±1), `rho` rayon du virage à plat, `zTop` ligne du rail,
 * `H` hauteur du rail, `pivot` [y, z] de la rotule, `theta` site de tir (rad, au-dessus de
 * l'horizontale, vers la cible). Sans `zTop`, renvoie seulement `zNeed` : la ligne du rail la
 * plus proche possible. Null si la lèvre est trop haute pour la descente.
 */
export function rampBranch({ x, s, rho, zTop = null, H, pivot, theta }) {
  const { R, alpha, rhoV } = RAMP;
  const [py, pz] = pivot;
  const pu = -pz; // u : vers la cible
  const C = [pu - R * Math.sin(theta), py + R * Math.cos(theta)];
  const S = [C[0] - R * Math.sin(alpha), C[1] - R * Math.cos(alpha)];
  const yE = H - rhoV * (1 - Math.cos(alpha));
  if (yE - S[1] < 0.25) return null;
  const uE = S[0] - (yE - S[1]) / Math.tan(alpha);
  const uF = uE - rhoV * Math.sin(alpha); // fin du palier
  const zNeed = -uF + rho;
  if (zTop === null) return { zNeed };
  const xsw = x - s * rho;
  const pts = [];
  const nPlan = 10;
  for (let k = 0; k <= nPlan; k++) {
    const phi = ((Math.PI / 2) * k) / nPlan;
    pts.push([xsw + s * rho * Math.sin(phi), H, zTop - rho + rho * Math.cos(phi)]);
  }
  if (zTop - rho - -uF > 0.02) pts.push([x, H, -uF]);
  const nV = 8;
  for (let k = 1; k <= nV; k++) {
    const psi = (alpha * k) / nV;
    pts.push([x, H - rhoV + rhoV * Math.cos(psi), -(uF + rhoV * Math.sin(psi))]);
  }
  const nUp = Math.max(6, Math.ceil((theta + alpha) / 0.07));
  for (let k = 0; k <= nUp; k++) {
    const b = lerp(-alpha, theta, k / nUp);
    pts.push([x, C[1] - R * Math.cos(b), -(C[0] + R * Math.sin(b))]);
  }
  // Point bas du tremplin (où s'appuie la jambe de force).
  const bottom = theta > 0 ? [x, C[1] - R, -C[0]] : [x, py, pz];
  return { pts, xsw, bottom, zNeed };
}

/** Ascenseur : du pied (x0, z) au rail, montée droite puis coude vers le sens de marche `s`. */
export function rampLift(x0, z, H, s) {
  const r = RAMP.rhoLift;
  const pts = [[x0, 0.05, z], [x0, H - r, z]];
  for (let k = 1; k <= 8; k++) {
    const g = ((Math.PI / 2) * k) / 8;
    pts.push([x0 + s * r * (1 - Math.cos(g)), H - r + r * Math.sin(g), z]);
  }
  return pts;
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Re-échantillonne une polyligne au pas `step` (m). */
export function resample(pts, step) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (L < 1e-6) continue;
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = 1; k <= n; k++) out.push([lerp(a[0], b[0], k / n), lerp(a[1], b[1], k / n), lerp(a[2], b[2], k / n)]);
  }
  return out;
}

/**
 * Fils d'une piste (scène) : de part et d'autre du chemin de la bille `pts`, à 45° sous elle
 * (côté extérieur du tremplin), à `ballRadius + wire + play` de son centre. Renvoie [gauche, droite].
 */
export function rampRails(pts, ballRadius) {
  const off = ballRadius + RAMP.wire + RAMP.play;
  const c = Math.SQRT1_2;
  const L = [];
  const Rr = [];
  let lat = [0, 0, 1];
  for (let i = 0; i < pts.length; i++) {
    const t = unit(sub(pts[Math.min(pts.length - 1, i + 1)], pts[Math.max(0, i - 1)]));
    const l = cross(t, [0, 1, 0]);
    if (Math.hypot(...l) > 1e-3) lat = unit(l);
    const up = unit(cross(lat, t));
    const p = pts[i];
    L.push([0, 1, 2].map((m) => p[m] + off * (lat[m] * c - up[m] * c)));
    Rr.push([0, 1, 2].map((m) => p[m] + off * (-lat[m] * c - up[m] * c)));
  }
  return [L, Rr];
}

/** Distance du point p au segment [a, b]. */
function segDist(p, a, b) {
  const ab = sub(b, a);
  const ap = sub(p, a);
  const L2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
  const f = L2 > 0 ? Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / L2)) : 0;
  return Math.hypot(ap[0] - ab[0] * f, ap[1] - ab[1] * f, ap[2] - ab[2] * f);
}

/**
 * Index des chemins de billes (polylignes, scène), par cases de `cell` m : `near(p, d)` vrai si
 * un chemin passe à moins de d de p.
 */
export function pathIndex(paths, cell = 0.2) {
  const grid = new Map();
  const key = (x, y, z) => (Math.floor(x / cell) + 512) * 1048576 + (Math.floor(y / cell) + 512) * 1024 + (Math.floor(z / cell) + 512);
  for (const pts of paths)
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const k = key((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
      (grid.get(k) ?? grid.set(k, []).get(k)).push([a, b]);
    }
  return {
    near(p, d) {
      const [ci, cj, ck] = [Math.floor(p[0] / cell), Math.floor(p[1] / cell), Math.floor(p[2] / cell)];
      for (let i = ci - 1; i <= ci + 1; i++)
        for (let j = cj - 1; j <= cj + 1; j++)
          for (let k = ck - 1; k <= ck + 1; k++)
            for (const [a, b] of grid.get((i + 512) * 1048576 + (j + 512) * 1024 + (k + 512)) ?? []) if (segDist(p, a, b) < d) return true;
      return false;
    },
  };
}

/**
 * Fils de toutes les pistes : chaque fil coupé là où il passerait à moins d'un rayon de fil
 * (et du jeu) du chemin d'une bille, quelle qu'elle soit. Renvoie des polylignes d'au moins 4 cm.
 */
export function cutRails(rails, index, ballRadius) {
  const keep = ballRadius + RAMP.wire + RAMP.play * 0.5;
  const out = [];
  for (const wire of rails) {
    let run = [];
    const flush = () => {
      let L = 0;
      for (let i = 1; i < run.length; i++) L += Math.hypot(...sub(run[i], run[i - 1]));
      if (run.length >= 2 && L >= 0.04) out.push(run);
      run = [];
    };
    for (const p of wire) {
      if (index.near(p, keep)) flush();
      else run.push(p);
    }
    flush();
  }
  return out;
}
