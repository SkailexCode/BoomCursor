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
| **Dash** | Clic gauche : ruée + onde de choc. Esquive, ou projette les autres dans une TNT / hors zone. Cooldown en arc autour du curseur. |
| **Motifs de TNT** | Simple, grappe, ligne traversante, croix, anneau (mini-zone sûre au centre), pluie en chaîne, méga-bombe. |
| **Événements** | Annoncés en haut d'écran : Pluie de TNT, Bourrasque, Zone accélérée, Méga-bombe. |
| **Bonus** | **Bouclier** (encaisse un coup) et **Surcharge** (cooldown divisé) — posés près du danger. |
| **Frôlement** | Esquive à quelques pixels → pop `CHAUD !`, combo et score. |
| **Progression** | La zone accélère, le vent forcit, les TNT s'enchaînent par motifs. |

**Contrôles** — le pointeur est capturé (Pointer Lock API) : tu pilotes un curseur virtuel.
`Clic gauche` = dash · `Échap` = pause · `M` = mute · `Espace` = rejouer depuis l'écran de fin.

**Après ta mort** : appuie sur `Espace` pour relancer en moins d'une seconde, ou sur
`Voir la fin` pour continuer en **mode spectateur** et connaître le vainqueur.

---

## 🚀 Lancer le projet

Le jeu est en **modules ES natifs** : aucun build n'est nécessaire.

```bash
# 1. N'importe quel serveur statique fait l'affaire :
npx serve .            # ou : python3 -m http.server 5173
#    (ouvrir http://localhost:5173)

# 2. Avec Vite (hot reload) :
npm install
npm run dev            # http://localhost:5173
npm run build          # bundle optimisé dans dist/
```

> ⚠️ Ouvrir `index.html` en `file://` ne fonctionne pas (les modules ES exigent un vrai serveur HTTP).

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

### Render / VPS (avec serveur WebSocket pour les parties privées)

```bash
npm install
npm run server          # PORT=8080 par défaut, sert le jeu + le WebSocket /ws
```

Puis dans `src/config.js`, renseigne l'URL du serveur :

```js
network: { url: 'wss://boomcursor.onrender.com/ws', … }
```

Le serveur sert aussi les fichiers statiques : un seul process suffit.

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
│   ├── profile/profile.js     # XP, niveaux, pièces, série, défis, déblocages
│   ├── ui/
│   │   ├── ui.js              # accueil, modales, réglages, salons
│   │   ├── hud.js             # joueurs / zone / frôlements / événement / killfeed
│   │   ├── endscreen.js       # TOP 1·3 / stats / XP / récompenses / rejeu
│   │   ├── shop.js            # collection + aperçu animé
│   │   ├── challenges.js      # défis du jour + stats de carrière
│   │   ├── homelive.js        # arène animée du héros d'accueil
│   │   ├── homehub.js         # valeurs du hub (niveau, pièces, défi, record)
│   │   └── icons.js           # icônes SVG inline (aucun asset externe)
│   ├── audio/audio.js         # synthèse Web Audio (clics, mèche, BOOM, vent…)
│   ├── network/session.js     # couche abstraite WebSocket + session locale
│   └── utils/                 # math, RNG déterministe, storage
└── server/index.js            # serveur Node + `ws` : salons privés + statique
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
| **Accueil « hub »** | Barre d'identité (pseudo, niveau + barre d'XP, pièces, aide/paramètres), grande carte héros cliquable avec arène animée (zone qui se referme, curseurs, TNT) et zoom vers la partie au lancement, colonne `Défi du jour` (3 objectifs) / `Ton meilleur` (record + 6 stats) / `L'arène` (règles + schéma), rangée d'actions `Partie privée` / `Collection` / `Défis`, badges discrets de nouveauté. |
| **HUD** | Joueurs, zone, frôlements + combo, chrono, bandeau « prochain événement » avec barre de tension, cooldown en arc autour du curseur, alerte rouge en périphérie près du bord, killfeed. |
| **Écran de fin** | Badge `TOP 1` / `TOP 3` / `ÉLIMINÉ`, cartes Temps · Frôlements · KO, barre d'XP animée, récompenses (défis, déblocages, records), bouton `REJOUER` massif, `Copier mon score` (format Discord), accès `Collection`. |
| **Profil** | XP = classement + temps + frôlements + KO ; niveaux à courbe douce ; pièces ; série de jours ; stats de carrière (victoires, meilleur temps, KO, frôlements, parties). |
| **Défis quotidiens** | 3 objectifs tirés de façon déterministe chaque jour, barres de progression, récompense XP + pièces automatique. |
| **Collection** | 12 curseurs, 5 traînées, 3 formes, 4 styles d'explosion. Déblocages par pièces **ou** par exploit (niveau, victoires, KO, frôlements, série), aperçu animé. |

Persistance : `localStorage` via `src/profile/profile.js`, un seul objet versionné — remplacer
`readJSON`/`writeJSON` par un GET/PUT suffit pour brancher un backend.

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

## 🌐 Multijoueur (parties privées)

Le client est prêt : `src/network/session.js` implémente le protocole, `server/index.js`
l'applique. Sans serveur configuré, le salon fonctionne quand même (code + lien copiable,
partie locale avec bots).

```
→ { t:'join',   room, name, color, trail }
← { t:'welcome', id, room, players, seed }
← { t:'players', players }
→ { t:'state',  x, y, alive, cause }        // ≈ 20 Hz
← { t:'state',  id, x, y, alive, cause }    // relayé
→ { t:'start',  seed }                      // hôte uniquement
← { t:'start',  seed }
```

Pour brancher le vrai multijoueur : déployer `server/`, puis renseigner
`CONFIG.network.url` (`wss://…/ws`). Les joueurs distants sont créés via
`game.applyRemoteState()`.

---

## 🧩 Extensibilité prévue

Les crochets sont déjà en place pour la suite :

- **Clic gauche = onde de choc / dash** avec cooldown : ajouter un timer dans
  `Player`, un événement `dash`, et une impulsion dans `Player.offset` (le système de
  dérive du vent est réutilisable). Le HUD a la place pour un indicateur de cooldown.
- **Nouveaux pièges** : créer une classe dans `engine/hazards.js` exposant
  `update(dt, ctx)` + pousser ses événements, puis un dessin dans `renderer/hazards.js`.
  Le `Game` orchestre déjà TNT et vent de la même façon.
- **Autres arènes / modes** : `config.arena` + `zoneKeyframes` sont paramétrables ;
  le sélecteur d'arène de l'accueil est déjà une carte cliquable (`data-modal="arena"`).

---

## 📄 Licence

MIT — fais-en ce que tu veux, écrase tes amis.
