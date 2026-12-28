import { spill } from '../render/spill.js';
import * as THREE from 'three';
import { mat, fx, ballMaterial } from '../render/materials.js';
import { stationBall } from '../models/ballistics.js';
import { lowerBound, upperBound } from '../core/util.js';
import { ballMatrix, elastic, flightEase, rolling, stationImpacts } from './squash.js';
import { strikeColor } from './strikes.js';
import { noteLight } from '../render/noteLight.js';
import { CreatureSkin, creatures } from './creatureSkin.js';

const TRAIL_STEP = 0.012; // écart (s) entre deux fantômes d'une bille
export const VELOCITY_STEP = 1 / 120; // pas (s) de la différence qui donne la vitesse d'une bille

const TRAIL = 5; // fantômes lumineux derrière chaque bille (qualité moyenne et basse)
// Une bille qui joue laisse, en toute qualité, un sillage court et continu : d'où elle vient, où elle repart.
const WAKE = { count: 5, step: 0.0065, gain: 0.11 };

const CARRY = 0.3; // lumière d'une bille qui va jouer, rapportée à celle d'une note

/**
 * Réservoir de billes instanciées : chrome teinté par la couleur de la piste, vitesse
 * par instance (flou de mouvement), fantômes lumineux quand le vrai flou est coupé.
 * Usage, à chaque image : begin() ; add(…) et ghost(…) pour chaque bille ; end().
 */
