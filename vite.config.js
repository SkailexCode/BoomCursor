import { defineConfig } from 'vite';

/**
 * BoomCursor utilise des modules ES natifs : aucun build n'est
 * indispensable (GitHub Pages peut servir la racine telle quelle).
 * Vite sert de serveur de dev confortable et permet un bundle
 * optimisé pour Vercel / Netlify / Render.
 */
const stripCrossOrigin = () => ({
  name: 'strip-crossorigin',
  transformIndexHtml: {
    order: 'post',
    handler(html) {
      return html.replace(/\s+crossorigin(?:="[^"]*")?/g, '');
    },
  },
});

export default defineConfig({
  root: '.',
  // chemins relatifs → fonctionne sur GitHub Pages (/BoomCursor/) comme sur un domaine racine
  base: './',
  plugins: [stripCrossOrigin()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: false,
    allowedHosts: true,
    // en dev, le serveur de jeu (Socket.io) tourne à côté : on proxifie
    proxy: {
      '/health': process.env.GAME_SERVER_URL || 'http://127.0.0.1:8080',
      '/socket.io': { target: process.env.GAME_SERVER_URL || 'http://127.0.0.1:8080', ws: true },
    },
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    target: 'es2020',
    sourcemap: false,
    emptyOutDir: true,
  },
});
