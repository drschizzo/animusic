// La lumière des notes : chaque note qui sonne est une vraie source, de la forme de la pièce qui la produit (un tuyau,
// une corde, une lame), et elle éclaire ce qui l'entoure.
//
// Une lampe de three par note coûterait un calcul de plus à chaque pixel de la scène ; il y en avait donc une seule par
// instrument, et de loin un passage à cent notes par seconde ne changeait rien à l'image. Ici les sources sont dessinées
// après la scène : une boîte autour de chacune, qui relit la profondeur et le relief de l'image et n'éclaire que les
// pixels à sa portée (éclairage différé). Un seul appel de rendu, quel que soit le nombre de notes.
//
// Trois effets, tenus à part :
//   - ce qui entoure la pièce reçoit sa lumière, selon la distance, l'orientation et la matière ;
//   - un métal poli en renvoie le reflet, long comme la pièce : le laiton d'à côté s'allume d'un trait de sa couleur ;
//   - la pièce elle-même se teinte (alpha) : en plein jour, une lueur ajoutée à du papier blanc ou à du laiton au soleil
//     ne se voit pas ; sa couleur, elle, se voit partout, et garde les ombres et les reflets de la matière.

import { BackSide, BoxGeometry, CustomBlending, InstancedBufferAttribute, InstancedMesh, Matrix4, NodeMaterial, OneFactor, Quaternion, Scene, Vector3 } from 'three/webgpu';
import { Fn, If, clamp, dot, exp, float, getViewPosition, instancedDynamicBufferAttribute, length, luminance, max, min, mix, normalize, pass, renderGroup, screenSize, screenUV, sin, smoothstep, step, uniform, vec4 } from 'three/tsl';

const COUNT = 640; // notes éclairées à la fois (les billes de la chute finale en prennent la moitié)
const REACH = 0.95; // (m) portée
const SIZE = 0.13; // (m) distance à laquelle la source perd la moitié de sa force
const ATTACK = 9; // (1/s) l'éclat de l'attaque s'éteint, la note tenue reste
const GLINT = 1.1; // force du reflet dans les métaux
const PURE = 1.35; // saturation
const THIN = 0.02; // (m) rayon sous lequel la pièce est une corde ou une lame : de loin, on n'en voit que la vibration
const HELD = 0.42; // part de lumière d'une note tenue, une fois l'attaque passée

const UP = new Vector3(0, 1, 0);
const [a, b, d, s] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
const q = new Quaternion();
const m = new Matrix4();

const from = new InstancedBufferAttribute(new Float32Array(COUNT * 4), 4); // un bout de la pièce, son rayon
const to = new InstancedBufferAttribute(new Float32Array(COUNT * 4), 4); // l'autre bout, la part de teinte
const hue = new InstancedBufferAttribute(new Float32Array(COUNT * 4), 4); // couleur × force, portée

/** Réglages du monde affiché (voir `note`, core/theme.js) et de la prise de vue (voir PostFX.render). */
export const noteGain = {
  glow: uniform(1).setGroup(renderGroup), // lumière reçue alentour
  body: uniform(1).setGroup(renderGroup), // lumière propre de la pièce
  tint: uniform(1).setGroup(renderGroup), // part de sa matière qui prend la couleur
  room: uniform(1).setGroup(renderGroup), // ce qui reste de la lumière du lieu
};

// De près, la bille, sa lampe et la corde qui plie suffisent à montrer la note ; de loin, il ne reste que la lumière.
const NEAR = { glow: 0.5, body: 0.34, tint: 0.4 };
const FAR = { glow: 2.4, body: 3.3, tint: 1 }; // (la pièce frappée d'abord : tout l'étage baignait dans sa couleur)
const DUSK = 0.4; // plan large, passage nourri : part de la lumière du lieu qui se retire, pour laisser voir celle des notes
const CROWD = 5; // somme des forces où la lumière du lieu a fait la moitié du chemin
const FULL = 2.6; // lumière d'une foule de notes au même endroit : elle s'en approche sans la passer
const EBB = 0.9; // (s) elle suit la musique lentement : une phrase, jamais une note

/** Recul de la prise de vue : 0 de près, 1 en plan large. */
export function wideness(distance) {
  const x = Math.min(1, Math.max(0, (distance - 5) / 9));
  return x * x * (3 - 2 * x);
}

