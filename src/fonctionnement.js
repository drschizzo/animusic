// Page « Comment fonctionne Animusic » : schémas interactifs en SVG, sans dépendance.
// Chaque schéma est autonome ; les animations ne tournent que lorsqu'il est visible.

import { STAGE_PLANS, planStage } from './core/stagePlans.js';
import './fonctionnement.css';

const NS = 'http://www.w3.org/2000/svg';
const COLORS = ['#ff8a3d', '#3dc6ff', '#b56bff', '#5cff8f', '#ff5c8a', '#ffe14d'];
const STEEL = '#9aa1ad';
const G = 9.8;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Crée un élément SVG, l'ajoute à `parent` s'il est donné. */
function el(tag, attrs = {}, parent) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  if (parent) parent.appendChild(node);
  return node;
}
function svgIn(figure, w, h, label) {
  return el('svg', { viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': label }, figure.querySelector('.fig-body'));
}
/** Nombre au format français. */
const fr = (x, digits = 2) => x.toFixed(digits).replace('.', ',');

/** Rend un groupe SVG cliquable au clavier comme à la souris. */
function clickable(g, label, onSelect) {
  g.classList.add('hit');
  g.setAttribute('tabindex', '0');
  g.setAttribute('role', 'button');
  g.setAttribute('aria-label', label);
  g.addEventListener('click', onSelect);
  g.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect();
    }
  });
}

/** Boucle d'animation active seulement quand `figure` est à l'écran et que `isPlaying()` est vrai. */
function animate(figure, step, isPlaying) {
  let visible = false;
  let last = 0;
  let raf = 0;
  const frame = (now) => {
    raf = 0;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    step(dt);
    if (visible && isPlaying()) raf = requestAnimationFrame(frame);
    else last = 0;
  };
  const kick = () => {
    if (!raf && visible && isPlaying()) raf = requestAnimationFrame(frame);
  };
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    kick();
  }).observe(figure);
  return kick;
}

/** Bouton Lecture / Pause d'un schéma. */
function playButton(figure, state, kick) {
  const button = figure.querySelector('.play');
  const sync = () => {
    button.textContent = state.playing ? 'Pause' : 'Lecture';
    button.setAttribute('aria-label', state.playing ? 'Pause' : 'Lecture');
  };
  button.addEventListener('click', () => {
    state.playing = !state.playing;
    sync();
    kick();
  });
  sync();
  return sync;
}

// ---------------------------------------------------------------------------------------
// 1. Rouleau de piano
// ---------------------------------------------------------------------------------------

const NOTE_NAMES = ['Do', 'Do♯', 'Ré', 'Ré♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'];
/** Nom d'une hauteur MIDI, convention française (60 = Do 3). */
const noteName = (n) => `${NOTE_NAMES[n % 12]} ${Math.floor(n / 12) - 2}`;

function pianoRoll() {
  const figure = document.getElementById('fig-roll');
  const readout = figure.querySelector('.readout');
  const W = 680;
  const H = 230;
  const svg = svgIn(figure, W, H, 'Rouleau de piano de trois pistes');
  const x0 = 70;
  const x1 = 664;
  const yTop = 14;
  const yBot = 190;
  const lo = 34;
  const hi = 86;
  const span = 8;
  const X = (t) => x0 + (t / span) * (x1 - x0);
  const Y = (p) => yBot - ((p - lo) / (hi - lo)) * (yBot - yTop);

  // Mesures et secondes.
  for (let s = 0; s <= span; s++) {
    el('line', { x1: X(s), x2: X(s), y1: yTop, y2: yBot, stroke: 'rgba(255,255,255,0.06)' }, svg);
    el('text', { x: X(s), y: yBot + 16, 'text-anchor': 'middle', class: 'small', text: `${s} s` }, svg);
  }
  for (const p of [36, 48, 60, 72, 84]) {
    el('line', { x1: x0, x2: x1, y1: Y(p), y2: Y(p), stroke: 'rgba(255,255,255,0.05)' }, svg);
    el('text', { x: x0 - 8, y: Y(p) + 4, 'text-anchor': 'end', class: 'small', text: noteName(p) }, svg);
  }

  // Trois pistes : une mélodie, des accords, une basse (tempo : 120 à la noire, 0,5 s par temps).
  const tracks = [
    { name: 'Marimba', program: 'Marimba (n° 13)', color: COLORS[0], notes: [] },
    { name: 'Piano', program: 'Piano acoustique (n° 1)', color: COLORS[1], notes: [] },
    { name: 'Basse', program: 'Basse électrique (n° 34)', color: COLORS[3], notes: [] },
  ];
  const melody = [76, 79, 81, 79, 76, 74, 72, 74, 76, 79, 83, 81, 79, 76, 79, 81];
  melody.forEach((p, i) => {
    const long = i % 4 === 3;
    tracks[0].notes.push({ p, t: i * 0.5, d: long ? 0.45 : 0.22, v: 70 + ((i * 37) % 40) });
  });
  const chords = [
    [60, 64, 67],
    [57, 60, 64],
    [53, 57, 60],
    [55, 59, 62],
  ];
  chords.forEach((c, i) => c.forEach((p) => tracks[1].notes.push({ p, t: i * 2, d: 1.9, v: 64 })));
  const bass = [36, 36, 43, 36, 33, 33, 40, 33, 41, 41, 36, 41, 43, 43, 38, 43];
  bass.forEach((p, i) => tracks[2].notes.push({ p, t: i * 0.5, d: 0.4, v: i % 2 ? 84 : 108 }));

  let selected = null;
  const show = (rect, track, n) => {
    if (selected) selected.setAttribute('stroke', 'none');
    selected = rect;
    rect.setAttribute('stroke', '#fff');
    readout.innerHTML = `<strong>${track.name}</strong> (son demandé : ${track.program}) · hauteur ${noteName(n.p)} · début ${fr(n.t)} s · durée ${fr(n.d)} s · vélocité ${n.v} sur 127`;
  };
  for (const track of tracks) {
    for (const n of track.notes) {
      const r = el(
        'rect',
        {
          x: X(n.t),
          y: Y(n.p) - 3.5,
          width: Math.max(4, X(n.t + n.d) - X(n.t)),
          height: 7,
          rx: 2,
          fill: track.color,
          'fill-opacity': 0.4 + (n.v / 127) * 0.6,
          'stroke-width': 1.5,
          class: 'note',
          tabindex: 0,
          'aria-label': `${track.name}, ${noteName(n.p)}, ${fr(n.t)} s`,
        },
        svg,
      );
      r.style.cursor = 'pointer';
      r.addEventListener('pointerenter', () => show(r, track, n));
      r.addEventListener('click', () => show(r, track, n));
      r.addEventListener('focus', () => show(r, track, n));
    }
  }
  // Légende.
  tracks.forEach((track, i) => {
    const lx = x0 + i * 120;
    el('rect', { x: lx, y: H - 14, width: 10, height: 10, rx: 2, fill: track.color }, svg);
    el('text', { x: lx + 16, y: H - 5, text: track.name }, svg);
  });
}

