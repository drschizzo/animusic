import test from 'node:test';
import assert from 'node:assert/strict';
import { APEX, apexOf, insertApex } from '../src/core/apex.js';

/** Un morceau d'une voix : une note toutes les `pas` s, plus serrées et plus fortes à partir de `boom`. */
const piece = (boom, end = 120) => {
  const shots = [];
  for (let t = 0; t < end; t += t >= boom && t < boom + 12 ? 0.1 : 0.5) shots.push({ time: +t.toFixed(3), force: t >= boom && t < boom + 12 ? 1 : 0.5 });
  return { rosace: { seats: shots } };
};

test('le sommet tombe où la musique éclate, sur une attaque', () => {
  const e = piece(70);
  assert.ok(Math.abs(apexOf(e) - 70) < 0.6, String(apexOf(e)));
  assert.ok(e.rosace.seats.some((s) => s.time === apexOf(e)));
});

test('ni sommet dans un morceau court, ni sans rosace, ni collé à la finale', () => {
  assert.equal(apexOf(piece(20, 60)), null);
  assert.equal(apexOf({ ...piece(70), rosace: undefined }), null);
  assert.ok(apexOf(piece(112)) <= 120 - APEX.tail);
});

test('son plan coupe sur l’attaque et le découpage reste sans trou', () => {
  const shots = Array.from({ length: 20 }, (_, i) => ({ start: i * 6, end: i * 6 + 6, id: i }));
  for (const at of [61, 60, 65.5, 66.3]) {
    const list = shots.map((s) => ({ ...s }));
    insertApex(list, at, { type: 'finale' });
    const k = list.findIndex((s) => s.at === at);
    assert.equal(list[k].start, at);
    assert.ok(list[k].end - at >= APEX.shot - 2);
    list.forEach((s, i) => {
      assert.ok(s.end - s.start >= APEX.least, `${at} : ${s.start} à ${s.end}`);
      if (i) assert.equal(s.start, list[i - 1].end);
    });
    assert.equal(list.at(-1).end, 120);
  }
});

test('du sommet, on ne revient pas sur un instrument qui se tait', () => {
  const shots = Array.from({ length: 20 }, (_, i) => ({ start: i * 6, end: i * 6 + 6, subject: i % 2 }));
  const instruments = [{ onsets: Array.from({ length: 240 }, (_, i) => i / 2) }, { onsets: [1, 2, 3] }];
  insertApex(shots, 62, { type: 'finale', subject: -1 }, [], instruments);
  const next = shots[shots.findIndex((s) => s.at === 62) + 1];
  assert.equal(next.subject, 0);
  shots.forEach((s, i) => i && assert.equal(s.start, shots[i - 1].end));
});
