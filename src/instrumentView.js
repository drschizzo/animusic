import * as THREE from 'three';
import { attachRow } from './ballRowView.js';

/**
 * Base des vues d'instruments posés sur une rangée (cordes, tubes, cloches, claviers…) :
 * modèle, couleurs des pistes, groupe placé et orienté selon le modèle (`origin`, `yaw`).
 */
export class InstrumentView {
  constructor(model, trackColors, parent) {
    this.model = model;
    this.trackColors = trackColors;
    const g = (this.group = new THREE.Group());
    if (model.origin) g.position.set(...model.origin);
    g.rotation.y = model.yaw ?? 0;
    parent.add(g);
  }

  /** Rangée de billes (style billes, voir ballRowView.js) ; `look` : métaux du circuit. */
  attachRow(look) {
    attachRow(this, this.model, this.trackColors, this.group, look);
  }
}
