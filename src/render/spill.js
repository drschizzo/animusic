// Lumière des petites sources du néon : une bille pleine de gaz, le bord d'un pavillon qui s'allume éclairent ce qui les
// entoure. Des dizaines de lampes de three coûteraient trop ; ici, à chaque image, les sources les plus visibles sont
// rangées dans un tableau, et les matières du néon (skins.js) en calculent la lumière dans leur propre graphe. Sans
// ombre portée : leur portée est courte. (Le tableau est commun à la passe, `renderGroup` : sinon three le renvoie pour chaque objet dessiné.)

import { Vector3, Vector4 } from 'three';
import { Fn, If, cameraPosition, dot, float, min, normalize, positionWorld, normalWorld, reflect, renderGroup, uniformArray, vec3 } from 'three/tsl';
import { theme } from '../core/theme.js';

const COUNT = 8;
const REACH = 1.1; // (m)
const places = Array.from({ length: COUNT }, () => new Vector4()); // position, 1 si allumée
const hues = Array.from({ length: COUNT }, () => new Vector3());
const [at, hue] = [uniformArray(places).setGroup(renderGroup), uniformArray(hues).setGroup(renderGroup)];

const eye = new Vector3();
const ahead = new Vector3();
const p = new Vector3();
const pool = []; // sources proposées, réemployées d'une image à l'autre
let used = 0;
let on = false;

export const spill = {
  /** Début d'image. */
  begin(camera) {
    on = theme().world === 'neon';
    used = 0;
    if (!on) return;
    eye.copy(camera.position);
    camera.getWorldDirection(ahead);
  },

  /** Propose une source : position dans le repère de `object`, couleur, puissance. */
  add(object, x, y, z, color, power) {
    if (!on || power < 0.01) return;
    p.set(x, y, z).applyMatrix4(object.matrixWorld);
    const [dx, dy, dz] = [p.x - eye.x, p.y - eye.y, p.z - eye.z];
    const depth = dx * ahead.x + dy * ahead.y + dz * ahead.z;
    if (depth < -REACH) return;
    const d2 = dx * dx + dy * dy + dz * dz;
    // Loin de l'axe du regard, elle éclaire moins de ce qu'on voit.
    const aim = Math.max(0.02, depth / Math.sqrt(d2 + 1e-6)) ** 6;
    const s = (pool[used] ??= { x: 0, y: 0, z: 0, r: 0, g: 0, b: 0, score: 0 });
    used++;
    const top = Math.max(color.r, color.g, color.b, 1e-4);
    const k = power / top;
    Object.assign(s, { x: p.x, y: p.y, z: p.z, r: color.r * k, g: color.g * k, b: color.b * k, score: (power * aim) / (d2 + 1) });
  },

  /** Fin d'image : les plus visibles. La dernière retenue s'éteint doucement avant de céder sa place. */
  end() {
    if (!on) return;
    const list = pool.slice(0, used).sort((a, b) => b.score - a.score);
    const cut = list[COUNT]?.score ?? 0;
    for (let i = 0; i < COUNT; i++) {
      const s = list[i];
      if (!s) {
        hues[i].set(0, 0, 0);
        continue;
      }
      const k = Math.min(1, (2 * (s.score - cut)) / s.score);
      places[i].set(s.x, s.y, s.z, 1);
      hues[i].set(s.r * k, s.g * k, s.b * k);
    }
  },
};

/**
 * Lumière reçue de ces sources au point dessiné. `body` : ce que la matière en diffuse ; `glossy` : ce qu'elle en reflète.
 * (Une source ne porte qu'à un mètre : presque tous les pixels n'en voient aucune, et passent leur chemin.)
 */
export const spillLight = (body, glossy) =>
  Fn(() => {
    const out = reflect(normalize(positionWorld.sub(cameraPosition)), normalWorld).toVar();
    const soft = vec3(0).toVar();
    const gloss = vec3(0).toVar();
    for (let i = 0; i < COUNT; i++) {
      const to = at.element(i).xyz.sub(positionWorld).toVar();
      const d2 = dot(to, to).add(0.0012).toVar();
      If(d2.lessThan(REACH * REACH), () => {
        const dir = to.div(d2.sqrt()).toVar();
        const near = float(1).sub(d2.div(REACH * REACH)).pow(2);
        // (Plafonnée : au ras de la source, elle ne brûle pas l'image.)
        const c = hue.element(i).mul(min(float(0.02).div(d2), 1)).mul(near).toVar();
        soft.addAssign(c.mul(dot(normalWorld, dir).mul(0.85).add(0.15).max(0)));
        gloss.addAssign(c.mul(dot(out, dir).max(0).pow(28)));
      });
    }
    return soft.mul(body).add(gloss.mul(glossy));
  })();