// ---------------------------------------------------------------------------------------
// 2. Les étapes
// ---------------------------------------------------------------------------------------

function pipeline() {
  const figure = document.getElementById('fig-pipeline');
  const panel = figure.querySelector('.panel');
  const steps = [
    {
      title: 'Lecture',
      sub: 'pistes et notes',
      text: 'Le fichier est découpé en pistes et en notes. Pour chaque piste, on retient l’instrument General MIDI demandé ; pour chaque note, sa hauteur, son début, sa durée et sa vélocité. Les instants sont convertis en secondes d’après le tempo du morceau.',
    },
    {
      title: 'Répartition',
      sub: 'les instruments',
      text: 'Chaque piste reçoit un instrument, d’après le son demandé et la nature de ses notes : graves ou aiguës, brèves ou tenues, isolées ou en accords. Chaque instrument est construit à la mesure de sa partie (une lame, une cloche ou une corde par hauteur jouée), puis placé sur une estrade. Le réseau de tapis est ensuite tracé entre les instruments.',
    },
    {
      title: 'Chorégraphie',
      sub: 'les mouvements',
      text: 'Pour chaque note, on calcule le geste qui la produit : l’instant du tir et la trajectoire de la bille, son passage sur les tapis, l’enfoncement d’une touche, le balancement d’une cloche après le choc. Ces calculs ne dépendent que des notes.',
    },
    {
      title: 'Mise en scène',
      sub: 'lumière et caméra',
      text: 'Le morceau est découpé en sections d’après les changements d’activité des instruments, et chaque section reçoit son éclairage. Le réalisateur prépare ensuite la suite des plans de caméra pour tout le morceau (partie 8).',
    },
    {
      title: 'Image et son',
      sub: 'à chaque image',
      text: 'Pendant la lecture, le lecteur de sons joue les notes. À chaque image, la scène est placée dans l’état qui correspond à l’instant entendu, en évaluant les formules préparées à l’étape précédente, puis elle est dessinée. Rien n’est simulé à ce moment-là.',
    },
  ];
  const W = 680;
  const svg = svgIn(figure, W, 96, 'Les cinq étapes du traitement');
  const bw = 120;
  const gap = (W - 2 - steps.length * bw) / (steps.length - 1);
  el(
    'defs',
    {},
    svg,
  ).innerHTML = `<marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 8 4 0 8z" fill="rgba(255,255,255,0.35)"/></marker>`;
  const groups = steps.map((s, i) => {
    const x = 1 + i * (bw + gap);
    if (i > 0) el('line', { x1: x - gap + 3, x2: x - 4, y1: 40, y2: 40, stroke: 'rgba(255,255,255,0.35)', 'marker-end': 'url(#arrow)' }, svg);
    const g = el('g', {}, svg);
    el('rect', { x, y: 12, width: bw, height: 56, rx: 10, class: 'box' }, g);
    el('text', { x: x + bw / 2, y: 37, 'text-anchor': 'middle', class: 'strong', text: s.title }, g);
    el('text', { x: x + bw / 2, y: 54, 'text-anchor': 'middle', class: 'small', text: s.sub }, g);
    clickable(g, s.title, () => select(i));
    return g;
  });
  // Les quatre premières étapes : une seule fois, au chargement.
  const xEnd = 1 + 3 * (bw + gap) + bw;
  el('path', { d: `M1 78 v6 H${xEnd} v-6`, fill: 'none', stroke: 'rgba(255,255,255,0.22)' }, svg);
  el('text', { x: xEnd / 2, y: 95, 'text-anchor': 'middle', class: 'small', text: 'une fois, au chargement' }, svg);
  const x5 = 1 + 4 * (bw + gap);
  el('path', { d: `M${x5} 78 v6 H${x5 + bw} v-6`, fill: 'none', stroke: 'rgba(255,210,122,0.5)' }, svg);
  el('text', { x: x5 + bw / 2, y: 95, 'text-anchor': 'middle', class: 'small', text: 'à chaque image' }, svg);

  function select(i) {
    groups.forEach((g, k) => g.classList.toggle('on', k === i));
    panel.innerHTML = `<h3>${i + 1}. ${steps[i].title}</h3><p>${steps[i].text}</p>`;
  }
  select(0);
}

// ---------------------------------------------------------------------------------------
// 3. Tir calculé à rebours
// ---------------------------------------------------------------------------------------

