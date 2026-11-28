// Séparation des couches : la partition, l'arrangement et les mouvements (core/, models/)
// sont des modules purs, sans Three.js ni navigateur, testés sous Node et réutilisés par
// les outils. Seules les couches d'affichage (views/, stage/, render/, ui/) en dépendent.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const PURE = ['src/core', 'src/models'];
const DISPLAY = ['views', 'stage', 'render', 'ui', 'audio', 'transcription'];

const imports = (file) => [...readFileSync(file, 'utf8').matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g)].map((m) => m[1]);

for (const dir of PURE) {
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    test(`${dir}/${name} reste pur`, () => {
      for (const spec of imports(join(dir, name))) {
        assert.ok(!/^three(\/|$)/.test(spec), `importe ${spec}`);
        assert.ok(!DISPLAY.some((d) => spec.includes(`../${d}/`)), `importe une couche d'affichage : ${spec}`);
      }
    });
  }
}
