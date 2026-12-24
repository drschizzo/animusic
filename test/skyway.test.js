import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEnsemble } from '../src/core/arranger.js';
import { lineBalls } from '../src/models/trunks.js';
import { planFigure, SKYWAY, STYLES } from '../src/models/skyway.js';
import { GRAVITY } from '../src/models/ballistics.js';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const figure = (style, h, b = 0.04) => planFigure({ style, h, room: 7.5, belt: 0.13, speed: 2, b });

test('voies aériennes : tracé continu, du pied de la côte au retour sur la bande, dans le couloir de la ligne', () => {
  for (const b of [0.035, 0.047])
    for (const style of STYLES)
      for (const h of SKYWAY.tiers) {
        const f = figure(style, h, b);
        if (!f) continue;
        const [a, z] = [f.points[0], f.points[f.points.length - 1]];
        assert.ok(Math.abs(a[1] - z[1]) < 1e-9 && Math.abs(z[2]) < 1e-9, 'part et revient sur la bande');
        for (let i = 1; i < f.points.length; i++) {
          assert.ok(f.times[i] > 0, 'le temps avance');
          assert.ok(f.points[i][1] > 0.13 + b - 1e-6, `${style} ${h} : jamais plus bas que la bande`);
          // Une bande de 16 cm par ligne : le demi-bâti du voisin (6 cm) y est chez lui.
          assert.ok(Math.abs(f.points[i][2]) < 0.05, 'reste dans son couloir');
        }
        // Deux billes d'une même ligne se suivent à 2,4 rayons à 1,2 m/s : nulle part plus lent que 1 m/s.
        for (let i = f.lift; i < f.points.length; i++) assert.ok(dist(f.points[i], f.points[i - 1]) / f.times[i] > 1, `${style} ${h} : trop lent en ${i}`);
      }
  assert.ok(SKYWAY.tiers.every((h) => figure('loops', h)), 'un looping tient à toutes les hauteurs');
  for (const style of STYLES) assert.ok(SKYWAY.tiers.some((h) => figure(style, h)), `${style} : ne tient nulle part`);
});

test('voies aériennes : plaquée en haut des loopings, en vraie parabole dans les sauts et sur les escaliers', () => {
  for (const h of SKYWAY.tiers)
    for (const style of STYLES) {
      const f = figure(style, h);
      if (!f) continue;
      for (const p of f.pieces) {
        if (style === 'loops' && p.ups) {
          const i = (p.from + p.to) >> 1;
          const v = dist(f.points[i + 1], f.points[i]) / f.times[i + 1];
          const R = (f.points[i][1] - f.points[p.from][1]) / 2;
          assert.ok(v * v >= GRAVITY * R, `h ${h} : ${v.toFixed(2)} m/s en haut d'un looping de ${R.toFixed(2)} m`);
        }
        if (p.look === 'air')
          for (let i = p.from + 1; i < p.to; i++) {
            const dt = f.times[i];
            const g = (f.points[i + 1][1] - 2 * f.points[i][1] + f.points[i - 1][1]) / (dt * dt);
            assert.ok(Math.abs(g + GRAVITY) < 0.05, `chute à ${g.toFixed(2)} m/s²`);
          }
      }
    }
});

const seq = (m0, track, step, dur) => Array.from({ length: Math.floor(40 / step) }, (_, i) => ({ midi: m0 + ((i * 5) % 12), time: i * step, duration: dur, velocity: 0.8, track }));
const e = buildEnsemble({ balls: seq(60, 0, 0.4, 0.2), bass: seq(36, 1, 0.25, 0.2), keys: seq(64, 2, 0.15, 0.1), bells: seq(72, 3, 0.4, 0.3), pads: seq(48, 4, 1, 0.9) }, [], [], { style: 'balls' });

