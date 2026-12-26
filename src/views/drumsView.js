import * as THREE from 'three';
import { armAngles, hitPulse } from '../models/drums.js';
import { creatures } from './creatureSkin.js';
import { BallPool, VELOCITY_STEP } from './ballPool.js';
import { mat, twoSided } from '../render/materials.js';
import { nodes, shared as uniforms } from '../render/gpu.js';
import { lathe, LUTHIER_WOODS, ringOf, rod, roundedBox, V } from './parts.js';
import { upperBound, springSum } from '../core/util.js';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { drumClipMic, clipMicMaterials } from './electronics.js';
import { Kit, softCylinder, softBox, softTorus, turn } from './machineKit.js';
import { buildRide, ridePaint, railPair } from './circuitView.js';
import { sweepGeometry } from './trunksView.js';
import { laneBall, laneBalls } from '../models/kitLane.js';

const UP = new THREE.Vector3(0, 1, 0);

/** Boulon d'ancrage des colonnes. */
/**
 * Coquille de tirant (x vers le dehors, y le long du fût) : un corps tourné, et par bout `reaches`
 * (m, signé) un tirant fileté qui finit par une griffe et un carré de serrage sur le cercle.
 */
function lugGeometry(reaches) {
  const body = [[0, -0.034], [0.005, -0.033], [0.0105, -0.024], [0.0085, -0.01], [0.012, 0], [0.0085, 0.01], [0.0105, 0.024], [0.005, 0.033], [0, 0.034]];
  const parts = [turn(body, { segments: 14 })];
  for (const h of reaches) {
    const s = Math.sign(h);
    parts.push(softCylinder(0.0034, 0.0034, Math.abs(h) + 0.012, 8).translate(0.009, h / 2 + s * 0.006, 0));
    parts.push(softBox(0.022, 0.012, 0.02, 0.003).translate(0.0015, h + s * 0.016, 0));
    parts.push(softCylinder(0.0052, 0.0052, 0.012, 6).translate(0.009, h + s * 0.027, 0));
  }
  return mergeGeometries(parts.map((q) => {
    const c = q.index ? q.toNonIndexed() : q.clone();
    if (!c.attributes.uv) c.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(c.attributes.position.count * 2), 2)); // (freeze.js fusionne à attributs égaux)
    return c;
  }));
}

const anchorGeo = softCylinder(0.014, 0.014, 0.01, 6);

/** Tête de vis des flasques d'articulation. */
const boltGeo = softCylinder(0.006, 0.006, 0.006, 6);

/** Segment de bras caréné le long de +x, de 0 à length. */
function linkGeometry(length, r0, r1) {
  const g = softCylinder(r1, r0, length, 20);
  g.rotateZ(-Math.PI / 2);
  g.translate(length / 2, 0, 0);
  return g;
}

/** Peau de fût : disque subdivisé en anneaux (pour pouvoir onduler). */
function headGeometry(radius) {
  return new THREE.RingGeometry(radius * 0.002, radius, 56, 10);
}

/**
 * Peau percée d'un évent : disque avec un vrai trou (toutes les passes de rendu le voient,
 * ombres et profondeur comprises). UV comme ceux d'un disque plein.
 * @param port [x, y, rayon] de l'évent
 */
function portedHeadGeometry(radius, [px, py, pr]) {
  const shape = new THREE.Shape().absarc(0, 0, radius, 0, Math.PI * 2, false);
  shape.holes.push(new THREE.Path().absarc(px, py, pr, 0, Math.PI * 2, true));
  const geo = new THREE.ShapeGeometry(shape, 64);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / (2 * radius) + 0.5, pos.getY(i) / (2 * radius) + 0.5);
  return geo;
}

/**
 * Peau qui vibre selon ses premiers modes propres (fondamental, puis modes à un et
 * deux diamètres nodaux orientés par le point de frappe), excitée à chaque coup.
 * Le déplacement et l'inclinaison des normales sont calculés dans le shader.
 *
 * @param shared uniformes d'une autre membrane : la pièce (cerclage d'évent collé sur la
 *   peau) suit exactement la même déformation
 */
function membrane(material, radius, angle, { shared = null } = {}) {
  const u = (material.userData.membrane = shared ?? uniforms({
    uAmp: { value: 0 },
    uSince: { value: 10 },
    uRadius: { value: radius },
    uAngle: { value: angle },
  }));
  // Déformée dans le repère de la peau : jamais fusionnée avec les pièces fixes.
  material.userData.freezable = false;
  return nodes.membrane(material, u);
}

/** Pied de cymbale ou de fût : tube chromé sur trépied. */
function stand(group, x, z, height, chrome, dark) {
  group.add(rod(V(x, 0.02, z), V(x, height, z), 0.018, chrome, 10));
  // Noix d'embase : le trépied s'accroche au tube par un collier, pas à même le chrome.
  const hubY = Math.min(0.32, height * 0.5);
  const collar = new THREE.Mesh(softCylinder(0.036, 0.036, 0.07, 18), dark);
  collar.position.set(x, hubY, z);
  collar.castShadow = true;
  group.add(collar);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    const foot = V(x + Math.cos(a) * 0.3, 0.02, z + Math.sin(a) * 0.3);
    group.add(rod(V(x, Math.min(0.32, height * 0.5), z), foot, 0.012, chrome, 8));
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.028, 14, 10), dark);
    tip.position.copy(foot);
    group.add(tip);
  }
}

/**
 * Wood-block de concert : pavé de bois dur aux arêtes adoucies, creusé de deux fentes
 * longitudinales sous la languette de frappe (face avant et face arrière), tenu par un
 * berceau de fonte à mâchoires sur patin de caoutchouc, monté sur le pied par une noix
 * de serrage. Repère local : origine au centre du dessus (surface frappée), +z vers la caméra.
 * @returns { group, wood, slot, standTop } standTop = profondeur du haut du pied sous le dessus
 */
