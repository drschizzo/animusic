import * as THREE from 'three';
import { mat, fx } from '../render/materials.js';
import { nodes } from '../render/gpu.js';
import { columnPulses } from '../models/pipeWall.js';

const UP = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _s = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();

/**
 * Tuyauterie murale (voir pipeWall.js) : conduites, coudes, brides, vannes, manomètres,
 * boîtes de jonction et poteaux, posés devant la conque ; au milieu, le buffet de colonnes
 * de verre où montent les lueurs des notes. Toutes les pièces fixes sont instanciées (un
 * maillage par pièce et par matière) ; la rampe de la conque les lèche comme la paroi.
 */
export class PipeWallView {
  /**
   * @param wall tracé (planPipeWall) ; wallR rayon de la conque ; wash uniformes de sa rampe
   */
  constructor(wall, wallR, wash, trackColors, parent) {
    this.wall = wall;
    this.R = wallR;
    this.trackColors = trackColors;
    const group = (this.group = new THREE.Group());
    group.name = 'tuyauterie murale';
    parent.add(group);
    const washed = (m) => nodes.wash(m, wash);
    // Matières des conduites : acier, cuivre, laiton, fonte, émail (couleur du thème de la salle).
    const metals = [mat.steel(), mat.copper(), mat.brass(), mat.castIron(), mat.enamel(0x3d3552)].map(washed);
    const dark = washed(mat.gunmetal());
    const chrome = washed(mat.chrome());
    const red = washed(mat.enamel(0x8c2a22));
    const face = washed(mat.enamel(0xe8e2d0));

    // Pièces unitaires, posées et dimensionnées par instance.
    this.tubeGeo = new THREE.CylinderGeometry(1, 1, 1, 16, 1, true); // conduite : rayon 1, longueur 1 (axe y)
    const elbow = new THREE.TorusGeometry(1.8, 1, 10, 10, Math.PI / 2); // coude : rayon de cintrage 1,8 × r
    const flange = new THREE.CylinderGeometry(1.35, 1.35, 1, 18); // bride : rayon 1,35 × r, épaisseur 1 (axe y)
    const wheel = new THREE.TorusGeometry(1, 0.12, 6, 18); // volant de vanne (axe z)
    const stem = new THREE.CylinderGeometry(0.12, 0.12, 1, 8);
    const disc = new THREE.CylinderGeometry(1, 1, 1, 24); // manomètre (axe y)
    const box = new THREE.BoxGeometry(1, 1, 1);

    const lists = new Map(); // clé « pièce|matière » → { geometry, material, matrices }
    const put = (geometry, material, matrix) => {
      const key = `${geometry.uuid}|${material.uuid}`;
      if (!lists.has(key)) lists.set(key, { geometry, material, matrices: [] });
      lists.get(key).matrices.push(matrix.clone());
    };

    // Conduites.
    for (const run of wall.runs) {
      const material = metals[run.material % metals.length];
      const r = run.r;
      const Rb = 1.8 * r;
      const pts = run.pts;
      for (let i = 1; i < pts.length; i++) {
        let [a, b] = [pts[i - 1], pts[i]];
        // Raccourci aux coudes (sauf aux bouts libres).
        const dir = [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1])];
        if (i > 1) a = [a[0] + dir[0] * Rb, a[1] + dir[1] * Rb];
        if (i < pts.length - 1) b = [b[0] - dir[0] * Rb, b[1] - dir[1] * Rb];
        this.segment(a, b, run.d, r, material, put);
        // Brides : tous les 1,8 m environ le long du tronçon.
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let f = 0.9; f < L - 0.3; f += 1.8) this.ring(a, b, f / L, run.d, r, 0.045, flange, dark, put);
      }
      for (let i = 1; i < pts.length - 1; i++) this.elbow(pts[i - 1], pts[i], pts[i + 1], run.d, r, elbow, material, put);
      // Bout libre au sol : une bride d'embase.
      if (pts[0][1] < 0.01) this.ring(pts[0], pts[1], 0.02, run.d, r * 1.15, 0.06, flange, dark, put);
    }
    // Vannes : volant rouge face à la scène, sur une tige.
    for (const v of wall.valves) {
      const R = Math.max(0.12, v.r * 2.2);
      this.frame(v.s);
      _p.copy(this.point(v.s, v.y, v.d - v.r - 0.12));
      put(stem, chrome, _m.makeBasis(_x, _z, _y.clone().negate()).scale(_s.set(1, v.r + 0.12, 1)).setPosition(this.point(v.s, v.y, v.d - (v.r + 0.12) / 2)));
      put(wheel, red, _m.makeBasis(_x, _y, _z).scale(_s.set(R, R, R)).setPosition(_p));
      put(flange, dark, this.ringMatrix(v.s, v.y, v.d, v.r, 0.12, v.axis));
    }
    // Manomètres : boîtier sombre, cadran clair, face à la scène.
    for (const g of wall.gauges) {
      this.frame(g.s);
      const R = 0.13;
      put(disc, dark, _m.makeBasis(_x, _z, _y.clone().negate()).scale(_s.set(R, 0.07, R)).setPosition(this.point(g.s + g.r + R + 0.02, g.y, g.d - 0.02)));
      put(disc, face, _m.makeBasis(_x, _z, _y.clone().negate()).scale(_s.set(R * 0.82, 0.075, R * 0.82)).setPosition(this.point(g.s + g.r + R + 0.02, g.y, g.d - 0.025)));
      put(stem, dark, _m.makeBasis(_y.clone().negate(), _x, _z).scale(_s.set(0.5, g.r + 0.05, 0.5)).setPosition(this.point(g.s + (g.r + 0.05) / 2, g.y, g.d)));
    }
    // Boîtes de jonction, aux coudes.
    for (const b of wall.boxes) {
      this.frame(b.s);
      put(box, dark, _m.makeBasis(_x, _y, _z).scale(_s.set(b.size, b.size * 1.25, b.size * 0.8)).setPosition(this.point(b.s, b.y, b.d)));
    }
    // Poteaux : profilés contre la paroi.
    for (const post of wall.posts) {
      this.frame(post.s);
      put(box, dark, _m.makeBasis(_x, _y, _z).scale(_s.set(0.2, post.h, 0.16)).setPosition(this.point(post.s, post.h / 2, 0.12)));
    }
    // Buffet de verre : colonnes, embases de laiton, collecteur en haut.
    const glass = mat.glass();
    const brass = washed(mat.brass());
    for (const c of wall.columns) {
      this.segment([c.s, c.y0], [c.s, c.riseTo], c.d, c.r, glass, put);
      this.ring([c.s, c.y0], [c.s, c.riseTo], 0, c.d, c.r * 1.2, 0.12, flange, brass, put);
      this.ring([c.s, 0], [c.s, c.y0], 0.5, c.d, c.r * 0.7, c.y0, flange, dark, put);
    }
    if (wall.header) {
      const h = wall.header;
      this.segment([h.s0, h.y], [h.s1, h.y], h.d, h.r, brass, put);
      for (const s of [h.s0, h.s1]) this.ring([s, h.y], [s + 0.01, h.y], 0, h.d, h.r * 1.1, 0.1, flange, dark, put);
    }

    for (const { geometry, material, matrices } of lists.values()) {
      const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
      matrices.forEach((mx, i) => mesh.setMatrixAt(i, mx));
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
    }

    // Lueurs des colonnes : une par note récente, de la couleur de l'instrument.
    const count = Math.max(1, wall.columns.length * 24);
    this.pulses = fx(new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), mat.light(0xffffff), count));
    this.pulses.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.pulses.frustumCulled = false;
    this.pulses.count = 0;
    group.add(this.pulses);
    this._c = new THREE.Color();
  }

  /** Repère local du mur à l'abscisse s : _x le long du mur (s croissant), _y vers le haut, _z vers la scène. */
  frame(s) {
    const a = Math.PI - s / this.R;
    _x.set(-Math.cos(a), 0, Math.sin(a));
    _y.copy(UP);
    _z.set(-Math.sin(a), 0, -Math.cos(a));
  }

  /** Point de la scène en (s, y, d). */
  point(s, y, d) {
    const a = Math.PI - s / this.R;
    const r = this.R - d;
    return new THREE.Vector3(Math.sin(a) * r, y, Math.cos(a) * r);
  }

  /** Tronçon droit de a à b ([s, y]) : vertical d'un bloc, horizontal en cordes qui suivent la paroi. */
  segment(a, b, d, r, material, put) {
    const n = a[0] === b[0] ? 1 : Math.max(1, Math.ceil(Math.abs(b[0] - a[0]) / 0.9));
    for (let k = 0; k < n; k++) {
      const p0 = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      const p1 = [a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n];
      _a.copy(this.point(p0[0], p0[1], d));
      _b.copy(this.point(p1[0], p1[1], d));
      const len = _a.distanceTo(_b);
      if (len < 1e-4) continue;
      _q.setFromUnitVectors(UP, _p.subVectors(_b, _a).divideScalar(len));
      put(this.tubeGeo, material, _m.compose(_p.addVectors(_a, _b).multiplyScalar(0.5), _q, _s.set(r, len * 1.002, r)));
    }
  }

  /** Matrice d'un anneau (bride) d'épaisseur h autour d'un tuyau de rayon r, au point (s, y), d'axe 's' ou 'y'. */
  ringMatrix(s, y, d, r, h, axis) {
    this.frame(s);
    const along = axis === 'y' ? _y : _x;
    _q.setFromUnitVectors(UP, along);
    return _m.compose(this.point(s, y, d), _q, _s.set(r, h, r)).clone();
  }

  /** Bride à la fraction f du tronçon a → b. */
  ring(a, b, f, d, r, h, geometry, material, put) {
    const s = a[0] + (b[0] - a[0]) * f;
    const y = a[1] + (b[1] - a[1]) * f;
    put(geometry, material, this.ringMatrix(s, y, d, r, h, a[0] === b[0] ? 'y' : 's'));
  }

  /** Coude au sommet b, entre les tronçons a → b et b → c. */
  elbow(a, b, c, d, r, geometry, material, put) {
    this.frame(b[0]);
    const dir = (p, q) => {
      const ds = Math.sign(q[0] - p[0]);
      const dy = Math.sign(q[1] - p[1]);
      return new THREE.Vector3().addScaledVector(_x, ds).addScaledVector(_y, dy);
    };
    const u = dir(a, b); // arrivée
    const v = dir(b, c); // départ
    const Rb = 1.8 * r;
    const P = this.point(b[0], b[1], d);
    // Centre du cintrage ; l'arc va de −v (début, axe x du tore) à u (fin, axe y du tore).
    const C = P.clone().addScaledVector(u, -Rb).addScaledVector(v, Rb);
    const X = v.clone().negate();
    const Y = u.clone();
    const Z = new THREE.Vector3().crossVectors(X, Y);
    put(geometry, material, new THREE.Matrix4().makeBasis(X, Y, Z).scale(_s.set(r, r, r)).setPosition(C));
  }

  update(t) {
    const o = this.wall.options;
    const mesh = this.pulses;
    let n = 0;
    for (const c of this.wall.columns) {
      const color = this.trackColors[c.track] ?? this.trackColors[0];
      columnPulses(c, t, o, (y) => {
        if (n >= mesh.instanceMatrix.count || y > c.riseTo) return;
        const p = this.point(c.s, y, c.d);
        mesh.setMatrixAt(n, _m.makeScale(c.r * 0.8, o.pulseLength / 2, c.r * 0.8).setPosition(p));
        mesh.setColorAt(n, this._c.copy(color).multiplyScalar(2));
        n++;
      });
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
}