export class BallPool {
  /**
   * @param options comet : traînée un peu plus longue que celle des billes ordinaires (billes de
   *   passe, vues de loin), mais discrète : la bille doit se lire, pas sa queue lumineuse ; creature : les billes sont des billotes
   *   (creatureSkin.js) ; plays : ces billes jouent, leur note passe à l'instrument (strikes.js) ; flash : part de leur éclat au choc ; limbs : avec houppe, bras et pieds
   */
  constructor(parent, radius, count, { comet = false, creature = creatures.on, limbs = true, plays = false, flash = 1 } = {}) {
    this.flash = flash;
    this.plays = plays && !creature;
    this.trailStep = this.plays ? WAKE.step : comet ? 0.016 : TRAIL_STEP;
    this.trailGain = this.plays ? WAKE.gain : comet ? 0.45 : 0.22;
    this.trailLength = this.plays ? WAKE.count : TRAIL;
    this.trailSize = comet ? 1.05 : 1;
    const pool = Math.max(1, count);
    this.skin = creature ? new CreatureSkin(radius, pool, { limbs }) : null;
    const balls = (this.balls = this.skin?.mesh ?? new THREE.InstancedMesh(new THREE.SphereGeometry(radius, 24, 16), ballMaterial(), pool));
    if (!creature) balls.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(pool * 3), 3);
    // Vitesse de chaque bille (m/s), lue par le tampon géométrique pour le flou de mouvement.
    this.velocity = new THREE.InstancedBufferAttribute(new Float32Array(pool * 3), 3);
    balls.geometry.setAttribute('instanceVelocity', this.velocity);
    balls.castShadow = true;
    if (!creature) balls.material.userData.recipe ??= 'bille';
    balls.userData.packed = !creature; // (leur vitesse ne vient pas de leur rang : voir pools.js)
    balls.userData.pool = true; // des billes : rien ne les porte (voir tools/float.mjs)
    balls.frustumCulled = false;
    balls.count = 0;
    const trails = (this.trails = fx(new THREE.InstancedMesh(new THREE.SphereGeometry(radius * 0.9, 10, 8), mat.light(0xffffff), pool * this.trailLength)));
    trails.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(pool * this.trailLength * 3), 3);
    trails.frustumCulled = false;
    trails.userData.packed = true;
    trails.count = 0;
    parent.add(balls, trails);
    trails.userData.always = this.plays;
    this.radius = radius;
    this._hit = { since: 0, normal: null, dv: 0, max: undefined };
    this._m = new THREE.Matrix4();
    this._c = new THREE.Color();
    this.n = 0;
    this.k = 0;
    this._p = [0, 0, 0];
    this._q = [0, 0, 0];
    this._v = [0, 0, 0];
  }

  /**
   * Pose les billes de stations (voir ballistics.js) en vie à l'instant t.
   * @param shots [{ time, station, track }] triées par instant de frappe
   * @param span { before, after } vie maximale d'une bille autour de sa frappe
   * @param more(pool) pose d'autres billes avant la fin (billes qui roulent sur une voie, par exemple)
   */
  drawStations(t, shots, span, trackColors, more = null) {
    this.begin();
    const first = lowerBound(shots, t - span.after, (s) => s.time);
    const last = upperBound(shots, t + span.before, (s) => s.time);
    for (let i = first; i < last; i++) {
      const shot = shots[i];
      const st = shot.station;
      const dt = t - shot.time;
      const hold = shot.hold ?? 0;
      if (!stationBall(st, dt, this._p, hold, shot.hops)) continue;
      const color = trackColors[shot.track];
      // Vitesse exacte : écart de trajectoire sur 1/120 s (nulle à la naissance).
      if (stationBall(st, dt - VELOCITY_STEP, this._q, hold, shot.hops)) for (let c = 0; c < 3; c++) this._v[c] = (this._p[c] - this._q[c]) / VELOCITY_STEP;
      else this._v[0] = this._v[1] = this._v[2] = 0;
      const deform = this.stationDeform(st, dt, hold, shot.hops);
      const paint = this.plays ? strikeColor((this._s ??= new THREE.Color()), color, shot, dt, this.flash) : color;
      // Pose plus brève autour du choc : à pleine vitesse, elle n'était plus qu'un voile sur la peau au moment qu'il faut voir.
      this.shutter = 0.2 + 0.8 * Math.min(1, Math.abs(dt) / 0.04);
      this.add(this._p, this._v, paint, 1, deform, this.skin && this.stationMood(shot, st, dt, hold, deform, this._p), t, shot);
      this.shutter = 1;
      // Dans sa chute, elle éclaire déjà ce qu'elle frôle ; au contact, cette lumière passe à l'instrument.
      if (this.plays && dt < 0) noteLight.add(this.balls, this._p, this._p, 1.2 * this.radius, color, CARRY * (0.6 + 0.4 * (shot.velocity ?? 1)), 0);
      // Pas de fantôme dans les tuyaux : il brillerait à travers le métal.
      if (dt >= hold + st.flightOut || (dt >= 0 && dt < hold && !st.spring)) continue;
      for (let j = 1; j <= this.trailLength; j++) {
        const dj = dt - j * this.trailStep;
        if (dj < -st.flightIn) break;
        stationBall(st, dj, this._q, hold, shot.hops);
        this.ghost(this._q, color, j);
      }
    }
    more?.(this);
    this.end();
  }

  /**
   * Écrasement et étirement d'une bille de station à dt s de sa frappe (voir squash.js) :
   * { flight, hit } ou null (dans un tuyau).
   */
  stationDeform(st, dt, hold, hops = null) {
    const { hit, kick } = stationImpacts(st);
    const kT = st.kick ? st.kick.T : 0;
    const h = this._hit;
    const out = (this._deform ??= { flight: 0, hit: null });
    out.hit = null;
    out.flight = 0;
    if (dt < -st.flightIn - kT) return null; // dans le tuyau
    if (dt < -st.flightIn) out.flight = flightEase(dt + st.flightIn + kT, -st.flightIn - dt); // vers la palette
    else if (dt < 0) {
      out.flight = flightEase(dt + st.flightIn, -dt);
      if (kick) out.hit = Object.assign(h, { since: dt + st.flightIn, normal: kick.normal, dv: kick.dv, max: undefined });
    } else if (dt < hold + st.flightOut) {
      let from = 0; // sa dernière retombée (voir HOP, ballistics.js)
      if (hops) for (const h of hops) if (h <= dt) from = h;
      if (dt >= hold) out.flight = flightEase(dt - hold, hold + st.flightOut - dt);
      // Posée dans une coupelle, la bille s'écrase moins : son renflement reste dans le creux.
      out.hit = Object.assign(h, { since: dt - from, normal: hit.normal, dv: from ? 0.4 * hit.dv : hit.dv, max: hold > 0 ? 0.14 : undefined });
    } else return null; // dans le cornet
    return out;
  }

  /** Situation d'une billote de station à dt s de sa frappe (voir mood, models/creature.js). */
  stationMood(shot, st, dt, hold, deform, p) {
    const o = (this._mood ??= {});
    o.id = shot.time + shot.track * 0.37;
    o.since = dt >= 0 ? dt : Infinity;
    o.until = dt < 0 ? -dt : Infinity;
    o.force = Math.min(1, stationImpacts(st).hit.dv / 12);
    // Dans une coupelle, ni bras ni pieds.
    o.free = !deform || (dt >= 0 && dt < hold) ? 0 : dt >= hold && hold > 0 ? dt - hold : dt + st.flightIn + (st.kick ? st.kick.T : 0);
    // Cuvette au ras du plancher : bras et pieds rentrent plus tôt, avant ce qui l'entoure.
    o.freeUntil = deform ? hold + st.flightOut - dt - (st.well ? 0.08 : 0.04) : 0; // (mains rentrées avant le col de verre)
    // La coiffure, plus large que la bille ou presque, attend d'être dégagée de la buse,
    // s'aplatit sous la palette de renvoi et rentre avant le cornet.
    let tube = Infinity;
    for (const q of (st._tubes ??= [st.kick?.from, st.mouth, st.drain.pointAt(0, [0, 0, 0])].filter(Boolean)))
      tube = Math.min(tube, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
    o.clear = (tube / st.ballRadius - 1.9) / 1.2;
    // Les bras ne s'ouvrent qu'à distance de la buse, de la pièce frappée et du cornet.
    let near = Infinity;
    for (const q of (st._pieces ??= [st.mouth, st.hit, st.kick?.from, st.drain.pointAt(0, [0, 0, 0])].filter(Boolean)))
      near = Math.min(near, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
    o.room = (near / st.ballRadius - 3.7) / 1.8;
    o.steady = deform ? deform.flight : 1; // la vitesse saute au choc : le regard revient au centre
    return o;
  }

  begin() {
    this.n = 0;
    this.k = 0;
  }

  /** Bille au point p (tableau), de vitesse v (m/s), dans la couleur donnée (et à l'échelle donnée), déformée selon `deform` (voir stationDeform). Billote : `mood` donne sa situation à l'instant t ; `key` : ce qui l'identifie d'une image à l'autre, pour qu'elle roule (voir rolling). */
  add(p, v, color, scale = 1, deform = null, mood = null, t = 0, key = null) {
    if (this.n >= this.balls.instanceMatrix.count) return;
    if (deform) ballMatrix(this._m, p, this.radius, v, deform.flight, deform.hit, scale);
    else if (scale === 1) this._m.makeTranslation(p[0], p[1], p[2]);
    else this._m.makeScale(scale, scale, scale).setPosition(p[0], p[1], p[2]);
    if (key && !elastic.on && !this.skin) rolling(this._m, key, v, this.radius, t);
    this.balls.setMatrixAt(this.n, this._m);
    if (this.skin) this.skin.set(this.n, p, v, color, t, mood);
    else this.balls.setColorAt(this.n, color);
    const f = this.shutter ?? 1;
    this.velocity.setXYZ(this.n, v[0] * f, v[1] * f, v[2] * f);
    // Une bille qui n'a pas encore joué est pleine de gaz : elle éclaire autour d'elle (néon, voir spill.js).
    const top = Math.max(color.r, color.g, color.b);
    const gas = top > 0 ? (top - Math.min(color.r, color.g, color.b)) / top : 0;
    if (gas > 0.3) spill.add(this.balls, p[0], p[1], p[2], color, 0.55 * Math.min(4, Math.max(1, top)));
    this.n++;
  }

  /** Fantôme n° j (1 = le plus proche de la bille) au point p. */
  ghost(p, color, j) {
    if (this.k >= this.trails.instanceMatrix.count) return;
    const f = 1 - j / (this.trailLength + 1);
    const size = f * this.trailSize;
    this.trails.setMatrixAt(this.k, this._m.makeScale(size, size, size).setPosition(p[0], p[1], p[2]));
    this.trails.setColorAt(this.k, this._c.copy(color).multiplyScalar(this.trailGain * f * f));
    this.k++;
  }

  end() {
    this.balls.count = this.n;
    this.balls.instanceMatrix.needsUpdate = true;
    if (this.skin) this.skin.flush(this.n);
    else this.balls.instanceColor.needsUpdate = true;
    this.velocity.needsUpdate = true;
    this.trails.count = this.k;
    this.trails.instanceMatrix.needsUpdate = true;
    this.trails.instanceColor.needsUpdate = true;
    // Réservoir vide : three dessine quand même un maillage instancié sans instance (un appel
    // par passe). Hors de toutes les couches, il ne coûte rien ; `visible` reste aux vues.
    // (Réuni à d'autres, il est dessiné avec eux : voir pools.js.)
    if (!this.balls.userData.pooled) this.balls.layers.mask = this.n > 0 ? 1 : 0;
    if (!this.trails.userData.pooled) this.trails.layers.mask = this.k > 0 ? 1 : 0;
  }
}