function ballistic() {
  const figure = document.getElementById('fig-ballistic');
  const readout = figure.querySelector('.readout');
  const tInput = figure.querySelector('.t');
  const TInput = figure.querySelector('.T');
  const W = 680;
  const H = 332;
  const svg = svgIn(figure, W, H, 'Vue de côté : un canon tire des billes vers trois lames');
  const SPAN = 10;
  tInput.max = SPAN;

  // Scène vue de côté (mètres). Échelle horizontale et verticale différentes : c'est un schéma.
  const cannon = [0, 0.7];
  const bars = [
    { x: 2.6, y: 1.2, color: COLORS[0] },
    { x: 4.2, y: 1.2, color: COLORS[5] },
    { x: 5.8, y: 1.2, color: COLORS[1] },
  ];
  const groundY = 196;
  const SX = (x) => 50 + x * 98;
  const SY = (y) => groundY - y * 28;
  const notes = [
    [2.2, 0],
    [2.8, 1],
    [3.2, 2],
    [3.6, 1],
    [4.4, 0],
    [4.8, 2],
    [5.6, 1],
    [6.0, 1],
    [6.4, 0],
    [7.2, 2],
    [7.6, 1],
    [8.2, 0],
    [8.6, 2],
    [9.2, 1],
  ].map(([t, b]) => ({ t, b }));

  const state = { t: 1, T: Number(TInput.value), playing: !reducedMotion };

  // Décor fixe.
  el('line', { x1: 20, x2: W - 20, y1: groundY, y2: groundY, stroke: 'rgba(255,255,255,0.2)' }, svg);
  const trails = el('g', {}, svg);
  const barEls = bars.map((b, i) => {
    el('line', { x1: SX(b.x), x2: SX(b.x), y1: SY(b.y) + 4, y2: groundY, stroke: 'rgba(255,255,255,0.15)', 'stroke-width': 2 }, svg);
    const r = el('rect', { x: SX(b.x) - 22, y: SY(b.y) - 3, width: 44, height: 7, rx: 2, fill: b.color, 'fill-opacity': 0.35 }, svg);
    el('text', { x: SX(b.x), y: SY(b.y) + 22, 'text-anchor': 'middle', class: 'small', text: `lame ${i + 1}` }, svg);
    return r;
  });
  const barrel = el('rect', { x: 0, y: -5, width: 34, height: 10, rx: 3, fill: '#c9ced8' }, svg);
  el('circle', { cx: SX(cannon[0]), cy: SY(cannon[1]), r: 12, fill: '#2a2f3d', stroke: 'rgba(255,255,255,0.3)' }, svg);
  el('rect', { x: SX(cannon[0]) - 6, y: SY(cannon[1]) + 8, width: 12, height: groundY - SY(cannon[1]) - 8, fill: '#2a2f3d' }, svg);
  el('text', { x: SX(cannon[0]), y: groundY + 14, 'text-anchor': 'middle', class: 'small', text: 'canon' }, svg);
  const balls = el('g', {}, svg);

  // Partition en bas : une ligne par lame, point plein = impact, cercle = tir.
  const tx0 = 70;
  const tx1 = W - 20;
  const TX = (t) => tx0 + (t / SPAN) * (tx1 - tx0);
  const laneY = (b) => 256 + b * 18;
  for (let b = 0; b < 3; b++) {
    el('line', { x1: tx0, x2: tx1, y1: laneY(b), y2: laneY(b), stroke: 'rgba(255,255,255,0.07)' }, svg);
    el('text', { x: tx0 - 10, y: laneY(b) + 4, 'text-anchor': 'end', class: 'small', text: `lame ${b + 1}` }, svg);
  }
  el('text', { x: tx1, y: 236, 'text-anchor': 'end', class: 'small', text: '○ tir   ● note (impact)' }, svg);
  const shotMarks = el('g', {}, svg);
  for (const n of notes) {
    n.dot = el('circle', { cx: TX(n.t), cy: laneY(n.b), r: 4, fill: bars[n.b].color }, svg);
  }
  const cursor = el('line', { y1: 246, y2: 310, stroke: '#fff', 'stroke-width': 1 }, svg);
  const cursorHit = el('rect', { x: tx0, y: 244, width: tx1 - tx0, height: 68, fill: 'transparent' }, svg);
  cursorHit.style.cursor = 'ew-resize';
  for (let s = 0; s <= SPAN; s += 2) el('text', { x: TX(s), y: 326, 'text-anchor': 'middle', class: 'small', text: `${s} s` }, svg);

  /** Vitesse de départ pour atteindre la lame `b` en T secondes. */
  const velocity = (b, T) => {
    const target = bars[b];
    return [(target.x - cannon[0]) / T, (target.y - cannon[1]) / T + 0.5 * G * T];
  };
  const at = (v, dt) => [cannon[0] + v[0] * dt, cannon[1] + v[1] * dt - 0.5 * G * dt * dt];

  function drawShots() {
    shotMarks.replaceChildren();
    for (const n of notes) {
      const launch = n.t - state.T;
      el('line', { x1: TX(Math.max(0, launch)), x2: TX(n.t), y1: laneY(n.b), y2: laneY(n.b), stroke: bars[n.b].color, 'stroke-opacity': 0.35 }, shotMarks);
      if (launch >= 0) el('circle', { cx: TX(launch), cy: laneY(n.b), r: 3.5, fill: 'var(--surface)', stroke: bars[n.b].color }, shotMarks);
    }
  }

  function render() {
    const { t, T } = state;
    balls.replaceChildren();
    trails.replaceChildren();
    // Billes en vol (parabole), puis petit rebond après l'impact.
    for (const n of notes) {
      const dt = t - (n.t - T);
      if (dt < 0 || dt > T + 0.7) continue;
      const v = velocity(n.b, T);
      const color = bars[n.b].color;
      let p;
      let opacity = 1;
      if (dt <= T) {
        p = at(v, dt);
        const pts = [];
        for (let k = 0; k <= 24; k++) {
          const q = at(v, (k / 24) * T);
          pts.push(`${SX(q[0])},${SY(q[1]) - 6}`);
        }
        el('polyline', { points: pts.join(' '), fill: 'none', stroke: color, 'stroke-opacity': 0.3, 'stroke-dasharray': '3 4' }, trails);
      } else {
        const a = dt - T;
        const hit = [bars[n.b].x, bars[n.b].y];
        p = [hit[0] + v[0] * 0.25 * a, hit[1] + 2.2 * a - 0.5 * G * a * a];
        opacity = Math.max(0, 1 - a / 0.7);
      }
      el('circle', { cx: SX(p[0]), cy: SY(p[1]) - 6, r: 6, fill: color, 'fill-opacity': opacity }, balls);
    }
    // Éclat des lames : il décroît après chaque impact.
    bars.forEach((b, i) => {
      let glow = 0;
      for (const n of notes) if (n.b === i && t >= n.t) glow = Math.max(glow, Math.exp(-(t - n.t) * 5));
      barEls[i].setAttribute('fill-opacity', 0.35 + 0.65 * glow);
    });
    // Le canon vise le prochain tir.
    const next = notes.find((n) => n.t - T >= t - 0.15) ?? notes[notes.length - 1];
    const v = velocity(next.b, T);
    const angle = (Math.atan2(v[1] * 28, v[0] * 98) * 180) / Math.PI;
    barrel.setAttribute('transform', `translate(${SX(cannon[0])},${SY(cannon[1])}) rotate(${-angle})`);
    // Partition.
    cursor.setAttribute('x1', TX(t));
    cursor.setAttribute('x2', TX(t));
    tInput.value = t;
    figure.querySelector('.tv').textContent = `${fr(t)} s`;
    const upcoming = notes.find((n) => n.t > t);
    if (upcoming) {
      const speed = Math.hypot(...velocity(upcoming.b, T));
      readout.textContent = `Note suivante : lame ${upcoming.b + 1} à ${fr(upcoming.t)} s → tir à ${fr(upcoming.t - T)} s, à ${fr(speed, 1)} m/s.`;
    } else {
      readout.textContent = 'Fin de l’extrait.';
    }
  }

  const kick = animate(
    figure,
    (dt) => {
      state.t += dt;
      if (state.t > SPAN) state.t = 0;
      render();
    },
    () => state.playing,
  );
  const syncButton = playButton(figure, state, kick);
  const pause = () => {
    state.playing = false;
    syncButton();
  };
  tInput.addEventListener('input', () => {
    pause();
    state.t = Number(tInput.value);
    render();
  });
  TInput.addEventListener('input', () => {
    state.T = Number(TInput.value);
    figure.querySelector('.Tv').textContent = `${fr(state.T, 2).replace(/0$/, '')} s`;
    drawShots();
    render();
  });
  // Glisser sur la partition déplace l'instant.
  const scrub = (e) => {
    const box = svg.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * W;
    state.t = Math.min(SPAN, Math.max(0, ((x - tx0) / (tx1 - tx0)) * SPAN));
    render();
  };
  cursorHit.addEventListener('pointerdown', (e) => {
    pause();
    cursorHit.setPointerCapture(e.pointerId);
    scrub(e);
  });
  cursorHit.addEventListener('pointermove', (e) => {
    if (cursorHit.hasPointerCapture(e.pointerId)) scrub(e);
  });
  drawShots();
  render();
}

