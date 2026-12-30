// Le train du viaduc, derrière la verrière de la halle (nodes.skylight) : une locomotive à vapeur, son tender, des voitures à
// lanterneau. Dessiné une fois de profil, au trait près ; c'est le verre dépoli qui le fond.
//
// Rouge : ce qui fait écran au ciel. Vert : les lampes. Bleu : l'arête que le ciel accroche.

import * as THREE from 'three';

/** (m, grandeur réelle) longueur de la locomotive et de son tender, d'une voiture ; hauteur dessinée. */
export const TRAIN = { loco: 22, car: 20, tall: 4.7, cars: 8, scale: 0.72 };

const [BODY, LAMP, EDGE] = ['#ff0000', '#ffff00', '#ff00ff'];
const dim = (k) => `rgb(255,${Math.round(255 * k)},0)`;

function draw(c) {
  const { loco, tall } = TRAIN;
  const box = (x, y, w, h, color = BODY, r = 0) => {
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fill();
  };
  const shape = (points, color = BODY) => {
    c.fillStyle = color;
    c.beginPath();
    points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.fill();
  };
  const line = (points, wide, color = BODY) => {
    c.strokeStyle = color;
    c.lineWidth = wide;
    c.beginPath();
    points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.stroke();
  };
  const dot = (x, y, r, color = BODY) => {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  };
  /** Roue à rayons : le ciel passe entre eux. */
  const wheel = (x, r, spokes, turn = 0) => {
    c.strokeStyle = BODY;
    c.lineWidth = r * 0.17;
    c.beginPath();
    c.arc(x, r, r * 0.915, 0, Math.PI * 2);
    c.stroke();
    for (let i = 0; i < spokes; i++) {
      const a = turn + (i / spokes) * Math.PI * 2;
      line([[x, r], [x + Math.cos(a) * r * 0.9, r + Math.sin(a) * r * 0.9]], r * 0.07);
    }
    dot(x, r, r * 0.2);
  };
  const crown = (points) => line(points, 0.05, EDGE);

  // La locomotive, tournée vers x = 0. Une « Pacific » : bogie, trois essieux moteurs, un porteur sous la cabine.
  for (const x of [2.1, 4.1]) wheel(x, 0.48, 9);
  for (const [x, a] of [[6.1, 0.2], [8.15, 0.2], [10.2, 0.2]]) wheel(x, 0.97, 15, a);
  wheel(12.3, 0.55, 10);
  line([[6.1, 0.72], [10.2, 0.72]], 0.13); // bielle d'accouplement
  line([[3.6, 1.02], [8.15, 0.74]], 0.1); // bielle motrice
  for (const x of [6.1, 8.15, 10.2]) shape([[x - 0.5, 0.95], [x + 0.5, 0.95], [x + 0.32, 1.55], [x - 0.32, 1.55]]);
  box(2.35, 0.72, 1.5, 0.72, BODY, 0.12); // cylindre
  box(1.0, 1.02, 12.1, 0.2); // longeron
  shape([[0.35, 0.28], [1.15, 0.28], [1.15, 1.2], [0.85, 1.2]]); // chasse-pierres
  box(0.55, 0.95, 0.7, 0.26);
  line([[0.28, 1.12], [0.6, 1.12]], 0.16); // tampons
  box(3.9, 1.6, 8, 0.1); // tablier
  shape([[1.05, 1.22], [3.2, 1.62], [3.95, 1.62], [3.95, 1.7], [1.05, 1.7]]);
  shape([[1.25, 1.75], [1.25, 3.05], [1.4, 3.2], [9.2, 3.28], [11.3, 3.42], [11.3, 1.6], [1.4, 1.6]]); // chaudière et foyer
  shape([[0.98, 2.0], [1.27, 1.78], [1.27, 3.02], [0.98, 2.8]]); // porte de boîte à fumée
  for (const x of [3.4, 5.3, 7.2, 9.1]) line([[x, 1.7], [x, 3.31]], 0.07); // cerclages
  shape([[1.95, 3.15], [2.05, 4.1], [1.92, 4.16], [1.92, 4.3], [2.78, 4.3], [2.78, 4.16], [2.65, 4.1], [2.75, 3.15]]); // cheminée
  for (const [x, w, h] of [[4.6, 0.95, 0.62], [6.5, 1.15, 0.56]]) { c.fillStyle = BODY; c.beginPath(); c.ellipse(x, 3.2, w / 2, h, 0, 0, Math.PI, false); c.fill(); } // dôme, sablière
  box(8.5, 3.2, 0.12, 0.72); box(8.85, 3.2, 0.1, 0.6); dot(8.56, 3.95, 0.1); // sifflet, soupapes
  shape([[1.55, 1.75], [3.1, 1.75], [3.1, 3.5], [1.9, 3.5], [1.55, 3.2]]); // écran pare-fumée
  line([[3.2, 2.72], [11.2, 2.86]], 0.05); // main courante
  dot(0.95, 3.32, 0.17, LAMP); // fanal
  box(0.92, 3.1, 0.1, 0.1);
  // La cabine, son toit qui déborde, le feu du foyer qui l'éclaire du dedans.
  shape([[11.1, 1.2], [13.1, 1.2], [13.1, 2.6], [12.95, 2.6], [12.95, 3.75], [11.1, 3.75]]);
  shape([[10.85, 3.68], [13.75, 3.68], [13.6, 3.9], [12.3, 4.06], [11.05, 3.92]]);
  box(11.35, 2.65, 0.62, 0.78, dim(0.7), 0.05);
  box(12.15, 2.65, 0.6, 0.78, dim(0.9), 0.05);
  dot(12.42, 2.86, 0.16); box(12.24, 2.6, 0.36, 0.18, BODY, 0.05); // le mécanicien
  box(11.2, 0.72, 1.3, 0.1, dim(0.55)); // rougeoiement du cendrier
  for (const x of [13.0, 13.55]) line([[x, 0.55], [x, 1.5]], 0.05);
  // Le tender et son charbon.
  for (const x of [14.7, 16.1, 18.9, 20.3]) wheel(x, 0.5, 9);
  box(13.9, 0.92, 7.4, 0.24);
  box(14.0, 1.1, 7.2, 1.75, BODY, 0.08);
  shape([[14.2, 2.8], [14.6, 3.3], [15.3, 3.18], [15.9, 3.52], [16.7, 3.36], [17.4, 3.6], [18.2, 3.3], [18.9, 3.36], [19.4, 2.8]]);
  box(19.5, 2.8, 1.3, 0.28);
  line([[13.2, 1.05], [14.1, 1.05]], 0.18);
  line([[21.1, 1.05], [loco + 0.5, 1.05]], 0.16);
  crown([[1.35, 3.17], [1.9, 3.18]]);
  crown([[2.8, 3.21], [4.1, 3.24]]);
  crown([[7.1, 3.26], [9.2, 3.29], [10.9, 3.4]]);
  crown([[11.05, 3.92], [12.3, 4.06], [13.6, 3.9]]);
  crown([[14.0, 2.86], [14.2, 2.86]]);

  // Une voiture : caisse à montants, fenêtres à impostes, portières aux deux bouts, lanterneau, bogies, soufflets.
  const o = loco;
  for (const b of [3.3, 16.7]) {
    for (const x of [b - 1.25, b + 1.25]) wheel(o + x, 0.46, 12);
    box(o + b - 1.75, 0.42, 3.5, 0.2, BODY, 0.08);
    shape([[o + b - 0.6, 0.6], [o + b + 0.6, 0.6], [o + b + 0.35, 0.95], [o + b - 0.35, 0.95]]);
  }
  box(o + 0.5, 0.95, 19, 2.45, BODY, 0.06);
  box(o - 0.1, 1.1, 0.7, 2.1); box(o + 19.4, 1.1, 0.7, 2.1); // soufflets
  shape([[o + 5.6, 0.95], [o + 6.2, 0.55], [o + 13.8, 0.55], [o + 14.4, 0.95]]); // caisses à batteries, tirants
  shape([[o + 0.3, 3.36], [o + 0.75, 3.66], [o + 1.5, 3.78], [o + 18.5, 3.78], [o + 19.25, 3.66], [o + 19.7, 3.36]]);
  shape([[o + 1.6, 3.76], [o + 1.95, 4.06], [o + 18.05, 4.06], [o + 18.4, 3.76]]); // lanterneau
  for (let i = 0; i < 12; i++) box(o + 2.35 + i * 1.31, 3.84, 0.78, 0.13, dim(0.42));
  for (const x of [4.6, 8.3, 12, 15.7]) box(o + x, 4.04, 0.26, 0.2, BODY, 0.05); // aérateurs
  for (let i = 0; i < 9; i++) {
    const x = o + 2.6 + i * 1.66;
    box(x, 1.98, 1.22, 0.92, dim(0.82 + 0.18 * Math.sin(i * 7.3)), 0.07);
    box(x, 2.98, 1.22, 0.24, dim(0.5), 0.04); // imposte
    if (i % 3 !== 1) shape([[x, 2.9], [x + 0.2, 2.9], [x + 0.05, 2.3], [x, 1.98]], dim(0.34)), shape([[x + 1.22, 2.9], [x + 1.02, 2.9], [x + 1.17, 2.3], [x + 1.22, 1.98]], dim(0.34)); // rideaux
    // Des voyageurs : une tête, des épaules ; certains ont un chapeau.
    for (const [k, at] of [[0, 0.36], [1, 0.84]]) {
      const h = Math.sin(i * 12.9 + k * 78.2) * 43758.5;
      const r = h - Math.floor(h);
      if (r < 0.42) continue;
      dot(x + at, 2.3 + r * 0.08, 0.115);
      box(x + at - 0.19, 1.98, 0.38, 0.2 + r * 0.05, BODY, 0.09);
      if (r > 0.75) box(x + at - 0.17, 2.4 + r * 0.05, 0.34, 0.05), box(x + at - 0.1, 2.42 + r * 0.05, 0.2, 0.1);
    }
  }
  for (const x of [1.15, 18.05]) box(o + x, 1.98, 0.62, 1.05, dim(0.6), 0.06);
  crown([[o + 0.75, 3.66], [o + 1.5, 3.78]]);
  crown([[o + 1.95, 4.07], [o + 18.05, 4.07]]);
  crown([[o + 18.5, 3.78], [o + 19.25, 3.66]]);
  return tall;
}

let drawn = null;
/** La planche : [locomotive et tender | une voiture], l'avant à gauche, les rails en bas. */
export function trainMap() {
  if (drawn) return drawn;
  const [w, h] = [4096, 512];
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const c = canvas.getContext('2d');
  c.fillStyle = '#000';
  c.fillRect(0, 0, w, h);
  c.setTransform(w / (TRAIN.loco + TRAIN.car), 0, 0, -h / TRAIN.tall, 0, h);
  c.lineCap = 'round';
  draw(c);
  drawn = new THREE.CanvasTexture(canvas);
  drawn.anisotropy = 4;
  return drawn;
}
