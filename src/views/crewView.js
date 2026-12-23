import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mat, instanceGlow, fx } from '../render/materials.js';
import { robotAt } from '../core/crew.js';
import { cameraAt } from '../core/director.js';

const SECTIONS = 4; // tubes du mât télescopique, du plus gros (en haut) au plus fin
const OVERLAP = 0.35; // (m) recouvrement de deux tubes, même mât tout sorti
const BOXES = 11; // pièces en boîte par robot (voir update)
const TUBES = SECTIONS + 1; // tubes du mât et objectif
const RAIL_OUT = 0.4; // (m) des bouts du pont à l'axe des chemins de roulement

// Traînées : les chemins de roulement et le pont s'allument là où le pont et le chariot
// viennent de passer, et s'éteignent en `TRAIL` secondes ; on voit d'où le robot arrive.
const SEG = 0.6; // (m) longueur d'un segment lumineux
const TRAIL = 3; // (s)
const TRAVEL = new THREE.Color(1, 0.5, 0.12).multiplyScalar(7);
const STRIP_IDLE = new THREE.Color(0.06, 0.075, 0.11);

const ON_AIR = new THREE.Color(1, 0.06, 0.04);
const READY = new THREE.Color(0.15, 1, 0.25);

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _v = new THREE.Vector3();
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);

function instanced(geometry, material, count) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.frustumCulled = false; // les instances bougent : la sphère englobante de la géométrie ne vaut rien
  mesh.userData.unfold = true; // pièces solides (contrôle des collisions, export)
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return mesh;
}

/**
 * Robots-caméras (voir crew.js) : chemins de roulement étagés, et pour chaque robot son
 * pont, son chariot, son mât télescopique, son bras et sa tête, avec le voyant rouge
 * (à l'antenne) ou vert (prêt). Trois maillages instanciés (boîtes, tubes, voyants) et un
 * maillage fixe pour la charpente : quatre appels de rendu, quel que soit le nombre de robots.
 */
