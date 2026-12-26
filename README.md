# BoomCursor

> Battle royale de curseurs. Une arène qui se referme, des TNT à mèche, du vent qui te
> dévie — **une seule vie, zéro barre de vie**.

Un jeu web temps réel jouable au clavier/souris, en HTML5 Canvas + modules ES natifs.
DA néo-brutaliste « papier crème », effets juteux, sons 100 % synthétisés (Web Audio).

![BoomCursor](https://img.shields.io/badge/statut-jouable-e8590c) ![Sans build](https://img.shields.io/badge/build-aucun%20requis-1b1712)

---

## 🎮 Le jeu

| Règle | Détail |
| --- | --- |
| **But** | Être le dernier curseur en vie (ou survivre jusqu'au bout des ~3 min). |
| **Mort** | Instantanée : TNT, ou sortie de la zone. |
| **Zone** | Cercle pointillé qui se referme (600 → 88 px). Dehors = éliminé. |
| **TNT** | AoE d'avertissement + décompte `3 · 2 · 1`, puis explosion. Dedans = éliminé. |
| **Vent** | Rafales vectorielles qui dévient ton curseur : compense à la souris. |
| **Dash** | Clic gauche : ruée + onde de choc. Esquive et bouscule les curseurs proches. Cooldown en arc autour du curseur. |
| **Motifs de TNT** | Simple, grappe, ligne traversante, croix, anneau (mini-zone sûre au centre), pluie en chaîne, méga-bombe. |
| **Événements** | Annoncés en haut d'écran : Pluie de TNT, Bourrasque, Zone accélérée, Méga-bombe. |
| **Bonus** | **Bouclier** (encaisse un coup) et **Surcharge** (cooldown divisé) — posés près du danger. |
| **Frôlement** | Esquive à quelques pixels → pop `CHAUD !`, combo et score. |
| **Progression** | La zone accélère, le vent forcit, les TNT s'enchaînent par motifs. |

**Contrôles** — le pointeur est capturé (Pointer Lock API) : tu pilotes un curseur virtuel.
`Clic gauche` = dash · `Échap` = pause · `M` = mute · `Espace` = rejouer depuis l'écran de fin.

**Multijoueur** : clique sur le cercle de l'arène pour entrer dans la file publique des
**15 joueurs** (départ automatique à 15, ou complétée par des bots après quelques secondes).
`Partie privée` crée un salon avec un code à 4 caractères et un lien `?room=XXXX` à partager :
la liste des joueurs se met à jour en direct et seul le créateur lance la partie.

**Après ta mort** : appuie sur `Espace` pour revenir en file en moins d'une seconde, ou sur
`Voir la fin` pour continuer en **mode spectateur** et connaître le vainqueur.

---

## 🚀 Lancer le projet

Deux process en développement : le serveur de jeu (Socket.io) et Vite (hot reload), qui
proxie `/health` et `/socket.io` vers le serveur.

```bash
npm install
npm run server         # serveur Socket.io sur http://localhost:8080
npm run dev            # Vite sur http://localhost:5173 (proxy → 8080)
```

En production, un seul process suffit : le serveur sert aussi le build.

```bash
npm run build          # bundle optimisé dans dist/
STATIC_DIR=dist PORT=8080 npm start
```

> Sans serveur joignable, l'accueil passe en mode hors ligne : la carte-arène devient
> `JOUER EN LOCAL (BOTS)` et lance une partie solo. Ouvrir `index.html` en `file://` ne
> fonctionne pas (modules ES + Socket.io exigent un vrai serveur HTTP).

---

## 🌍 Déploiement

### GitHub Pages (aucun build)

1. **Settings → Pages**
2. *Source* : **Deploy from a branch**
3. *Branch* : la branche à jour — `main` — **/** (root)
4. C'est en ligne : `https://<utilisateur>.github.io/BoomCursor/`

Le fichier `.nojekyll` est présent et `base: './'` (Vite) garantit que les chemins relatifs
fonctionnent aussi dans un sous-dossier.

### Vercel / Netlify

| Réglage | Valeur |
| --- | --- |
| Build command | `npm run build` (ou vide : le site est statique) |
| Output directory | `dist` (ou `.` sans build) |

### Render / VPS (multijoueur temps réel)

```bash
npm install && npm run build
STATIC_DIR=dist PORT=8080 npm start
```

Un seul process sert le jeu **et** Socket.io sur la même origine : aucune URL à configurer
(`CONFIG.network.url` reste vide → connexion au même hôte). Le serveur expose `/health`
(`{ ok, queue, max, rooms, matches }`) et accepte `?room=CODE` pour rejoindre un salon.

Sur GitHub Pages (site purement statique) le jeu reste jouable en solo contre les bots.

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
│   ├── ui/
│   │   ├── ui.js              # accueil, carte-arène/file, modales, réglages, salons
│   │   ├── hud.js             # joueurs / zone / frôlements / événement / killfeed
│   │   ├── endscreen.js       # TOP 1·3 / stats / classement / rejeu
│   │   ├── shop.js            # collection + aperçu animé
│   │   ├── homelive.js        # arène animée en fond d'accueil
│   │   └── icons.js           # icônes SVG inline (aucun asset externe)
│   ├── audio/audio.js         # synthèse Web Audio (clics, mèche, BOOM, vent…)
│   ├── network/net.js         # client Socket.io : file, salons, match, positions
│   └── utils/                 # math, RNG déterministe, storage
└── server/
    ├── index.js               # Socket.io : file 15, salons privés, matchs, statique
    └── package.json
```

---

## 🎨 Identité visuelle

Trois déclinaisons vectorielles, toutes dessinées en SVG inline — aucune image, aucune
police téléchargée :

| Fichier | Usage |
| --- | --- |
| `assets/logo-mark.svg` | Icône app : carré orange, bombe crème, curseur. **Inlinée dans l'en-tête de l'accueil et dans l'écran de fin**, et utilisée comme favicon en `data:` URI. |
| `assets/logo-signature.svg` | Version aérée (cercles pointillés, étoile, particules) pour les visuels de communication. |
| `assets/logo-wordmark.svg` | Lockup horizontal `BOOM` / `CURSOR` + pilule *BATTLE ROYALE* + baseline « Esquive · Pousse · Survis ». |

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
  l'option *Vitesse max*, lissée par l'option *Lissage*.
- **RNG déterministe** (mulberry32) : une graine = une arène. Le multijoueur n'a donc qu'à
  synchroniser les positions de curseurs, pas les dangers.
- **Robustesse** : repli automatique si le Pointer Lock est refusé (iframe, mobile), et
  `localStorage` encapsulé (navigation privée).

### Game feel

Aucune image, aucun son importé : tout est calculé à la volée.

| Système | Détail |
| --- | --- |
| **Anticipation TNT** | La caisse tremble, gonfle et rougit à mesure que la mèche descend ; décompte `3 · 2 · 1`, étincelles animées, bip qui accélère. |
| **Onde de choc** | Anneau net qui dépasse le rayon de l'AoE + screen shake proportionnel + micro **hit-stop**. |
| **Frôlement** | Détection de l'écart à l'AoE (≤ 48 px) et au bord de zone : mini-étincelle, pop `CHAUD !`, combo (fenêtre 4,5 s) et score. |
| **Killfeed** | Compact, en bas à droite : `Aymeric → 💥` · `SQUIDUU poussé par Toi !`. |
| **Audio** | Synthèse Web Audio : souffle de dash, bip de mèche, explosion (bruit filtré + sub), bourdon de tension quand la zone se referme, sons de niveau/défi/victoire. |
| **Modèle de mouvement** | `base` (contrôle) + `offset` (vent, poussées) → `aim` → `pos` lissé : le vent se compense, une poussée déplace réellement. |

### UI & rétention

| Élément | Détail |
| --- | --- |
| **Accueil** | Wordmark remonté, une seule carte centrale : **cercle-arène cliquable** (compteur `0 / 15` → `15 / 15`, liseré conique de remplissage de la file), champ pseudo et bouton `Partie privée`. Rail de 84 px (Jouer · Skins · Règles · Réglages), capsule skin + pseudo en haut, arène animée en fond. |
| **HUD** | Joueurs, zone, frôlements + combo, chrono, bandeau « prochain événement » avec barre de tension, cooldown en arc autour du curseur, alerte rouge en périphérie près du bord, killfeed. |
| **Écran de fin** | Badge `TOP 1` / `TOP 3` / `ÉLIMINÉ`, cartes Temps · Frôlements · KO, classement (ta ligne reste visible même 15ᵉ), bouton `REJOUER` massif (retour direct dans la file), `Copier mon score` (format Discord), `Voir la fin` en spectateur. |
| **Salon privé** | Code à 4 caractères + lien `?room=XXXX`, liste des joueurs en temps réel, `Lancer la partie` réservé au créateur, complétion par des bots. |
| **Collection** | 12 curseurs, 5 traînées, 3 formes, 4 styles d'explosion — tout est disponible, rien à débloquer. Aperçu animé. |

Persistance : `localStorage` via `src/profile/profile.js`, un objet versionné (pseudo + style).
Aucune progression, aucun niveau, aucune monnaie.

### Équilibrage

Tout est dans `src/config.js` :

| Réglage | Effet |
| --- | --- |
| `zoneKeyframes` | rythme de fermeture (paliers + accélération) |
| `tnt.intervalFrom/To`, `countFrom/To`, `radiusFrom/To` | densité et dangerosité des vagues |
| `tnt.patterns` | poids des motifs `single / cluster / line / ring` selon la progression |
| `wind.strengthFrom/To`, `intervalFrom/To` | force et fréquence des rafales |
| `bots.skillMin/Max`, `speedFrom/To` | niveau des bots |
| `cursor.followSharpness`, `maxSpeed`, `windRecenter` | feel du curseur |

La difficulté est **normalisée sur la durée de la partie** (`k = temps / durée`) : début
calme, fin frénétique. Les AoE sont aussi réduites quand l'arène devient minuscule pour que
la fin de partie reste jouable (la tension vient de la zone, pas d'un tapis de bombes).

---

## 🌐 Multijoueur (Socket.io)

`server/index.js` est autoritaire pour la file, les salons et les matchs ; le client
(`src/network/net.js`) n'envoie que sa position, le reste vient du serveur.

```
→ queue:join { name, skin, trail, form, blast, color }   ← queue:state { count, need, you }
→ room:create / room:join { code }                       ← room:state { code, hostId, players }
→ room:start                       // créateur uniquement  ← match:start { matchId, seed, total }
→ pos { x, y }                     // 20 Hz                ← match:snap { t, zone, wind, tnt, p }
                                                          ← match:dead { id, name, cause, rank }
                                                          ← match:end { ranking, duration }
```

- **File publique** : 15 joueurs, départ automatique dès 15 (ou après `QUEUE_MAX_WAIT` ms,
  complétée par des bots pour ne jamais laisser un joueur seul).
- **Salons privés** : code unique de 4 caractères (`?room=XXXX`), liste temps réel, hôte seul
  à lancer, complétion jusqu'à 8 curseurs.
- **Synchronisation** : la graine est partagée → dangers identiques des deux côtés ; le serveur
  diffuse zone, vent, TNT et positions à 10 Hz, et tranche les éliminations (`tnt · zone · left`).

---

## 🧩 Extensibilité prévue

Les crochets sont déjà en place pour la suite :

- **Nouveaux pièges** : créer une classe dans `engine/hazards.js` exposant
  `update(dt, ctx)` + pousser ses événements, puis un dessin dans `renderer/hazards.js`.
  Le `Game` orchestre déjà TNT et vent de la même façon.
- **Autres modes** : `config.arena` + `zoneKeyframes` sont paramétrables, et
  `server/index.js` isole chaque match (`matches`, `rooms`) — un mode par type de salon
  se branche sans toucher au client.

---

## 📄 Licence

MIT — fais-en ce que tu veux, écrase tes amis.
