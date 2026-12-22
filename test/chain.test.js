import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planChain } from '../src/models/chain.js';

const m = planChain();
const n = m.dominoes.length;

test('réaction en chaîne : aucun domino n\'entre dans le suivant, à l\'aller comme au réarmement', () => {
  const phi = new Array(n);
  for (let t = m.times.release; t < m.times.finish; t += 0.01) {
    m.lean(t, phi);
    for (let i = 0; i + 1 < n; i++) {
      const [d, e] = [m.dominoes[i], m.dominoes[i + 1]];
      // Coin haut du domino i, dans le repère du suivant : jamais au-delà de son dos.
      const x = d.h * Math.sin(phi[i]) - e.step;
      const y = d.h * Math.cos(phi[i]);
      const depth = x * Math.cos(phi[i + 1]) - y * Math.sin(phi[i + 1]) + e.th;
      assert.ok(depth < 1e-3, `t=${t.toFixed(2)}, domino ${i} : ${(depth * 1000).toFixed(1)} mm`);
    }
  }
});

test('réaction en chaîne : chaque choc déclenche le suivant, jusqu\'au gong à l\'instant 0', () => {
  const { release, wave, press, launch } = m.times;
  assert.ok(release < wave && wave < press && press < launch && launch < 0);
  assert.ok(-release > 3 && -release < 6, `${(-release).toFixed(1)} s de spectacle`);
  assert.ok(Math.abs(m.pendulum(wave)) < 1e-6, 'le balancier frappe au plus bas');
  const phi = new Array(n);
  assert.ok(m.lean(wave, phi).every((a) => a === 0), 'tout est debout avant le choc');
  assert.ok(m.lean(launch + 0.5, phi).every((a) => a > 0.9), 'tout est tombé');
  assert.ok(m.lean(m.times.finish, phi).every((a) => a < 1e-9), 'tout est réarmé');
  // La bille : dans son creux jusqu'au lancer, contre le gong à 0, sans saut.
  const [p, v, q] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const at = (t, out) => m.ball(t, out, v, m.tip(t, m.lean(t, phi)[n - 1]));
  for (let t = release; t < 1; t += 0.002) {
    if (!at(t, p) || !at(t + 0.002, q)) break;
    assert.ok(Math.hypot(...p.map((x, k) => x - q[k])) < 0.03, `saut à t=${t.toFixed(3)}`);
  }
  at(0, p);
  const g = m.gong;
  assert.ok(Math.abs(Math.hypot(p[0] - g.at[0], p[1] - g.at[1]) - 0.072) < 2e-3, 'contre le gong');
});