// ---------------------------------------------------------------------------------------
// 4. Le circuit d'une bille
// ---------------------------------------------------------------------------------------

/** Chemin polygonal parcouru à vitesse constante : longueur et point à l'abscisse s. */
function path(points) {
  const segs = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    const len = Math.hypot(bx - ax, by - ay);
    segs.push({ ax, ay, bx, by, len, from: total });
    total += len;
  }
  return {
    length: total,
    at(s) {
      s = Math.min(total, Math.max(0, s));
      const seg = segs.find((g) => s <= g.from + g.len) ?? segs[segs.length - 1];
      const u = seg.len ? (s - seg.from) / seg.len : 0;
      return [seg.ax + (seg.bx - seg.ax) * u, seg.ay + (seg.by - seg.ay) * u];
    },
    d: 'M' + points.map((p) => p.join(' ')).join(' L'),
  };
}

function ballLoop() {
  const figure = document.getElementById('fig-loop');
  const panel = figure.querySelector('.panel');
  const W = 680;
  const H = 290;
  const svg = svgIn(figure, W, H, 'Circuit d’une bille, du distributeur à l’instrument et retour');
  const color = COLORS[0];
  const BALL = 5.5;

  // Tracés (unités du schéma ; 1 unité ≈ 1 px).
  const feedY = 110;
  const returnY = 236;
  const gateX = 470;
  const pre = path([
    [60, feedY],
    [gateX, feedY],
  ]);
  const post = path([
    [gateX, feedY],
    [520, feedY],
    [556, feedY],
    [556, 44],
    [592, 44],
  ]);
  const back = path([
    [618, 150],
    [618, returnY],
    [130, returnY],
  ]);
  const chute = path([
    [104, returnY],
    [26, returnY],
    [26, 8],
    [60, 8],
    [60, 20],
  ]);
  const hit = [634, 78];
  const cornet = [618, 146];
  const paintX = 230;
  const V = 75; // vitesse des tapis
  const FLIGHT = 0.45; // de la buse à la cible
  const DROP = 0.35; // de la cible au cornet
  const SLACK = 1.1; // avance d'une bille sur sa porte
  const GAP = 2 * BALL + 1; // écart minimal entre deux billes à l'arrêt

  // Machines.
  const gBelt = el('g', {}, svg);
  el('path', { d: pre.d, stroke: '#3a3f4d', 'stroke-width': 14, 'stroke-linecap': 'round', fill: 'none' }, gBelt);
  el('path', { d: `M${gateX} ${feedY} L520 ${feedY}`, stroke: '#3a3f4d', 'stroke-width': 14, fill: 'none' }, gBelt);
  el('path', { d: back.d, stroke: '#3a3f4d', 'stroke-width': 14, 'stroke-linejoin': 'round', fill: 'none' }, gBelt);
  el('line', { x1: 520, x2: 556, y1: feedY, y2: feedY, stroke: 'rgba(255,255,255,0.12)', 'stroke-width': 10, 'stroke-dasharray': '2 3' }, gBelt);
  el('text', { x: 548, y: feedY + 26, 'text-anchor': 'middle', class: 'small', text: 'sous une vitre' }, gBelt);
  // Plancher de l'estrade.
  el('rect', { x: 540, y: 120, width: 120, height: 8, fill: '#2a2f3d' }, svg);

  const stages = [];
  const stage = (title, text, draw, label, lx, ly, anchor = 'middle') => {
    const g = el('g', {}, svg);
    draw(g);
    el('text', { x: lx, y: ly, 'text-anchor': anchor, text: label }, g);
    clickable(g, title, () => select(stages.indexOf(entry)));
    const entry = { g, title, text };
    stages.push(entry);
    return g;
  };

  stage(
    'Distributeur et colonne de réserve',
    'La colonne de verre contient les billes brutes, en acier nu. Le distributeur les pose une à une sur le tapis d’alimentation de l’instrument, à l’instant calculé pour qu’elles arrivent à temps. Le niveau de la colonne varie : billes rentrées moins billes servies.',
    (g) => {
      el('rect', { x: 46, y: 16, width: 28, height: 88, rx: 6, class: 'box', 'fill-opacity': 0.6 }, g);
      for (let i = 0; i < 6; i++) el('circle', { cx: 60, cy: 96 - i * 12, r: BALL, fill: STEEL }, g);
    },
    'Distributeur',
    60,
    136,
  );
  stage(
    'Calibreuse',
    'La bille sort du distributeur un peu trop grosse. Une meule qui tourne au-dessus de la bande la ramène au diamètre qui convient à son instrument.',
    (g) => {
      el('circle', { cx: 150, cy: feedY - 22, r: 13, class: 'box' }, g);
      el('path', { d: 'M150 76 v16 M137 88 h26', stroke: 'rgba(255,255,255,0.3)' }, g);
    },
    'Calibreuse',
    150,
    136,
  );
  stage(
    'Cabine de peinture',
    'La bille y est teinte de la couleur de sa piste. Les couleurs permettent de suivre chaque partie musicale à l’écran, du tapis jusqu’à l’instrument.',
    (g) => {
      el('rect', { x: paintX - 22, y: feedY - 30, width: 44, height: 40, rx: 4, class: 'box' }, g);
      el('circle', { cx: paintX, cy: feedY - 16, r: 5, fill: color }, g);
    },
    'Peinture',
    paintX,
    136,
  );
  stage(
    'Tapis d’alimentation',
    'La bille roule à 2 m/s jusqu’au pied de l’estrade de son instrument. Les billes y passent dans l’ordre des notes : un passage rapide arrive sous la forme d’un groupe serré, qu’on voit venir avant de l’entendre.',
    (g) => {
      el('rect', { x: 260, y: feedY - 10, width: 190, height: 20, fill: 'transparent' }, g);
    },
    'Tapis (2 m/s)',
    350,
    136,
  );
  stage(
    'Porte d’échappement',
    'La bille arrive en avance et attend contre un cliquet, derrière celles qui doivent partir avant elle. Le cliquet la lâche à l’instant précis où elle doit partir pour être jouée à temps : la durée du reste du trajet est connue, donc l’instant du lâcher aussi.',
    (g) => {
      el('rect', { x: gateX - 3, y: feedY - 22, width: 6, height: 16, rx: 1, fill: '#c9a24a' }, g);
      el('circle', { cx: gateX, cy: feedY - 24, r: 4, fill: '#c9a24a' }, g);
    },
    'Porte',
    gateX,
    136,
  );
  stage(
    'Colonne et vis d’Archimède',
    'La bille roule sous une vitre, dans l’épaisseur de l’estrade, et entre dans une colonne de verre. Une vis d’Archimède sans axe, qui tourne autour d’elle, la monte jusqu’à la rampe de l’instrument.',
    (g) => {
      el('rect', { x: 547, y: 38, width: 18, height: 82, rx: 4, class: 'box', 'fill-opacity': 0.5 }, g);
      for (let y = 46; y < 116; y += 10) el('path', { d: `M548 ${y} L564 ${y + 6}`, stroke: 'rgba(255,255,255,0.25)' }, g);
    },
    'Colonne',
    520,
    60,
    'end',
  );
  const bell = el('rect', { x: 638, y: 56, width: 12, height: 52, rx: 3, fill: color, 'fill-opacity': 0.35 }, svg);
  stage(
    'Instrument',
    'Une buse projette la bille sur sa cible (ici une cloche) à l’instant de la note. La bille rebondit et tombe dans un cornet placé sous la cible. Pour les notes tenues, elle tombe dans une coupelle (partie 5).',
    (g) => {
      el('rect', { x: 584, y: 38, width: 16, height: 12, rx: 2, fill: '#c9ced8' }, g);
      el('rect', { x: 632, y: 50, width: 24, height: 64, fill: 'transparent' }, g);
      el('path', { d: `M${cornet[0] - 13} ${cornet[1] - 10} L${cornet[0] - 4} ${cornet[1] + 4} h8 L${cornet[0] + 13} ${cornet[1] - 10}`, fill: 'none', stroke: '#c9ced8', 'stroke-width': 2 }, g);
    },
    'Cloche',
    644,
    32,
  );
  stage(
    'Collecteur et tapis de retour',
    'Les cornets débouchent dans un collecteur. La bille, toujours peinte, retombe sur le tapis de retour, qui la ramène vers les salles des machines.',
    (g) => {
      el('rect', { x: 200, y: returnY - 10, width: 380, height: 20, fill: 'transparent' }, g);
    },
    'Tapis de retour',
    400,
    returnY + 28,
  );
  stage(
    'Bac de décapage',
    'Au bout du tapis de retour, la bille plonge dans un bain qui lui retire sa couleur. Une vis la sort du bac, et une goulotte de verre la monte en haut de la colonne de réserve du distributeur. Elle peut resservir.',
    (g) => {
      el('path', { d: chute.d, fill: 'none', stroke: 'rgba(255,255,255,0.14)', 'stroke-width': 13, 'stroke-linejoin': 'round' }, g);
      el('rect', { x: 80, y: returnY - 14, width: 50, height: 28, rx: 4, fill: '#1f4a35', stroke: '#3f8f63' }, g);
    },
    'Décapage',
    105,
    returnY + 28,
  );

  const ballsLayer = el('g', {}, svg);

  // Notes de l'instrument : un motif de 8 s, répété, avec un passage serré.
  const PERIOD = 8;
  const pattern = [0.5, 1.5, 2.5, 3.0, 3.5, 4.5, 4.75, 5.0, 5.25, 5.5, 6.5, 7.25];
  const notesAround = (t) => {
    const out = [];
    for (let k = Math.floor((t - 20) / PERIOD); k <= Math.floor((t + 20) / PERIOD); k++) for (const p of pattern) out.push(k * PERIOD + p);
    return out;
  };
  const toBuse = post.length / V;
  const toGate = pre.length / V;

  const state = { t: 0, playing: !reducedMotion };
  function render() {
    const t = state.t;
    ballsLayer.replaceChildren();
    let ahead = Infinity; // position de la bille précédente avant la porte
    let glow = 0;
    for (const tn of notesAround(t)) {
      const buse = tn - FLIGHT;
      const release = buse - toBuse;
      const born = release - SLACK - toGate;
      if (t < born) continue;
      let p;
      let painted = true;
      if (t < release) {
        // Tapis d'accumulation : la bille avance jusqu'à la porte ou jusqu'à celle de devant.
        const s = Math.min((t - born) * V, pre.length, ahead - GAP);
        ahead = s;
        if (s < 0) continue;
        p = pre.at(s);
        painted = p[0] >= paintX;
      } else {
        ahead = Infinity;
        if (t < buse) p = post.at((t - release) * V);
        else if (t < tn) {
          // Vol de la buse à la cloche.
          const u = (t - buse) / FLIGHT;
          p = [592 + (hit[0] - 592) * u, 44 + (hit[1] - 44) * u - 22 * u * (1 - u) * 2];
        } else if (t < tn + DROP) {
          const u = (t - tn) / DROP;
          p = [hit[0] + (cornet[0] - hit[0]) * u, hit[1] + (cornet[1] - hit[1]) * u * u - 14 * u * (1 - u)];
        } else {
          const s = (t - tn - DROP) * V;
          if (s < back.length) p = back.at(s);
          else {
            const bath = s - back.length;
            const sink = 0.8 * V;
            if (bath < sink) {
              p = [130 - Math.min(1, bath / (0.3 * V)) * 26, returnY + Math.min(4, bath / 6)];
              painted = bath < sink / 2;
            } else if (bath - sink < chute.length) {
              p = chute.at(bath - sink);
              painted = false;
            } else continue;
          }
        }
        if (t >= tn) glow = Math.max(glow, Math.exp(-(t - tn) * 6));
      }
      el('circle', { cx: p[0], cy: p[1], r: BALL, fill: painted ? color : STEEL }, ballsLayer);
    }
    bell.setAttribute('fill-opacity', 0.35 + 0.65 * glow);
  }

  function select(i) {
    stages.forEach((s, k) => s.g.classList.toggle('on', k === i));
    panel.innerHTML = `<h3>${stages[i].title}</h3><p>${stages[i].text}</p>`;
  }
  select(0);

  const kick = animate(
    figure,
    (dt) => {
      state.t += dt;
      render();
    },
    () => state.playing,
  );
  playButton(figure, state, kick);
  state.t = 12; // le circuit est déjà rempli au premier affichage
  render();
}

