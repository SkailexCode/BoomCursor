/**
 * BoomCursor — i18n.js
 * -------------------------------------------------------------
 * Système de traduction léger : dictionnaire FR/EN + `t(key)`.
 * L'UI expose les labels clés via `data-i18n="key"` ; applyTranslations
 * remplace le texte (ou l'aria-label) au démarrage et au changement
 * de langue. La langue courante est persistée (localStorage).
 *
 * Pour étendre : ajouter la clé dans FR et EN, puis `data-i18n` dans
 * le HTML, ou `t('key')` en JS.
 */

import { readJSON, writeJSON } from './utils/storage.js';

const LANG_KEY = 'boomcursor.lang';

export const LANGS = [
  { id: 'fr', label: 'Français' },
  { id: 'en', label: 'English' },
];

export const FR = {
  'app.title': 'BoomCursor',
  'home.play': 'Jouer',
  'home.local': 'JOUER EN LOCAL (BOTS)',
  'home.queue': 'REJOINDRE LA FILE',
  'home.queueCta': 'CLIQUE POUR JOUER',
  'home.loading': 'CHARGEMENT…',
  'home.connecting': 'CONNEXION AU SERVEUR…',
  'home.cancel': 'CLIQUE POUR ANNULER',
  'home.go': 'GO !',
  'home.ping': 'Ping',
  'home.retry': 'Réessayer',
  'home.test': 'Test…',
  'nav.play': 'Jouer',
  'nav.account': 'Compte',
  'nav.shop': 'Boutique',
  'nav.settings': 'Paramètres',
  'nav.home': 'Accueil',
  'nav.help': 'Règles',
  'help.title': 'Règles',
  'help.sub': 'Survis au chaos : la zone se referme, la TNT tombe.',
  'spec.label': 'Spectateur',
  'spec.followed': 'Spectateur',
  'spec.score': 'Score',
  'spec.replay': 'Rejouer',
  'spec.menu': 'Quitter',
  'spec.classement': 'Classement en direct',
  'spec.close': 'Fermer',
  'room.create': 'Créer un salon',
  'room.join': 'Rejoindre',
  'room.connecting': 'Connexion…',
  'room.start': 'Lancer la partie',
  'room.quit': 'Quitter le salon',
  'room.createWait': 'Création…',
  'room.startWait': 'Lancement…',
  'room.copy': 'Copier le code',
  'room.invite': 'Inviter',
  'room.ping': 'Ping —',
  'settings.title': 'Paramètres',
  'settings.sensitivity': 'Sensibilité souris',
  'settings.speed': 'Vitesse max',
  'settings.smoothing': 'Lissage',
  'settings.volume': 'Volume',
  'settings.mute': 'Silence',
  'settings.fullscreen': 'Plein écran',
  'settings.contrast': 'Contraste élevé',
  'settings.contrastDesc': 'Palette bleu/orange et contours renforcés (daltoniens).',
  'settings.reducefx': 'Réduction des effets',
  'settings.reducefxDesc': "Atténue les tremblements d'écran et les flashs lumineux.",
  'settings.distinct': 'Couleurs distinctes',
  'settings.distinctDesc': 'Teinte par équipe pour distinguer facilement les curseurs.',
  'settings.mobile': 'Optimisation mobile',
  'settings.mobileDesc': 'Zoom adapté, boutons plus larges et interface tactile.',
  'settings.lang': 'Langue',
  'settings.reset': 'Réinitialiser',
  'end.badge': 'ÉLIMINÉ',
  'end.replay': 'REJOUER',
  'end.watch': 'Revoir',
  'end.spectate': 'Spectateur',
  'end.skins': 'Skins',
  'end.back': 'Retour',
  'end.new': 'NOUVEAU',
  'end.note': 'Espace pour rejouer',
  'end.alive': 'En vie',
  'common.close': 'Fermer',
  'common.ok': 'OK',
  'common.cancel': 'Annuler',
  'account.title': 'Compte',
  'account.stats': 'Statistiques',
  'account.leaderboard': 'Classement',
  'account.defis': 'Défis',
  'account.signin': 'Se connecter',
  'account.signout': 'Se déconnecter',
  'account.guest': 'Invité',
  'account.matches': 'Parties',
  'account.wins': 'Victoires',
  'account.kills': 'Éliminations',
  'account.rank': 'Rang',
  'shop.title': 'Boutique',
  'shop.equip': 'Équiper',
  'shop.locked': 'Verrouillé',
  'shop.owned': 'Possédé',
  'toast.replayInvalid': 'Lien de replay invalide ou trop volumineux',
  'toast.noReplay': 'Aucun replay disponible pour cette partie',
  'toast.fullscreen': 'Plein écran refusé par le navigateur',
};

