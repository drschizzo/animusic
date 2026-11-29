// Scène Blender (.blend) à partir d'un export Animusic (.glb), par Blender sans interface.
//
//   npm run blend -- scene.glb [scene.blend] [--cycles] [--audio musique.wav]
//
// Blender est cherché dans $BLENDER, puis à son emplacement habituel sur macOS, puis dans le PATH.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (!args.some((a) => a.endsWith('.glb'))) {
  console.error('usage : npm run blend -- scene.glb [scene.blend] [--cycles] [--audio musique.wav]');
  process.exit(1);
}
const candidates = [process.env.BLENDER, '/Applications/Blender.app/Contents/MacOS/Blender'].filter(Boolean);
const blender = candidates.find((p) => existsSync(p)) ?? 'blender';
const script = fileURLToPath(new URL('./blender/animusic.py', import.meta.url));
const started = Date.now();
const run = spawnSync(blender, ['-b', '--factory-startup', '--python-exit-code', '1', '--python', script, '--', ...args], { stdio: 'inherit' });
if (run.error) {
  console.error(`Blender introuvable (${blender}) : indiquer son chemin dans la variable BLENDER.`);
  process.exit(1);
}
if (run.status === 0) console.log(`terminé en ${((Date.now() - started) / 1000).toFixed(0)} s`);
process.exit(run.status ?? 1);