// ---------------------------------------------------------------------------------------
// 5. Coupelle d'une note tenue
// ---------------------------------------------------------------------------------------

function cup() {
  const figure = document.getElementById('fig-cup');
  const input = figure.querySelector('.d');
  const W = 680;
  const H = 210;
  const svg = svgIn(figure, W, H, 'Une coupelle à poussoir tient une note d’orgue');
  const color = COLORS[2];
  const cupX = 220;
  const cupY = 134;
  const buse = [130, 40];
  const cornet = [140, 190];
  const pipeX = 304;
  const LAUNCH = 0.5;
  const FLIGHT = 0.45;
  const EJECT = 0.4;

  // Le poussoir ouvre la valve au pied du tuyau, par une conduite d'air.
  el('path', { d: `M${cupX + 20} ${cupY + 39} H${pipeX} V160`, fill: 'none', stroke: '#3a3f4d', 'stroke-width': 6 }, svg);
  const pipe = el('rect', { x: pipeX - 14, y: 14, width: 28, height: 146, rx: 4, fill: color, 'fill-opacity': 0.12, stroke: color, 'stroke-opacity': 0.5 }, svg);
  el('text', { x: pipeX + 22, y: 30, class: 'small', text: 'tuyau d’orgue' }, svg);
  el('rect', { x: buse[0] - 24, y: buse[1] - 6, width: 26, height: 12, rx: 2, fill: '#c9ced8' }, svg);
  el('text', { x: buse[0] - 12, y: buse[1] - 14, 'text-anchor': 'middle', class: 'small', text: 'buse' }, svg);
  const plunger = el('g', {}, svg);
  el('path', { d: `M${cupX - 16} ${cupY - 6} Q${cupX} ${cupY + 10} ${cupX + 16} ${cupY - 6}`, fill: 'none', stroke: '#c9ced8', 'stroke-width': 3 }, plunger);
  el('rect', { x: cupX - 3, y: cupY + 2, width: 6, height: 30, fill: '#6b7180' }, plunger);
  el('rect', { x: cupX - 20, y: cupY + 34, width: 40, height: 10, rx: 2, fill: '#2a2f3d' }, svg);
  el('text', { x: cupX - 26, y: cupY + 43, 'text-anchor': 'end', class: 'small', text: 'poussoir' }, svg);
  el('path', { d: `M${cornet[0] - 14} ${cornet[1] - 14} L${cornet[0] - 4} ${cornet[1]} h8 L${cornet[0] + 14} ${cornet[1] - 14}`, fill: 'none', stroke: '#c9ced8', 'stroke-width': 2 }, svg);
  el('text', { x: cornet[0] - 20, y: cornet[1] - 4, 'text-anchor': 'end', class: 'small', text: 'cornet' }, svg);
  const ball = el('circle', { r: 6, fill: color }, svg);

  // Partition à droite.
  const tx0 = 400;
  const tx1 = 664;
  const lane = 110;
  el('text', { x: tx0, y: lane - 22, class: 'small', text: 'la note dans la partition' }, svg);
  el('line', { x1: tx0, x2: tx1, y1: lane, y2: lane, stroke: 'rgba(255,255,255,0.08)' }, svg);
  const noteBar = el('rect', { y: lane - 6, height: 12, rx: 3, fill: color }, svg);
  const cursor = el('line', { y1: lane - 18, y2: lane + 18, stroke: '#fff' }, svg);
  const status = el('text', { x: tx0, y: lane + 40, class: 'strong' }, svg);

  const state = { t: 0, d: Number(input.value), playing: !reducedMotion };
  const period = () => LAUNCH + FLIGHT + state.d + EJECT + 1;
  function render() {
    const { t, d } = state;
    const P = period();
    const TX = (x) => tx0 + (x / P) * (tx1 - tx0);
    const start = LAUNCH + FLIGHT;
    const end = start + d;
    noteBar.setAttribute('x', TX(start));
    noteBar.setAttribute('width', TX(end) - TX(start));
    cursor.setAttribute('x1', TX(t));
    cursor.setAttribute('x2', TX(t));
    let p = null;
    let press = 0;
    if (t >= LAUNCH && t < start) {
      const u = (t - LAUNCH) / FLIGHT;
      p = [buse[0] + (cupX - buse[0]) * u, buse[1] + (cupY - 8 - buse[1]) * u * u - 30 * u * (1 - u)];
    } else if (t >= start && t < end) {
      press = Math.min(1, (t - start) / 0.06);
      p = [cupX, cupY - 8 + 5 * press];
    } else if (t >= end && t < end + EJECT) {
      const u = (t - end) / EJECT;
      p = [cupX + (cornet[0] - cupX) * u, cupY - 8 + (cornet[1] - 6 - (cupY - 8)) * u * u - 50 * u * (1 - u)];
    }
    plunger.setAttribute('transform', `translate(0 ${5 * press})`);
    ball.style.display = p ? '' : 'none';
    if (p) {
      ball.setAttribute('cx', p[0]);
      ball.setAttribute('cy', p[1]);
    }
    const on = t >= start && t < end;
    pipe.setAttribute('fill-opacity', on ? 0.85 : 0.12);
    status.textContent = on ? 'la bille repose : la note sonne' : t < start ? 'la bille arrive' : t < end + EJECT ? 'fin de la note : la bille est éjectée' : '';
  }
  const kick = animate(
    figure,
    (dt) => {
      state.t = (state.t + dt) % period();
      render();
    },
    () => state.playing,
  );
  input.addEventListener('input', () => {
    state.d = Number(input.value);
    figure.querySelector('.dv').textContent = `${fr(state.d, 1)} s`;
    render();
  });
  if (reducedMotion) state.t = LAUNCH + FLIGHT + state.d / 2;
  render();
  kick();
}