export const EN = {
  'app.title': 'BoomCursor',
  'home.play': 'Play',
  'home.local': 'PLAY LOCAL (BOTS)',
  'home.queue': 'JOIN THE QUEUE',
  'home.queueCta': 'CLICK TO PLAY',
  'home.loading': 'LOADING…',
  'home.connecting': 'CONNECTING TO SERVER…',
  'home.cancel': 'CLICK TO CANCEL',
  'home.go': 'GO !',
  'home.ping': 'Ping',
  'home.retry': 'Retry',
  'home.test': 'Test…',
  'nav.play': 'Play',
  'nav.account': 'Account',
  'nav.shop': 'Shop',
  'nav.settings': 'Settings',
  'nav.home': 'Home',
  'nav.help': 'Rules',
  'help.title': 'Rules',
  'help.sub': 'Survive the chaos: the zone closes in, TNT falls.',
  'spec.label': 'Spectator',
  'spec.followed': 'Spectator',
  'spec.score': 'Score',
  'spec.replay': 'Replay',
  'spec.menu': 'Quit',
  'spec.classement': 'Live leaderboard',
  'spec.close': 'Close',
  'room.create': 'Create a room',
  'room.join': 'Join',
  'room.connecting': 'Connecting…',
  'room.start': 'Start match',
  'room.quit': 'Leave room',
  'room.createWait': 'Creating…',
  'room.startWait': 'Starting…',
  'room.copy': 'Copy code',
  'room.invite': 'Invite',
  'room.ping': 'Ping —',
  'settings.title': 'Settings',
  'settings.sensitivity': 'Mouse sensitivity',
  'settings.speed': 'Max speed',
  'settings.smoothing': 'Smoothing',
  'settings.volume': 'Volume',
  'settings.mute': 'Mute',
  'settings.fullscreen': 'Fullscreen',
  'settings.contrast': 'High contrast',
  'settings.contrastDesc': 'Blue/orange palette and reinforced outlines (colorblind).',
  'settings.reducefx': 'Reduce effects',
  'settings.reducefxDesc': 'Softens screen shake and light flashes.',
  'settings.distinct': 'Distinct colors',
  'settings.distinctDesc': 'Tint by team to easily distinguish cursors.',
  'settings.mobile': 'Mobile optimization',
  'settings.mobileDesc': 'Adapted zoom, larger buttons and touch UI.',
  'settings.lang': 'Language',
  'settings.reset': 'Reset',
  'end.badge': 'ELIMINATED',
  'end.replay': 'REPLAY',
  'end.watch': 'Watch',
  'end.spectate': 'Spectate',
  'end.skins': 'Skins',
  'end.back': 'Back',
  'end.new': 'NEW',
  'end.note': 'Space to replay',
  'end.alive': 'Alive',
  'common.close': 'Close',
  'common.ok': 'OK',
  'common.cancel': 'Cancel',
  'account.title': 'Account',
  'account.stats': 'Stats',
  'account.leaderboard': 'Leaderboard',
  'account.defis': 'Challenges',
  'account.signin': 'Sign in',
  'account.signout': 'Sign out',
  'account.guest': 'Guest',
  'account.matches': 'Matches',
  'account.wins': 'Wins',
  'account.kills': 'Kills',
  'account.rank': 'Rank',
  'shop.title': 'Shop',
  'shop.equip': 'Equip',
  'shop.locked': 'Locked',
  'shop.owned': 'Owned',
  'toast.replayInvalid': 'Invalid or too large replay link',
  'toast.noReplay': 'No replay available for this match',
  'toast.fullscreen': 'Fullscreen refused by the browser',
};

export const DICTS = { fr: FR, en: EN };

let currentLang = 'fr';

export function getLang() {
  return currentLang;
}

export function getLangLabel() {
  return LANGS.find((l) => l.id === currentLang)?.label || 'Français';
}

/** Charge la langue persistée (défaut : français). */
export function initLang() {
  const saved = readJSON(LANG_KEY, 'fr');
  if (DICTS[saved]) currentLang = saved;
  else currentLang = 'fr';
  return currentLang;
}

/** Change la langue et persiste. */
export function setLang(lang) {
  if (!DICTS[lang]) return currentLang;
  currentLang = lang;
  writeJSON(LANG_KEY, lang);
  if (typeof document !== 'undefined') applyTranslations(document);
  return currentLang;
}

/** Traduction d'une clé (repli sur la clé si absente). */
export function t(key) {
  return DICTS[currentLang]?.[key] ?? FR[key] ?? key;
}

/**
 * Applique les traductions à tous les `[data-i18n]` du DOM :
   - `data-i18n="key"`        → texte du contenu
   - `data-i18n-aria="key"`   → aria-label
 * Recourable depuis n'importe quel point (changement de langue).
 */
export function applyTranslations(root = null) {
  const r = root || (typeof document !== 'undefined' ? document : null);
  if (!r || typeof r.querySelectorAll !== 'function') return;
  r.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) {
      // On préserve les balises enfants : on ne remplace que les nœuds texte.
      replaceText(el, t(key));
    }
  });
  r.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria');
    if (key) el.setAttribute('aria-label', t(key));
  });
}

/** Remplace le contenu texte d'un élément sans casser les enfants. */
function replaceText(el, text) {
  // Si l'élément n'a pas d'enfants éléments (texte seul), on pose le texte.
  if (![...el.childNodes].some((n) => n.nodeType === 1)) {
    el.textContent = text;
    return;
  }
  // Sinon on remplace les nœuds texte, on garde les éléments (icônes).
  for (const node of [...el.childNodes]) {
    if (node.nodeType === 3) {
      node.textContent = text;
      return;
    }
  }
  // Aucun nœud texte : on insère avant les enfants.
  el.insertBefore(document.createTextNode(text), el.firstChild);
}
