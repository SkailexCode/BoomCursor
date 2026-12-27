# BoomCursor

> Battle royale de curseurs. Une arène qui se referme, des TNT à mèche, du vent qui te
> dévie — **une seule vie, zéro barre de vie**.

Un jeu web temps réel jouable au clavier/souris, en HTML5 Canvas + modules ES natifs.
DA néo-brutaliste « papier crème », effets juteux, sons 100 % synthétisés (Web Audio).

![BoomCursor](https://img.shields.io/badge/statut-jouable-e8590c) ![Vite](https://img.shields.io/badge/vite-6.4.6-646cff) ![Node](https://img.shields.io/badge/node-%3E%3D20-339933)

---

## 🎮 Le jeu

| Règle             | Détail                                                                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **But**           | Être le dernier curseur en vie (ou survivre jusqu'au bout des ~3 min).                                                                 |
| **Mort**          | Instantanée : TNT, ou sortie de la zone.                                                                                               |
| **Zone**          | Cycle `classic → half → shift ×N → final → closed`, avec pauses et déplacements. Dehors = éliminé ; à 0 px, tout le monde est éliminé. |
| **TNT**           | AoE d'avertissement + décompte `3 · 2 · 1`, puis explosion. Dedans = éliminé.                                                          |
| **Vent**          | Rafales vectorielles qui dévient ton curseur : compense à la souris.                                                                   |
| **Dash**          | Clic gauche : ruée + onde de choc. Esquive et bouscule les curseurs proches. Cooldown en arc autour du curseur.                        |
| **Motifs de TNT** | Simple, grappe, ligne traversante, croix, anneau (mini-zone sûre au centre), pluie en chaîne, méga-bombe.                              |
| **Événements**    | Annoncés en haut d'écran : Pluie de TNT, Bourrasque, Zone accélérée, Méga-bombe.                                                       |
| **Bonus**         | **Bouclier** (encaisse un coup) et **Surcharge** (cooldown divisé) — posés près du danger.                                             |
| **Frôlement**     | Esquive à quelques pixels → pop `CHAUD !`, combo et score.                                                                             |
| **Progression**   | La zone accélère, le vent forcit, les TNT s'enchaînent par motifs.                                                                     |

**Contrôles** — le pointeur est capturé (Pointer Lock API) : tu pilotes un curseur virtuel.
`Clic gauche` = dash · `Échap` = pause · `M` = mute · `Espace` = rejouer depuis l'écran de fin.

**Multijoueur** : clique sur le cercle de l'arène pour entrer dans la file publique des
**15 joueurs** (départ automatique à 15, ou complétée par des bots après quelques secondes).
`Partie privée` crée un salon avec un code à 6 caractères et un lien `?room=XXXXXX` à partager :
la liste des joueurs se met à jour en direct et seul le créateur lance la partie.

**Après ta mort** : appuie sur `Espace` pour revenir en file en moins d'une seconde, ou sur
`Voir la fin` pour continuer en **mode spectateur** et connaître le vainqueur.

---

## 🚀 Lancer le projet

Un seul process en routine : le serveur Node sert le jeu **et** WebSocket natif
sur le port **3000** (la commande `dev` build d'abord, puis démarre).

```bash
npm install
npm run dev            # build Vite + serveur sur http://localhost:3000
```

En production, même principe (le serveur détecte `dist/` automatiquement) :

```bash
npm run build          # bundle optimisé dans dist/
npm start              # PORT=3000 par défaut, hôte 0.0.0.0
```

Développement avec hot reload (optionnel, deux terminaux) :

```bash
npm run server         # terminal 1 : serveur de jeu sur :3000
npx vite               # terminal 2 : Vite (hot reload), proxy → :3000
```

Tests : `npm test` (moteur pur). Smoke-test multijoueur à deux clients
simulés (salon privé, anti-triche, bonus, événement) : démarrer le
serveur, puis `npm run smoke` (ajouter `--events` via
`node scripts/smoke-multi.mjs --events` pour attendre aussi le premier
événement d'arène, ~17 s).

> Sans serveur joignable, l'accueil passe en mode hors ligne : la carte-arène devient
> `JOUER EN LOCAL (BOTS)` et lance une partie solo. Ouvrir `index.html` en `file://` ne
> fonctionne pas (modules ES + WebSocket natif exigent un vrai serveur HTTP).

---

## 👥 Jouer avec des amis

Le plus simple : **une seule personne lance le serveur** et partage le lien
du salon. L'hôte crée une « Partie privée », copie le lien
`?room=XXXXXX` (ou lit le code à 6 caractères à ses amis), puis lance la
partie quand tout le monde est là — les bots complètent jusqu'à 8 curseurs.

### Même réseau local (Wi-Fi / filaire)

```bash
# sur la machine de l'hôte (Node >= 18)
npm install
npm run build
npm start              # écoute sur 0.0.0.0:3000
```

Puis partagez `http://<IP-locale-de-l'hôte>:3000` (+ `?room=CODE` une fois
le salon créé). Pensez à autoriser le port 3000 / Node dans le pare-feu de
la machine hôte. Si le _Pointer Lock_ est refusé sur une IP en HTTP simple,
le repli « curseur libre » déjà prévu prend le relais automatiquement.

### Sur Internet (réseaux différents)

Le serveur doit être joignable publiquement : déployez-le sur un VPS ou un
hébergeur Node (section suivante), puis partagez l'URL publique du salon.
Alternative page statique + serveur séparé : hébergez le build sur
GitHub Pages/Vercel **et** le serveur Node ailleurs, en bakant l'adresse du
serveur au build :

```bash
VITE_GAME_SERVER_URL=https://ton-serveur.example npm run build
```

Les liens d'invitation générés dans le jeu propagent alors automatiquement
`?server=…`, pour que vos amis arrivent au bon serveur depuis la page.

> État et parties vivent **en mémoire dans le process** : un redémarrage
> coupe les parties en cours, et une seule instance sert tous les matchs
> (largement suffisant entre amis ; pas de scaling multi-instance).

---

## 🌍 Déploiement

### GitHub Pages (statique, solo/bots)

1. **Settings → Pages**
2. _Source_ : **GitHub Actions** (le workflow `pages.yml` build et déploie `dist/`)
3. C'est en ligne : `https://<utilisateur>.github.io/BoomCursor/`

`base: './'` garantit que les chemins relatifs fonctionnent dans un
sous-dossier. Pages étant statique, le jeu y tourne en solo contre les
bots ; pour le multijoueur depuis Pages, déployez aussi le serveur Node
(ci-dessous) et buildez avec `VITE_GAME_SERVER_URL`.

### Vercel / Netlify (statique)

| Réglage          | Valeur          |
| ---------------- | --------------- |
| Build command    | `npm run build` |
| Output directory | `dist`          |

Même limite que Pages : statique seul = solo/bots.

### Render / VPS (multijoueur temps réel)

```bash
npm install && npm run build
npm start              # PORT fourni par l'hébergeur, sinon 3000
```

Un seul process sert le jeu **et** WebSocket natif sur la même origine : aucune URL à configurer
(`CONFIG.network.url` reste vide → connexion au même hôte). Le serveur expose `/health`
(`{ ok, queue, max, rooms, matches }`) et accepte `?room=CODE` pour rejoindre un salon.
Sur Render : _New Web Service_ depuis ce dépôt, build `npm install && npm run build`,
start `npm start`.

### ☁️ Cloudflare (gratuit) — tunnel ou 100 % Cloudflare

**Option simple : Cloudflare Tunnel + votre machine.** Le serveur Node tourne
chez vous (ou sur un VPS) et `cloudflared` le publie en HTTPS/WSS public,
sans ouvrir de port ni avoir de domaine :

```bash
npm run build && npm start                                    # serveur local :3000
cloudflared tunnel --url http://localhost:3000               # tunnel éphémère
# → https://<xxx>.trycloudflare.com  (nouvelle URL à chaque démarrage,
#    quiconque a l'URL peut jouer : ne la partagez qu'à vos amis)
```

Pour une adresse **stable**, créez un tunnel nommé (compte Cloudflare
gratuit + un domaine dont le DNS est chez Cloudflare) : route
`boom.<votre-domaine>` → `http://localhost:3000`, `cloudflared` en service
sur la machine hôte. Le même tunnel peut aussi protéger l'accès par e-mail
(Cloudflare Access). Astuce démo sans domaine : `--allowed-mail` restreint
un tunnel éphémère aux adresses e-mail listées (code à usage unique).

Le front, lui, peut rester sur GitHub Pages (statique) : buildez avec
`VITE_GAME_SERVER_URL=https://<votre-url-publique>` pour que la page
statique se connecte au serveur du tunnel — les liens d'invitation
propagent automatiquement `?server=…`.

**Option 100 % Cloudflare (Workers + Durable Objects) — implémentée.**
Le même cœur autoritaire (`server/game-core.js`) tourne dans le serveur
Node local **et** dans un Durable Object singleton
(`cloudflare/worker.js`) ; le Worker sert aussi le front (`dist/`) sur la
même origine. Aucun domaine requis (URL `*.workers.dev`), aucune machine à
garder allumée :

```bash
npm run cf:dev         # dev local : wrangler dev sur :8787 (DO locale)
# déploiement production : dashboard Cloudflare (*Workers Builds*, voir
# ci-dessous) — ou, en local uniquement : npx wrangler login && npm run cf:deploy
```

Les quotas gratuits suffisent pour jouer entre amis (100 000 requêtes/jour,
messages WebSocket entrants facturés 1/20, 13 000 GB-s/jour de durée de
DO). Limites à connaître : un redéploiement coupe les parties en cours
(état en mémoire), et un seul Durable Object global héberge toutes les
parties — parfait entre amis, pas de répartition multi-instance.

**GitHub Pages + Cloudflare ensemble ?** C'est le montage recommandé pour
partager le jeu : la page publique est hébergée par GitHub Pages (section
ci-dessus, variable `VITE_GAME_SERVER_URL`), et le serveur de jeu tourne
dans le Durable Object Cloudflare. GitHub ne peut pas exécuter le serveur
WebSocket en continu (Pages = statique, Actions = éphémère) : il héberge
le code, la CI et la page ; Cloudflare exécute les parties.

**100 % cloud — rien à installer sur votre PC (recommandé).** Déployez le
Worker depuis le tableau de bord Cloudflare, qui se connectera directement
à ce dépôt GitHub (_Workers Builds_, gratuit) :

1. Mergez d'abord cette branche dans `main` (bouton GitHub).
2. [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages**
   → **Create** → **Import a repository** / **Connect to GitHub** →
   autorisez l'appli Cloudflare sur le repo `BoomCursor`, branche `main`.
3. Commandes : build `npm ci && npm run build`, déploiement
   `npx wrangler deploy`. Cliquez **Deploy** : l'URL publique s'affiche
   (`https://boomcursor.<compte>.workers.dev`).
4. Renseignez la variable `VITE_GAME_SERVER_URL` (section GitHub Pages)
   avec cette URL, puis relancez le workflow Pages
   (_Actions → Deploy to GitHub Pages → Run workflow_).

Chaque push sur `main` redéploie alors le Worker automatiquement — tout
se passe dans le cloud, aucun terminal n'est requis. Alternative via
GitHub Actions : secrets `CLOUDFLARE_API_TOKEN` (permission _Workers
Scripts Edit_, créée dans _My Profile → API Tokens_) et
`CLOUDFLARE_ACCOUNT_ID` (vue d'ensemble Workers & Pages), puis _Actions →
Deploy Worker → Run workflow_ (`.github/workflows/deploy-worker.yml`) —
**jamais ces valeurs dans un chat ou dans le code**.

Pour les développeurs uniquement : déploiement en local possible avec
`npx wrangler login` + `npm run cf:deploy`. Le `/health` du Worker répond
avec les en-têtes CORS nécessaires pour être lu depuis la page GitHub
Pages ; le WebSocket cross-origin est accepté sans restriction.

### Comptes Discord + profil D1 (optionnel)

Le bouton **Compte** de l'accueil ajoute une couche d'identité sans changer
l'API WebSocket des parties. Le jeu reste toujours jouable en invité. Pour
activer la synchronisation du pseudo et du style :

1. Crée une application dans le [Discord Developer Portal](https://discord.com/developers/applications)
   et ajoute l'URL de callback `https://<ton-worker>.workers.dev/api/auth/discord/callback`
   dans **OAuth2 → Redirects**. Le scope nécessaire est `identify`.
2. Crée la base gratuite avec `npx wrangler d1 create boomcursor`, puis ajoute
   le binding `DB` dans `wrangler.jsonc` en suivant le bloc commenté (le
   `database_id` est celui affiché par Wrangler). Exécute une fois :
   `npx wrangler d1 execute boomcursor --file=cloudflare/schema.sql --remote`.
3. Configure les secrets avec Wrangler, jamais dans le code :
   `npx wrangler secret put DISCORD_CLIENT_ID`,
   `npx wrangler secret put DISCORD_CLIENT_SECRET` et
   `npx wrangler secret put SESSION_SECRET` (au moins 32 caractères aléatoires,
   par exemple `openssl rand -hex 32`). Pour un développement local, copie
   `.dev.vars.example` en `.dev.vars`.
4. Si tu utilises un domaine personnalisé, renseigne `PUBLIC_ORIGIN` ou
   `ACCOUNTS_REDIRECT_URI`, puis redéploie avec `npm run cf:deploy`.

Les sessions sont des cookies **HttpOnly + SameSite=Lax**, avec **Secure** en
HTTPS, signés en HMAC ; le access token Discord n'est jamais stocké ni envoyé
au navigateur.
Les endpoints sont same-origin avec le Worker : une page GitHub Pages seule ne
peut pas activer ce bouton sans proxy same-origin. Sans D1/secrets, `/api/auth/me`
répond simplement `enabled:false` et le mode invité est inchangé. Les stats de
matchs ne sont pas encore reliés à ce compte ; l'API de parties existante reste
celle du cœur autoritaire.

#### Durcissement du serveur

Le WebSocket est borné (`maxPayload` 64 Kio), filtré par origine
(`localhost`, page GitHub Pages et `*.workers.dev` par défaut ; surcharge
via la variable `ALLOWED_ORIGINS`, motifs exacts ou `*.domaine`), et les
actions sensibles (file, création/jonction de salon) sont limitées à la
fois par socket et par IP. Les codes de salon font 6 caractères tirés en
`crypto.getRandomValues`. Les réponses HTTP portent CSP, HSTS,
`X-Frame-Options: DENY`, `nosniff` et `Referrer-Policy: no-referrer`
(session `server/core/security.js`, partagée Node/Worker).
`TRUST_PROXY=true` (derrière un reverse-proxy de confiance uniquement)
honore `X-Forwarded-For` pour le rate-limit par IP, et `LOG_FORMAT=json`
active des logs structurés. `/health` expose aussi uptime et compteurs
(rate-limits, événements anti-triche) pour l'observabilité.

**Pages seul** (sans Worker ni tunnel associé) = front statique gratuit
illimité en lecture, mais solo/bots uniquement : aucun serveur temps réel
possible. Avec `VITE_GAME_SERVER_URL` pointant sur le Worker, la même
page GitHub Pages devient le point d'entrée du multijoueur.

---

## 🗂 Arborescence

```
.
├── index.html                 # markup des écrans + modales (aucun framework)
├── assets/                    # identité visuelle (SVG vectoriels, aucun raster)
│   ├── logo-mark.svg          # icône app / favicon (carré orange)
│   ├── logo-signature.svg     # icône héro (arène, étoile, curseur)
│   └── logo-wordmark.svg      # lockup complet + baseline
├── styles/
│   ├── tokens.css             # palette, ombres dures, décor flottant
│   ├── ui.css                 # accueil, boutons, cartes, modales
│   └── game.css               # HUD, pause, écran de fin
├── src/
│   ├── main.js                # bootstrap : colle DOM ↔ simulation ↔ rendu ↔ audio
│   ├── config.js              # ⚙️ TOUT l'équilibrage (zone, TNT, vent, curseur, skins)
│   ├── engine/
│   │   ├── game.js            # états, simulation, dash, frôlements, KO, spectateur
│   │   ├── player.js          # curseur : base + offset (vent/poussées) → aim → pos
│   │   ├── input.js           # Pointer Lock + clics (dash) + repli pointeur
│   │   ├── zone.js            # fermeture de l'arène (horloge propre, accélérable)
│   │   ├── hazards.js         # TntField (motifs, méga) + WindSystem (rafales)
│   │   ├── events.js          # directeur d'événements d'arène (pluie, bourrasque…)
│   │   └── pickups.js         # bonus bouclier / surcharge (risque-récompense)
│   ├── bots/bots.js           # IA par évaluation de directions (feelers)
│   ├── renderer/
│   │   ├── renderer.js        # boucle de rendu, caméra, screen shake, flash
│   │   ├── arena.js           # hachures rouges, cercle pointillé, zone fantôme
│   │   ├── cursors.js         # flèche, traînées, pilules de pseudo
│   │   ├── hazards.js         # caisses TNT, décompte, traînées de vent
│   │   └── particles.js       # fumée, débris, étincelles, ondes de choc
│   ├── profile/profile.js     # pseudo + skin/traînée/forme/boom (localStorage v3)
│   ├── accounts/              # client + tiroir du compte Discord optionnel
│   ├── ui/
│   │   ├── ui.js              # accueil, carte-arène/file, modales, réglages, salons
│   │   ├── hud.js             # joueurs / zone / frôlements / événement / killfeed
│   │   ├── endscreen.js       # TOP 1·3 / stats / classement / rejeu
│   │   ├── shop.js            # collection + aperçu animé
│   │   ├── homelive.js        # arène animée en fond d'accueil
│   │   └── icons.js           # icônes SVG inline (aucun asset externe)
│   ├── audio/audio.js         # synthèse Web Audio (clics, mèche, BOOM, vent…)
│   ├── network/net.js         # client WebSocket natif : file, salons, match, positions
│   └── utils/                 # math, RNG déterministe, storage
├── server/
│   ├── game-core.js           # cœur autoritaire partagé (Node + Durable Object)
│   └── index.js               # adaptateur Node : statique durci + WebSocket /ws
├── cloudflare/
│   ├── worker.js              # Worker + Durable Object (100 % Cloudflare, workers.dev)
│   ├── accounts.js            # OAuth Discord + sessions signées + profil D1
│   └── schema.sql             # table players (D1, à exécuter une fois)
├── scripts/
│   └── smoke-multi.mjs        # smoke-test multijoueur à 2 clients simulés
└── test/
    └── core.test.js           # tests unitaires du moteur pur (node:test)
```

---

## 🎨 Identité visuelle

Trois déclinaisons vectorielles, toutes dessinées en SVG inline — aucune image, aucune
police téléchargée :

| Fichier                     | Usage                                                                                                                                                     |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `assets/logo-mark.svg`      | Icône app : carré orange, bombe crème, curseur. **Inlinée dans l'en-tête de l'accueil et dans l'écran de fin**, et utilisée comme favicon en `data:` URI. |
| `assets/logo-signature.svg` | Version aérée (cercles pointillés, étoile, particules) pour les visuels de communication.                                                                 |
| `assets/logo-wordmark.svg`  | Lockup horizontal `BOOM` / `CURSOR` + pilule _BATTLE ROYALE_ + baseline « Esquive · Pousse · Survis ».                                                    |

Palette : `#F2EDE3` papier · `#E7DFCF` carte · `#E8590C` orange · `#1B1712` encre · `#FFFFFF`.
Le mot-symbole affiché dans l'interface reste du **texte HTML** (le SVG `logo-wordmark.svg`
sert aux exports), pour rester net, sélectionnable et accessible.

## 🧠 Choix techniques

- **Boucle** `requestAnimationFrame` avec `deltaTime` **clampé** (≤ 50 ms) : un onglet en
  arrière-plan ne casse ni la physique ni les mèches.
- **Événements plutôt que couplage** : `game.update()` produit des événements
  (`boom`, `death`, `wind`, `end`…) consommés par le renderer, l'audio et l'UI.
- **Curseur virtuel** : `base` (souris/IA) + `offset` (vent) → `aim` → `pos` lissée.
  1 px de souris ≈ 1 px à l'écran (sensibilité normalisée par le zoom), plafonnée par
  l'option _Vitesse max_, lissée par l'option _Lissage_.
- **RNG déterministe** (mulberry32) : en solo, une graine = une arène reproductible.
  En ligne, le serveur simule et diffuse les dangers par snapshots — les clients
  n'ont pas à les resimuler.
- **Robustesse** : repli automatique si le Pointer Lock est refusé (iframe, mobile), et
  `localStorage` encapsulé (navigation privée).

### Game feel

Aucune image, aucun son importé : tout est calculé à la volée.

| Système                 | Détail                                                                                                                                                         |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Anticipation TNT**    | La caisse tremble, gonfle et rougit à mesure que la mèche descend ; décompte `3 · 2 · 1`, étincelles animées, bip qui accélère.                                |
| **Onde de choc**        | Anneau net qui dépasse le rayon de l'AoE + screen shake proportionnel + micro **hit-stop**.                                                                    |
| **Frôlement**           | Détection de l'écart à l'AoE (≤ 48 px) et au bord de zone : mini-étincelle, pop `CHAUD !`, combo (fenêtre 4,5 s) et score.                                     |
| **Killfeed**            | Compact, en bas à droite : `Aymeric → 💥` · `SQUIDUU poussé par Toi !`.                                                                                        |
| **Audio**               | Synthèse Web Audio : souffle de dash, bip de mèche, explosion (bruit filtré + sub), bourdon de tension quand la zone se referme, sons de niveau/défi/victoire. |
| **Modèle de mouvement** | `base` (contrôle) + `offset` (vent, poussées) → `aim` → `pos` lissé : le vent se compense, une poussée déplace réellement.                                     |

### UI & rétention

| Élément          | Détail                                                                                                                                                                                                                                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Accueil**      | Wordmark remonté, une seule carte centrale : **cercle-arène cliquable** (compteur `0 / 15` → `15 / 15`, liseré conique de remplissage de la file), champ pseudo et bouton `Partie privée`. Rail de 84 px (Jouer · Skins · Règles · Réglages), capsule skin + pseudo en haut, arène animée en fond. |
| **HUD**          | Joueurs, zone, frôlements + combo, chrono, bandeau « prochain événement » avec barre de tension, cooldown en arc autour du curseur, alerte rouge en périphérie près du bord, killfeed.                                                                                                             |
| **Écran de fin** | Badge `TOP 1` / `TOP 3` / `ÉLIMINÉ`, cartes Temps · Frôlements · KO, classement (ta ligne reste visible même 15ᵉ), bouton `REJOUER` massif (retour direct dans la file), `Copier mon score` (format Discord), `Voir la fin` en spectateur.                                                         |
| **Salon privé**  | Code à 6 caractères + lien `?room=XXXXXX`, liste des joueurs en temps réel, `Lancer la partie` réservé au créateur, complétion par des bots.                                                                                                                                                       |
| **Collection**   | 12 curseurs, 5 traînées, 3 formes, 4 styles d'explosion — tout est disponible, rien à débloquer. Aperçu animé.                                                                                                                                                                                     |

Persistance : `localStorage` via `src/profile/profile.js`, un objet versionné (pseudo + style).
La synchronisation Discord/D1 est optionnelle (voir la section Cloudflare ci-dessus).
Aucune progression, aucun niveau, aucune monnaie.

### Équilibrage

Tout est dans `src/config.js` :

| Réglage                                                | Effet                                                                             |
| ------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `ZONE_PHASES`                                          | rayons, pauses `wait`, durées `moving`, nombre de `shift` et facteurs de décalage |
| `tnt.intervalFrom/To`, `countFrom/To`, `radiusFrom/To` | densité et dangerosité des vagues                                                 |
| `tnt.patterns`                                         | poids des motifs `single / cluster / line / ring` selon la progression            |
| `wind.strengthFrom/To`, `intervalFrom/To`              | force et fréquence des rafales                                                    |
| `bots.skillMin/Max`, `speedFrom/To`                    | niveau des bots                                                                   |
| `cursor.followSharpness`, `maxSpeed`, `windRecenter`   | feel du curseur                                                                   |

La difficulté est **normalisée sur la durée de la partie** (`k = temps / durée`) : début
calme, fin frénétique. Les AoE sont aussi réduites quand l'arène devient minuscule pour que
la fin de partie reste jouable (la tension vient de la zone, pas d'un tapis de bombes).

Pour vérifier une transition sans attendre le cycle complet, définir temporairement
`CONFIG.DEBUG_START_PHASE` à `'half'`, `'shift'` ou `'final'` dans `src/config.js`
(`null` pour le cycle normal). Les spawns sont replacés dans la zone active du mode choisi.

---

## 🌐 Multijoueur (WebSocket natif)

`server/index.js` est autoritaire pour la file, les salons, les matchs, les dangers,
les événements d'arène, les bonus et les éliminations ; le client
(`src/network/net.js`) n'envoie que sa position et ses dashs.

```
→ queue:join { name, skin, trail, form, blast, color }   ← queue:state { count, need, you }
→ room:create / room:join { code }                       ← room:state { code, hostId, players }
→ room:start                       // créateur uniquement  ← match:start { matchId, seed, total }
→ pos { x, y }             // 20 Hz            ← match:snap { t, zone, wind, tnt, pickups, event, p }
→ dash { x, y, dx, dy }                                ← match:booms / match:wind / match:event
                                                          ← match:pickup { kind, playerId } · match:shield-break
                                                          ← match:dead { id, name, cause, rank }
                                                          ← match:end { ranking, duration }
```

- **File publique** : 15 joueurs, départ automatique dès 15 (ou après `QUEUE_MAX_WAIT` ms,
  complétée par des bots pour ne jamais laisser un joueur seul).
- **Salons privés** : code unique de 4 caractères (`?room=XXXXXX`), liste temps réel, hôte seul
  à lancer, complétion jusqu'à 8 curseurs.
- **Synchronisation** : le serveur diffuse zone, vent, TNT, bonus, événement actif et
  positions à 10 Hz (flags bouclier/surcharge inclus dans `p`), les explosions et les
  ramassages immédiatement, et tranche les éliminations (`tnt · zone · left`) —
  bouclier inclus : un bouclier ramassé encaisse réellement un coup, même en ligne.
- **Validation** : positions bornées en vitesse (ramenées à distance plausible par
  message), cooldown et origine des dashs vérifiés, événements WebSocket natif
  rate-limités ; le serveur statique ne sert jamais les fichiers cachés
  (`.git`, `.env`…) et compresse en gzip quand le client le demande.

---

## 🧩 Extensibilité prévue

Les crochets sont déjà en place pour la suite :

- **Nouveaux pièges** : créer une classe dans `engine/hazards.js` exposant
  `update(dt, ctx)` + pousser ses événements, puis un dessin dans `renderer/hazards.js`.
  Le `Game` orchestre déjà TNT et vent de la même façon.
- **Autres modes** : `config.arena` + `ZONE_PHASES` sont paramétrables, et
  `server/index.js` isole chaque match (`matches`, `rooms`) — un mode par type de salon
  se branche sans toucher au client.

---

## 📄 Licence

MIT — fais-en ce que tu veux, écrase tes amis.