// ---------------------------------------------------------------------------------------
// 7. Les plans de scène, vus de dessus
// ---------------------------------------------------------------------------------------

/** Une formation type, placée par le même code que l'application (voir core/stagePlans.js). */
const BAND = [
  { kind: 'drums', seatW: 5.2, seatD: 4.6, tier: 1, height: 2, n: 400 },
  ...[[4, 3.4, 0], [4.6, 3.6, 0], [3.6, 3.2, 0], [5, 3.6, 0], [4.2, 3.4, 1], [4.8, 3.4, 1], [4, 3.6, 1], [4.4, 3.4, 2], [5, 3.6, 2], [3.8, 3.2, 2]].map(([seatW, seatD, tier], i) => ({ kind: 'keys', seatW, seatD, tier, height: 1.6 + tier, n: 100 + 17 * i })),
];

function layout() {
  const figure = document.getElementById('fig-layout');
  const names = Object.keys(STAGE_PLANS);
  const [cols, cell, tall] = [4, 170, 176];
  const svg = svgIn(figure, cols * cell, Math.ceil(names.length / cols) * tall, 'Les sept plans de scène vus de dessus, le public en bas ; plus une estrade est claire, plus elle est haute');
  names.forEach((name, k) => {
    const row = Math.floor(k / cols);
    const inRow = Math.min(cols, names.length - row * cols);
    const [cx, cy] = [((k % cols) + 0.5 + (cols - inRow) / 2) * cell, row * tall + 78];
    const { seats, halls } = planStage(BAND, { plan: name, hall: { w: 7, d: 4.6 } });
    const reach = Math.max(...seats.map((p) => Math.hypot(p.x, p.z) + Math.hypot(p.it.seatW, p.it.seatD) / 2));
    const m = 70 / reach; // pixels par mètre
    const slab = (x, z, yaw, w, d, attrs) =>
      el('rect', { x: -w / 2, y: -d / 2, width: w, height: d, transform: `translate(${cx + x * m} ${cy + z * m}) scale(${m}) rotate(${(-yaw * 180) / Math.PI})`, 'vector-effect': 'non-scaling-stroke', ...attrs }, svg);
    el('circle', { cx, cy, r: 73, fill: 'rgba(255,255,255,0.03)', stroke: 'rgba(255,255,255,0.18)' }, svg);
    for (const h of halls) slab(h.center[0], h.center[1], 0, h.halfW * 2, h.halfD * 2, { fill: 'none', stroke: 'rgba(255,255,255,0.35)', 'stroke-dasharray': '3 3' });
    for (const p of seats) {
      const color = p.it.kind === 'drums' ? COLORS[3] : COLORS[1];
      slab(p.x, p.z, p.yaw, p.it.seatW, p.it.seatD, { fill: color, 'fill-opacity': 0.12 + 0.75 * Math.min(1, p.y / 5), stroke: color });
    }
    el('text', { x: cx, y: cy + 90, 'text-anchor': 'middle', class: 'strong', text: STAGE_PLANS[name].name }, svg);
  });
}

