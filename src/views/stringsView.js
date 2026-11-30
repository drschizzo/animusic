import * as THREE from 'three';
import { InstrumentView } from './instrumentView.js';
import { carrierPose, stringVibration } from '../models/strings.js';
import { mat, fx } from '../render/materials.js';
import { rod, plinth, roundedBox, V } from './parts.js';

/** Rendu de la basse à cordes pincées (voir strings.js). */
export class StringsView extends InstrumentView {
  constructor(model, trackColors, parent) {
    super(model, trackColors, parent);
    const o = model.options;
    const g = this.group;

    // Basse : châssis laqué sombre ; cordes pincées (guitare, shamisen, harpe) : bois clair.
    // Facture de l'instance (voir STRING_VARIANTS) : 1 acier brossé, laiton et cordes filées
    // d'acier ; 2 bois sombre, garnitures chromées.
    const finish = (model.variant ?? 0) % 3;
    const plucked = model.style === 'plucked';
    const frame = [plucked ? mat.wood(0x9a5a28) : mat.lacquer(0x1a0d10, 0.3), mat.gunmetal(), mat.wood(plucked ? 0x4a2412 : 0x6b2c16)][finish];
    const chrome = mat.chrome();
    const gold = [mat.gold(), mat.brass(), mat.chrome()][finish];
    const stringMat = finish === 1 ? mat.machined : mat.copper;
    const dark = mat.gunmetal();
    const strings = model.strings;
    const x0 = strings[0].x - 0.3;
    const x1 = strings[strings.length - 1].x + 0.3;
    const topL = o.bottom + strings[0].length;
    const topR = o.bottom + strings[strings.length - 1].length;

    // Avec les billes, le socle s'avance jusque sous la rampe des buses.
    const row = model.row;
    const front = row ? row.extent.maxZ + 0.25 : 0.95;
    // Avec les billes, le socle s'arrête aux montants : les machines de bout de rangée sont à côté.
    const baseW = row ? x1 - x0 + 0.1 : model.width + 0.5;
    const base = plinth(baseW, front + 0.55, 0.12, { color: [0x3dc6ff, 0x8f7bff, 0x49d8ff][finish] });
    base.group.position.x = row ? (x0 + x1) / 2 : 0;
    base.group.position.z = (front - 0.55) / 2;
    this.led = base.led;
    g.add(base.group);

    const form = model.form ?? 'harp';
    if (form === 'fan') this.buildFan(g, strings, { frame, gold, x0, x1 });
    else {
    // Châssis en forme de harpe : chevalet bas, poutre haute inclinée, deux montants.
    g.add(rod(V(x0, o.bottom - 0.05), V(x1, o.bottom - 0.05), 0.07, frame, 20));
    // Poutre haute : droite, ou cintrée en suivant le haut des cordes (profil `arch`).
    if ((o.arch ?? 1) === 1) g.add(rod(V(x0, topL + 0.05), V(x1, topR + 0.05), 0.07, frame, 20));
    else {
      // Le joug passe sur la tête de chaque corde (resserrées au-dessus du milieu pour un éventail).
      const tops = [V(x0, topL + 0.05), ...strings.map((s) => (s.fan ? V(s.ends[1][0], s.ends[1][1] + 0.05) : V(s.x, o.bottom + s.length + 0.05))), V(x1, topR + 0.05)].sort((a, b) => a.x - b.x);
      // Machine fusionnée : entre deux sections, un montant ; le joug passe sur sa tête.
      for (const [i, sec] of (model.sections ?? []).entries()) {
        if (!i) continue;
        const prev = model.sections[i - 1];
        const xb = (prev.x1 + sec.x0) / 2;
        const near = strings.filter((s) => Math.abs(s.x - xb) < 0.6);
        const yb = o.bottom + Math.max(...near.map((s) => s.length), 0.5) + 0.12;
        tops.splice(tops.findIndex((p) => p.x > xb), 0, V(xb, yb));
        g.add(rod(V(xb, 0.1), V(xb, yb), 0.07, frame, 16));
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 10), gold);
        cap.position.set(xb, yb, 0);
        g.add(cap);
      }
      // Section couchée : un chevalet en biais tient le bout gauche des cordes empilées, et
      // s'appuie sur le chevalet bas ; à droite, elles sont tendues sur un montant.
      for (const sec of model.sections ?? []) {
        if (sec.orient === 'fan') {
          // Éventail : un chevalet juste sous la frappe, sur deux colonnes posées sur le chevalet bas.
          const own = strings.filter((s) => s.x >= sec.x0 - 1e-6 && s.x <= sec.x1 + 1e-6);
          const by = own[0].ends[0][1] - 0.05;
          const bx0 = Math.min(...own.map((s) => s.ends[0][0]));
          const bx1 = Math.max(...own.map((s) => s.ends[0][0]));
          g.add(rod(V(bx0, by, -0.02), V(bx1, by, -0.02), 0.05, frame, 16));
          for (const xc of [bx0 + 0.12, bx1 - 0.12]) g.add(rod(V(xc, o.bottom - 0.05, -0.06), V(xc, by, -0.06), 0.04, frame, 12));
          continue;
        }
        if (sec.orient !== 'flat') continue;
        const own = strings.filter((s) => s.x >= sec.x0 - 1e-6 && s.x <= sec.x1 + 1e-6);
        const lo = V(...own[0].ends[0], -0.06);
        const hi = V(...own[own.length - 1].ends[0], -0.06);
        g.add(rod(lo.clone().setY(o.bottom - 0.05), lo, 0.045, frame, 12));
        g.add(rod(lo, hi.clone().setY(hi.y + 0.12), 0.04, frame, 14));
        // (à droite : le montant entre deux sections, ou celui du bout du châssis)
      }
      const beam = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(tops), 8 * tops.length, 0.07, 20), frame);
      beam.castShadow = beam.receiveShadow = true;
      const caps = [x0, x1].map((x, i) => {
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.07, 20, 12), frame);
        cap.position.copy(tops[i ? tops.length - 1 : 0]);
        return cap;
      });
      g.add(beam, ...caps);
    }
    if (form === 'lyre') {
      // Lyre : deux bras qui montent du socle et se recourbent vers le joug.
      for (const [x, top, sx] of [
        [x0, topL, 1],
        [x1, topR, -1],
      ]) {
        const curve = new THREE.CatmullRomCurve3([V(x, 0.1), V(x - sx * 0.05, (top + 0.1) * 0.35), V(x + sx * 0.02, (top + 0.1) * 0.75), V(x + sx * 0.14, top + 0.12)]);
        const arm = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.075, 16), frame);
        arm.castShadow = arm.receiveShadow = true;
        g.add(arm);
      }
    } else {
      g.add(rod(V(x0, 0.1), V(x0, topL + 0.12), 0.085, frame, 20));
      g.add(rod(V(x1, 0.1), V(x1, topR + 0.12), 0.085, frame, 20));
    }
    for (const [x, y] of [
      [x0, topL + 0.13],
      [x1, topR + 0.13],
    ]) {
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.12, 24, 16), gold);
      finial.position.set(x, y, 0);
      finial.castShadow = true;
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.022, 8, 24), gold);
      collar.rotation.x = Math.PI / 2;
      collar.position.set(x, o.bottom + 0.12, 0);
      if (form === 'lyre') finial.position.x += x === x0 ? 0.14 : -0.14;
      g.add(finial, collar);
    }
    }

    // Cordes : âme métallique + enveloppe floue qui s'élargit quand la corde vibre.
    const blurGeo = new THREE.LatheGeometry(
      Array.from({ length: 17 }, (_, i) => new THREE.Vector2(Math.sin((Math.PI * i) / 16), i / 16 - 0.5)),
      16,
    );
    const pegGeo = new THREE.SphereGeometry(0.035, 12, 8);
    this.stringViews = strings.map((s) => {
      const r = 0.022 - 0.01 * s.u;
      const coreMat = stringMat();
      coreMat.emissive = new THREE.Color(0x000000);
      if (s.type === 'bell') return this.addBell(g, s, gold);
      // La corde va d'un bout à l'autre (verticale, ou inclinée dans l'éventail).
      const [a, b] = (s.ends ?? [[s.x, o.bottom], [s.x, o.bottom + s.length]]).map(([x, y]) => V(x, y));
      const len = a.distanceTo(b);
      const tilt = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      const core = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 10), coreMat);
      core.position.copy(a).add(b).multiplyScalar(0.5);
      core.quaternion.copy(tilt);
      const blurMat = mat.light(0x000000);
      const blur = fx(new THREE.Mesh(blurGeo, blurMat));
      blur.position.copy(core.position);
      blur.quaternion.copy(tilt);
      blur.scale.set(0.001, len, 0.001);
      core.castShadow = true;
      g.add(core, blur);
      for (const p of [a, b]) {
        const peg = new THREE.Mesh(pegGeo, gold);
        peg.position.copy(p);
        g.add(peg);
      }
      return { s, coreMat, blur, blurMat };
    });

    this._c = new THREE.Color();
    if (row) {
      this.carrierViews = [];
      this.attachRow([{}, { pipe: 'gunmetal', horn: 'chrome' }, { pipe: 'copper', horn: 'brass' }][finish]);
      return;
    }

    // Rail des chariots, devant les cordes (côté +z).
    const railZ = 0.45;
    g.add(rod(V(x0, o.pickY, railZ), V(x1, o.pickY, railZ), 0.035, mat.steel()));
    g.add(rod(V(x0, 0.1, railZ), V(x0, o.pickY, railZ), 0.03, dark));
    g.add(rod(V(x1, 0.1, railZ), V(x1, o.pickY, railZ), 0.03, dark));

    this.carrierViews = model.carriers.map(() => {
      const c = new THREE.Group();
      const body = roundedBox(0.22, 0.17, 0.17, 0.035, mat.shell());
      body.position.z = railZ;
      const eyeMat = mat.glow(0x3dc6ff, 2);
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.02, 0.012), eyeMat);
      eye.position.set(0, 0.03, railZ + 0.085);
      const armLen = railZ - 0.05;
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, armLen, 8), chrome);
      arm.rotation.x = Math.PI / 2;
      arm.position.z = railZ - armLen / 2;
      const pickMat = mat.glow(0xffffff, 0.2);
      const pick = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.1, 3), pickMat);
      pick.rotation.x = -Math.PI / 2; // pointe vers les cordes
      pick.scale.z = 0.3;
      c.add(body, eye, arm, pick);
      c.position.y = o.pickY;
      g.add(c);
      return { c, pickMat, eyeMat };
    });
    this._c = new THREE.Color();
  }

  /**
   * Cloche couchée (section couchée d'une machine fusionnée) : tube doré horizontal, tenu à
   * gauche par le chevalet en biais et à droite par le montant, chacun par une broche.
   */
  addFlatBell(g, s, gold) {
    const b = s.bell;
    const tubeMat = mat.gold();
    tubeMat.side = THREE.DoubleSide;
    tubeMat.emissive = new THREE.Color(0x000000);
    const len = b.x1 - b.x0;
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(b.radius, b.radius, len, 24, 1, true), tubeMat);
    tube.rotation.z = Math.PI / 2;
    tube.position.set((b.x0 + b.x1) / 2, b.y, b.z);
    tube.castShadow = true;
    g.add(tube);
    for (const x of [b.x0, b.x1]) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(b.radius, 0.007, 6, 24), gold);
      rim.rotation.y = Math.PI / 2;
      rim.position.set(x, b.y, b.z);
      g.add(rim);
    }
    // Broches : du tube (près de chaque bout) vers l'arrière, jusqu'au chevalet ou au montant.
    for (const x of [b.x0 + 0.03, b.x1 - 0.03]) g.add(rod(V(x, b.y, b.z - b.radius), V(x, b.y, -0.06), 0.006, mat.gunmetal(), 6));
    return { s, coreMat: tubeMat, bell: true };
  }

  /** Cloche de la harpe-carillon : tube doré suspendu au joug par un cordon, frappé de face. */
  addBell(g, s, gold) {
    const b = s.bell;
    if (b.flat) return this.addFlatBell(g, s, gold);
    const tubeMat = mat.gold();
    tubeMat.side = THREE.DoubleSide;
    tubeMat.emissive = new THREE.Color(0x000000);
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(b.radius, b.radius, b.top - b.bottom, 24, 1, true), tubeMat);
    tube.position.set(s.x, (b.top + b.bottom) / 2, b.z);
    tube.castShadow = true;
    g.add(tube);
    for (const y of [b.top, b.bottom]) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(b.radius, 0.008, 6, 24), gold);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(s.x, y, b.z);
      g.add(rim);
    }
    g.add(rod(V(s.x, b.top, b.z), V(s.x, b.hang, 0), 0.006, mat.gunmetal(), 6));
    return { s, coreMat: tubeMat, bell: true };
  }

  /**
   * Éventail : un chevalet juste sous le point de frappe, porté par trois colonnes, et une
   * couronne cintrée qui tient les têtes des cordes, resserrées au-dessus du milieu.
   */
  buildFan(g, strings, { frame, gold }) {
    const bottoms = strings.map((s) => V(...s.ends[0]));
    const tops = strings.map((s) => V(...s.ends[1]));
    const by = bottoms[0].y;
    // Le chevalet ne déborde pas des cordes, ses colonnes sont en retrait des bouts : les
    // machines de la rangée sont juste au-delà.
    const bx0 = Math.min(...bottoms.map((p) => p.x));
    const bx1 = Math.max(...bottoms.map((p) => p.x));
    g.add(rod(V(bx0, by - 0.05), V(bx1, by - 0.05), 0.06, frame, 20));
    for (const x of [bx0 + 0.3, (bx0 + bx1) / 2, bx1 - 0.3]) g.add(rod(V(x, 0.1, -0.06), V(x, by - 0.05, -0.06), 0.06, frame, 16));
    const crown = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(tops.map((p) => p.clone().setY(p.y + 0.06))), 12 * tops.length, 0.06, 16), frame);
    crown.castShadow = crown.receiveShadow = true;
    g.add(crown);
    for (const p of [tops[0], tops[tops.length - 1]]) {
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.1, 20, 12), gold);
      finial.position.copy(p).setY(p.y + 0.06);
      g.add(finial);
    }
    // Tige du chevalet à la couronne, derrière le plan des cordes (les billes frappent devant) : elle tient l'éventail.
    const apex = tops.reduce((m, p) => (p.y > m.y ? p : m), tops[0]);
    g.add(rod(V((bx0 + bx1) / 2, by, -0.12), V(apex.x, apex.y + 0.06, -0.12), 0.045, gold, 12));
    g.add(rod(V(apex.x, apex.y + 0.06, -0.12), V(apex.x, apex.y + 0.06, 0), 0.04, gold, 10));
  }

  update(t) {
    const m = this.model;
    let glow = 0;
    for (const v of this.stringViews) {
      const { amp, since, track } = stringVibration(m, v.s, t);
      const color = track >= 0 ? this.trackColors[track] : null;
      if (v.bell) {
        // Cloche : elle s'illumine au coup et s'éteint lentement.
        if (color) v.coreMat.emissive.copy(color);
        v.coreMat.emissiveIntensity = amp * 2.2;
        glow = Math.max(glow, amp);
        continue;
      }
      // Vibration visible : l'enveloppe « flou de mouvement » oscille légèrement en largeur.
      const width = amp > 0.002 ? amp * (0.07 + 0.015 * Math.sin(since * 90)) : 0.001;
      v.blur.scale.x = v.blur.scale.z = width;
      v.blur.visible = amp > 0.002;
      if (color) {
        v.blurMat.color.copy(color).multiplyScalar(Math.min(0.9, amp * 0.9));
        v.coreMat.emissive.copy(color);
        if (amp > glow) this._lit = color;
      }
      v.coreMat.emissiveIntensity = amp * 3;
      glow = Math.max(glow, amp);
    }
    // Le voyant garde la couleur de la dernière piste jouée : sa couleur par référence (elle suit le thème).
    if (this._lit) this.led.emissive.copy(this._lit);
    this.led.emissiveIntensity = 0.25 + 3 * glow;
    this.rowView?.update(t);
    m.carriers.forEach((c, i) => {
      const { x, z, sway, tilt } = carrierPose(m, c, t);
      const view = this.carrierViews[i];
      view.c.position.x = x;
      view.c.position.z = z;
      // Balancement en s'arrêtant, à-coup du médiator au pincement.
      view.c.rotation.z = -sway;
      view.c.rotation.x = tilt;
      // Le médiator s'illumine au moment du pincement.
      const strike = Math.max(0, 1 - Math.abs(z) / m.options.pickOffset) ** 4;
      view.pickMat.emissiveIntensity = 0.2 + 4 * strike;
      view.eyeMat.emissiveIntensity = 0.3 + 4 * strike;
    });
  }
}
