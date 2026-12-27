// Préparation d'avance du morceau coché à l'accueil (src/ui/preparation.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Preparation } from '../src/ui/preparation.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Construction factice : `n` tranches de 5 ms ; relève combien tournent en même temps. */
function builder() {
  const seen = { running: 0, most: 0, finished: [] };
  const make = (name, n = 6) => async (report, check) => {
    seen.most = Math.max(seen.most, ++seen.running);
    try {
      for (let i = 0; i < n; i++) {
        await wait(5);
        check();
        report((i + 1) / n, 'scène');
      }
      seen.finished.push(name);
      return name;
    } finally {
      seen.running--;
    }
  };
  return { seen, make };
}

test('le morceau préparé est rendu, en cours ou déjà fini, avec son avancement', async () => {
  const { make } = builder();
  const p = new Preparation();
  p.soon('a', make('a'), 0);
  await wait(15);
  const heard = [];
  assert.equal(await p.take('a', (f) => heard.push(f)), 'a');
  assert.equal(heard.at(-1), 1);
  assert.equal(await p.take('a', () => {}), null, 'ne sert qu’une fois');
});

test('un autre choix abandonne la préparation : jamais deux constructions à la fois', async () => {
  const { seen, make } = builder();
  let abandoned = 0;
  const p = new Preparation({ onAbandon: () => abandoned++ });
  p.soon('a', make('a', 50), 0);
  await wait(15);
  p.soon('b', make('b'), 0);
  p.soon('c', make('c'), 0);
  await wait(5);
  assert.equal(await p.take('c', () => {}), 'c');
  assert.deepEqual([seen.most, seen.finished, abandoned], [1, ['c'], 1]);
});

test('demander autre chose attend l’arrêt complet, et un échec laisse la main', async () => {
  const { seen, make } = builder();
  const p = new Preparation();
  p.soon('a', make('a', 50), 0);
  await wait(15);
  assert.equal(await p.take(null), null);
  assert.equal(seen.running, 0);
  p.soon('b', async () => Promise.reject(new Error('raté')), 0);
  await wait(5);
  assert.equal(await p.take('b', () => {}), null);
});
