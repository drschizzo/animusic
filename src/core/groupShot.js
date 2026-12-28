// Plans larges de l'orchestre : module pur. Un plan large n'est pas un plan de situation : c'est le meneur et les deux à quatre
// voisins qui jouent avec lui, étagés dans la profondeur, assez grands pour qu'on y voie les frappes. Des centaines de points
// de vue sont composés puis notés ; le meilleur est celui où l'on voit ceux qu'on entend, et peu de monde autour.

import { clamp, lerp } from './util.js';

const tan = (fov) => Math.tan((fov * Math.PI) / 360);
const WIDE = 16 / 9;
const ANGLES = [0.12, 0.3, 0.48, 0.66, 0.84, 1.02].flatMap((a) => [a, -a]);
const SLOPES = [0.13, 0.2, 0.29];

/** Le volume d'un instrument, pour le cadrer : son centre, sa demi-largeur, son pied et son sommet. */
function bodies(instruments) {
  return instruments.map((ins) => {
    const { center, radius } = ins.focus;
    const base = ins.riser ?? Math.max(0, center[1] - radius);
    const top = Math.max(center[1] + radius * 0.5, Math.min(ins.footprint?.top ?? Infinity, base + radius * 2));
    return { center, radius, base, top };
  });
}

/** Repère d'une caméra : (point) → [x, y, profondeur], x et y en parts du demi-cadre. */
export function lens(position, target, fov, aspect = WIDE) {
  const f = target.map((v, k) => v - position[k]);
  const len = Math.hypot(...f) || 1;
  for (let k = 0; k < 3; k++) f[k] /= len;
  const flat = Math.hypot(f[0], f[2]) || 1;
  const r = [-f[2] / flat, 0, f[0] / flat];
  const u = [-r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1]];
  const h = tan(fov);
  return (p) => {
    const d = [p[0] - position[0], p[1] - position[1], p[2] - position[2]];
    const z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
    const s = Math.max(0.1, z) * h;
    return [(d[0] * r[0] + d[2] * r[2]) / (s * aspect), (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / s, z];
  };
}

/** Où tombe un instrument dans l'image : bords, profondeur, demi-largeur (parts du demi-cadre). */
function frameOf(see, b) {
  const [x, , z] = see(b.center);
  const [, foot] = see([b.center[0], b.base, b.center[2]]);
  const [, head] = see([b.center[0], b.top, b.center[2]]);
  // (Un cadre de face : la demi-largeur vue est le rayon à cette distance, mesuré sur la hauteur connue.)
  const w = ((head - foot) / Math.max(0.1, b.top - b.base)) * (b.radius / WIDE);
  return { x, z, w, foot, head };
}

/** Part d'un instrument qui tombe dans l'image. */
function inside({ x, z, w, foot, head }) {
  if (z < 0.5) return 0;
  const across = clamp((Math.min(1, x + w) - Math.max(-1, x - w)) / (2 * w || 1), 0, 1);
  const up = clamp((Math.min(1, head) - Math.max(-1, foot)) / (head - foot || 1), 0, 1);
  return across * up;
}

/** Les compagnies possibles : autour de l'un des plus entendus, ses voisins qui jouent. */
function companies(heard, all, most) {
  const playing = heard.map((h, k) => [h, k]).filter(([h]) => h > 0).sort((a, b) => b[0] - a[0]);
  const loudest = playing[0]?.[0] ?? 1;
  const out = new Map();
  for (const [h, lead] of playing.slice(0, 3)) {
    const near = playing
      .filter(([, k]) => k !== lead)
      .map(([q, k]) => ({ k, v: (0.35 + q / loudest) / (1 + (Math.hypot(all[k].center[0] - all[lead].center[0], all[k].center[2] - all[lead].center[2]) / 5) ** 2) }))
      .sort((a, b) => b.v - a.v);
    for (let n = 1; n < most; n++) {
      const group = [lead, ...near.slice(0, n).map((q) => q.k)];
      const key = [...group].sort((a, b) => a - b).join();
      if (!out.has(key)) out.set(key, { group, lead, worth: h / loudest });
    }
  }
  return [...out.values()];
}

/**
 * Meilleur plan de groupe.
 * @param heard ce qu'on entend de chaque instrument pendant le plan (0 : il se tait)
 * @param tension 0 à 1 (voir arc.js) : de cinq instruments à trois, et de plus en plus près
 * @param past plans larges déjà faits [{ angle, group }]
 * @param stand (position) → hauteur minimale de la caméra à cet endroit
 * @param hides (position, point, k) → l'instrument k est caché, vu de là
 * @returns { group, center, angle, dist, height, fov } ou null si personne ne joue
 */
