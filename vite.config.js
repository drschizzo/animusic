import { defineConfig } from 'vite';

export default defineConfig({
  // Chemins relatifs : l'appli fonctionne servie depuis https://<user>.github.io/<repo>/
  base: './',
  // (Chargé par un ouvrier, donc découvert trop tard : vite relançait alors la page avec un second exemplaire de three.)
  optimizeDeps: { include: ['three/examples/jsm/libs/meshopt_simplifier.module.js'] },
  build: {
    chunkSizeWarningLimit: 2000,
    // Deux pages : l'application et la page explicative.
    rollupOptions: { input: { main: 'index.html', fonctionnement: 'fonctionnement.html' } },
  },
});
