/**
 * BoomCursor — config.js
 * -------------------------------------------------------------
 * Toutes les constantes d'équilibrage du jeu. Un seul endroit à
 * toucher pour régler la difficulté, le feel du curseur, les skins…
 */

export const CONFIG = {
  /* ---------------------------------------------------------- */
  /* Arène & caméra                                             */
  /* ---------------------------------------------------------- */
  arena: {
    // Rayon du disque dessiné (anneau rouge compris).
    worldRadius: 700,
    // Rayon sûr initial (le cercle pointillé au démarrage).
    startRadius: 600,
    // Rayon sûr minimum (fin de partie).
    minRadius: 88,
    // Marge de tolérance : on meurt *au-delà* de safeRadius - killTolerance.
    killTolerance: 0,
    // Durée max d'une partie (secondes) — ~3 minutes.
    maxDuration: 182,
    // Zone de spawn : rayon (fraction du rayon sûr) où apparaissent les joueurs.
    spawnRadiusFactor: 0.62,
  },

  /**
   * Fermeture de l'arène : keyframes [temps (s), rayon sûr].
   * Interpolation adoucie entre chaque point. Les pentes se
   * raidissent avec le temps => la zone se referme de plus en plus vite.
   */
  zoneKeyframes: [
    { t: 0, r: 600 },
    { t: 13, r: 600 }, // petit sursis pour se placer
    { t: 28, r: 508 },
    { t: 36, r: 508 }, // palier
    { t: 52, r: 412 },
    { t: 60, r: 412 },
    { t: 76, r: 322 },
    { t: 84, r: 322 },
    { t: 100, r: 246 },
    { t: 108, r: 246 },
    { t: 124, r: 180 },
    { t: 134, r: 180 },
    { t: 150, r: 126 },
    { t: 160, r: 126 },
    { t: 174, r: 88 },
  ],

  /**
   * Fin de partie mobile (zoneEndgame). Après les paliers
   * classiques, quand le rayon sûr devient <= mobileStartRadius,
   * la zone se DÉPLACE vers un nouveau centre (moves fois),
   * puis se referme jusqu'à finalRadius. Tous les réglages de
   * fin de partie vivent ici : durées, rayons, distance des
   * destinations et vitesse (durée des déplacements).
   * Astuce test rapide : mobileStartRadius = 600 + durées réduites.
   */
  zoneEndgame: {
    enable: true,
    mobileStartRadius: 180, // seuil (px) d'entrée en fin de partie mobile
    moves: 3, // nombre de déplacements A -> B
    moveWarnDuration: 2.5, // s de pause ciblée (prochaine zone pointillée visible) avant chaque déplacement
    moveDuration: 8, // durée (s) de chaque déplacement continu
    moveRadiusFactor: 0.85, // rayon visé à l'issue d'un déplacement = rayon actuel x ce facteur
    targetDistanceMin: 260, // distance (px) entre centre actuel et destination tirée au sort
    targetDistanceMax: 460,
    boundsMargin: 40, // la cible reste à cette distance du bord de la carte (worldRadius)
    finalDuration: 10, // s de fermeture complète (accélération douce)
    finalRadius: 0, // rayon final (0 = les derniers survivants sont éliminés)
  },

  /* ---------------------------------------------------------- */
  /* Curseur du joueur                                          */
  /* ---------------------------------------------------------- */
  cursor: {
    // Sensibilité de base (multipliée par le réglage du joueur).
    baseSensitivity: 0.85,
    // Vitesse maximale de déplacement imposée par la souris (px monde/s).
    maxSpeed: 3000,
    // Vitesse des flèches du clavier, équivalent souris (px écran/s).
    keyboardSpeed: 950,
    // Suivi du curseur virtuel (1/s) : plus haut = plus sec, plus bas = plus lissé.
    followSharpness: 30,
    // Taille de la flèche à l'écran (px CSS).
    size: 26,
    // Inclinaison de la flèche (radians).
    tilt: -0.18,
    // Recentrage de la dérive du vent (1/s) pour le joueur humain.
    windRecenter: 2.2,
    // Durée de vie de la traînée (s) et nombre max de points.
    trailLife: 0.34,
    trailPoints: 18,
    // Marge au-delà du rayon du monde.
    boundsPadding: 240,
    // Rayon de collision entre deux curseurs (ils se bousculent).
    bodyRadius: 26,
  },

  /* ---------------------------------------------------------- */
  /* Dash / Onde de choc (clic gauche)                          */
  /* ---------------------------------------------------------- */
  dash: {
    cooldown: 3.4, // s — réduit par la surcharge
    // Déplacement instantané du curseur (px monde).
    impulse: 235,
    // Onde de choc : rayon et poussée maximale sur les autres curseurs.
    radius: 195,
    push: 330,
    // Durée pendant laquelle une mort provoquée compte pour le dash.
    creditWindow: 1.6,
    // Multiplicateur de cooldown quand la surcharge est active.
    overchargeFactor: 0.5,
    // Un dash est refusé sous ce seuil de direction (curseur immobile).
    minDirectionSpeed: 12,
  },

  /* ---------------------------------------------------------- */
  /* Frôlements (near-miss)                                     */
  /* ---------------------------------------------------------- */
  nearMiss: {
    gap: 48, // écart max au bord de l'AoE pour compter un frôlement
    zoneGap: 40, // écart max à la bordure de zone
    zoneCooldown: 3.5, // anti-spam pour les frôlements de zone
    comboWindow: 4.5, // s : durée de vie du combo
    comboMax: 9,
    scorePer: 60, // score de base par frôlement (× combo)
    spellMs: 900, // durée d'affichage du pop textuel
  },

  /* ---------------------------------------------------------- */
  /* Mécaniques souris : impulsion chargée, mines, vortex,      */
  /* frôlement franc (moteurs partagés src/engine/mechanics.js) */
  /* ---------------------------------------------------------- */
  mousePlay: {
    charge: {
      tapMs: 180, // maintien minimal : en dessous, dash classique inchangé
      maxMs: 900, // charge pleine (relâchement auto au-delà)
      slowFactor: 0.35, // vitesse souris × pendant la charge (exposition)
      impulseBonus: 0.9, // +90 % d'impulsion à pleine charge
      pushBonus: 0.8, // +80 % de poussée d'onde de choc
      radiusBonus: 0.35, // +35 % de rayon d'onde de choc
    },
    mine: {
      cooldown: 2200, // ms entre deux poses (par joueur)
      armMs: 700, // délai d'armement : télégraphe clignotant avant danger
      triggerRadius: 54, // distance de déclenchement (centre joueur → mine)
      killRadius: 52, // mort au centre de l'explosion
      pushRadius: 175, // anneau de poussée au-delà
      push: 430, // poussée max de l'anneau
      lifeMs: 20000, // désamorçage automatique
      beepRadius: 200, // bips d'approche audibles dans ce rayon
    },
    vortex: {
      radius: 235, // portée du champ d'attraction
      strength: 2400, // accélération max px/s² (au centre)
      holdMs: 220, // maintien clic droit avant canalisation (tap = mine)
      maxChannelMs: 2600, // durée max de canalisation
      cooldownMs: 3500, // recharge après une canalisation ≥ 0,8 s
      casterSlow: 0.45, // vitesse souris × du lanceur pendant le canal
    },
    graze: {
      band: 46, // couronne de frôlement au-delà du rayon de corps
      minSpeed: 620, // vitesse minimale du dasheur (px/s)
      dashRefund: 0.55, // fraction du cooldown de dash rendue
      pairCooldown: 1.2, // s entre deux frôlements de la même paire
      scorePer: 40, // score de base (× combo, comme les frôlements)
    },
  },

  /* ---------------------------------------------------------- */
  /* Caméra : zoom molette borné + suivi doux du joueur         */
  /* ---------------------------------------------------------- */
  camera: {
    minZoom: 0.55, // dézoom max (vue d'ensemble)
    maxZoom: 2.2, // zoom max (vue tactique)
    wheelSpeed: 0.0012, // sensibilité molette (facteur exponentiel)
    smoothRate: 12, // lissage du zoom (1/s)
    followGain: 0.8, // décentrage vers le joueur par unité de (zoom − 1)
    followMax: 0.65, // décentrage max (fraction de la position du joueur)
    followRate: 5, // lissage du suivi (1/s)
  },

  /* ---------------------------------------------------------- */
  /* Replay par données (snapshots légers + événements)         */
  /* ---------------------------------------------------------- */
  replay: {
    snapshotHz: 25, // cadence d'enregistrement des snapshots (Hz)
    maxSnapshots: 30000, // garde-fou mémoire (partie la plus longue)
  },

  /* ---------------------------------------------------------- */
  /* Enregistrement vidéo navigateur (MediaRecorder)            */
  /* ---------------------------------------------------------- */
  recording: {
    fps: 60, // captureStream
    keepSec: 600, // buffer circulaire conservé (s) — partie complète incluse
    clipSec: 15, // bouton "15 dernières secondes"
    maxBitrate: 4500000, // bits/s du flux enregistré (compromis mémoire/qualité)
    timesliceMs: 400, // découpage des chunks
  },

  /* ---------------------------------------------------------- */
  /* Saisie & lancer de dynamite (drag & drop)                  */
  /* ---------------------------------------------------------- */
  tntGrab: {
    grabRadius: 100, // portée de saisie (px monde, centre → dynamite)
    carrySlow: 0.78, // vitesse souris × pendant qu'on tient une dynamite
    throwFactor: 0.55, // vélocité de lancer = vélocité curseur × ce facteur
    maxThrowSpeed: 1450, // plafond serveur de la vélocité de lancer (px/s)
    friction: 2.0, // freinage exponentiel au sol (1/s)
    bounce: 0.35, // restitution contre la limite du terrain
  },

  /* ---------------------------------------------------------- */
  /* Bonus Slow Motion (touche G, timeScale global)             */
  /* ---------------------------------------------------------- */
  slowmo: {
    durationMs: 4000, // durée du ralentissement
    factor: 0.4, // facteur de temps (0,4×)
    transitionMs: 350, // fondu d'entrée/sortie du ralentissement
    lifeMs: 14000, // durée de vie au sol du bonus
  },

  /* ---------------------------------------------------------- */
  /* Spectateur + réactions                                     */
  /* ---------------------------------------------------------- */
  spectator: {
    reactionCooldownMs: 1200, // anti-spam des réactions flottantes
    reactions: ['💀', '😂', '🔥'], // les 3 réactions proposées
  },

  /* ---------------------------------------------------------- */
  /* Tactile / mobile                                           */
  /* ---------------------------------------------------------- */
  touch: {
    sensitivity: 1.7, // multiplicateur du déplacement relatif au doigt
    deadzone: 1.5, // px écran ignorés (micro-glissements)
  },

  /* ---------------------------------------------------------- */
  /* TNT                                                        */
  /* ---------------------------------------------------------- */
  tnt: {
    fuseFrom: 3.2,
    fuseTo: 2.2,
    radiusFrom: 86,
    radiusTo: 108,
    intervalFrom: 3.4,
    intervalTo: 1.55,
    countFrom: 2,
    countTo: 2,
    blinkUnder: 1.0,
    // Motifs et leur poids selon la progression [début, fin].
    patterns: {
      single: [1.0, 0.35],
      cluster: [0.2, 0.8],
      line: [0.0, 0.7],
      cross: [0.0, 0.5],
      ring: [0.0, 0.55],
    },
    humanBiasFrom: 0.22,
    humanBiasTo: 0.52,
    // Méga-bombe (événement) : rayon, mèche, clignotement.
    mega: { radius: 260, duration: 4.6, scale: 1.5 },
  },

  /* ---------------------------------------------------------- */
  /* Vent                                                       */
  /* ---------------------------------------------------------- */
  wind: {
    intervalFrom: 7.5,
    intervalTo: 3.0,
    strengthFrom: 150,
    strengthTo: 430,
    durationFrom: 1.0,
    durationTo: 1.7,
    ramp: 0.22,
    outwardBiasFrom: 0.1,
    outwardBiasTo: 0.45,
    // Bourrasque (événement) : multiplicateurs.
    squall: { strength: 1.55, duration: 1.5 },
  },

  /* ---------------------------------------------------------- */
  /* Événements d'arène (directeur de partie)                   */
  /* ---------------------------------------------------------- */
  events: {
    firstAt: 17, // premier événement (s)
    intervalFrom: 24, // puis espacement décroissant
    intervalTo: 15,
    // Durée d'affichage de la bannière quand l'événement se termine.
    bannerHold: 1.2,
    list: [
      { id: 'rain', label: 'Pluie de TNT', icon: 'bomb', weight: [0.6, 1.2] },
      { id: 'gust', label: 'Bourrasque', icon: 'wind', weight: [0.8, 1.0] },
      { id: 'rush', label: 'Zone accélérée', icon: 'zone', weight: [0.5, 0.9] },
      { id: 'mega', label: 'Méga-bombe', icon: 'bomb', weight: [0.2, 1.0] },
      { id: 'meteor', label: 'Tempête de météores', icon: 'meteor', weight: [0.0, 0.7] },
      { id: 'fog', label: 'Brouillard', icon: 'fog', weight: [0.0, 0.6] },
    ],
    // Réglages par événement
    rain: { waves: 3, spacing: 0.85 },
    rush: { rate: 2.5, duration: 5 },
    gust: { strength: 1.6, duration: 1.6 },
    // Tempête de météores : combien de météores + durée de chute.
    meteor: { count: 6, fallTime: 1.6, blastRadius: 220, blastDelay: 0.15 },
    // Brouillard : couverture visuelle client (rendu) — le serveur
    // annonce l'événement, le client réduit la visibilité.
    fog: { duration: 6.5, density: 0.86 },
  },

  /* ---------------------------------------------------------- */
  /* Bonus (risque / récompense)                                */
  /* ---------------------------------------------------------- */
  pickups: {
    intervalFrom: 13,
    intervalTo: 7.5,
    maxOnField: 2,
    life: 16,
    radius: 22, // rayon de ramassage (px monde)
    // Le bonus apparaît plutôt près du danger : c'est le prix à payer.
    edgeBias: 0.55, // 0 = centre, 1 = collé au bord
    shieldInvuln: 0.9,
    overchargeDuration: 13,
    // Repartition des types
    types: [
      { id: 'shield', label: 'Bouclier', weight: 1, color: '#1971c2' },
      { id: 'overcharge', label: 'Surcharge', weight: 0.9, color: '#f08c00' },
      { id: 'slowmo', label: 'Slow Motion', weight: 0.35, color: '#7048e8' },
    ],
  },

  /* ---------------------------------------------------------- */
  /* Laser rotatif (piège d'arène)                              */
  /* ---------------------------------------------------------- */
  laser: {
    firstAt: 22, // premier télégraphe (s)
    intervalFrom: 30, // puis cycle toutes les ~30 s…
    intervalTo: 22, // …→ ~22 s en fin de partie
    warnDuration: 1.8, // télégraphe pointillé avant activation
    activeDuration: 6.5, // faisceau actif (s)
    speedFrom: 0.5, // rad/s en début de partie
    speedTo: 1.05, // rad/s en fin de partie (croissance douce)
    halfWidth: 5, // demi-épaisseur du faisceau pour la collision (px monde)
  },

  /* ---------------------------------------------------------- */
  /* Collisions douces entre curseurs                           */
  /* ---------------------------------------------------------- */
  collision: {
    restitution: 0.45, // élasticité du rebond souple
    bumpImpulse: 130, // impulsion renvoyée au client touché (online)
  },

  /* ---------------------------------------------------------- */
  /* Bots                                                       */
  /* ---------------------------------------------------------- */
  bots: {
    count: 10,
    speedFrom: 560,
    speedTo: 700,
    skillMin: 0.3,
    skillMax: 0.86,
    windReactionMin: 0.35,
    windReactionMax: 0.92,
    noiseMax: 70,
    // Personnalités : modifient prudence, agressivité, nervosité.
    personas: [
      { id: 'prudent', label: 'prudent', margin: 1.35, speed: 0.95, wander: 0.7, dash: 0.35 },
      { id: 'agressif', label: 'agressif', margin: 0.7, speed: 1.08, wander: 1.25, dash: 0.9 },
      { id: 'nerveux', label: 'nerveux', margin: 0.9, speed: 1.02, wander: 1.6, dash: 1.2 },
      { id: 'fantome', label: 'fantôme', margin: 1.1, speed: 0.98, wander: 0.9, dash: 0.6 },
    ],
    names: [
      'SQUIDUU',
      'Aymeric',
      'PtitPoulet',
      'Zorglub',
      'Nina',
      'Kraken',
      'Mimilou',
      'Tornade',
      'ClicClac',
      'Pixel',
      'Boomer',
      'Vroum',
      'Clavier',
      'Souricette',
      'Rico',
      'Lulu',
      'BipBop',
      'MamieClick',
      'Kassos',
      'Tilt',
      'Brouteur',
      'Minimax',
      'Volt',
      'Gling',
    ],
  },

  /* ---------------------------------------------------------- */
  /* Collection (couleurs, traînées, explosions, formes)         */
  /* ---------------------------------------------------------- */
  skins: [
    { id: 'orange', name: 'Boom', color: '#e8590c', trail: 'fade', unlock: null },
    { id: 'ink', name: 'Encre', color: '#1b1712', trail: 'fade', unlock: null },
    { id: 'green', name: 'Menthe', color: '#2f9e44', trail: 'dots', unlock: null },
    { id: 'blue', name: 'Océan', color: '#1971c2', trail: 'fade', unlock: null },
    { id: 'pink', name: 'Bonbon', color: '#c2255c', trail: 'dots', unlock: null },
    { id: 'purple', name: 'Violette', color: '#7048e8', trail: 'spark', unlock: 'matchs-10' },
    { id: 'yellow', name: 'Miel', color: '#f08c00', trail: 'spark', unlock: null },
    { id: 'teal', name: 'Lagune', color: '#0ca678', trail: 'fade', unlock: 'top-1' },
    { id: 'gold', name: 'Or massif', color: '#d9a400', trail: 'comet', unlock: 'first-win' },
    { id: 'chrome', name: 'Chrome', color: '#7a8290', trail: 'comet', unlock: 'wins-5' },
    { id: 'blood', name: 'Sang', color: '#b02020', trail: 'zigzag', unlock: 'elim-50' },
    { id: 'neon', name: 'Néon', color: '#74b816', trail: 'zigzag', unlock: 'grazes-100' },
  ],

  trails: [
    { id: 'fade', name: 'Fondu' },
    { id: 'dots', name: 'Pointillés' },
    { id: 'spark', name: 'Étincelles' },
    { id: 'comet', name: 'Comète' },
    { id: 'zigzag', name: 'Éclair' },
  ],

  blasts: [
    { id: 'classic', name: 'Classique' },
    { id: 'confetti', name: 'Confettis' },
    { id: 'star', name: 'Étoiles' },
    { id: 'ink', name: "Tache d'encre" },
  ],

  forms: [
    { id: 'arrow', name: 'Flèche' },
    { id: 'needle', name: 'Aiguille' },
    { id: 'chunky', name: 'Pépère' },
  ],

  /* ---------------------------------------------------------- */
  /* Progression : défis + skins déblocables                   */
  /* ---------------------------------------------------------- */
  progression: {
    // Les défis sont vérifiés contre les stats du compte (D1) :
    // matchs, victoires, éliminations, frôlements, meilleur rang.
    // Un skin dont `unlock` pointe vers un défi n'est sélectionnable
    // qu'après avoir validé le défi. Les skins sans `unlock` sont
    // libres pour tous (y compris les joueurs sans compte).
    defis: [
      { id: 'first-win', label: 'Première victoire', stat: 'wins', seuil: 1, recompense: 'gold' },
      {
        id: 'top-1',
        label: "Arriver 1er d'une partie",
        stat: 'bestRank',
        seuil: 1,
        recompense: 'teal',
      },
      { id: 'wins-5', label: '5 victoires', stat: 'wins', seuil: 5, recompense: 'chrome' },
      {
        id: 'matchs-10',
        label: '10 matchs joués',
        stat: 'matchesPlayed',
        seuil: 10,
        recompense: 'purple',
      },
      {
        id: 'elim-50',
        label: '50 éliminations',
        stat: 'eliminations',
        seuil: 50,
        recompense: 'blood',
      },
      { id: 'grazes-100', label: '100 frôlements', stat: 'grazes', seuil: 100, recompense: 'neon' },
    ],
  },

  /* ---------------------------------------------------------- */
  /* Audio                                                      */
  /* ---------------------------------------------------------- */
  audio: {
    masterVolume: 0.65,
  },

  /* ---------------------------------------------------------- */
  /* Réseau (file publique + salons)                            */
  /* ---------------------------------------------------------- */
  network: {
    // '' = même origine que la page (le serveur Node sert aussi le jeu).
    url: '',
    sendRate: 20,
    // places dans une partie
    maxPlayers: 15,
    // Délai de grâce de reconnexion (salons privés) en ms.
    graceMs: 15000,
    // Longueur du code d'un salon privé (alphabet serveur de 31 symboles :
    // 31^6 combinaisons, tirage crypto côté serveur — source unique client/serveur).
    roomCodeLength: 6,
  },

  /* ---------------------------------------------------------- */
  /* Debug / feel global                                        */
  /* ---------------------------------------------------------- */
  feel: {
    shakeMax: 18,
    shakeDecay: 9,
    flashDuration: 0.16,
    particlesMax: 620,
    // Micro hit-stop sur les gros événements
    hitStopBoom: 0.055,
    hitStopKill: 0.09,
  },
};

export const SKIN_BY_ID = Object.fromEntries(CONFIG.skins.map((s) => [s.id, s]));
export const DEFAULT_SKIN = CONFIG.skins[0].id;
export const BY_ID = (list, id) => list.find((x) => x.id === id) || list[0];