export class CrewView {
  constructor(crew, parent) {
    this.crew = crew;
    this.group = new THREE.Group();
    this.group.name = 'robots-caméras';
    parent.add(this.group);
    const R = crew.robots.length;
    const o = crew.options;
    const { halfX, z0, z1 } = crew.rail;
    this.railX = halfX + RAIL_OUT;

    // Charpente fixe : deux rails par niveau, sur des poteaux qui montent dans le noir.
    const railGeos = [];
    const add = (w, h, d, x, y, z) => railGeos.push(new THREE.BoxGeometry(w, h, d).translate(x, y, z));
    const top = crew.levels.at(-1) + 3;
    const bottom = crew.levels[0] - 0.5;
    const len = z1 - z0;
    for (const sx of [-1, 1]) {
      const x = sx * this.railX;
      for (const y of crew.levels) {
        // Poutre en I : semelles et âme.
        add(0.26, 0.04, len, x, y - 0.02, (z0 + z1) / 2);
        add(0.26, 0.04, len, x, y - 0.34, (z0 + z1) / 2);
        add(0.04, 0.28, len, x, y - 0.18, (z0 + z1) / 2);
      }
      const posts = Math.max(2, Math.round(len / 6) + 1);
      for (let i = 0; i < posts; i++) {
        const z = z0 + (len * i) / (posts - 1);
        add(0.2, top - bottom, 0.2, x + sx * 0.25, (top + bottom) / 2, z);
        // Consoles sous chaque rail.
        for (const y of crew.levels) add(0.42, 0.08, 0.16, x + sx * 0.08, y - 0.4, z);
      }
    }
    const frame = new THREE.Mesh(mergeGeometries(railGeos), mat.gunmetal());
    frame.name = 'chemins de roulement';
    frame.receiveShadow = true;
    this.group.add(frame);

    // Pièces mobiles.
    this.boxes = instanced(new THREE.BoxGeometry(1, 1, 1), mat.lacquer(0x2b2d33, 0.6), R * BOXES);
    this.boxes.name = 'ponts, chariots, bras et têtes';
    this.tubes = instanced(new THREE.CylinderGeometry(1, 1, 1, 20), mat.machined(), R * TUBES);
    this.tubes.name = 'mâts et objectifs';
    const tally = instanceGlow(mat.glow(0xffffff, 0));
    this.tally = instanced(new THREE.SphereGeometry(1, 12, 8), tally, R);
    this.tally.geometry.setAttribute('instanceGlow', new THREE.InstancedBufferAttribute(new Float32Array(R * 3), 3));
    this.tally.name = 'voyants';
    this.tally.userData.unfold = false;
    for (const m of [this.boxes, this.tubes, this.tally]) this.group.add(m);

    // Bandes lumineuses : sur la face intérieure de chaque chemin de roulement, de part et
    // d'autre de chaque pont ; lampe sous chaque chariot et collier au bas de chaque mât.
    // Un seul maillage instancié (un appel de rendu), couleur par instance.
    this.railSegs = Math.ceil(len / SEG);
    this.bridgeSegs = Math.ceil((2 * this.railX) / SEG);
    const stripCount = R * (2 * this.railSegs + 2 * this.bridgeSegs + 2);
    this.strips = fx(new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), stripCount));
    this.strips.name = 'chemins lumineux';
    this.strips.frustumCulled = false;
    this.strips.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.strips.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(stripCount * 3), 3);
    this.strips.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.strips);
    this.z0 = z0;
    for (let k = 0; k < R; k++)
      for (let side = 0; side < 2; side++)
        for (let i = 0; i < this.railSegs; i++) {
          // Contre l'âme de la poutre, côté scène, entre les semelles.
          const x = (side ? 1 : -1) * (this.railX - 0.0325);
          _p.set(x, crew.levels[k] - 0.18, z0 + (i + 0.5) * SEG);
          _s.set(0.025, 0.14, SEG * 0.8);
          this.strips.setMatrixAt(this.railIndex(k, side, i), _m.compose(_p, _q.identity(), _s));
        }
    this._c = new THREE.Color();
    this.glow = new Float32Array(Math.max(this.railSegs, this.bridgeSegs));
    // Longueur d'un tube : assez pour que, tous sortis, ils se recouvrent encore.
    const reach = Math.max(1, ...crew.robots.map((r) => r.mastTop - Math.min(...r.duties.flatMap((d) => [d.yb0, d.ybEnd]), r.parkY)));
    this.section = reach / SECTIONS + OVERLAP;
    this.update(crew.tStart);
  }

  /**
   * Robots hors champ pour tout le plan en cours : ceux dont le mât passerait tout près de
   * l'objectif, ou juste devant (celui du robot à l'antenne compris). Décidé à la coupe, pour qu'aucun ne disparaisse en plein plan.
   */
  offstage(t) {
    const { shots } = this.crew.plan;
    const shot = shots.find((s) => t < s.end) ?? shots.at(-1);
    if (!shot || shot === this.current) return this.away;
    this.current = shot;
    this.away = new Set();
    for (let n = 0; n <= 8; n++) {
      const at = shot.start + ((shot.end - shot.start) * n) / 8;
      const cam = cameraAt(this.crew.plan, at);
      const d = cam.target.map((v, k) => v - cam.position[k]);
      const L = Math.hypot(d[0], d[2]) || 1;
      this.crew.robots.forEach((_, k) => {
        const p = robotAt(this.crew, k, at, cam);
        const [x, z] = [p.trolleyX - cam.position[0], p.bridgeZ - cam.position[2]];
        const ahead = (x * d[0] + z * d[2]) / L;
        const aside = Math.abs(x * d[2] - z * d[0]) / L;
        const low = p.elbowY - 0.6 < cam.position[1] + 0.35 * Math.max(1, ahead);
        // Une bille suivie : rien entre elle et l'objectif, si loin qu'elle soit.
        const crossing = shot.journey && ahead > 0 && ahead < L + 1 && aside < 1.8;
        if (low && (crossing || Math.hypot(x, z) < 1.5 || (ahead > 0 && ahead < 5 && aside < 0.6 + 0.6 * ahead))) this.away.add(k);
      });
    }
    return this.away;
  }

  /**
   * Pose des robots à l'instant t. `onAir` : la pose du réalisateur, quand l'image est la
   * sienne : la tête du robot à l'antenne est alors cachée (l'objectif est la caméra).
   */
  update(t, onAir = null) {
    const crew = this.crew;
    const o = crew.options;
    const away = onAir ? this.offstage(t) : null;
    for (let k = 0; k < crew.robots.length; k++) {
      if (away?.has(k)) {
        for (let i = 0; i < BOXES; i++) this.boxes.setMatrixAt(k * BOXES + i, _zero);
        for (let i = 0; i < TUBES; i++) this.tubes.setMatrixAt(k * TUBES + i, _zero);
        this.tally.setMatrixAt(k, _zero);
        continue;
      }
      const r = crew.robots[k];
      const p = robotAt(crew, k, t, onAir);
      const hide = onAir && p.state === 3;
      const b = k * BOXES;
      const y = r.level;
      // Pont, et ses deux sommiers sur les rails.
      this.box(b, 0, y - 0.22, p.bridgeZ, 2 * this.railX, 0.4, o.bridgeD);
      this.box(b + 1, -this.railX, y + 0.12, p.bridgeZ, 0.34, 0.24, 0.9);
      this.box(b + 2, this.railX, y + 0.12, p.bridgeZ, 0.34, 0.24, 0.9);
      // Chariot sous le pont.
      this.box(b + 3, p.trolleyX, y - 0.6, p.bridgeZ, 0.6, 0.36, 0.5);
      // Coude, bras, descente vers la tête.
      const [ax, az] = p.arm;
      const L = Math.hypot(ax, az);
      this.box(b + 4, p.trolleyX, p.elbowY, p.bridgeZ, 0.2, 0.2, 0.2);
      if (L > 0.05) this.box(b + 5, p.trolleyX + ax / 2, p.elbowY, p.bridgeZ + az / 2, 0.08, 0.08, L + 0.1, Math.atan2(ax, az));
      else this.boxes.setMatrixAt(b + 5, _zero);
      const [hx, hy, hz] = p.head;
      if (hide) {
        for (let i = 6; i < BOXES; i++) this.boxes.setMatrixAt(b + i, _zero);
      } else {
        this.box(b + 6, hx, (p.elbowY + hy + 0.2) / 2, hz, 0.06, Math.max(0.01, p.elbowY - hy - 0.2), 0.06);
        // Fourche de panoramique (suit le lacet), corps de la caméra (lacet et tangage).
        this.box(b + 7, hx, hy + 0.2, hz, 0.46, 0.05, 0.12, p.yaw);
        this.box(b + 8, hx + Math.cos(p.yaw) * 0.21, hy + 0.06, hz - Math.sin(p.yaw) * 0.21, 0.04, 0.3, 0.12, p.yaw);
        this.box(b + 9, hx - Math.cos(p.yaw) * 0.21, hy + 0.06, hz + Math.sin(p.yaw) * 0.21, 0.04, 0.3, 0.12, p.yaw);
        this.box(b + 10, hx, hy, hz, 0.24, 0.26, 0.44, p.yaw, p.pitch, -0.05);
      }
      // Mât télescopique : du chariot au coude, tubes répartis, chacun un peu plus fin.
      const T = k * TUBES;
      const top = r.mastTop;
      const len = Math.max(0, top - p.elbowY);
      for (let i = 0; i < SECTIONS; i++) {
        const y0 = top - (len * i) / SECTIONS;
        const y1 = Math.max(p.elbowY, y0 - this.section);
        const rad = o.mastR * (1 - i * 0.16);
        if (y0 - y1 < 0.01) {
          this.tubes.setMatrixAt(T + i, _zero);
          continue;
        }
        _p.set(p.trolleyX, (y0 + y1) / 2, p.bridgeZ);
        _s.set(rad, y0 - y1, rad);
        this.tubes.setMatrixAt(T + i, _m.compose(_p, _q.identity(), _s));
      }
      // Objectif, dans l'axe de la caméra.
      if (hide) this.tubes.setMatrixAt(T + SECTIONS, _zero);
      else {
        _e.set(-p.pitch + Math.PI / 2, p.yaw, 0, 'YXZ');
        _q.setFromEuler(_e);
        _v.set(0, 1, 0).applyQuaternion(_q);
        _p.set(hx + _v.x * 0.28, hy + _v.y * 0.28 - 0.05, hz + _v.z * 0.28);
        _s.set(0.075, 0.16, 0.075);
        this.tubes.setMatrixAt(T + SECTIONS, _m.compose(_p, _q, _s));
      }
      // Voyant sur le corps : rouge à l'antenne, vert prêt.
      if (hide) this.tally.setMatrixAt(k, _zero);
      else {
        _e.set(-p.pitch, p.yaw, 0, 'YXZ');
        _q.setFromEuler(_e);
        _v.set(0, 0.15, -0.12).applyQuaternion(_q);
        _p.set(hx + _v.x, hy + _v.y - 0.05, hz + _v.z);
        _s.setScalar(0.035);
        this.tally.setMatrixAt(k, _m.compose(_p, _q.identity(), _s));
      }
      const glow = this.tally.geometry.attributes.instanceGlow;
      const c = p.state === 3 ? ON_AIR : p.state === 2 ? READY : null;
      const g = p.state === 3 ? 12 : 6;
      glow.setXYZ(k, c ? c.r * g : 0.02, c ? c.g * g : 0.02, c ? c.b * g : 0.02);
    }
    this.trails(t);
    this.boxes.instanceMatrix.needsUpdate = true;
    this.tubes.instanceMatrix.needsUpdate = true;
    this.tally.instanceMatrix.needsUpdate = true;
    this.tally.geometry.attributes.instanceGlow.needsUpdate = true;
  }

  railIndex(k, side, i) {
    return (k * 2 + side) * this.railSegs + i;
  }

  bridgeIndex(k, side, i) {
    const R = this.crew.robots.length;
    return R * 2 * this.railSegs + (k * 2 + side) * this.bridgeSegs + i;
  }

  lampIndex(k, i) {
    const R = this.crew.robots.length;
    return R * 2 * (this.railSegs + this.bridgeSegs) + k * 2 + i;
  }

  /**
   * Traînées des robots en route (état 1 : chariot et pont qui roulent, mât remonté) : les
   * segments des chemins de roulement sous le pont, et ceux du pont sous le chariot,
   * s'allument à son passage et s'éteignent en TRAIL secondes. Lampe sous le chariot et
   * collier au bas du mât : allumés en route et pendant la descente (prêt), éteints à l'antenne.
   */
  trails(t) {
    const crew = this.crew;
    const o = crew.options;
    const S = this.strips;
    const g = this.glow;
    const n1 = (t - crew.tStart) / o.step;
    const back = Math.ceil(TRAIL / o.step);
    for (let k = 0; k < crew.robots.length; k++) {
      const r = crew.robots[k];
      const T = r.track;
      const p = robotAt(crew, k, t);
      // Chemins de roulement : z du pont.
      g.fill(0);
      const mark = (v, half, i0, count, w) => {
        const a = Math.max(0, Math.floor((v - half - i0) / SEG));
        const b = Math.min(count - 1, Math.floor((v + half - i0) / SEG));
        for (let i = a; i <= b; i++) g[i] = Math.max(g[i], w);
      };
      const samples = (fn) => {
        for (let j = 0; j <= back; j++) {
          const n = Math.floor(n1) - j;
          if (n < 0 || n >= crew.N) continue;
          if (T[n * 8 + 7] !== 1) continue;
          const age = t - (crew.tStart + n * o.step);
          if (age < 0 || age > TRAIL) continue;
          const w = (1 - age / TRAIL) ** 2;
          fn(n * 8, w);
        }
      };
      samples((a, w) => mark(T[a], 0.45, this.z0, this.railSegs, w));
      for (let side = 0; side < 2; side++)
        for (let i = 0; i < this.railSegs; i++) S.setColorAt(this.railIndex(k, side, i), this._c.copy(TRAVEL).multiplyScalar(g[i]).add(STRIP_IDLE));
      // Pont : x du chariot ; les segments suivent le pont.
      g.fill(0);
      const x0 = -this.railX;
      samples((a, w) => mark(T[a + 1], 0.3, x0, this.bridgeSegs, w));
      for (let side = 0; side < 2; side++) {
        const z = p.bridgeZ + (side ? 1 : -1) * (o.bridgeD / 2 + 0.005);
        for (let i = 0; i < this.bridgeSegs; i++) {
          const idx = this.bridgeIndex(k, side, i);
          _p.set(x0 + (i + 0.5) * SEG, r.level - 0.3, z);
          _s.set(SEG * 0.8, 0.14, 0.012);
          S.setMatrixAt(idx, _m.compose(_p, _q.identity(), _s));
          S.setColorAt(idx, this._c.copy(TRAVEL).multiplyScalar(g[i]).add(STRIP_IDLE));
        }
      }
      // Lampe sous le chariot, collier au bas du mât.
      const on = p.state === 1 ? 1 : p.state === 2 ? 0.6 : 0;
      _p.set(p.trolleyX + 0.19, r.level - 0.79, p.bridgeZ);
      _s.set(0.16, 0.03, 0.3);
      S.setMatrixAt(this.lampIndex(k, 0), _m.compose(_p, _q.identity(), _s));
      S.setColorAt(this.lampIndex(k, 0), this._c.copy(TRAVEL).multiplyScalar(on).add(STRIP_IDLE));
      _p.set(p.trolleyX, p.elbowY + 0.13, p.bridgeZ);
      _s.set(0.26, 0.05, 0.26);
      S.setMatrixAt(this.lampIndex(k, 1), _m.compose(_p, _q.identity(), _s));
      S.setColorAt(this.lampIndex(k, 1), this._c.copy(TRAVEL).multiplyScalar(on).add(STRIP_IDLE));
    }
    S.instanceMatrix.needsUpdate = true;
    S.instanceColor.needsUpdate = true;
  }

  /** Boîte i : centre, dimensions, lacet, tangage (autour du centre décalé de `lift` en hauteur). */
  box(i, x, y, z, w, h, d, yaw = 0, pitch = 0, lift = 0) {
    _e.set(-pitch, yaw, 0, 'YXZ');
    _q.setFromEuler(_e);
    _p.set(x, y + lift, z);
    _s.set(w, h, d);
    this.boxes.setMatrixAt(i, _m.compose(_p, _q, _s));
  }
}
