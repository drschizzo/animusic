import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEnsemble } from '../src/core/arranger.js';
import { analyzeSong } from '../src/core/sections.js';
import { planShow, showAt, showLead, strongBeats } from '../src/core/show.js';
import { planShots } from '../src/core/director.js';

// Intro calme (billes seules), puis tout l'orchestre à partir de 24 s : un coup de lumière.
const balls = Array.from({ length: 160 }, (_, i) => ({ midi: 60 + (i % 12), time: i * 0.3, duration: 0.2, velocity: 0.8, track: 0 }));
const drums = Array.from({ length: 200 }, (_, i) => ({ midi: [36, 38, 42, 42][i % 4], time: 24 + i * 0.12, duration: 0.1, velocity: 0.9, track: 1 }));
const bass = Array.from({ length: 60 }, (_, i) => ({ midi: 36 + (i % 5), time: 24 + i * 0.4, duration: 0.3, velocity: 0.9, track: 2 }));
const ensemble = buildEnsemble({ balls, drums, bass }, [], [], { bench: true });
const plan = planShow(ensemble, analyzeSong(ensemble));

test('allumage : la salle est noire au début de la lecture, tout est allumé à la première note', () => {
  assert.equal(-showLead(ensemble), plan.start);
  assert.ok(plan.start < ensemble.start - plan.options.opening + 1e-9);
  const dark = showAt(plan, plan.start);
  assert.equal(dark.base, 0);
  assert.equal(dark.rims, 0);
  assert.equal(dark.beams, 0);
  // Les contre-jours d'abord, puis les faisceaux, puis la face.
  const mid = showAt(plan, plan.start + plan.options.beamsAt + 0.1);
  assert.ok(mid.rims > 0.5 && mid.base === 0);
  const lit = showAt(plan, plan.firstNote);
  assert.ok(lit.base > 0.99 && lit.rims > 0.99 && lit.beams > 0.99);
});

test('coup de lumière : une montée avant la section intense, un éclat sur un temps fort', () => {
  assert.ok(plan.drops.length >= 1, 'un coup de lumière');
  const d = plan.drops[0];
  assert.ok(Math.abs(d - 24) < 1, `coup de lumière à ${d}`);
  assert.ok(strongBeats(ensemble).includes(d), 'sur un temps fort');
  const before = showAt(plan, d - 0.1);
  assert.ok(before.tension > 0.9 && before.base < 0.7, 'la face baisse pendant la montée');
  const hit = showAt(plan, d + 0.01);
  assert.ok(hit.flash > 0.4 && hit.beams > 1.5, 'éclat et faisceaux à pleine puissance');
  assert.ok(showAt(plan, d + 4).flash < 0.01);
});

test('finale : un dernier éclat, puis l\'extinction jusqu\'au noir', () => {
  const end = showAt(plan, plan.end);
  assert.ok(end.base < 0.01 && end.beams < 0.01 && end.rims < 0.01);
  assert.ok(showAt(plan, plan.lastNote + 0.01).flash > 0.2);
  // Le réalisateur couvre l'allumage et l'extinction : plan de révélation au début et à la fin.
  const { shots } = planShots(ensemble);
  assert.equal(shots[0].type, 'reveal');
  assert.ok(shots[0].start <= plan.start + 1e-9);
  assert.equal(shots.at(-1).type, 'reveal');
  assert.ok(shots.at(-1).end >= plan.end - 1e-9);
  // On coupe sur le coup de lumière, vers un plan d'ensemble.
  const atDrop = shots.find((s) => Math.abs(s.start - plan.drops[0]) < 1e-9);
  assert.ok(atDrop && atDrop.type === 'wide' && atDrop.cut);
});