// ---------------------------------------------------------------------------------------
// 8. Le réalisateur (exemple)
// ---------------------------------------------------------------------------------------

function director() {
  const figure = document.getElementById('fig-director');
  const panel = figure.querySelector('.panel');
  const W = 680;
  const H = 196;
  const svg = svgIn(figure, W, H, 'Activité de quatre instruments et suite de plans choisie');
  const SPAN = 40;
  const x0 = 110;
  const x1 = W - 10;
  const X = (t) => x0 + (t / SPAN) * (x1 - x0);

  // Périodes de jeu de chaque instrument (secondes).
  const lanes = [
    { name: 'Marimba', color: COLORS[0], spans: [[0, 16], [16, 18], [20, 22], [27, 31], [36, 40]], step: 0.5 },
    { name: 'Clavier', color: COLORS[1], spans: [[12, 16], [18, 20], [22, 23]], step: 0.5 },
    { name: 'Basse', color: COLORS[3], spans: [[0, 23], [31, 40]], step: 0.5 },
    { name: 'Batterie', color: COLORS[4], spans: [[0, 27], [36, 40]], step: 0.25 },
  ];
  const laneY = (i) => 22 + i * 30;
  const highlight = el('rect', { y: 8, height: 4 * 30 + 4, fill: 'rgba(255,210,122,0.08)', stroke: 'rgba(255,210,122,0.4)', rx: 4 }, svg);
  lanes.forEach((lane, i) => {
    const y = laneY(i);
    el('text', { x: x0 - 12, y: y + 4, 'text-anchor': 'end', text: lane.name }, svg);
    el('line', { x1: x0, x2: x1, y1: y, y2: y, stroke: 'rgba(255,255,255,0.06)' }, svg);
    for (const [a, b] of lane.spans) {
      for (let t = a; t < b - 1e-6; t += lane.step) {
        const h = 4 + ((Math.sin(t * 7.1 + i * 3) + 1) / 2) * 8;
        el('rect', { x: X(t), y: y - h / 2, width: Math.max(1.5, X(lane.step) - X(0) - 1.5), height: h, rx: 1, fill: lane.color, 'fill-opacity': 0.75 }, svg);
      }
    }
  });
  for (let s = 0; s <= SPAN; s += 10) el('text', { x: X(s), y: 142, 'text-anchor': 'middle', class: 'small', text: `${s} s` }, svg);

  const shots = [
    { a: 0, b: 6, kind: 'Large', why: 'Début du morceau. Un plan large présente la scène pendant que marimba, basse et batterie installent le morceau.' },
    { a: 6, b: 12, kind: 'Rapproché', why: 'Le marimba joue la mélodie : c’est la voix qu’on suit. Plan rapproché, le marimba placé sur un tiers de l’image, l’espace libre tourné vers le reste de l’orchestre.' },
    { a: 12, b: 16, kind: 'Entrée', why: 'Le clavier joue pour la première fois du morceau : il passe avant tout le reste. Le plan précédent se termine juste avant sa première note, et la caméra reste sur lui un moment après.' },
    { a: 16, b: 23, kind: 'Dialogue', why: 'Le marimba et le clavier se répondent phrase par phrase. Ils sont voisins : un seul plan les cadre ensemble. Le cadrage précédent étant proche, la caméra s’y rend par un mouvement lent plutôt que par une coupe.' },
    { a: 23, b: 27, kind: 'Batterie', why: 'Les autres instruments se taisent et la batterie joue seule. Coupe franche sur le temps fort.' },
    { a: 27, b: 31, kind: 'Poursuite', why: 'Le marimba reprend seul, sur des notes espacées. La caméra suit une bille du tir à l’impact, filmée de derrière, dans l’axe du tir.' },
    { a: 31, b: 36, kind: 'Basse', why: 'La basse joue seule ; c’est le seul cas où elle est filmée pour elle-même. Elle n’a pas été montrée depuis le début : elle passe à l’image.' },
    { a: 36, b: 40, kind: 'Large', why: 'Reprise de l’ensemble. Plan large, la caméra recule pendant que la musique s’étoffe.' },
  ];
  el('text', { x: x0 - 12, y: 178, 'text-anchor': 'end', text: 'Plans' }, svg);
  const groups = shots.map((s, i) => {
    const g = el('g', {}, svg);
    el('rect', { x: X(s.a) + 1, y: 160, width: X(s.b) - X(s.a) - 2, height: 30, rx: 6, class: 'box' }, g);
    el('text', { x: (X(s.a) + X(s.b)) / 2, y: 179, 'text-anchor': 'middle', class: 'small', text: s.kind }, g);
    clickable(g, `${s.kind}, de ${s.a} à ${s.b} s`, () => select(i));
    return g;
  });
  function select(i) {
    const s = shots[i];
    groups.forEach((g, k) => g.classList.toggle('on', k === i));
    highlight.setAttribute('x', X(s.a));
    highlight.setAttribute('width', X(s.b) - X(s.a));
    panel.innerHTML = `<h3>${s.kind} · ${s.a} à ${s.b} s</h3><p>${s.why}</p>`;
  }
  select(1);
}

