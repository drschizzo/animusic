// Matières de la rosace (views/rosaceView.js) en TSL : plateau tourné et gravé, collerettes, billes de verre posées
// par le programme, et la même rosace en silhouette, telle que la lumière de derrière la traverse (projection.js).

import { Color, DoubleSide, InstancedBufferAttribute, MeshBasicNodeMaterial, NoBlending, Vector2, Vector4 } from 'three/webgpu';
import { Discard, Fn, abs, atan, attribute, cos, exp, float, fract, fwidth, instancedBufferAttribute, length, max, mix, normalView, positionGeometry, positionViewDirection, pow, sin, smoothstep, step, transformNormalToView, uniform, varying, vec2, vec3, vec4 } from 'three/tsl';
import { movedFrom } from './nodes.js';

export const rosaceUniforms = () => ({
  uNow: uniform(new Vector2()), // instant, angle de la roue
  uBefore: uniform(new Vector2()), // les mêmes à l'image précédente
  uRose: uniform(0.4), // lumière qui la traverse par derrière
  uVeil: uniform(new Vector4(0, 0, 0, 1)), // finale : l'obturateur agit (0..1), instants découvert et recouvert, largeur de son bord (s)
  uMatte: uniform(0), // 1 : billes de papier peint, mates et franches, au lieu du verre
  uSky: uniform(new Color(1, 0.86, 0.66)), // sa couleur, par une alvéole encore vide
});

/** Part de lumière que l'obturateur laisse à la bille de l'instant `time` (voir show.js, replayAt). */
const unveiled = (u, time) => {
  const v = u.uVeil;
  const shown = v.y.sub(time).div(v.w).clamp(0, 1).mul(time.sub(v.z).div(v.w).add(1).clamp(0, 1));
  return mix(float(1), shown, v.x);
};

/** Plateau : sillons de tour, une ligne de laiton par mesure, un double trait à la première. */
export function rosacePlate(material, { bars, phase, inner, outer }) {
  const p = positionGeometry.xy;
  const r = length(p);
  const px = fwidth(r).max(1e-5);
  const a = atan(p.y, p.x).sub(phase).div(Math.PI * 2); // 0 à la première mesure
  const line = (n, w) => {
    const d = abs(fract(a.mul(n).add(0.5)).sub(0.5)).div(n).mul(Math.PI * 2).mul(r); // (m) à la ligne la plus proche
    return smoothstep(px.add(w), float(w), d).mul(float(w * 2).div(px.add(w * 2)).sqrt()); // (plus fin qu'un pixel, un trait pâlit)
  };
  const within = step(inner, r).mul(step(r, outer));
  const inlay = max(line(bars, 0.0035), line(1, 0.016)).mul(within);
  const hoop = smoothstep(px.add(0.006), 0.006, abs(r.sub(inner))).max(smoothstep(px.add(0.006), 0.006, abs(r.sub(outer))));
  const brass = inlay.max(hoop);
  // Sillons de tour : ils étalent le reflet en éventail. Fondus dès qu'ils passent sous le pixel.
  const wave = sin(r.mul(520)).mul(smoothstep(0.006, 0.002, px)).mul(0.09).add(sin(r.mul(61)).mul(0.025));
  const out = p.div(r.max(1e-4));
  material.normalNode = transformNormalToView(vec3(out.mul(wave), 1).normalize());
  material.colorNode = mix(vec3(material.color.r, material.color.g, material.color.b), vec3(0.72, 0.5, 0.2), brass);
  material.metalnessNode = mix(float(material.metalness), float(1), brass);
  material.roughnessNode = mix(float(material.roughness), float(0.28), brass);
  return material;
}

/** Collerette de laiton autour d'un trou ; `seat` : place dans le carré (en rayons de bille), instant, rayon. */
export function rosaceCups(material, u) {
  const s = attribute('seat', 'vec4');
  const rho = length(s.xy);
  const px = fwidth(rho).max(1e-4);
  const rim = smoothstep(float(0.96).sub(px), float(0.96).add(px), rho);
  const dir = s.xy.div(rho.max(1e-4));
  const lean = rho.sub(1.08).div(0.13).clamp(-0.95, 0.95);
  material.normalNode = transformNormalToView(mix(vec3(dir.mul(rho).mul(-0.55), 1).normalize(), vec3(dir.mul(lean), float(1).sub(lean.mul(lean)).sqrt()), rim).normalize());
  material.colorNode = Fn(() => {
    Discard(rho.greaterThan(1.2));
    return mix(vec3(0.012), vec3(0.2, 0.135, 0.07), rim);
  })();
  material.metalnessNode = rim;
  material.roughnessNode = mix(float(0.8), float(0.36), rim);
  // Vide, elle laisse passer un point de la lumière de derrière ; elle garde la teinte de la voix qu'elle attend.
  const empty = step(u.uNow.x, s.z);
  const hole = smoothstep(0.5, 0.2, rho);
  material.emissiveNode = mix(u.uSky, attribute('tint', 'vec3'), 0.35).mul(hole).mul(empty).mul(u.uRose).mul(u.uVeil.x.mul(-0.93).add(1)).mul(0.8); // (au sommet du morceau, seules comptent celles qui sont pleines)
  return material;
}

