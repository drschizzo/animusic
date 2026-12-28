import test from 'node:test';
import assert from 'node:assert/strict';
import { CASCADE, cascadeStart, fallingSeats, sizeAt } from '../src/models/cascade.js';
import { rosaceOf } from '../src/models/rosace.js';

const seats = (n) => Array.from({ length: n }, (_, i) => ({ track: i === 777 ? 9 : i % 5 === 0 ? 1 : 0 }));

test('chute : toutes les billes tombent tant qu’elles tiennent dans le plafond', () => {
  assert.equal(fallingSeats(seats(CASCADE.most)).length, CASCADE.most);
});

test('chute : au-delà, chaque piste garde sa part, étalée sur le morceau, et aucune ne disparaît', () => {
  const all = seats(19000);
  const pick = fallingSeats(all);
  assert.ok(pick.length <= CASCADE.most + 3 && pick.length > CASCADE.most - 5);
  const share = (k, list) => list.filter((s) => s.track === k).length / list.length;
  const kept = pick.map((i) => all[i]);
  assert.ok(Math.abs(share(1, kept) - share(1, all)) < 0.002);
  assert.equal(kept.filter((s) => s.track === 9).length, 1);
  assert.ok(Math.abs(pick.filter((i) => i < 9500).length / pick.length - 0.5) < 0.01);
});

test('chute : la roue se vide de toutes ses billes, simulées ou non', () => {
  const meter = Array.from({ length: 400 }, (_, i) => ({ time: i / 2, bar: i % 4 === 0 }));
  const notes = Array.from({ length: 900 }, (_, i) => ({ time: 1 + i * 0.12, end: 1.2 + i * 0.12, energy: 0.2, midi: 60, track: i % 3 }));
  const rosace = rosaceOf({ meter, instruments: [{ kind: 'keys', mainTrack: 0, loud: notes }], tower: { crest: 13, half: 14, bays: [{ ring: 0, side: -1, y: 1, height: 9 }, { ring: 0, side: 1, y: 1, height: 4 }] } });
  const start = cascadeStart(rosace, null, { ...CASCADE, most: 300 });
  assert.equal(start.n, 300);
  assert.ok(start.gone.length === 900 && start.gone.every((s) => s >= CASCADE.from && s <= CASCADE.from + CASCADE.spread + 0.1));
  start.pick.forEach((i, j) => assert.equal(start.at[j], start.gone[i]));
  assert.ok(start.radius.every((r) => r > 0));
  // Une pour trois : elle part à la taille de son alvéole et grossit en vol, sans dépasser la plus grande.
  assert.equal(sizeAt(start, 5, 0), start.radius[5]);
  assert.equal(sizeAt(start, 5, 2), start.grown[5]);
  start.grown.forEach((r, j) => assert.ok(r >= start.radius[j] && (r <= CASCADE.largest + 1e-6 || r === start.radius[j])));
  const full = cascadeStart(rosace, null);
  assert.deepEqual(full.grown, full.radius);
});