test('voies aériennes : le réseau décolle, et ses billes ne se touchent jamais, d\'une voie à l\'autre comme à la file', () => {
  const tr = e.trunks;
  const figures = tr.lines.flatMap((l) => l.figures);
  assert.ok(figures.length >= 3, `${figures.length} figures`);
  const styles = new Set(figures.map((f) => f.style));
  assert.ok(styles.size >= Math.min(4, figures.length - 1), `figures variées : ${[...styles]}`);
  assert.ok(figures.filter((f) => f.style === 'loops').length <= figures.length / 2, 'les loopings ne dominent pas');
  for (let t = 5; t < 35; t += 0.137) {
    const on = [];
    for (const l of tr.lines) lineBalls(tr, l, t, (ball, p, v, paint, belt, scale) => belt && scale === 1 && on.push([...p, l.ballRadius]));
    on.sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < on.length; i++)
      for (let j = i + 1; j < on.length && on[j][0] - on[i][0] < 0.1; j++) assert.ok(dist(on[i], on[j]) > 0.97 * (on[i][3] + on[j][3]), `t=${t.toFixed(2)} : ${dist(on[i], on[j]).toFixed(3)} m, en ${on[i].slice(0, 3).map((x) => x.toFixed(2))}`);
  }
});

test('voies aériennes : l\'horaire des lignes tient (la bille arrive à sa porte à l\'heure)', () => {
  for (const l of e.trunks.lines) {
    if (l.kind !== 'feed' || !l.figures.length) continue;
    const b = l.balls[Math.min(20, l.balls.length - 1)];
    let at = null;
    lineBalls(e.trunks, l, b.gate - 1e-6, (ball, p) => ball === b && (at = [...p]));
    const g = l.maze.pointAt(l.gateAt);
    assert.ok(at && dist(at, [g[0], g[1] + l.ballRadius, g[2]]) < 0.01);
  }
});

test('tresses : deux voies s\'enroulent sans se toucher, la bille plaquée sur ses rails', () => {
  for (const R of SKYWAY.braidR)
    for (const [w, same] of [[0.16, 1], [0.16, -1], [0.32, 1]]) {
      const b = 0.047;
      const make = (axis) => planFigure({ style: 'braid', h: 1.1, room: 99, belt: 0.13, speed: 2, b, braid: { axis, R, turns: 3 } });
      const [f, g] = [make(w / 2), make((-same * w) / 2)];
      const [q0, q1] = f.knot;
      // Même repère : g est dans le couloir d'à côté, dans le même sens ou à contresens.
      const other = g.points.map(([q, y, z]) => (same > 0 ? [q, y, z + w] : [q0 + q1 - q, y, w - z]));
      const twist = f.pieces.find((p) => p.braid);
      let near = Infinity;
      for (const p of f.points) for (const q of other) near = Math.min(near, dist(p, q));
      assert.ok(near > 0.15, `R ${R} : ${near.toFixed(3)} m entre les deux billes`);
      // Au plus haut de l'hélice, rails au-dessus : la force centrifuge l'emporte sur le poids.
      const top = twist.ups.findIndex((u) => u[1] < -0.95);
      assert.ok(top > 0);
      const i = twist.from + top;
      const v = dist(f.points[i + 1], f.points[i]) / f.times[i + 1];
      assert.ok(v * v * R * ((2 * Math.PI) / SKYWAY.braidPitch) ** 2 * 0.7 > GRAVITY, `R ${R} : ${v.toFixed(2)} m/s`);
    }
});

test('montagnes russes : la bille s\'allège sur les bosses sans décoller de la voie', () => {
  let bumps = 0;
  for (const h of SKYWAY.tiers) {
    const f = figure('waves', h);
    if (!f) continue;
    for (let i = f.lift + 1; i < f.points.length - 1; i++) {
      const [a, p, c] = [f.points[i - 1], f.points[i], f.points[i + 1]];
      if (!(p[1] >= a[1] && p[1] > c[1]) || p[1] < 0.3) continue;
      bumps++;
      const v = dist(p, c) / f.times[i + 1];
      const [k0, k1] = [Math.atan2(p[1] - a[1], p[0] - a[0]), Math.atan2(c[1] - p[1], c[0] - p[0])];
      const R = (dist(a, p) + dist(p, c)) / 2 / (k0 - k1);
      assert.ok((v * v) / R < GRAVITY, `h ${h} : ${((v * v) / R).toFixed(1)} m/s² au sommet`);
    }
  }
  assert.ok(bumps >= 2, `${bumps} bosses`);
});
