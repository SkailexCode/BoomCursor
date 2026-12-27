# Changelog

Tout le projet suit le versionnage sémantique (`package.json` → `version`). Les
entrées ci-dessous retracent les chantiers de structure et de qualité.

## [Non publié]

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
