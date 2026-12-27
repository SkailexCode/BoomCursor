# Contribuer à BoomCursor

## Prérequis

- Node.js 20 (voir `.nvmrc`) et npm.

```bash
npm ci
```

## Commandes utiles

| Commande               | Effet                                                                  |
| ---------------------- | ---------------------------------------------------------------------- |
| `npm run dev`          | Build puis serveur de jeu sur <http://localhost:3000>                  |
| `npm run build`        | Build de production dans `dist/`                                       |
| `npm test`             | Suite de tests unitaires (`node --test test/`)                         |
| `npm run lint`         | ESLint (variables inutilisées, masquages, clés dupliquées, `no-undef`) |
| `npm run format:check` | Vérifie la mise en forme Prettier                                      |
| `npm run format`       | Applique la mise en forme Prettier                                     |
| `npm run smoke`        | Smoke-test multijoueur (un serveur doit tourner, voir ci-dessous)      |
| `npm run cf:dev`       | Build + Worker Cloudflare en local (`wrangler dev`)                    |

Pour les smoke-tests : démarrez le serveur dans un terminal
(`npm run build && npm start`), puis lancez
`node scripts/smoke-multi.mjs` (utilisez `BOOM_URL=http://127.0.0.1:PORT`
si le serveur n'écoute pas sur le port 3000). En CI, le workflow
« Smoke tests » (`.github/workflows/smoke.yml`) s'en charge la nuit et
sur les PR touchant au serveur.

## Avant d'ouvrir une PR

- `npm test`, `npm run lint` et `npm run format:check` doivent passer
  (la CI rejoue ces trois contrôles, plus le build et un dry-run du
  déploiement Cloudflare).
- Aucun secret dans le dépôt : les variables locales vont dans `.env` /
  `.dev.vars` (copiez `.env.example` / `.dev.vars.example`), jamais en dur.
- L'équilibrage du jeu se fait dans `src/config.js` (source unique) ;
  la validation autoritaire vit dans `server/` — un changement de
  mécanique doit rester cohérent des deux côtés et être couvert par un test.
- Messages de commit au format conventionnel (`feat:`, `fix:`,
  `refactor:`, `docs:`, `test:`…), en français ou en anglais.

## Signaler un bug

Ouvrez une issue en précisant : navigateur/appareil, mode de jeu
(solo, file publique, salon privé), URL du serveur si pertinent, et les
étapes pour reproduire. Pour une vulnérabilité, voir `SECURITY.md`.