function woodBlock(p, m) {
  const group = new THREE.Group();
  const W = p.radius * 2;
  const H = p.depth;
  const D = p.radius;
  // Noyer huilé : brun profond, pas la laque rouge d'un bloc de rock.
  const wood = mat.wood(0x4e3020);
  wood.emissive = new THREE.Color(0x000000);

  // Section (u = z, v = y) : dessus légèrement bombé, à hauteur 0 au point de frappe des
  // billes (z = 0,35 × rayon, voir withStation dans drums.js) ; arêtes arrondies ; deux
  // rainures creusées dans les grandes faces, sous la languette.
  const hd = D / 2;
  const crown = 0.008;
  const strikeU = p.radius * 0.35;
  const topY = (u) => crown * (strikeU * strikeU - u * u) / (hd * hd);
  const r = 0.012; // arrondi des arêtes longues
  const sy = -H * 0.36; // axe des rainures
  const sh = 0.022; // hauteur des rainures
  const sd = 0.058; // profondeur des rainures
  const section = (slots) => {
    const s = new THREE.Shape();
    s.moveTo(-hd + r, -H);
    s.lineTo(hd - r, -H);
    s.quadraticCurveTo(hd, -H, hd, -H + r);
    if (slots) {
      s.lineTo(hd, sy - sh / 2);
      s.lineTo(hd - sd + sh / 2, sy - sh / 2);
      s.absarc(hd - sd + sh / 2, sy, sh / 2, -Math.PI / 2, Math.PI / 2, true);
      s.lineTo(hd, sy + sh / 2);
    }
    s.lineTo(hd, topY(hd) - r);
    s.quadraticCurveTo(hd, topY(hd), hd - r, topY(hd - r));
    for (let i = 1; i < 24; i++) {
      const u = hd - r - ((2 * (hd - r)) * i) / 24;
      s.lineTo(u, topY(u));
    }
    s.lineTo(-hd + r, topY(-hd + r));
    s.quadraticCurveTo(-hd, topY(-hd), -hd, topY(-hd) - r);
    if (slots) {
      s.lineTo(-hd, sy + sh / 2);
      s.lineTo(-hd + sd - sh / 2, sy + sh / 2);
      s.absarc(-hd + sd - sh / 2, sy, sh / 2, Math.PI / 2, -Math.PI / 2, true);
      s.lineTo(-hd, sy - sh / 2);
    }
    s.lineTo(-hd, -H + r);
    s.quadraticCurveTo(-hd, -H, -hd + r, -H);
    return s;
  };
  // Extrusion le long de x, centrée.
  const alongX = (geo, x0) => {
    geo.rotateY(Math.PI / 2);
    geo.translate(x0, 0, 0);
    return geo;
  };
  // Normales lissées sauf aux arêtes vives (bords des rainures), et UV projetés dans le
  // repère du bloc : le fil du bois court d'un bout à l'autre sans sauter aux raccords.
  const solid = (raw) => {
    const geo = toCreasedNormals(raw, Math.PI / 5);
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal;
    const uv = new Float32Array(pos.count * 2);
    const k = 2.5;
    for (let i = 0; i < pos.count; i++) {
      const [px, py, pz] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
      const end = Math.abs(nor.getX(i)) > 0.7;
      uv[2 * i] = (end ? pz : px) * k;
      uv[2 * i + 1] = (Math.abs(nor.getY(i)) > 0.7 ? pz : py) * k + 0.3;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const mesh = new THREE.Mesh(geo, wood);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  // Milieu creusé, deux bouts pleins qui ferment les rainures, puis deux bouchons arrondis.
  // Les trois premières pièces ont la même section sans chanfrein : mêmes normales, raccords
  // invisibles. Le bouchon n'a presque pas de flanc (ses normales lissées ne débordent pas).
  const e = 0.045; // longueur des bouts pleins, bouchon compris
  const bt = 0.009; // rayon du bouchon
  const Lm = W - 2 * e;
  const plain = section(false);
  solid(alongX(new THREE.ExtrudeGeometry(section(true), { depth: Lm, bevelEnabled: false, curveSegments: 10 }), -Lm / 2));
  const endGeo = new THREE.ExtrudeGeometry(plain, { depth: e - bt, bevelEnabled: false, curveSegments: 10 });
  const capGeo = new THREE.ExtrudeGeometry(plain, { depth: 0.0005, bevelEnabled: true, bevelThickness: bt, bevelSize: bt, bevelOffset: -bt, bevelSegments: 6, curveSegments: 10 });
  for (const sx of [1, -1]) {
    // Extrusions : z ∈ [0, e - bt] et z ∈ [-bt, bt + 0,0005] → x après rotation.
    solid(alongX(endGeo.clone(), Lm / 2).rotateY(sx > 0 ? 0 : Math.PI));
    solid(alongX(capGeo.clone(), W / 2 - bt - 0.0005).rotateY(sx > 0 ? 0 : Math.PI));
  }

  // Fond des rainures : doublure sombre vue de l'intérieur, qui s'allume à l'impact (voir update).
  const slot = mat.glow(0xffffff, 0);
  slot.side = THREE.BackSide;
  const lr = sh / 2 - 0.0006;
  for (const s of [1, -1]) {
    const shape = new THREE.Shape();
    const cx = hd - sd + sh / 2;
    shape.moveTo(hd + 0.004, sy - lr);
    shape.lineTo(cx, sy - lr);
    shape.absarc(cx, sy, lr, -Math.PI / 2, Math.PI / 2, true);
    shape.lineTo(hd + 0.004, sy + lr);
    shape.lineTo(hd + 0.004, sy - lr);
    const Ll = Lm - 0.002;
    const liner = new THREE.Mesh(alongX(new THREE.ExtrudeGeometry(shape, { depth: Ll, bevelEnabled: false, curveSegments: 10 }), -Ll / 2), slot);
    // Section en u = z, puis rotation de π/2 autour de y : u se retrouve sur -z.
    if (s > 0) liner.rotation.y = Math.PI;
    group.add(liner);
  }

  // Berceau : patin de caoutchouc, semelle de fonte, deux mâchoires qui pincent le bas des faces.
  const padH = 0.008;
  const plateH = 0.014;
  const pad = roundedBox(W * 0.42, padH, D * 0.62, 0.003, m.rubber);
  pad.position.y = -H - padH / 2;
  const plate = roundedBox(W * 0.48, plateH, D + 0.03, 0.004, m.joint);
  plate.position.y = -H - padH - plateH / 2;
  group.add(pad, plate);
  const jawH = H * 0.42;
  for (const s of [1, -1]) {
    const jaw = roundedBox(0.06, jawH, 0.012, 0.003, m.joint);
    jaw.position.set(0, -H - padH + jawH / 2, s * (D / 2 + 0.007));
    group.add(jaw);
    // Liner de caoutchouc entre mâchoire et bois.
    const liner = roundedBox(0.05, jawH * 0.8, 0.002, 0.0008, m.rubber);
    liner.position.set(0, -H - padH + jawH * 0.55, s * (D / 2 + 0.0005));
    group.add(liner);
  }
  // Vis de serrage à oreilles sur la mâchoire arrière (côté opposé à la caméra et aux billes).
  const screwZ = -(D / 2 + 0.013);
  const screwY = -H - padH + jawH * 0.55;
  group.add(rod(V(0, screwY, screwZ), V(0, screwY, screwZ - 0.03), 0.005, m.chrome, 10));
  const wing = roundedBox(0.04, 0.012, 0.006, 0.003, m.chrome);
  wing.position.set(0, screwY, screwZ - 0.033);
  group.add(wing);

  // Moyeu sous la semelle, puis noix de serrage qui coiffe le haut du pied.
  const under = -H - padH - plateH;
  const hub = new THREE.Mesh(softCylinder(0.022, 0.028, 0.03, 20), m.joint);
  hub.position.y = under - 0.015;
  const clampTop = under - 0.03;
  const clamp = new THREE.Mesh(softCylinder(0.03, 0.03, 0.055, 20), m.chrome);
  clamp.position.y = clampTop - 0.0275;
  const knob = new THREE.Mesh(softCylinder(0.014, 0.014, 0.02, 14), m.joint);
  knob.rotation.x = Math.PI / 2;
  knob.position.set(0, clampTop - 0.0275, -0.045);
  group.add(hub, clamp, knob, rod(V(0, clampTop - 0.0275, -0.03), V(0, clampTop - 0.0275, -0.036), 0.006, m.chrome, 10));
  for (const o of [hub, clamp, knob]) o.castShadow = o.receiveShadow = true;
  return { group, wood, slot, standTop: -(clampTop - 0.05) };
}

/** Rendu de la batterie robotisée ; posée à l'instant t par update(t). */
export class DrumKitView {
  constructor(kit, trackColors, parent) {
    this.kit = kit;
    this.trackColors = trackColors;
    this.group = new THREE.Group();
    parent.add(this.group);

    const m = (this.mats = {
      // Cuivre martelé pour les fûts, laiton pour la caisse claire, acajou et bois
      // miel pour la grosse caisse : les matières du reste de l'orchestre, pas la laque
      // rouge d'un kit de rock.
      copper: mat.hammered(),
      brass: mat.brass(),
      maple: mat.wood(LUTHIER_WOODS.honey),
      stave: mat.wood(LUTHIER_WOODS.mahogany),
      chrome: mat.chrome(),
      robot: mat.shell(),
      // Pavillons et cuvettes : vus des deux faces (voir twoSided dans materials.js).
      horn: twoSided(mat.brass()),
      bore: mat.bore(),
      joint: mat.gunmetal(),
      rubber: mat.rubber(),
      felt: mat.felt(0xe6dccb),
      stick: mat.paleWood(),
      collar: mat.steel(),
    });

    if (kit.jets) this.buildChest(kit.jets);
    for (const lane of kit.lanes ?? []) this.buildLane(lane, kit);
    if (kit.ride) buildRide(kit.ride, this.group, ridePaint(trackColors, kit.shots[0]?.track));

    this.views = kit.pieces.map((p) => {
      const v = { piece: p };
      const [x, y, z] = p.position;

      if (p.kind === 'drum' || p.kind === 'kick') {
        const R = p.radius;
        const kettle = p.kind === 'drum' && p.name !== 'snare';
        const headMat = membrane(mat.skin(), R * 0.985, p.armDir ? Math.atan2(p.armDir[1], p.armDir[0]) : 0);
        const head = new THREE.Mesh(headGeometry(R * 0.985), headMat);
        const hoopGeo = softTorus(R + 0.004, 0.016, 10, 56);
        const hoop = new THREE.Mesh(hoopGeo, m.chrome);
        const hoop2 = new THREE.Mesh(hoopGeo, m.chrome);
        const drum = new THREE.Group();
        head.receiveShadow = true;
        if (kettle) {
          // Tom : petite timbale, cuve de cuivre martelé sous la peau. Le pied s'emboîte
          // dans l'ouverture du fond.
          const d = p.depth;
          const bowl = lathe(
            [
              [0.03, -d],
              [R * 0.34, -d * 0.97],
              [R * 0.62, -d * 0.84],
              [R * 0.84, -d * 0.6],
              [R * 0.96, -d * 0.3],
              [R, -0.05],
              [R, 0],
            ],
            56,
            m.copper,
          );
          head.rotation.x = -Math.PI / 2;
          hoop.rotation.x = Math.PI / 2;
          // Tirants courts sous le cercle, là où la cuve est encore droite.
          const lugs = ringOf(6, R + 0.014, lugGeometry([0.045]), m.chrome, -0.045);
          // Joncs de laiton : sous le cercle, au ventre de la cuve, et le collet du pied.
          const trims = new Kit();
          const onBowl = (r0, y0, t) => trims.add(m.brass, new THREE.TorusGeometry(r0, t, 8, 64).rotateX(Math.PI / 2).translate(0, y0, 0));
          onBowl(R * 0.962, -d * 0.3, 0.0045);
          onBowl(R * 0.842, -d * 0.6, 0.0035);
          trims.add(m.brass, turn([[0.03, -d - 0.004], [0.06, -d - 0.002], [0.068, -d + 0.006], [0.05, -d + 0.012], [0.03, -d + 0.012]], { segments: 32 }));
          for (const q of trims.build(drum, 'garnitures')) q.userData.mergeable = true;
          drum.add(bowl, head, hoop, lugs);
          drum.position.set(x, y, z);
          stand(this.group, x, z, y - d, m.chrome, m.joint);
        } else if (p.kind === 'drum') {
          // Caisse claire : fût de laiton, deux cercles, tirants, déclencheur du timbre.
          const shell = new THREE.Mesh(softCylinder(R, R, p.depth, 56, 1, true), m.brass);
          shell.castShadow = shell.receiveShadow = true;
          shell.position.y = -p.depth / 2;
          head.rotation.x = -Math.PI / 2;
          hoop.rotation.x = hoop2.rotation.x = Math.PI / 2;
          hoop2.position.y = -p.depth;
          const lugs = ringOf(8, R + 0.014, lugGeometry([p.depth / 2, -p.depth / 2]), m.chrome, -p.depth / 2);
          // Fût repoussé : un jonc saillant au milieu, un filet gravé de part et d'autre.
          const trims = new Kit();
          for (const [dy, t] of [[0, 0.005], [-0.022, 0.0022], [0.022, 0.0022]]) trims.add(dy ? m.chrome : m.brass, new THREE.TorusGeometry(R + 0.001, t, 8, 64).rotateX(Math.PI / 2).translate(0, -p.depth / 2 + dy, 0));
          for (const q of trims.build(drum, 'garnitures')) q.userData.mergeable = true;
          // Fond du fût : sombre, pour ne pas voir à travers.
          const bottom = new THREE.Mesh(new THREE.CircleGeometry(R * 0.985, 40), m.rubber);
          bottom.rotation.x = Math.PI / 2;
          bottom.position.y = -p.depth;
          // Déclencheur : boîtier posé contre le fût, entre deux tirants, côté opposé au bras.
          const step = Math.PI / 4; // un tirant tous les 45° : le boîtier se cale à mi-chemin
          const away = (Math.round((Math.atan2(p.armDir[1], p.armDir[0]) + Math.PI) / step - 0.5) + 0.5) * step;
          const strainer = new THREE.Mesh(softBox(0.03, 0.09, 0.05), m.chrome);
          strainer.position.set(Math.cos(away) * (R + 0.015), -p.depth / 2, Math.sin(away) * (R + 0.015));
          strainer.rotation.y = -away;
          strainer.castShadow = true;
          drum.add(shell, head, hoop, hoop2, lugs, bottom, strainer);
          drum.position.set(x, y, z);
          stand(this.group, x, z, y - p.depth, m.chrome, m.joint);
        } else {
          const shell = new THREE.Mesh(softCylinder(R, R, p.depth, 56, 1, true), m.stave);
          shell.castShadow = shell.receiveShadow = true;
          const lugs = ringOf(10, R + 0.014, lugGeometry([p.depth / 2, -p.depth / 2]), m.chrome);
          // Fût de douves d'acajou, cerclé de laiton de chaque côté des coquilles ; plaque sur le dessus.
          const trims = new Kit();
          for (const s of [-1, 1])
            for (const [z0, t] of [[0.27, 0.0055], [0.235, 0.0025]]) trims.add(m.brass, new THREE.TorusGeometry(R + 0.001, t, 8, 72).translate(0, 0, s * z0 * p.depth));
          for (const q of trims.build(drum, 'garnitures')) q.userData.mergeable = true;
          // Cercles de bois, plus épais que ceux des autres fûts.
          const woodHoop = softTorus(R + 0.006, 0.022, 10, 56);
          hoop.geometry = hoop2.geometry = woodHoop;
          hoop.material = hoop2.material = m.maple;
          // Grosse caisse couchée, peaux vers ±z ; la peau arrière reçoit le batteur.
          shell.rotation.x = Math.PI / 2;
          lugs.rotation.x = Math.PI / 2;
          head.position.z = -p.depth / 2;
          head.rotation.y = Math.PI;
          hoop.position.z = -p.depth / 2;
          hoop2.position.z = p.depth / 2;
          // Peau avant (de résonance) : un vrai évent y est découpé. Elle vibre moins que
          // la peau frappée ; son cerclage chromé, collé dessus, suit la même déformation.
          const port = [R * 0.38, -R * 0.3, R * 0.26];
          const frontMat = membrane(mat.skin(), R * 0.985, 0);
          // Peau de résonance sombre, comme sur scène : blanche, elle se lisait comme une lampe ;
          // noire, elle disparaissait dans le fond. Gris chaud satiné : elle prend la lumière.
          frontMat.color.set(0x5a524b);
          frontMat.roughness = 0.42;
          const front = new THREE.Mesh(portedHeadGeometry(R * 0.985, port), frontMat);
          front.position.z = p.depth / 2;
          const ringGeo = softTorus(port[2] + 0.008, 0.008, 8, 40);
          ringGeo.translate(port[0], port[1], 0);
          const portRing = new THREE.Mesh(ringGeo, membrane(mat.chrome(), R * 0.985, 0, { shared: frontMat.userData.membrane }));
          portRing.position.z = p.depth / 2 + 0.008;
          // Intérieur du fût, visible par l'évent : paroi et cloison sombres. La cloison
          // est à 6 cm de la peau frappée, hors de portée de sa vibration.
          const liner = new THREE.Mesh(softCylinder(R * 0.97, R * 0.97, p.depth, 40, 1, true), new THREE.MeshStandardMaterial({ color: 0x0b0a09, roughness: 0.9, side: THREE.BackSide }));
          liner.rotation.x = Math.PI / 2;
          const baffle = new THREE.Mesh(new THREE.CircleGeometry(R * 0.97, 40), m.rubber);
          baffle.position.z = -p.depth / 2 + 0.06;
          drum.add(shell, head, hoop, hoop2, lugs, front, portRing, liner, baffle);
          drum.position.set(x, y, z);
          v.frontMat = frontMat;
          v.frontStruck = kit.player === 'balls';
          // Béquilles.
          for (const sx of [-1, 1]) {
            this.group.add(rod(V(x + sx * p.radius * 0.75, y - p.radius * 0.6, z + p.depth * 0.3), V(x + sx * (p.radius + 0.12), 0.01, z + p.depth * 0.3 + 0.2), 0.014, m.chrome, 8));
          }
        }
        this.group.add(drum);
        v.drum = drum;
        // Mouvement secondaire : le fût encaisse la frappe et tangue sur son pied, autour du
        // haut du pied (sous le fût) ; la grosse caisse, posée au sol, frémit d'avant en arrière.
        v.base = new THREE.Vector3(x, y, z);
        v.pivotDrop = kettle ? p.depth : p.kind === 'drum' ? p.depth : 0;
        const a = p.armDir ? Math.atan2(p.armDir[1], p.armDir[0]) : 0;
        v.rockAxis = [Math.cos(a), Math.sin(a)];
        v.headMat = headMat;
        // Micro pincé sur le cercle (caisse claire, toms), à 90° du bras ou du vol des billes,
        // du côté de la caméra, entre deux tirants ; son câble descend le long du pied, entre
        // deux jambes du trépied (voir stand).
        if (p.kind === 'drum' && p.armDir) {
          const arm = Math.atan2(p.armDir[1], p.armDir[0]);
          const lugs = kettle ? 6 : 8;
          const step = (Math.PI * 2) / lugs;
          let side = arm + Math.PI / 2;
          if (Math.sin(side) < 0) side += Math.PI;
          side = (Math.round(side / step - 0.5) + 0.5) * step;
          const legs = [0, 1, 2].map((i) => (i / 3) * Math.PI * 2 + 0.5 + Math.PI / 3);
          const floor = legs.sort((a, b) => Math.abs(Math.atan2(Math.sin(a - side), Math.cos(a - side))) - Math.abs(Math.atan2(Math.sin(b - side), Math.cos(b - side))))[0];
          this.clipMats ??= clipMicMaterials();
          const clip = drumClipMic(this.clipMats, { radius: R, depth: p.depth, height: y, angle: side, floorAngle: floor, kettle });
          // Pincé sur le cercle : il suit le fût quand celui-ci tangue (voir update).
          drum.add(clip);
        }
      } else if (p.kind === 'cymbal') {
        const pivot = new THREE.Group();
        pivot.position.set(x, y, z);
        const r = p.radius;
        // Profil d'une vraie cymbale : cloche centrale, puis corps légèrement conique.
        const profile = [
          [0.012, 0.062],
          [r * 0.1, 0.06],
          [r * 0.2, 0.038],
          [r * 0.26, 0.028],
          [r * 0.6, 0.013],
          [r, 0],
        ];
        const cymbalMat = mat.cymbal();
        const cymbal = lathe(profile, 72, cymbalMat);
        cymbal.position.y = -0.02;
        // Tête articulée : rotule sur le haut du pied, tige filetée, cymbale pincée entre deux
        // feutres, papillon. Tout bascule avec la cymbale, autour de la rotule.
        const head = new THREE.Mesh(
          mergeGeometries([
            softCylinder(0.018, 0.018, 0.034, 12).translate(0, 0.069, 0),
            new THREE.SphereGeometry(0.029, 20, 14),
            softCylinder(0.007, 0.007, 0.1, 10).translate(0, 0.05, 0),
            softCylinder(0.025, 0.025, 0.006, 20).translate(0, 0.023, 0),
          ]),
          m.chrome,
        );
        const felts = new THREE.Mesh(mergeGeometries([softCylinder(0.024, 0.024, 0.015, 20).translate(0, 0.0332, 0), softCylinder(0.024, 0.024, 0.011, 20).translate(0, 0.0475, 0)]), m.felt);
        head.castShadow = felts.castShadow = true;
        pivot.add(cymbal, head, felts);
        if (p.name === 'hihat') {
          const lower = lathe(profile, 72, cymbalMat);
          lower.rotation.x = Math.PI;
          lower.position.set(x, y - 0.045, z);
          this.group.add(lower);
        }
        stand(this.group, x, z, y, m.chrome, m.joint);
        this.group.add(pivot);
        v.pivot = pivot;
        v.glowMat = cymbalMat;
      } else {
        const block = woodBlock(p, m);
        block.group.position.set(x, y, z);
        this.group.add(block.group);
        stand(this.group, x, z, y - block.standTop, m.chrome, m.joint);
        v.drum = block.group;
        v.headMat = block.wood;
        v.slotMat = block.slot;
      }

      if (p.station) Object.assign(v, this.buildStation(p));
      else v.arm = this.buildArm(p);
      return v;
    });
    if (kit.player === 'balls') {
      const pool = (this.pool = new BallPool(this.group, kit.options.ballRadius, kit.maxBalls));
      this.balls = pool.balls;
      this.trails = pool.trails;
    }
    // Matériaux de construction : jamais modifiés ensuite (les pièces fixes peuvent être fusionnées).
    delete this.mats;
  }

  /**
   * Sommier du bouquet : une caisse d'érable cerclée de laiton, sur quatre pieds, d'où sortent
   * les tiges des trompes (voir plantJets dans drums.js).
   */
  buildChest({ x, z, half, top }) {
    const m = this.mats;
    const foot = 0.05;
    const h = top - foot;
    const depth = 0.22;
    const box = roundedBox(2 * half, h, depth, 0.02, m.maple);
    box.position.set(x, foot + h / 2, z);
    this.group.add(box);
    for (const y of [foot + 0.028, top - 0.028]) {
      const band = roundedBox(2 * half + 0.012, 0.018, depth + 0.012, 0.005, m.brass);
      band.position.set(x, y, z);
      this.group.add(band);
    }
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(softCylinder(0.026, 0.02, foot + 0.004, 16), m.joint);
        leg.position.set(x + sx * (half - 0.06), foot / 2, z + sz * (depth / 2 - 0.045));
        this.group.add(leg);
      }
  }

  /**
   * Station de billes d'un élément : une trompe de laiton (tige, pavillon qui coulisse dessus et
   * recule au tir) et le cornet où tombe la bille après son rebond (cuvette du plancher
   * pour la grosse caisse et le bloc ; voir drums.js). Leurs deux anneaux lumineux signalent le tir et la capture.
   */
  buildStation(p) {
    const m = this.mats;
    const st = p.station;
    const { pipeRadius: R, portRadius } = this.kit.options;
    const path = st.feed;
    const at = (s) => V(...path.pointAt(s));
    const dirAt = (s) => V(...path.tangentAt(s));
    const add = (mesh) => {
      mesh.castShadow = mesh.receiveShadow = true;
      this.group.add(mesh);
      return mesh;
    };
    const ringAt = (s, radius, thickness, material) => {
      const ring = new THREE.Mesh(softTorus(radius, thickness, 8, 36), material);
      ring.position.copy(at(s));
      ring.quaternion.setFromUnitVectors(V(0, 0, 1), dirAt(s));
      this.group.add(ring);
      return ring;
    };
    // Tige : elle s'arrête dans le pavillon, qui coulisse sur elle.
    const L = path.length;
    const slide = p.kind === 'kick' ? 0.12 : 0.24; // longueur du pavillon
    const n = Math.ceil(L / 0.03);
    add(new THREE.Mesh(sweepGeometry(Array.from({ length: n + 1 }, (_, i) => path.pointAt(((L - 0.11) * i) / n)), R, 18), m.horn));
    // Embase : bride tournée, sur le sommier ou sur le plancher.
    const root = at(0);
    const base = add(lathe([[R, 0.05], [R + 0.008, 0.048], [R + 0.01, 0.02], [R + 0.024, 0.01], [R + 0.026, 0]], 32, m.horn));
    base.position.copy(root);
    // Pavillon de trompe, dans l'axe du tir : long col, puis lèvre largement évasée.
    const bell = add(
      lathe(
        [
          [R + 0.004, -slide],
          [R + 0.012, -slide + 0.004],
          [R + 0.012, -slide + 0.022],
          [R + 0.005, -slide + 0.028],
          [R + 0.005, -slide * 0.55],
          [R + 0.011, -0.095],
          [R + 0.022, -0.052],
          [R + 0.041, -0.02],
          [R + 0.062, -0.004],
          [R + 0.068, 0.002],
          [R + 0.066, 0.007],
        ],
        44,
        m.horn,
      ),
    );
    bell.position.copy(at(L));
    const axis = dirAt(L);
    bell.quaternion.setFromUnitVectors(UP, axis);
    const nozzleMat = mat.glow(0xffc46b, 0.2);
    const nozzleRing = ringAt(L - 0.04, R + 0.021, 0.0045, nozzleMat); // dans la gorge du pavillon
    const catchMat = mat.glow(0xffc46b, 0.2);
    const catchRing = new THREE.Mesh(softTorus(st.lane ? R + 0.066 : portRadius - 0.004, 0.0045, 8, 44), catchMat);
    if (st.lane) this.buildSpout(st, catchRing);
    else {
      // Cuvette : anneau de laiton posé sur le plancher, qui plonge vers un puits noir.
      const q = portRadius;
      const port = add(lathe([[q + 0.03, 0], [q + 0.028, 0.012], [q + 0.014, 0.024], [q, 0.026], [q - 0.012, 0.02], [q - 0.028, 0.006]], 48, m.horn));
      const [px, pz] = st.port;
      port.position.set(px, 0, pz);
      const well = new THREE.Mesh(new THREE.CircleGeometry(q - 0.02, 40), m.bore);
      well.rotation.x = -Math.PI / 2;
      well.position.set(px, 0.008, pz);
      catchRing.rotation.x = Math.PI / 2;
      catchRing.position.set(px, 0.028, pz);
      this.group.add(well);
    }
    this.group.add(catchRing);
    return { nozzleMat, catchMat, catchRing, nozzleRing, bell, axis, bellRest: bell.position.clone(), ringRest: nozzleRing.position.clone() };
  }

  /** Cornet de la collerette : pavillon dans l'axe de chute, col coudé qui relâche la bille sur la voie. */
  buildSpout(st, ring) {
    const m = this.mats;
    const R = this.kit.options.pipeRadius + 0.005; // le coude est serré
    const neck = st.drain;
    const tube = new THREE.Mesh(sweepGeometry(Array.from({ length: 61 }, (_, i) => neck.pointAt(0.05 + ((neck.length - 0.05) * i) / 60)), R, 16), m.horn);
    const down = V(...neck.tangentAt(0));
    const horn = lathe([[R, -0.075], [R + 0.008, -0.07], [R + 0.008, -0.056], [R + 0.004, -0.05], [R + 0.012, -0.03], [R + 0.036, -0.006], [R + 0.062, 0.006], [R + 0.07, 0.008], [R + 0.07, 0.014]], 40, m.horn);
    horn.position.set(...neck.pointAt(0));
    horn.quaternion.setFromUnitVectors(UP, down.clone().negate());
    const lip = new THREE.Mesh(softTorus(R + 0.002, 0.006, 8, 32), m.horn);
    lip.position.set(...neck.pointAt(neck.length));
    lip.quaternion.setFromUnitVectors(V(0, 0, 1), V(...neck.tangentAt(neck.length)));
    ring.position.copy(horn.position).addScaledVector(down, -0.014);
    ring.quaternion.setFromUnitVectors(V(0, 0, 1), down);
    for (const o of [tube, horn, lip]) {
      o.castShadow = o.receiveShadow = true;
      this.group.add(o);
    }
  }

  /**
   * Voie de la collerette (voir kitLane.js) : deux rails d'acier sur des selles de laiton, qui
   * entrent dans le sommier par une bouche cerclée. Les cornets se tiennent à leur propre pied,
   * à l'extérieur de la voie.
   */
  buildLane(lane, kit) {
    const m = this.mats;
    const b = kit.options.ballRadius;
    const R = kit.options.pipeRadius;
    const rail = 0.0085;
    const { path } = lane;
    const face = kit.jets.x + lane.side * kit.jets.half; // flanc du sommier
    const shown = path.points.filter((p) => (p[0] - face) * lane.side > 0 || Math.abs(p[2] - kit.jets.z) > 0.2);
    for (const pts of railPair(shown, b, rail)) {
      const mesh = new THREE.Mesh(sweepGeometry(pts, rail, 8), m.collar);
      mesh.castShadow = mesh.receiveShadow = true;
      this.group.add(mesh);
      for (const p of [pts[0]]) {
        const cap = new THREE.Mesh(new THREE.SphereGeometry(rail * 1.5, 12, 8), m.horn);
        cap.position.set(...p);
        this.group.add(cap);
      }
    }
    const off = (b + rail + 0.002) * Math.SQRT1_2;
    const y = lane.options.y - off - rail; // dessous des rails
    const n = Math.max(2, Math.round((path.length - 0.5) / 0.42));
    for (let i = 0; i <= n; i++) {
      const s = 0.06 + ((path.length - 0.42) * i) / n;
      const [x, , z] = path.pointAt(s);
      const t = path.tangentAt(s);
      const at = (k, h) => V(x - t[2] * k, h, z + t[0] * k);
      this.group.add(rod(at(-off - 0.012, y - 0.007), at(off + 0.012, y - 0.007), 0.008, m.horn, 10));
      this.group.add(rod(V(x, 0.01, z), V(x, y - 0.006, z), 0.009, m.horn, 10));
      const foot = lathe([[0.034, 0], [0.034, 0.006], [0.022, 0.012], [0.012, 0.024]], 20, m.horn);
      foot.position.set(x, 0, z);
      this.group.add(foot);
    }
    for (const tap of lane.taps) {
      // Pied du cornet : du plancher au coude, du côté du public (l'extérieur de la voie).
      const [x, , z] = path.pointAt(tap.s - lane.options.spout);
      const t = path.tangentAt(tap.s - lane.options.spout);
      const cy = lane.options.y + lane.options.drop + 0.03;
      let k = [-t[2], t[0]];
      if (k[0] * (x - kit.center[0]) + k[1] * (z - kit.center[2]) < 0) k = k.map((v) => -v);
      const p = (d, h) => V(x + k[0] * d, h, z + k[1] * d);
      const D = b + R + 0.03;
      this.group.add(rod(p(D, 0.01), p(D, cy), 0.01, m.collar, 12), rod(p(D, cy), p(R * 0.96, cy), 0.008, m.collar, 10));
      const foot = lathe([[0.045, 0], [0.045, 0.008], [0.026, 0.014], [0.014, 0.03]], 24, m.joint);
      foot.position.copy(p(D, 0));
      this.group.add(foot);
    }
    // Bouche du sommier : bague de laiton sur un fond noir.
    const mouth = new THREE.Mesh(softTorus(b + 0.02, 0.01, 10, 36), m.horn);
    mouth.rotation.y = Math.PI / 2;
    mouth.position.set(face + lane.side * 0.002, lane.options.y, kit.jets.z);
    const dark = new THREE.Mesh(new THREE.CircleGeometry(b + 0.018, 32), m.bore);
    dark.rotation.y = (lane.side * Math.PI) / 2;
    dark.position.set(face + lane.side * 0.0025, lane.options.y, kit.jets.z);
    this.group.add(mouth, dark);
  }

  /** Billes qui roulent sur la collerette, à la couleur de la note qu'elles viennent de jouer. */
  drawLanes(t, pool) {
    const v = (this._lv ??= [0, 0, 0]);
    const q = (this._lq ??= [0, 0, 0]);
    for (const lane of this.kit.lanes)
      laneBalls(lane, t, (p, ball) => {
        const moving = laneBall(lane, ball, t - VELOCITY_STEP, q);
        for (let i = 0; i < 3; i++) v[i] = moving ? (p[i] - q[i]) / VELOCITY_STEP : 0;
        pool.add(p, v, this.trackColors[ball.track], 1, null, creatures.on && this.laneMood(lane, ball, t), t, ball);
      });
  }

  /** Billote sur la collerette : elle se dandine, contente, houppe rentrée au bec et au sommier. */
  laneMood(lane, ball, t) {
    const o = (this._lm ??= { grounded: true });
    const { speed } = lane.options;
    o.id = ball.out + ball.track * 0.37;
    o.since = 0.25 + t - ball.out;
    o.free = t - ball.out - 0.08;
    o.freeUntil = (lane.path.length - ball.s) / speed - (t - ball.out) - 0.12;
    o.roll = 0.16 * Math.sin(20 * (t - ball.out)) * Math.min(1, 4 * (t - ball.out));
    return o;
  }

  /**
   * Mouvement secondaire d'une station : la trompe recule sur sa tige au tir, puis revient en
   * oscillant ; l'anneau du cornet s'élargit quand la bille y plonge.
   */
  react(v, t) {
    const st = v.piece.station;
    const shots = v.piece.shots;
    const since = (offset) => {
      const i = upperBound(shots, t - offset, (s) => s.time) - 1;
      return i < 0 ? null : { s: t - offset - shots[i].time, gain: 0.4 + 0.6 * shots[i].velocity };
    };
    const fire = since(-st.flightIn);
    const kick = fire && fire.s < 0.5 ? -0.03 * fire.gain * Math.min(1, fire.s / 0.02) * Math.exp(-fire.s * 9) * Math.cos(fire.s * 20) : 0;
    v.bell.position.copy(v.bellRest).addScaledVector(v.axis, kick);
    v.nozzleRing.position.copy(v.ringRest).addScaledVector(v.axis, kick);
    const drop = since(st.flightOut);
    const gulp = drop && drop.s < 0.4 ? 0.12 * drop.gain * Math.exp(-drop.s * 11) * Math.cos(drop.s * 38) : 0;
    v.catchRing.scale.set(1 + gulp, 1 + gulp, 1);
  }

  /** Billes en vie à l'instant t, et éclat des trompes et des cornets. */
  updateBalls(t) {
    const kit = this.kit;
    this.pool.drawStations(t, kit.shots, kit, this.trackColors, (pool) => this.drawLanes(t, pool));
    for (const v of this.views) {
      const st = v.piece.station;
      const shots = v.piece.shots;
      const glow = (material, offset) => {
        const i = upperBound(shots, t - offset, (s) => s.time) - 1;
        const level = i >= 0 ? (0.4 + 0.6 * shots[i].velocity) * Math.exp(-(t - offset - shots[i].time) * 11) : 0;
        if (i >= 0) material.emissive.copy(this.trackColors[shots[i].track]);
        material.emissiveIntensity = 0.15 + 5 * level;
      };
      glow(v.nozzleMat, -st.flightIn);
      glow(v.catchMat, st.flightOut);
      this.react(v, t);
    }
  }

  buildArm(p) {
    const m = this.mats;
    const { root, dir, links } = p.arm;
    const rootGroup = new THREE.Group();
    rootGroup.position.set(...root);
    rootGroup.rotation.y = Math.atan2(-dir[1], dir[0]);
    this.group.add(rootGroup);

    if (links.length === 1) {
      // Pédale de grosse caisse : tige + mailloche.
      const beater = new THREE.Group();
      const rodMesh = new THREE.Mesh(linkGeometry(links[0].length - 0.06, 0.012, 0.012), m.chrome);
      const felt = new THREE.Mesh(new THREE.SphereGeometry(0.065, 20, 14), m.felt);
      felt.position.x = links[0].length - 0.06;
      felt.castShadow = true;
      beater.add(rodMesh, felt);
      rootGroup.add(beater);
      const plate = new THREE.Mesh(softBox(0.2, 0.035, 0.46), m.joint);
      plate.position.set(root[0], 0.018, root[2] + 0.02);
      plate.castShadow = plate.receiveShadow = true;
      const axle = new THREE.Mesh(softCylinder(0.03, 0.03, 0.24, 12), m.chrome);
      axle.rotation.z = Math.PI / 2;
      axle.position.set(root[0], root[1], root[2]);
      // Deux montants vissés sur la platine portent l'axe, de part et d'autre de la mailloche.
      for (const s of [-1, 1]) {
        const cheek = new THREE.Mesh(
          mergeGeometries([
            softBox(0.024, root[1] - 0.02, 0.05).translate(0, (root[1] + 0.02) / 2, 0),
            softBox(0.034, 0.02, 0.09).translate(0, 0.042, 0),
            softCylinder(0.042, 0.042, 0.026, 24).rotateZ(Math.PI / 2).translate(0, root[1], 0),
          ].map((q) => (q.index ? q.toNonIndexed() : q))),
          m.joint,
        );
        cheek.position.set(root[0] + s * 0.082, 0, root[2]);
        cheek.castShadow = cheek.receiveShadow = true;
        this.group.add(cheek);
      }
      this.group.add(plate, axle);
      return { segments: [beater] };
    }

    // Colonne + bras à deux segments ; articulations : moyeu serré entre deux colliers
    // d'acier, flasques boulonnés.
    const base = p.arm.base;
    const pillar = lathe(
      [
        [0.26, 0],
        [0.26, 0.035],
        [0.19, 0.035],
        [0.14, 0.09],
        [0.1, 0.16],
        [0.08, root[1] - 0.08],
        [0.1, root[1] - 0.04],
      ],
      24,
      m.joint,
    );
    pillar.position.set(base[0], 0, base[2]);
    this.group.add(pillar);
    // Bride de la colonne boulonnée au plateau : six têtes posées sur son rebord plat.
    const anchors = ringOf(6, 0.225, anchorGeo, m.chrome, 0.035 + 0.005);
    anchors.position.set(base[0], 0, base[2]);
    this.group.add(anchors);

    const jointRing = (radius) => {
      const ring = new THREE.Mesh(softTorus(radius, 0.012, 8, 28), m.collar);
      // Moyeu et ses deux flasques, d'un seul bloc : les colliers d'acier les cerclent.
      const flange = (s) => softCylinder(radius * 1.02, radius * 1.02, 0.016, 28).translate(0, s * (radius * 1.15 - 0.008), 0);
      const hubCap = new THREE.Mesh(mergeGeometries([softCylinder(radius * 0.8, radius * 0.8, radius * 2.3, 20), flange(-1), flange(1)]), m.joint);
      hubCap.rotation.x = Math.PI / 2;
      const group = new THREE.Group();
      const ring2 = ring.clone();
      ring.position.z = radius * 1.15 - 0.008;
      ring2.position.z = -radius * 1.15 + 0.008;
      hubCap.castShadow = true;
      group.add(hubCap, ring, ring2);
      // Six têtes de vis posées sur chaque flasque du moyeu.
      for (const side of [-1, 1]) {
        const bolts = ringOf(6, radius * 0.52, boltGeo, m.chrome);
        bolts.rotation.x = Math.PI / 2;
        bolts.position.z = side * (radius * 1.15 + 0.003);
        group.add(bolts);
      }
      return group;
    };
    rootGroup.add(jointRing(0.1));

    const upper = new THREE.Group();
    const upperMesh = new THREE.Mesh(linkGeometry(links[0].length, 0.075, 0.055), m.robot);
    upperMesh.castShadow = upperMesh.receiveShadow = true;
    upper.add(upperMesh);
    rootGroup.add(upper);

    const fore = new THREE.Group();
    fore.position.x = links[0].length;
    const metal = 0.4;
    const foreMesh = new THREE.Mesh(linkGeometry(metal, 0.052, 0.036), m.robot);
    const stick = new THREE.Mesh(linkGeometry(links[1].length - metal - 0.012, 0.014, 0.008), m.stick);
    stick.position.x = metal;
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), m.stick);
    tip.scale.x = 1.5;
    tip.position.x = links[1].length - 0.014;
    const grip = new THREE.Mesh(softCylinder(0.04, 0.045, 0.09, 16), m.joint);
    grip.rotation.z = Math.PI / 2;
    grip.position.x = metal;
    foreMesh.castShadow = stick.castShadow = true;
    fore.add(jointRing(0.07), foreMesh, grip, stick, tip);
    upper.add(fore);

    return { segments: [upper, fore] };
  }

  /**
   * Tangage d'un fût après ses frappes (ressort amorti, déterministe) : environ 3° pour une
   * frappe forte, penché du côté frappé. Le pivot est le haut du pied ; le fût garde sa place
   * au repos. La grosse caisse frémit le long de son axe (quelques millimètres).
   */
  rock(v, p, t) {
    const d = v.drum;
    if (p.kind === 'kick') {
      d.position.copy(v.base);
      d.position.z += springSum(p.hits, t, { omega: 30, zeta: 0.3, amp: (e) => 0.006 * e.velocity });
      return;
    }
    const tilt = springSum(p.hits, t, { omega: 19, zeta: 0.16, amp: (e) => 0.06 * e.velocity });
    // Penche du côté frappé : rotation autour de l'horizontale perpendiculaire au bras / au vol.
    const [cx, cz] = v.rockAxis;
    const rx = tilt * cx;
    const rz = -tilt * cz;
    d.rotation.set(rx, 0, rz);
    // Rotation autour du haut du pied, `pivotDrop` sous l'origine du fût.
    const h = v.pivotDrop;
    d.position.set(v.base.x - h * Math.sin(rz), v.base.y - h + h * Math.cos(rx) * Math.cos(rz), v.base.z + h * Math.sin(rx));
  }

  update(t) {
    if (this.pool) this.updateBalls(t);
    for (const v of this.views) {
      const p = v.piece;
      if (v.arm) {
        const a = armAngles(this.kit, p, t);
        const [s0, s1] = v.arm.segments;
        s0.rotation.z = a[0];
        if (s1) s1.rotation.z = a[1] - a[0];
      }

      if (v.rockAxis && p.hits.length) this.rock(v, p, t);
      const { pulse, since, track } = hitPulse(this.kit, p, t);
      const color = track >= 0 ? this.trackColors[track] : null;
      if (v.headMat) {
        if (color) v.headMat.emissive.copy(color);
        // La peau prend la couleur de la piste à l'impact, sans blanchir.
        v.headMat.emissiveIntensity = pulse * 0.45;
        const mem = v.headMat.userData.membrane;
        if (mem) {
          // Seule la peau bouge (le fût ne se déforme pas) : 2 % du rayon au plus fort,
          // assez pour se voir, pas au point de faire une gelée.
          const h = p.hits[Math.max(0, upperHit(p.hits, t) - 1)];
          const s = Number.isFinite(since) ? since : 10;
          const amp = h ? 0.02 * p.radius * h.velocity : 0;
          mem.uSince.value = s;
          mem.uAmp.value = amp;
          const front = v.frontMat?.userData.membrane;
          if (front) {
            // La peau qui n'est pas frappée répond à l'air du fût : plus faiblement, un peu
            // après. Jouée par des billes, la grosse caisse est frappée sur la peau avant
            // (côté caméra, voir withStation dans drums.js) : les rôles s'échangent.
            const [hitMem, airMem, hitMat, airMat] = v.frontStruck ? [front, mem, v.frontMat, v.headMat] : [mem, front, v.headMat, v.frontMat];
            hitMem.uSince.value = s;
            hitMem.uAmp.value = amp;
            airMem.uSince.value = Math.max(0, s - 0.012);
            airMem.uAmp.value = s > 0.012 ? amp * 0.35 : 0;
            if (color) v.frontMat.emissive.copy(color);
            // Peau avant sombre et large, face caméra : un éclat plus retenu suffit.
            hitMat.emissiveIntensity = pulse * (v.frontStruck ? 0.3 : 0.45);
            airMat.emissiveIntensity = pulse * 0.2;
          }
        }
      }
      if (v.slotMat) {
        // Wood-block : le bois ne fait que rosir, c'est la fente qui s'allume, comme si le son
        // sortait de la caisse creusée.
        v.headMat.emissiveIntensity = pulse * 0.03;
        if (color) v.slotMat.emissive.copy(color);
        v.slotMat.emissiveIntensity = pulse * 1.6;
      }
      if (v.pivot) {
        // Une charleston fermée bouge à peine (ses deux cymbales sont à 2,5 cm l'une de
        // l'autre) ; une cymbale libre se balance franchement.
        const swing = p.name === 'hihat' ? 0.03 : 0.25;
        const wobble = pulse > 0.001 ? swing * pulse * Math.sin(since * 16) : 0;
        v.pivot.rotation.set(wobble * 0.6, 0, wobble);
        // La vibration se lit dans les reflets qui courent sur le bronze, pas dans une
        // lueur : une cymbale qui s'allume devient blanche.
        const lathe = v.glowMat.userData.lathe;
        // Avant la première frappe, since vaut Infinity : sin(∞) = NaN dans le shader, et
        // NaN × 0 aussi — la normale devenait NaN, la cymbale noire.
        lathe.uShimmer.value.set(Math.min(1, pulse * 1.4), Number.isFinite(since) ? since * 55 : 0);
        if (color) v.glowMat.emissive.copy(color);
        v.glowMat.emissiveIntensity = pulse * 0.08;
      }
    }
  }
}

/** Nombre de frappes antérieures ou égales à t. */
function upperHit(hits, t) {
  let lo = 0;
  let hi = hits.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (hits[mid].time <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