export function groupShot({ instruments, heard, tension = 0, past = [], stand, hides, reach = Infinity, rosace = null, fov = 30 }) {
  const all = bodies(instruments);
  const most = tension < 0.2 ? 5 : tension < 0.7 ? 4 : 3;
  const fill = lerp(0.9, 1.12, tension);
  const found = [];
  for (const { group, lead, worth } of companies(heard, all, most)) {
    const members = group.map((k) => all[k]);
    if (group.length === 2 && Math.hypot(...[0, 2].map((i) => all[group[0]].center[i] - all[group[1]].center[i])) > 14) continue;
    const mid = [0, 2].map((i) => (Math.min(...members.map((b) => b.center[i])) + Math.max(...members.map((b) => b.center[i]))) / 2);
    const floor = Math.min(...members.map((b) => b.base));
    for (const angle of ANGLES)
      for (const slope of SLOPES) {
        const center = [mid[0], floor + 1.4, mid[1]];
        const [dx, dz] = [Math.sin(angle), Math.cos(angle)];
        let dist = 12;
        let eye;
        let see;
        for (let i = 0; i < 6; i++) {
          eye = [center[0] + dx * dist, floor + 1.2 + dist * slope, center[2] + dz * dist];
          eye[1] = Math.max(eye[1], stand(eye));
          see = lens(eye, center, fov);
          const seen = members.map((b) => frameOf(see, b));
          const [x0, x1] = [Math.min(...seen.map((q) => q.x - q.w)), Math.max(...seen.map((q) => q.x + q.w))];
          const [y0, y1] = [Math.min(...seen.map((q) => q.foot)), Math.max(...seen.map((q) => q.head))];
          // Le groupe au milieu, un peu bas : ce qui se passe au-dessus d'eux (billes, faisceaux) a sa place.
          const h = tan(fov) * dist;
          const shift = ((x0 + x1) / 2) * h * WIDE;
          center[0] += Math.cos(angle) * shift * 0.8;
          center[2] -= Math.sin(angle) * shift * 0.8;
          center[1] += ((y0 + y1) / 2 + 0.08) * h * 0.8;
          dist = clamp(dist * lerp(1, Math.max((x1 - x0) / 2 / fill, (y1 - y0) / 2 / (fill * 0.88)), 0.8), 5, 40);
        }
        const inFrame = all.map((b) => frameOf(see, b));
        const shown = inFrame.map(inside);
        const main = inFrame[lead];
        // Le meneur, grand ; ses compagnons, entiers ; peu de monde autour, personne en travers.
        let score = 0.5 * worth - 4.5 * Math.max(0, lerp(0.33, 0.44, tension) - main.w) - 1.5 * Math.max(0, main.w - 0.62) - 1.5 * (1 - shown[lead]);
        const nearest = Math.min(...group.map((k) => inFrame[k].z));
        all.forEach((b, k) => {
          const member = group.includes(k);
          if (member) score += (k === lead ? 0 : 0.22) * shown[k] - (k === lead ? 0 : 0.2) * (1 - shown[k]);
          else if (shown[k] > 0.15) score -= (heard[k] > 0 ? 0.06 : 0.24) * shown[k] + (inFrame[k].z < nearest * 0.75 ? 0.7 : 0);
        });
        for (let i = 0; i < group.length; i++)
          for (let j = i + 1; j < group.length; j++) {
            const [p, q] = [inFrame[group[i]], inFrame[group[j]]];
            const over = clamp(1 - Math.abs(p.x - q.x) / (0.8 * (p.w + q.w)), 0, 1) * clamp((Math.min(p.head, q.head) - Math.max(p.foot, q.foot)) / Math.min(p.head - p.foot, q.head - q.foot), 0, 1);
            score -= 0.5 * over;
          }
        // La rosace derrière eux, même coupée par le cadre, dit où l'on est ; vue seule au centre, elle prendrait la vedette.
        if (rosace) {
          const [x, y, z] = see(rosace.hub);
          if (z > 0 && Math.abs(x) < 0.95 && y > 0.2 && y < 1.5) score += 0.16;
        }
        if (Math.hypot(eye[0], eye[2]) > reach) score -= 0.6;
        for (const [n, p] of past.entries()) {
          const recent = 0.75 ** (past.length - 1 - n);
          const same = p.group.filter((k) => group.includes(k)).length / Math.max(p.group.length, group.length);
          score -= recent * (0.3 * same + 0.5 * same * clamp(1 - Math.abs(p.angle - angle) / 0.6, 0, 1) + 0.12 * clamp(1 - Math.abs(p.angle - angle) / 0.4, 0, 1));
        }
        const flat = Math.hypot(eye[0] - center[0], eye[2] - center[2]);
        found.push({ score, lead, group, eye, shot: { group, center, angle, dist: flat, height: eye[1] - center[1], fov } });
      }
  }
  found.sort((a, b) => b.score - a.score);
  let best = null;
  for (const f of found.slice(0, 60)) {
    if (best && f.score <= best.score) break;
    const veiled = f.group.reduce((s, k) => s + (hides(f.eye, all[k].center, k) ? (k === f.lead ? 0.8 : 0.3) : 0), 0);
    if (!best || f.score - veiled > best.score) best = { score: f.score - veiled, shot: f.shot };
  }
  return best?.shot ?? null;
}

