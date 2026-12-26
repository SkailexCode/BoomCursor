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
    minRadius: 86,
    // Marge de tolérance : on meurt *au-delà* de safeRadius - killTolerance.
    // 0 = mort pile sur la ligne (impitoyable mais lisible).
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
    // Empêche les téléportations sur les très hauts DPI.
    maxSpeed: 3000,
    // Suivi du curseur virtuel (1/s) : plus haut = plus sec, plus bas = plus lissé.
    followSharpness: 30,
    // Taille de la flèche à l'écran (px CSS).
    size: 26,
    // Inclinaison de la flèche (radians).
    tilt: -0.18,
    // Recentrage de la dérive du vent (1/s) pour le joueur humain :
    // borne la dérive cumulée (430/2.2 ≈ 195 px max) tout en obligeant
    // à compenser à la souris pendant la rafale.
    windRecenter: 2.2,
    // Durée de vie de la traînée (s) et nombre max de points.
    trailLife: 0.34,
    trailPoints: 18,
    // Marge au-delà du rayon du monde : on bloque le curseur pour
    // éviter qu'il parte à l'infini (on est déjà mort bien avant).
    boundsPadding: 240,
  },

  /* ---------------------------------------------------------- */
  /* TNT                                                        */
  /* ---------------------------------------------------------- */
  tnt: {
    // Mèche (s) au début puis en fin de partie (interpolation).
    fuseFrom: 3.2,
    fuseTo: 2.2,
    // Rayon de l'AoE (le rayon effectif est ensuite réduit quand
    // l'arène est petite, pour garder un endgame jouable).
    radiusFrom: 86,
    radiusTo: 108,
    // Intervalle d'apparition entre deux vagues (s).
    intervalFrom: 3.4,
    intervalTo: 1.55,
    // Nombre de caisses par vague.
    countFrom: 2,
    countTo: 2,
    // Temps (s) pendant lequel l'AoE clignote avant détonation.
    blinkUnder: 1.0,
    // Poids des motifs selon la progression (0 = début, 1 = fin).
    patterns: {
      single: [1.0, 0.45],
      cluster: [0.15, 0.9], // grappe autour d'un joueur
      line: [0.0, 0.75], // balayage en ligne
      ring: [0.0, 0.6], // couronne autour du centre
    },
    // Probabilité de viser la zone où se trouve le joueur humain.
    humanBiasFrom: 0.22,
    humanBiasTo: 0.52,
  },

  /* ---------------------------------------------------------- */
  /* Vent                                                       */
  /* ---------------------------------------------------------- */
  wind: {
    intervalFrom: 7.5, // s entre deux rafales
    intervalTo: 3.0,
    strengthFrom: 150, // px monde / s de dérive imposée
    strengthTo: 430,
    durationFrom: 1.0, // s
    durationTo: 1.7,
    // Temps de montée/descente de la rafale (s) — évite le coup de fouet.
    ramp: 0.22,
    // Probabilité que la rafale pousse dans la direction "vers l'extérieur"
    // depuis la position du joueur (mise en difficulté).
    outwardBiasFrom: 0.1,
    outwardBiasTo: 0.45,
  },

  /* ---------------------------------------------------------- */
  /* Bots                                                       */
  /* ---------------------------------------------------------- */
  bots: {
    count: 10,
    // Vitesse de déplacement (px monde / s) : doit rester battable par une souris.
    speedFrom: 560,
    speedTo: 700,
    // Compétence (0..1) : marge de sécurité, anticipation, réactivité.
    skillMin: 0.3,
    skillMax: 0.86,
    // Réaction au vent (0 = subit tout, 1 = compense parfaitement).
    windReactionMin: 0.35,
    windReactionMax: 0.92,
    // Erreur de jugement (px) qui leur fait parfois raser les AoE.
    noiseMax: 70,
    names: [
      'SQUIDUU', 'Aymeric', 'PtitPoulet', 'Zorglub', 'Nina', 'Kraken',
      'Mimilou', 'Tornade', 'ClicClac', 'Pixel', 'Boomer', 'Vroum',
      'Clavier', 'Souricette', 'Rico', 'Tornade2', 'Lulu', 'BipBop',
    ],
  },

  /* ---------------------------------------------------------- */
  /* Skins                                                      */
  /* ---------------------------------------------------------- */
  skins: [
    { id: 'orange', name: 'Boom', color: '#e8590c', trail: 'fade' },
    { id: 'ink', name: 'Encre', color: '#1b1712', trail: 'fade' },
    { id: 'green', name: 'Menthe', color: '#2f9e44', trail: 'dots' },
    { id: 'blue', name: 'Océan', color: '#1971c2', trail: 'fade' },
    { id: 'pink', name: 'Bonbon', color: '#c2255c', trail: 'dots' },
    { id: 'purple', name: 'Violette', color: '#7048e8', trail: 'spark' },
    { id: 'yellow', name: 'Miel', color: '#f08c00', trail: 'spark' },
    { id: 'teal', name: 'Lagune', color: '#0ca678', trail: 'fade' },
  ],

  trails: [
    { id: 'fade', name: 'Fondu' },
    { id: 'dots', name: 'Pointillés' },
    { id: 'spark', name: 'Étincelles' },
  ],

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
    // Renseigne l'URL du serveur WebSocket (ex: wss://boomcursor.onrender.com).
    // Vide => mode salon local (le code fonctionne, les autres joueurs sont des bots).
    url: '',
    // Fréquence d'envoi de notre curseur (Hz).
    sendRate: 20,
    // Fréquence du heartbeat.
    pingRate: 1,
  },

  /* ---------------------------------------------------------- */
  /* Debug / feel global                                        */
  /* ---------------------------------------------------------- */
  feel: {
    shakeMax: 18,
    shakeDecay: 9,
    flashDuration: 0.16,
    particlesMax: 520,
  },
};

export const SKIN_BY_ID = Object.fromEntries(CONFIG.skins.map((s) => [s.id, s]));
export const DEFAULT_SKIN = CONFIG.skins[0].id;