/** Trajet d'une bille : tube, bras, alvéole. at : (instant, angle de la roue). */
function travel({ seat, when }, arm) {
  const dir = [Math.cos(arm.arm), Math.sin(arm.arm)];
  return (at) => {
    const t = at.x;
    const since = t.sub(when.z);
    const run = max(since, 0);
    const along = when.w.sub(run.mul(arm.lift)).sub(run.mul(run).mul(arm.fall / 2));
    const lane = vec2(along.mul(dir[0]).sub(seat.w.mul(dir[1])), along.mul(dir[1]).add(seat.w.mul(dir[0])));
    const y = lane.y.add(since.min(0).mul(arm.lift));
    const a = seat.y.add(at.y);
    const down = step(when.x, t);
    const xy = mix(vec2(lane.x, y), vec2(cos(a), sin(a)).mul(seat.x), down);
    const z = mix(float(arm.depth), float(arm.face), smoothstep(when.x.sub(0.16), when.x, t));
    return { position: vec3(xy, z), shown: max(down, step(arm.foot, y)), down };
  };
}

/** Billes de verre : `lists` = { seat: [rayon, angle, bille, écart], when: [note, fin, départ, haut de rigole], color: [r, g, b, force] }. */
export function rosaceBeads(material, u, lists, arm) {
  // Instant où la bille quitte la roue pour de bon (models/cascade.js) : dès lors, une autre la remplace.
  const leave = instancedBufferAttribute(lists.leave, 'float');
  material.burns = true;
  const here = step(u.uNow.x, leave);
  const data = (a) => instancedBufferAttribute(new InstancedBufferAttribute(a, 4));
  const [seat, when, color] = [data(lists.seat), data(lists.when), data(lists.color)];
  const path = travel({ seat, when }, arm);
  const now = path(u.uNow);
  const was = path(u.uBefore);
  material.positionNode = positionGeometry.mul(seat.z).mul(now.shown).mul(here).add(now.position);
  movedFrom(material, positionGeometry.mul(seat.z).mul(now.shown).mul(here).add(was.position));

  const t = u.uNow.x;
  // Éclat : vif à la pose, tenu le temps de la note, puis braise ; ce qui vient d'être joué luit plus que le reste.
  const flash = exp(max(t.sub(when.x), 0).mul(-6)).mul(2.2);
  const held = exp(max(t.sub(when.y), 0).mul(-1.8)).mul(1.1);
  const again = exp(max(t.sub(when.x), 0).mul(-0.35)).mul(0.6);
  const seated = flash.add(held).mul(color.w).add(again).add(u.uRose.mul(1.7)).mul(unveiled(u, when.x).mul(0.985).add(0.015))
    // (Le bord de l'obturateur : la note rejouée s'allume plus fort que celles d'avant.)
    .add(exp(u.uVeil.y.sub(when.x).div(u.uVeil.w).sub(1).abs().mul(-1.6)).mul(u.uVeil.x).mul(1.8).mul(step(when.x, u.uVeil.y)).mul(step(u.uVeil.z, when.x)));
  const heat = varying(mix(float(0.5), seated, now.down));
  const hue = varying(color.xyz.max(1e-4).pow(vec3(1.7)));
  const through = positionViewDirection.dot(normalView).clamp(0, 1);
  // Verre dans la masse : la couleur s'épaissit au bord, la lumière de derrière se concentre au cœur.
  material.colorNode = mix(hue.mul(0.16).add(0.004), varying(color.xyz).mul(0.85), u.uMatte);
  material.emissiveNode = mix(hue, hue.sqrt(), pow(through, 5).mul(0.5)).mul(heat).mul(pow(through, 1.6).mul(0.95).add(0.14)).mul(u.uMatte.mul(u.uVeil.x.mul(-0.95).add(0.55)).negate().add(1));
  return material;
}

/** Silhouettes pour la projection : ce que la lumière devient en traversant une alvéole. `seat` et `tint` comme rosaceCups. */
export function rosaceSlide(u) {
  const material = new MeshBasicNodeMaterial({ fog: false, toneMapped: false, depthTest: false, side: DoubleSide, blending: NoBlending }); // (opaque et mélangée, three forcerait l'alpha à 1)
  const s = attribute('seat', 'vec4');
  const rho = length(s.xy);
  material.colorNode = Fn(() => {
    Discard(rho.greaterThan(1));
    const filled = step(s.z, u.uNow.x);
    const glass = pow(attribute('tint', 'vec3').max(1e-4), vec3(1.5)).mul(2.4);
    const lit = unveiled(u, s.z);
    return vec4(mix(vec3(0.42, 0.42, 0.44).mul(step(rho, 0.6)), glass, filled).mul(lit), mix(float(0.1), 1, filled).mul(lit));
  })();
  return material;
}

/** Billes tombées de la rosace (views/cascadeView.js) : le même verre, allumé du dedans. `place`, `before` : centre et rayon ; `tint` : couleur et éclat. */
export function rosaceRain(material, { place, before, tint }) {
  const [now, was, color] = [place, before, tint].map((a) => instancedBufferAttribute(a, 'vec4'));
  material.burns = true;
  material.positionNode = positionGeometry.mul(now.w).add(now.xyz);
  movedFrom(material, positionGeometry.mul(now.w).add(was.xyz));
  const hue = varying(color.xyz.max(1e-4).pow(vec3(2.1)));
  const heat = varying(color.w);
  const through = positionViewDirection.dot(normalView).clamp(0, 1);
  material.colorNode = hue.mul(0.16).add(0.004);
  material.emissiveNode = mix(hue, hue.sqrt(), pow(through, 6).mul(0.3)).mul(heat).mul(pow(through, 1.6).mul(0.95).add(0.14));
  return material;
}