let crowd = 0; // force de tout ce qui sonne, lissée
let last = 0;

/** Force des notes à `distance` (m) du sujet, à l'instant réel `wall` ; `look` : ce que le monde en change (core/theme.js, `look.note`). */
export function setNoteGain(distance, wall, look = {}) {
  const wide = wideness(distance);
  for (const key of ['glow', 'body', 'tint']) noteGain[key].value = (NEAR[key] + (FAR[key] - NEAR[key]) * wide) * (look[key] ?? 1);
  const dt = Math.min(0.1, Math.max(0, wall - last));
  last = wall;
  crowd += (total - crowd) * (1 - Math.exp(-dt / EBB));
  noteGain.room.value = 1 - (look.dusk ?? DUSK) * wide * (crowd / (crowd + CROWD));
}

let mesh = null;
let n = 0;
let total = 0;

/** Force d'une note `since` secondes après son attaque : un éclat franc, puis une tenue ; une note répétée se relance. */
export const ringing = (level, since) => level * (HELD + (1 - HELD) * Math.exp(-ATTACK * Math.max(0, since)));

export const noteLight = {
  /** Début d'image. */
  begin() {
    n = 0;
    total = 0;
  },

  awake: 1, // ce qui reste des lampes des instruments quand tout s'éteint (chute finale)

  /**
   * Une pièce sonne.
   * @param object repère des points
   * @param p, r bouts de la pièce ([x, y, z]) ; `radius` son rayon (m)
   * @param color couleur de sa voix ; `force` 0..1 (voir ringing)
   * @param reach (m) portée
   * @param tint part de la pièce qui prend la couleur (0 : elle ne fait qu'éclairer ; négative : sa propre lumière est déjà dans l'image)
   */
  add(object, p, r, radius, color, force, tint = 1, reach = REACH) {
    if (tint >= 0) force *= noteLight.awake;
    if (force < 0.012 || n >= COUNT || !color) return;
    a.set(p[0], p[1], p[2]).applyMatrix4(object.matrixWorld);
    b.set(r[0], r[1], r[2]).applyMatrix4(object.matrixWorld);
    from.setXYZW(n, a.x, a.y, a.z, radius);
    to.setXYZW(n, b.x, b.y, b.z, tint < 0 ? -1 : tint * Math.min(1, force * 1.5));
    // À force égale, un violet ou un bleu paraît trois fois plus sombre qu'un jaune : chaque voix reçoit le même éclat.
    const gray = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
    const even = force / (0.3 + gray);
    // (Un peu plus saturée que la peinture : la courbe de tons pâlit ce qui est vif.)
    const deep = (c) => Math.max(0, gray + (c - gray) * PURE) * even;
    hue.setXYZW(n, deep(color.r), deep(color.g), deep(color.b), reach);
    if (tint > 0) total += force; // (ce qui sonne, pas les billes en vol)
    if (mesh) {
      d.subVectors(b, a);
      const len = d.length();
      if (len > 1e-5) q.setFromUnitVectors(UP, d.divideScalar(len));
      else q.identity();
      const wide = 2 * (reach + radius);
      mesh.setMatrixAt(n, m.compose(a.add(b).multiplyScalar(0.5), q, s.set(wide, len + wide, wide)));
    }
    n++;
  },

  /** Fin d'image. */
  end() {
    if (!mesh) return;
    // Jamais vide : un maillage sans instance ne serait pas compilé au chargement, et la première note figerait l'image.
    if (!n) mesh.setMatrixAt(0, m.makeScale(0, 0, 0));
    mesh.count = Math.max(1, n);
    mesh.instanceMatrix.needsUpdate = from.needsUpdate = to.needsUpdate = hue.needsUpdate = true;
  },
};

/**
 * Passe des sources. Rend { node, apply } : `apply(couleur)` donne l'image éclairée par les notes.
 * @param depthAt, normalAt, albedoAt, glossAt (reflet, rugosité) lectures de la passe de scène ; `u` uniformes de la caméra (postfxNodes.js)
 */
