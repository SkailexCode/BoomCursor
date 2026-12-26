import { defineConfig } from 'vite';

/**
 * BoomCursor utilise des modules ES natifs : aucun build n'est
 * indispensable (GitHub Pages peut servir la racine telle quelle).
 * Vite sert de serveur de dev confortable et permet un bundle
 * optimisé pour Vercel / Netlify / Render.
 */
export default defineConfig({
  root: '.',
  // chemins relatifs → fonctionne sur GitHub Pages (/BoomCursor/) comme sur un domaine racine
  base: './',
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: false,
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    target: 'es2020',
    sourcemap: false,
    emptyOutDir: true,
  },
});
