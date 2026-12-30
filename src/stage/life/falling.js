// Ce qui tombe en nombre : la pluie (omen.js), les gouttes des consoles (drips.js).

import * as THREE from 'three';
import { instancedBufferAttribute, uniform } from 'three/tsl';
import { nodes } from '../../render/gpu.js';

/** Des grains qui tombent, posés dans le shader d'après l'heure du morceau. `place(s, clock, level)` : s = (x, z, taille, hasard). */
export class Falling {
  constructor(name, geometry, count, paint, place) {
    this.seeds = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
    this.clock = { value: uniform(-1e3), past: uniform(-1e3), level: uniform(0) };
    const s = instancedBufferAttribute(this.seeds);
    const material = nodes.grains(() => paint(this.clock.level, s, this.clock.value));
    material.positionNode = place(s, this.clock.value, this.clock.level);
    nodes.movedFrom(material, place(s, this.clock.past, this.clock.level));
    this.mesh = new THREE.InstancedMesh(geometry, material, count);
    const one = new THREE.Matrix4();
    for (let i = 0; i < count; i++) this.mesh.setMatrixAt(i, one);
    Object.assign(this.mesh, { frustumCulled: false, castShadow: false, name });
    this.count = count;
  }

  /** @param again faute de places, on repasse par les mêmes */
  fill(items, again = true) {
    for (let i = 0; i < this.count; i++) this.seeds.array.set(items[again ? i % Math.max(1, items.length) : i] ?? [0, -90, 0, 0], i * 4);
    this.seeds.needsUpdate = true;
  }

  update(t, level) {
    const { value, past } = this.clock;
    past.value = Math.abs(t - value.value) < 0.25 ? value.value : t;
    value.value = t;
    this.clock.level.value = level;
    this.mesh.visible = level > 0.002;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