export function noteLightPass(camera, { depthAt, normalAt, albedoAt, glossAt, u }) {
  const material = new NodeMaterial();
  Object.assign(material, { side: BackSide, depthTest: false, depthWrite: false, transparent: true, fog: false, lights: false, toneMapped: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneFactor });
  const [A, B, C] = [from, to, hue].map((buffer) => instancedDynamicBufferAttribute(buffer, 'vec4').toVarying());
  material.fragmentNode = Fn(() => {
    const at = screenUV;
    const z = depthAt(at).toVar();
    const p = u.cameraWorld.mul(vec4(getViewPosition(at, z, u.projectionInverse), 1)).xyz.toVar();
    // Point de la pièce le plus proche : elle éclaire de toute sa longueur.
    const along = B.xyz.sub(A.xyz).toVar();
    const h = clamp(dot(p.sub(A.xyz), along).div(max(dot(along, along), 1e-6)), 0, 1);
    const way = A.xyz.add(along.mul(h)).sub(p).toVar();
    const far = length(way).toVar();
    const solid = vec4(0).toVar();
    // Hors de portée, rien de tout cela ne compte : la boîte d'une note couvre bien plus de décor lointain que de pièces éclairées.
    const gap = max(far.sub(A.w), 0).toVar();
    If(gap.lessThan(C.w).and(z.lessThan(0.9999999)), () => {
      const facing = u.cameraWorld.mul(vec4(normalAt(at), 0)).xyz.toVar();
      const albedo = albedoAt(at).toVar();
      // (Une corde déborde d'elle-même en vibrant. Un pavillon, non : à ce compte, sa teinte faisait un disque sur le bois derrière lui.)
      const over = smoothstep(0.03, 0.08, A.w).toVar();
      const own = smoothstep(A.w.mul(mix(1.7, 1.08, over)).add(0.012), A.w.mul(mix(1.12, 0.94, over)).add(0.004), far).toVar();
      // Autour : la distance se compte depuis la surface de la pièce, et la lumière s'éteint pour de bon au bout de sa portée.
      const edge = float(1).sub(gap.div(C.w).pow(2)).max(0).toVar();
      const fall = edge.mul(edge).div(gap.div(SIZE).pow(2).add(1));
      // (Une source longue enveloppe ce qu'elle éclaire : l'incidence n'y tombe jamais d'un coup à zéro.)
      const turned = dot(facing, way.div(max(far, 1e-4))).mul(0.8).add(0.2).max(0);
      const around = C.rgb.mul(fall).mul(turned).mul(albedo.add(0.07)).mul(noteGain.glow).mul(0.8).mul(own.oneMinus());
      // Reflet : le point de la source le plus proche du rayon réfléchi, élargi par la rugosité (une source longue fait un trait).
      const eye = normalize(u.eye.sub(p)).toVar();
      const gloss = glossAt(at).toVar();
      const r = facing.mul(dot(facing, eye).mul(2)).sub(eye).toVar();
      const near = A.xyz.sub(p).toVar();
      const rd = dot(r, along).toVar();
      const slide = clamp(dot(r, near).mul(rd).sub(dot(near, along)).div(max(dot(along, along).sub(rd.mul(rd)), 1e-5)), 0, 1);
      const seen_ = near.add(along.mul(slide)).toVar();
      const aside = r.mul(dot(seen_, r)).sub(seen_).toVar();
      const hit = normalize(seen_.add(aside.mul(clamp(A.w.div(max(length(aside), 1e-5)), 0, 1))));
      const soft = max(gloss.a.mul(gloss.a), 0.03).toVar();
      const shine = exp(dot(r, hit).oneMinus().div(soft.mul(soft).mul(0.9)).negate()).div(soft.mul(5).add(0.25));
      const mirrored = C.rgb.mul(gloss.rgb).mul(shine).mul(edge).mul(noteGain.glow).mul(GLINT).mul(own.oneMinus());
      // La pièce : plus vive de face que sur ses bords, comme une lanterne ou une ampoule dépolie, pas un aplat.
      const front = dot(facing, eye).max(0).mul(0.65).add(0.35);
      // (Une grande pièce, pavillon ou peau, rayonne moins par surface et reste vive en son cœur : toute égale, c'était une pastille.)
      const large = smoothstep(0.03, 0.11, A.w).toVar();
      const heart = mix(float(1), exp(far.div(A.w.max(0.01)).pow(2).mul(-2.2)).mul(0.75).add(0.16), large).toVar();
      const body = C.rgb.mul(step(0, B.w)).mul(front).mul(luminance(albedo).mul(0.6).add(0.4)).mul(noteGain.body).mul(own).mul(heart)
        // (Une peau, une cymbale : grandes et claires, elles prennent déjà la teinte ; ajoutée en plein, leur lueur les brûlait au blanc.)
        .mul(mix(float(1), float(1).div(luminance(albedo).mul(2.2).add(1)), large));
      solid.assign(vec4(around.add(mirrored).add(body), own.mul(B.w.max(0)).mul(noteGain.tint).mul(large.mul(-0.42).add(1))));
    });
    // Corde qui vibre : l'œil en voit le fuseau, large au milieu. Il est là où le regard passe au plus près d'elle, si rien
    // ne la cache, et ne descend pas sous deux pixels : plus fine, elle disparaissait à l'image avec sa note.
    If(A.w.lessThan(THIN), () => {
      const ray = getViewPosition(at, float(0.5), u.projectionInverse);
      const dir = u.cameraWorld.mul(vec4(ray.normalize(), 0)).xyz.toVar();
      const w = u.eye.sub(A.xyz).toVar();
      const bb = dot(dir, along).toVar();
      const cc = max(dot(along, along), 1e-6).toVar();
      const e = dot(along, w);
      const k = clamp(e.sub(bb.mul(dot(dir, w))).div(max(cc.sub(bb.mul(bb)), 1e-6)), 0, 1).toVar();
      const spot = A.xyz.add(along.mul(k)).toVar();
      const reach = dot(spot.sub(u.eye), dir).toVar();
      const off = length(u.eye.add(dir.mul(reach)).sub(spot));
      const pixel = reach.mul(u.projectionInverse.element(1).element(1)).div(screenSize.y);
      const wide = pixel.mul(1.1).add(sin(k.mul(Math.PI)).mul(0.011).mul(min(1, max(C.r, max(C.g, C.b))))).add(A.w.mul(0.5));
      const depth = getViewPosition(at, z, u.projectionInverse).z.negate();
      const seen = smoothstep(-0.12, 0.02, depth.sub(dot(spot.sub(u.eye), u.cameraWorld.mul(vec4(0, 0, -1, 0)).xyz)));
      const veil = exp(off.div(wide).pow(2).negate()).mul(seen).toVar();
      solid.addAssign(vec4(C.rgb.mul(noteGain.body).mul(0.8), noteGain.tint.mul(0.8).mul(min(1, B.w.mul(1.4)))).mul(veil));
    });
    return solid;
  })();
  mesh = new InstancedMesh(new BoxGeometry(1, 1, 1), material, COUNT);
  mesh.frustumCulled = false;
  mesh.count = 1;
  mesh.setMatrixAt(0, m.makeScale(0, 0, 0));
  const scene = new Scene();
  scene.add(mesh);
  const node = pass(scene, camera, { samples: 0, depthBuffer: false });
  node.name = 'lumière des notes';
  // Fond vraiment vide : l'alpha porte la teinte, et le fond par défaut du moteur est opaque.
  const draw = node.updateBefore.bind(node);
  node.updateBefore = (frame) => {
    const { renderer } = frame;
    const kept = renderer.getClearAlpha();
    renderer.setClearAlpha(0);
    draw(frame);
    renderer.setClearAlpha(kept);
  };
  const light = node.getTextureNode();
  const apply = (image, at) => {
    const l = light.sample(at).toVar();
    // Vingt notes voisines s'ajoutaient jusqu'au blanc : la somme est pliée, à teinte égale.
    l.rgb.divAssign(max(l.r, max(l.g, l.b)).div(FULL).add(1));
    const top = max(l.r, max(l.g, l.b)).toVar();
    const voice = l.rgb.div(max(top, 1e-4)).pow(1.5);
    // Teinte par produit : la pièce garde son modelé. (À clarté presque égale : un bleu ou un violet la noircirait.)
    const dyed = image.mul(voice.add(0.06)).mul(float(1).div(luminance(voice).add(0.35)).min(1.7));
    return mix(image.mul(noteGain.room), dyed, l.a.min(1).mul(0.8)).add(l.rgb);
  };
  return { node, apply };
}
