import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VOICE, updateVoices, voiceAt, voiceLevels, voiceOf, voiceOnsets, voicedColor } from '../src/core/voices.js';

const phrase = [10, 10.5, 11, 12.5, 30];

test('une voix est éteinte avant et après sa phrase, allumée pendant', () => {
  assert.equal(voiceAt(phrase, 5), 0);
  assert.equal(voiceAt(phrase, 22), 0);
  assert.equal(voiceAt(phrase, 10), 1);
  for (let t = 10; t < 14.5; t += 0.05) assert.ok(voiceAt(phrase, t) >= VOICE.phrase - 1e-9, `t=${t}`);
  assert.equal(voiceAt([], 3), 0);
});

test('elle ne saute que vers le haut, à une attaque', () => {
  let prev = voiceAt(phrase, 0);
  for (let t = 0; t < 40; t += 0.01) {
    const v = voiceAt(phrase, t);
    assert.ok(v >= 0 && v <= 1 && prev - v < 0.03, `chute à t=${t}`);
    if (v - prev > 0.03) assert.ok(phrase.some((x) => Math.abs(x - t) < 0.011), `saut à t=${t}`);
    prev = v;
  }
});

test('chaque piste a son niveau, une piste sans instrument reste au repos', () => {
  const voices = voiceOnsets([{ tracks: [0, 2], onsets: [1, 5] }, { tracks: [2], onsets: [3] }, { tracks: [4], onsets: [60] }]);
  assert.deepEqual(voices.get(2), [1, 3, 5]);
  updateVoices(voices, 5);
  assert.equal(voiceOf(0), 1);
  assert.equal(voiceOf(4), 0);
  assert.equal(voiceOf(1), 0);
  voiceLevels.fill(1);
});

test('la couleur est entière quand la piste joue, plus sombre et plus grise au repos', () => {
  const c = { r: 1, g: 0.2, b: 0.1 };
  const full = voicedColor({}, c, 1);
  for (const k of ['r', 'g', 'b']) assert.ok(Math.abs(full[k] - c[k]) < 1e-9);
  const rest = voicedColor({}, c, 0);
  assert.ok(rest.r < 0.5 * c.r && (rest.r - rest.b) / rest.r < 0.75 && rest.r > rest.g);
});