// ---------------------------------------------------------------------------------------
// 9. Le son et l'image
// ---------------------------------------------------------------------------------------

function sync() {
  const figure = document.getElementById('fig-sync');
  const W = 680;
  const H = 170;
  const svg = svgIn(figure, W, H, 'Chronologie d’une note, du lecteur de sons à l’écran');
  el(
    'defs',
    {},
    svg,
  ).innerHTML = `<marker id="arrow2" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 8 4 0 8z" fill="rgba(255,255,255,0.5)"/></marker>`;
  const sonY = 50;
  const imgY = 120;
  const heard = 500;
  el('text', { x: 10, y: sonY + 4, class: 'strong', text: 'Son' }, svg);
  el('text', { x: 10, y: imgY + 4, class: 'strong', text: 'Image' }, svg);
  for (const y of [sonY, imgY]) el('line', { x1: 70, x2: W - 10, y1: y, y2: y, stroke: 'rgba(255,255,255,0.1)' }, svg);
  el('line', { x1: heard, x2: heard, y1: 18, y2: 150, stroke: COLORS[5], 'stroke-dasharray': '4 4' }, svg);
  el('text', { x: heard, y: 165, 'text-anchor': 'middle', class: 'small', text: 'la note est entendue et vue au même instant' }, svg);

  const dot = (x, y, fill) => el('circle', { cx: x, cy: y, r: 5, fill }, svg);
  const arrow = (xa, xb, y) => el('line', { x1: xa + 7, x2: xb - 8, y1: y, y2: y, stroke: 'rgba(255,255,255,0.5)', 'marker-end': 'url(#arrow2)' }, svg);
  dot(140, sonY, COLORS[1]);
  el('text', { x: 140, y: sonY - 14, 'text-anchor': 'middle', text: 'note envoyée au lecteur' }, svg);
  arrow(140, heard, sonY);
  el('text', { x: (140 + heard) / 2, y: sonY + 20, 'text-anchor': 'middle', class: 'small', text: 'préparation du son, puis délai de sortie de l’appareil' }, svg);
  dot(heard, sonY, COLORS[5]);
  el('text', { x: heard + 10, y: sonY - 14, text: 'son sorti des haut-parleurs' }, svg);

  const frame = 440;
  dot(frame, imgY, COLORS[1]);
  el('text', { x: frame - 10, y: imgY - 14, 'text-anchor': 'end', text: 'image calculée pour cet instant' }, svg);
  arrow(frame, heard, imgY);
  el('text', { x: (frame + heard) / 2, y: imgY + 20, 'text-anchor': 'middle', class: 'small', text: 'une image' }, svg);
  dot(heard, imgY, COLORS[5]);
  el('text', { x: heard + 10, y: imgY - 14, text: 'image affichée' }, svg);
}

pianoRoll();
pipeline();
ballistic();
ballLoop();
cup();
layout();
director();
sync();
