import * as THREE from 'three';
import { armAngles, hitPulse } from '../models/drums.js';
import { circuitBalls } from '../models/ballistics.js';
import { BallPool, VELOCITY_STEP } from './ballPool.js';
import { mat, twoSided, glassy } from '../render/materials.js';
import { nodes, shared as uniforms } from '../render/gpu.js';
import { lathe, ringOf, rod, roundedBox, V } from './parts.js';
import { upperBound, springSum } from '../core/util.js';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { drumClipMic, clipMicMaterials } from './electronics.js';
import { softCylinder, softBox, softTorus } from './machineKit.js';
import { buildRide, ridePaint } from './circuitView.js';

const UP = new THREE.Vector3(0, 1, 0);

/** Axe d'un tuyau (polyligne du modèle) vu comme une courbe Three, de l'abscisse s0 à s1. */
class PathCurve extends THREE.Curve {
  constructor(path, s0, s1) {
    super();
    Object.assign(this, { path, s0, s1 });
    this._p = [0, 0, 0];
  }

  getPoint(u, target = new THREE.Vector3()) {
    this.path.pointAt(this.s0 + (this.s1 - this.s0) * u, this._p);
    return target.set(this._p[0], this._p[1], this._p[2]);
  }
}

/** Boulon d'ancrage des colonnes. */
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
      // Cuivre martelé pour les fûts, laiton pour la caisse claire, érable pour les
      // cercles de la grosse caisse : les matières du reste de l'orchestre, pas la laque
      // rouge d'un kit de rock.
      copper: mat.hammered(),
      brass: mat.brass(),
      maple: mat.paleWood(),
      chrome: mat.chrome(),
      robot: mat.shell(),
      // Tubes et pavillons ouverts : vus des deux faces, mais seules les faces arrière (vues de la
      // lumière) vont dans les cartes d'ombres (voir twoSided dans materials.js).
      pipe: glassy(twoSided(mat.steel()), 'tubes'), // verre sous Verre et cristal : on y voit circuler les billes
      horn: twoSided(mat.brass()),
      joint: mat.gunmetal(),
      rubber: mat.rubber(),
      felt: mat.felt(0xe6dccb),
      stick: mat.paleWood(),
      collar: mat.steel(),
    });
    const lugGeo = new THREE.CapsuleGeometry(0.012, 0.05, 4, 8);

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
          const lugs = ringOf(6, R + 0.014, lugGeo, m.chrome, -0.045);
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
          const lugs = ringOf(8, R + 0.014, lugGeo, m.chrome, -p.depth / 2);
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
          const shell = new THREE.Mesh(softCylinder(R, R, p.depth, 56, 1, true), m.copper);
          shell.castShadow = shell.receiveShadow = true;
          const lugs = ringOf(10, R + 0.014, lugGeo, m.chrome);
          // Cercles en érable, plus épais que ceux des autres fûts.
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
   * Station de billes d'un élément : un seul tuyau, du cornet qui avale la bille à la
   * bouche qui la crache (voir drums.js). Les deux anneaux lumineux signalent le tir et
   * la capture.
   */
  buildStation(p) {
    const m = this.mats;
    const st = p.station;
    const R = this.kit.options.pipeRadius;
    const hornDepth = 0.17;
    const path = st.feed;
    const tubeLen = path.length - hornDepth;
    const tube = new THREE.Mesh(new THREE.TubeGeometry(new PathCurve(path, hornDepth, path.length), Math.ceil(tubeLen / 0.035), R, 14), m.pipe);
    tube.castShadow = tube.receiveShadow = true;
    this.group.add(tube);

    const at = (s) => V(...path.pointAt(s));
    const dirAt = (s) => V(...path.tangentAt(s));
    const ringAt = (s, radius, thickness, material) => {
      const ring = new THREE.Mesh(softTorus(radius, thickness, 8, 32), material);
      ring.position.copy(at(s));
      ring.quaternion.setFromUnitVectors(V(0, 0, 1), dirAt(s));
      this.group.add(ring);
      return ring;
    };
    // Cornet : pavillon de laiton dans l'axe d'arrivée de la bille, qui se resserre sur le tuyau.
    const horn = lathe(
      [
        [R, -hornDepth],
        [R + 0.004, -0.11],
        [R + 0.027, -0.05],
        [R + 0.067, 0],
        [R + 0.077, 0.012],
      ],
      36,
      m.horn,
    );
    horn.position.copy(at(0));
    horn.quaternion.setFromUnitVectors(UP, dirAt(0).negate());
    this.group.add(horn);
    const catchMat = mat.glow(0xffc46b, 0.2);
    const catchRing = ringAt(0, R + 0.079, 0.01, catchMat);
    catchRing.position.addScaledVector(dirAt(0), -0.012);
    // Bouche : collier d'acier et anneau lumineux.
    const nozzleMat = mat.glow(0xffc46b, 0.2);
    const nozzleRing = ringAt(path.length - 0.004, R + 0.006, 0.012, nozzleMat);
    ringAt(path.length - 0.09, R + 0.004, 0.009, m.chrome);
    // Colliers réguliers sur les parties droites et hautes, et pieds boulonnés au sol.
    for (let s = hornDepth + 0.5; s < path.length - 0.6; s += 0.8) ringAt(s, R + 0.004, 0.008, m.chrome);
    const floorY = this.kit.options.pipeFloorY;
    for (const [x, , z] of st.feet) {
      const foot = new THREE.Mesh(softCylinder(0.13, 0.15, floorY - R, 20), m.joint);
      foot.position.set(x, (floorY - R) / 2, z);
      foot.castShadow = foot.receiveShadow = true;
      const bolts = ringOf(5, 0.115, anchorGeo, m.chrome, floorY - R + 0.004);
      bolts.position.set(x, 0, z);
      this.group.add(foot, bolts);
    }
    // Pièces qui réagissent (voir react) : les anneaux ont déjà leur propre matériau (un appel de
    // rendu chacun), animer leur taille ne coûte rien ; le cornet, un appel de plus par élément.
    return { nozzleMat, catchMat, catchRing, nozzleRing, horn, hornAxis: dirAt(0), hornRest: horn.position.clone() };
  }

  /**
   * Mouvement secondaire d'une station : l'anneau de la bouche sursaute au tir ; quand la bille
   * tombe dans le cornet, son anneau s'élargit et le pavillon « avale » (il gonfle un instant et
   * plonge de quelques millimètres dans l'axe d'arrivée), puis tout revient en oscillant.
   */
  react(v, t) {
    const st = v.piece.station;
    const shots = v.piece.shots;
    const pop = (offset, gain) => {
      const i = upperBound(shots, t - offset, (s) => s.time) - 1;
      if (i < 0) return 0;
      const since = t - offset - shots[i].time;
      return since < 0.4 ? gain * (0.4 + 0.6 * shots[i].velocity) * Math.exp(-since * 11) * Math.cos(since * 38) : 0;
    };
    const fire = pop(-st.flightIn, 0.3);
    v.nozzleRing.scale.set(1 + fire, 1 + fire, 1);
    const gulp = pop(st.flightOut, 0.3);
    v.catchRing.scale.set(1 + gulp, 1 + gulp, 1);
    v.horn.scale.set(1 + 0.4 * gulp, 1, 1 + 0.4 * gulp);
    v.horn.position.copy(v.hornRest).addScaledVector(v.hornAxis, 0.012 * gulp);
  }

  /** Billes en vie à l'instant t, et éclat des bouches et des cornets. */
  updateBalls(t) {
    const kit = this.kit;
    this.pool.drawStations(t, kit.shots, kit, this.trackColors, (pool) => this.drawTubes(t, pool));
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

  /**
   * Billes dans les tuyaux (circuit fermé, voir buildCircuit) : elles y circulent du cornet à la
   * bouche, en file. Leur couleur passe de la piste de la frappe qu'elles viennent de jouer à
   * celle de la prochaine, au fil du tuyau.
   */
  drawTubes(t, pool) {
    const p = (this._tp ??= [0, 0, 0]);
    const v = (this._tv ??= [0, 0, 0]);
    const c = (this._tc ??= new THREE.Color());
    const back = (this._tb ??= new Map());
    for (const view of this.views) {
      const circuit = view.piece.circuit;
      if (!circuit) continue;
      const shots = circuit.shots;
      // Vitesse : abscisses un peu plus tôt (même calcul), pour le flou de mouvement.
      back.clear();
      circuitBalls(circuit, t - VELOCITY_STEP, (s, k) => back.set(k, s));
      circuitBalls(circuit, t, (s, k, from, to) => {
        circuit.tube.pointAt(s, p);
        const before = back.get(k);
        if (before === undefined) v[0] = v[1] = v[2] = 0;
        else {
          const d = circuit.tube.tangentAt(s);
          const speed = (s - before) / VELOCITY_STEP;
          for (let i = 0; i < 3; i++) v[i] = d[i] * speed;
        }
        c.copy(this.trackColors[shots[from].track]).lerp(this.trackColors[shots[to].track], Math.min(1, s / circuit.length));
        pool.add(p, v, c);
      });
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
