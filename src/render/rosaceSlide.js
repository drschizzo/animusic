// Ce que le contre-jour devient en traversant la rosace : blanc autour d'elle, noir derrière son plateau, et la couleur
// de chaque bille posée. C'est une diapositive, prise à chaque image depuis le projecteur ; il la projette (three,
// `light.map`) sur la machine et sur le sol, et la brume la lit aussi (postfxNodes.js) : son canal alpha dit la part de
// lumière qui s'y voit, faible autour de la roue, où un voile blanc noierait ses couleurs. Le vitrail et sa lumière sont
// donc toujours d'accord, où que soit la lampe et quel que soit l'angle de la roue.

import * as THREE from 'three';
import { rosaceSlide } from './rosaceNodes.js';

export class RoseSlide {
  constructor(renderer) {
    this.renderer = renderer;
    this.target = new THREE.RenderTarget(1024, 1024, { type: THREE.HalfFloatType, depthBuffer: false, samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    this.target.texture.name = 'rosace projetée';
    this.scene = new THREE.Scene();
    this.scene.matrixWorldAutoUpdate = false;
    this.black = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false, toneMapped: false, depthTest: false, side: THREE.DoubleSide });
    this.view = null;
    this.blank = false; // la diapositive est-elle déjà toute blanche ?
  }

  get texture() {
    return this.target.texture;
  }

  /** @param view RosaceView, ou null : le projecteur éclaire sans rien traverser */
  show(view) {
    if (this.view === view) return;
    this.view = view;
    this.blank = false;
    this.scene.clear();
    this.plate?.geometry.dispose();
    this.beads?.material.dispose(); // (sa géométrie est celle de la vue)
    this.plate = this.beads = null;
    /** Plan de la roue, face à la salle : normale et distance (monde). */
    this.plane = null;
    if (!view) return;
    view.group.updateWorldMatrix(true, false);
    const n = new THREE.Vector3(0, 0, 1).transformDirection(view.group.matrixWorld);
    this.plane = new THREE.Vector4(n.x, n.y, n.z, n.dot(new THREE.Vector3().setFromMatrixPosition(view.group.matrixWorld)));
    const { R, options: o } = view.model;
    this.plate = new THREE.Mesh(new THREE.CircleGeometry(R + 0.04, 160).translate(0, 0, o.face), this.black);
    this.beads = new THREE.Mesh(view.cups.geometry, rosaceSlide(view.u));
    this.beads.renderOrder = 1;
    for (const m of [this.plate, this.beads]) {
      m.matrixAutoUpdate = false;
      m.frustumCulled = false;
      this.scene.add(m);
    }
  }

  /** Prend la diapositive depuis `light` (ses matrices d'ombre). */
  take(light) {
    const { renderer, view } = this;
    if (!view && this.blank) return;
    if (view) {
      light.updateMatrixWorld();
      light.target.updateMatrixWorld();
      light.shadow.updateMatrices(light);
      for (const m of [this.plate, this.beads]) m.matrixWorld.copy(view.wheel.matrixWorld);
    }
    renderer.getClearColor(this._clear ??= new THREE.Color());
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0xffffff, view ? 0.08 - 0.06 * view.u.uVeil.value.x : 1); // (la couleur est multipliée par l'alpha : un peu de lampe passe autour de la roue, presque rien à la finale)
    const [before, mrt, mapping] = [renderer.getRenderTarget(), renderer.getMRT(), renderer.toneMapping];
    renderer.setMRT(null);
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, light.shadow.camera);
    renderer.setRenderTarget(before);
    renderer.setMRT(mrt);
    renderer.setClearColor(this._clear, alpha);
    renderer.toneMapping = mapping;
    this.blank = !view;
  }
}