/**
 * La rosace et ceux qui jouent, dans la même image : le plan du sommet et celui de la finale.
 * @param whole 0 : la visée pose les instruments au bas du cadre ; 1 : elle fait tenir la roue en haut, entière
 * @param floor importance du plancher où elle se projette (0 : on n'en tient pas compte)
 * @returns { position, target, group }
 */
export function wheelShot({ instruments, heard, rosace, rim, stand, hides, path = () => true, stageR, fov, floor = 0, whole = 0.5, most = 4 }) {
  const all = bodies(instruments);
  const groups = companies(heard, all, most);
  if (!groups.length) groups.push({ group: [], lead: -1, worth: 0 });
  const found = [];
  const [hx, hy, hz] = rosace.hub;
  for (const away of [0.45, 0.58, 0.72, 0.86, 1])
    for (const a of [0.1, 0.28, 0.46, 0.64, 0.82, 1].flatMap((q) => [q, -q]))
      for (const y of [2.6, 3.8, 5.2, 7]) {
        const eye = [Math.sin(a) * away * stageR, y, Math.cos(a) * away * stageR];
        if (stand(eye) > y + 0.05 || !path(eye)) continue;
        for (const { group, lead, worth } of groups)
          for (const turn of [0.25, 0.45, 0.65]) {
            // Visée entre le meneur et la roue ; en hauteur, le pied du plus proche affleure le bas du cadre.
            const at = lead < 0 ? [hx, 1, hz] : all[lead].center;
            const [u, v] = [[hx, hz], [at[0], at[2]]].map(([x, z]) => Math.atan2(x - eye[0], z - eye[2]));
            const yaw = lerp(v, u, turn);
            const half = Math.atan(tan(fov));
            const down = Math.min(...(group.length ? group : [0]).map((k) => Math.atan2(all[k].base - eye[1], Math.hypot(all[k].center[0] - eye[0], all[k].center[2] - eye[2]))));
            const up = Math.atan2(hy + rosace.R - eye[1], Math.hypot(hx - eye[0], hz - eye[2]));
            const pitch = lerp(down + half * 0.88, up - half * 0.96, whole);
            const target = [eye[0] + Math.sin(yaw) * 12, eye[1] + Math.tan(pitch) * 12, eye[2] + Math.cos(yaw) * 12];
            const see = lens(eye, target, fov);
            const wheel = rim.filter((p) => { const [x, q, z] = see(p); return z > 0 && Math.abs(x) < 1 && Math.abs(q) < 1; }).length / rim.length;
            const size = rosace.R / (Math.hypot(hx - eye[0], hy - eye[1], hz - eye[2]) * tan(fov));
            const inFrame = all.map((b) => frameOf(see, b));
            const shown = inFrame.map(inside);
            let score = 2.4 * whole * Math.min(1, wheel / 0.95) - 1.6 * Math.max(0, 0.36 - size) - 1.2 * Math.max(0, size - 0.62) + 0.3 * worth;
            const nearest = Math.min(99, ...group.map((k) => inFrame[k].z));
            all.forEach((b, k) => {
              if (group.includes(k)) score += (k === lead ? 0.7 : 0.25) * (shown[k] - 0.5) - (k === lead ? 2 * Math.max(0, 0.22 - inFrame[k].w) : 0);
              else if (shown[k] > 0.15) score -= (heard[k] > 0 ? 0.05 : 0.14) * shown[k] + (inFrame[k].z < nearest * 0.6 && inFrame[k].w > 0.35 ? 0.4 : 0);
            });
            found.push({ score, eye, target, group, lead, see });
          }
      }
  found.sort((a, b) => b.score - a.score);
  let best = null;
  for (const f of found.slice(0, 120)) {
    if (best && f.score + floor <= best.score) break;
    const hidden = (rim.filter((p) => hides(f.eye, p, -1, 0.985)).length / rim.length) * 2.4 + f.group.reduce((s, k) => s + (hides(f.eye, all[k].center, k) ? (k === f.lead ? 0.6 : 0.2) : 0), 0);
    let lit = 0;
    if (floor)
      for (const u of [0.25, 0.4, 0.55, 0.7]) {
        const p = [lerp(hx, f.eye[0], u), 0.1, lerp(hz, f.eye[2], u)];
        const [x, y, z] = f.see(p);
        if (z > 0 && Math.abs(x) < 1 && Math.abs(y) < 1 && !hides(f.eye, p, -1, 0.985)) lit += floor / 4;
      }
    const score = f.score - hidden + lit;
    if (!best || score > best.score) best = { score, position: f.eye, target: f.target, group: f.group };
  }
  return best && { position: best.position, target: best.target, group: best.group };
}
