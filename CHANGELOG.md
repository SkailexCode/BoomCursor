# Changelog

Tout le projet suit le versionnage sémantique (`package.json` → `version`). Les
entrées ci-dessous retracent les chantiers de structure et de qualité.

## [Non publié]

### Nouvelles fonctionnalités

- **Retour au système de rotation ancien** : la refonte du cycle de zone est revertée — retour au système `zoneKeyframes` + `zoneEndgame` (zone mobile), les durcissements de sécurité conservés.
- **Stats de partie liées aux comptes** : à la fin de chaque match, le serveur enregistre les résultats (rang, éliminations, frôlements) dans Cloudflare D1 et met à jour les cumuls du compte (matchs, victoires, éliminations, frôlements, meilleur rang).
- **Classement des joueurs** : top 100 par victoires (API + tiroir Compte).
- **Skins à débloquer** : 6 curseurs rares sont liés à des défis (première victoire, arriver 1er, 5 victoires, 10 matchs, 50 éliminations, 100 frôlements). Le Shop verrouille les skins non validés.
- **Tiroir Compte enrichi** : statistiques, défis et classement en direct.

### Sécurité et qualité (durcissement)

- Refactor terminé : helpers dédupliqués dans `server/game-core.js` (source unique `server/core/helpers.js`, garde-fou par test + ESLint).
- WebSocket durci : `maxPayload` 64 Kio, allowlist d'origine (`ALLOWED_ORIGINS`, motifs exacts ou `*.domaine`), rate-limit **par IP** en plus du par-socket sur file/salons.
- Codes de salon privé : 6 caractères tirés en `crypto.getRandomValues` (31^6 combinaisons), longueur centralisée dans `CONFIG.network.roomCodeLength`.
- En-têtes de sécurité sur Node et Worker (CSP, HSTS, `X-Frame-Options DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`) + CSP en `<meta>` pour GitHub Pages.
- `/health` enrichi (uptime + métriques : connexions, rate-limits, événements anti-triche `pos-clamped`/`dash-origin-clamped`) ; logger injectable (`LOG_FORMAT=json`) ; arrêt propre sur SIGINT/SIGTERM.
- Qualité : ESLint + Prettier en CI, smoke-tests bout-en-bout en workflow dédié (nightly + PR serveur), Dependabot, `.nvmrc` (Node 20), `SECURITY.md`/`CONTRIBUTING.md`.
- Cache-busting CSS manuel retiré : Vite bundle et hashe les feuilles.

### Comptes joueurs (optionnel)

- Connexion Discord OAuth2 avec state CSRF et callback same-origin.
- Sessions signées HMAC en cookies HttpOnly, sans access token Discord côté client.
- Profil pseudo + équipement persisté dans Cloudflare D1 (`cloudflare/schema.sql`).
- Tiroir **Compte** dans l'accueil et client HTTP avec repli invité si non configuré.
- Le WebSocket et l'autorité des matchs restent inchangés ; les stats de parties
  ne sont pas encore liées aux comptes.

### Correctifs d'intégration

- Injection du callback `endMatch` dans `Match` et diffusion de `match:end`
  avant le détachement de la dernière session (régression du refactor corrigée).
- Suppression d'un ancien fragment HTML dupliqué après `</html>`.

## [0.6.0] — 2026-12-26

### Refactor — cœur de jeu serveur découpé (lisibilité & maintenabilité)

- **`server/game-core.js`** (1800 → ~706 lignes) délégué :
  - `server/core/constants.js` : constantes partagées (`MAX_PLAYERS`, `TICK_MS`,
    `SNAPSHOT_MS`, bornes d'anti-triche, `GRACE_MS`), dérivées de `CONFIG`.
  - `server/core/helpers.js` : fonctions pures (`makeCode`, `clampName`, `hex`,
    `sanitizeToken`, `publicPlayer`, `rateLimited`) — `makeCode` prend désormais
    la Map des salons en paramètre (plus d'état global capturé).
  - `server/core/match.js` : classe autoritaire `Match` extraite, réceptionnée par
    `createMatch(ctx)` (même comportement, dépendances de transport injectées).
- Le cœur reste **identique en comportement** : 62/62 tests unitaires ✅ et le
  smoke-test multijoueur (`scripts/smoke-multi.mjs --events`) passe intégralement
  (anti-téléport, anti-spam dash, bonus autoritaires, événements d'arène,
  durcissement statique `/.git` & `/.env` → 404).

### Qualité

- `CHANGELOG.md` ajouté.
- `.env.example` clarifié (port 3000 = défaut, exposé par les hébergeurs type
  AI Studio).
- Tests unitaires : ajout de `test/server-modules.test.js` couvrant les helpers
  et constantes extraits (unicité des codes de salon, rate-limit, sanitisation,
  dérivation des bornes d'anti-triche depuis `CONFIG`).

### Non modifié (volontairement)

- `src/engine/game.js` : classe `Game` de simulation cliente reste monolithique
  mais **cohésive** — elle s'appuie sur ~20 méthodes privées (`#…`) pour
  encapsuler l'état. La scinder en modules séparés exigerait de « publier » ces
  méthodes privées et ne peut être vérifiée sans banc d'essai client headless ;
  le gain ne justifie pas le risque de régression.
