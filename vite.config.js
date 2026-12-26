import { defineConfig } from 'vite';

/**
 * BoomCursor utilise des modules ES natifs : Vite sert au build
 * optimisé (GitHub Pages via Actions, Vercel / Netlify) et au dev
 * avec hot reload quand le serveur de jeu tourne à côté (proxy).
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
      '/health': process.env.GAME_SERVER_URL || 'http://127.0.0.1:3000',
      '/socket.io': { target: process.env.GAME_SERVER_URL || 'http://127.0.0.1:3000', ws: true },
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
