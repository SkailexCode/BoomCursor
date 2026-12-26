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

  /* ---------------------------------------------------------- */
  /* Curseur du joueur                                          */
  /* ---------------------------------------------------------- */
  cursor: {
    // Sensibilité de base (multipliée par le réglage du joueur).
    baseSensitivity: 0.85,
    // Vitesse maximale de déplacement imposée par la souris (px monde/s).
    maxSpeed: 3000,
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
    ],
    // Réglages par événement
    rain: { waves: 3, spacing: 0.85 },
    rush: { rate: 2.5, duration: 5 },
    gust: { strength: 1.6, duration: 1.6 },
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
    ],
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
      'SQUIDUU', 'Aymeric', 'PtitPoulet', 'Zorglub', 'Nina', 'Kraken',
      'Mimilou', 'Tornade', 'ClicClac', 'Pixel', 'Boomer', 'Vroum',
      'Clavier', 'Souricette', 'Rico', 'Lulu', 'BipBop', 'MamieClick',
      'Kassos', 'Tilt', 'Brouteur', 'Minimax', 'Volt', 'Gling',
    ],
  },

  /* ---------------------------------------------------------- */
  /* Collection (couleurs, traînées, explosions, formes)         */
  /* ---------------------------------------------------------- */
  skins: [
    { id: 'orange', name: 'Boom', color: '#e8590c', trail: 'fade', unlock: { kind: 'free' } },
    { id: 'ink', name: 'Encre', color: '#1b1712', trail: 'fade', unlock: { kind: 'coins', coins: 80 } },
    { id: 'green', name: 'Menthe', color: '#2f9e44', trail: 'dots', unlock: { kind: 'coins', coins: 120 } },
    { id: 'blue', name: 'Océan', color: '#1971c2', trail: 'fade', unlock: { kind: 'coins', coins: 160 } },
    { id: 'pink', name: 'Bonbon', color: '#c2255c', trail: 'dots', unlock: { kind: 'coins', coins: 200 } },
    { id: 'purple', name: 'Violette', color: '#7048e8', trail: 'spark', unlock: { kind: 'coins', coins: 260 } },
    { id: 'yellow', name: 'Miel', color: '#f08c00', trail: 'spark', unlock: { kind: 'coins', coins: 320 } },
    { id: 'teal', name: 'Lagune', color: '#0ca678', trail: 'fade', unlock: { kind: 'coins', coins: 380 } },
    {
      id: 'gold', name: 'Or massif', color: '#d9a400', trail: 'comet',
      unlock: { kind: 'stat', stat: 'level', value: 6, label: 'Atteindre le niveau 6' },
    },
    {
      id: 'chrome', name: 'Chrome', color: '#7a8290', trail: 'comet',
      unlock: { kind: 'stat', stat: 'wins', value: 3, label: 'Gagner 3 parties' },
    },
    {
      id: 'blood', name: 'Sang', color: '#b02020', trail: 'zigzag',
      unlock: { kind: 'stat', stat: 'kills', value: 15, label: '15 KO au dash' },
    },
    {
      id: 'neon', name: 'Néon', color: '#74b816', trail: 'zigzag',
      unlock: { kind: 'stat', stat: 'streakBest', value: 5, label: 'Série de 5 jours' },
    },
  ],

  trails: [
    { id: 'fade', name: 'Fondu', unlock: { kind: 'free' } },
    { id: 'dots', name: 'Pointillés', unlock: { kind: 'coins', coins: 60 } },
    { id: 'spark', name: 'Étincelles', unlock: { kind: 'coins', coins: 90 } },
    { id: 'comet', name: 'Comète', unlock: { kind: 'coins', coins: 150 } },
    { id: 'zigzag', name: 'Éclair', unlock: { kind: 'stat', stat: 'nearMisses', value: 25, label: '25 frôlements' } },
  ],

  blasts: [
    { id: 'classic', name: 'Classique', unlock: { kind: 'free' } },
    { id: 'confetti', name: 'Confettis', unlock: { kind: 'coins', coins: 140 } },
    { id: 'star', name: 'Étoiles', unlock: { kind: 'coins', coins: 220 } },
    { id: 'ink', name: 'Tache d\'encre', unlock: { kind: 'stat', stat: 'bestTime', value: 90, label: 'Survivre 1 min 30' } },
  ],

  forms: [
    { id: 'arrow', name: 'Flèche', unlock: { kind: 'free' } },
    { id: 'needle', name: 'Aiguille', unlock: { kind: 'coins', coins: 70 } },
    { id: 'chunky', name: 'Pépère', unlock: { kind: 'stat', stat: 'games', value: 5, label: 'Jouer 5 parties' } },
  ],

  /* ---------------------------------------------------------- */
  /* Progression & récompenses                                  */
  /* ---------------------------------------------------------- */
  progression: {
    // XP nécessaire pour passer du niveau n à n+1 : base + (n-1) * step
    xpBase: 180,
    xpStep: 120,
    // XP de fin de partie
    xp: {
      participation: 20,
      win: 130,
      top1: 130,
      top3: 70,
      top5: 45,
      perSecond: 0.6,
      perNearMiss: 6,
      perKill: 28,
      perChallenge: 90,
    },
    coins: {
      perXpRatio: 0.2, // pièces = xp * ratio
      perNearMiss: 1,
      perKill: 3,
      levelUp: 40,
    },
  },

  /* ---------------------------------------------------------- */
  /* Audio                                                      */
  /* ---------------------------------------------------------- */
  audio: {
    masterVolume: 0.65,
  },

  /* ---------------------------------------------------------- */
  /* Réseau (parties privées)                                   */
  /* ---------------------------------------------------------- */
  network: {
    url: '',
    sendRate: 20,
    pingRate: 1,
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
