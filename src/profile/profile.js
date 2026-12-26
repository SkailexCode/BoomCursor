/**
 * BoomCursor — profile/profile.js
 * -------------------------------------------------------------
 * Couche « profil joueur » : XP, niveaux, pièces, séries de jours,
 * défis quotidiens, déblocages et statistiques de carrière.
 *
 * Persistance : localStorage, via `utils/storage.js`. Toute la donnée
 * tient dans un seul objet versionné (`SCHEMA`), ce qui rend une
 * migration vers un backend trivial : il suffira de remplacer
 * `readJSON`/`writeJSON` par un GET/PUT.
 *
 * Aucune dépendance au DOM ici : le profil ne sait pas qu'une UI existe.
 */

import { CONFIG } from '../config.js';
import { readJSON, writeJSON } from '../utils/storage.js';

const STORAGE_KEY = 'boomcursor.profile.v2';
const LEGACY_KEY = 'boomcursor.profile.v1';
const SCHEMA = 2;

/* ------------------------------------------------------------------ */
/* Catalogue des défis quotidiens                                      */
/* ------------------------------------------------------------------ */

/**
 * `scope` :
 *   'run'   → mesuré sur une seule partie (on garde le meilleur)
 *   'daily' → cumulé sur la journée
 */
export const CHALLENGE_POOL = [
  { id: 'near5', label: '5 frôlements en une partie', stat: 'nearMisses', scope: 'run', target: 5, xp: 110, coins: 30 },
  { id: 'near10', label: '10 frôlements en une partie', stat: 'nearMisses', scope: 'run', target: 10, xp: 190, coins: 45 },
  { id: 'top3', label: 'Finir dans le top 3', stat: 'top3', scope: 'run', target: 1, xp: 150, coins: 40 },
  { id: 'survive60', label: 'Survivre 60 secondes', stat: 'survived', scope: 'run', target: 60, xp: 110, coins: 25 },
  { id: 'survive100', label: 'Survivre 1 min 40', stat: 'survived', scope: 'run', target: 100, xp: 200, coins: 50 },
  { id: 'games3', label: 'Jouer 3 parties', stat: 'games', scope: 'daily', target: 3, xp: 120, coins: 30 },
  { id: 'kill1', label: '1 KO au dash', stat: 'kills', scope: 'daily', target: 1, xp: 160, coins: 40 },
  { id: 'kill3', label: '3 KO au dash', stat: 'kills', scope: 'daily', target: 3, xp: 280, coins: 70 },
  { id: 'win1', label: 'Gagner une partie', stat: 'wins', scope: 'daily', target: 1, xp: 300, coins: 90 },
  { id: 'bonus2', label: 'Ramasser 2 bonus', stat: 'pickups', scope: 'daily', target: 2, xp: 130, coins: 30 },
];

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/** Date locale au format YYYY-MM-DD (pas d'UTC : la série suit le joueur). */
export function dayKey(d = new Date()) {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function dayDiff(aKey, bKey) {
  const a = new Date(`${aKey}T00:00:00`);
  const b = new Date(`${bKey}T00:00:00`);
  return Math.round((b - a) / 86400000);
}

/** PRNG déterministe : les défis du jour sont les mêmes pour tout le monde. */
function seededRng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function emptyState() {
  return {
    schema: SCHEMA,
    pseudo: '',
    // équipement
    skin: 'orange',
    trail: 'fade',
    form: 'arrow',
    blast: 'classic',
    // monnaie & progression
    coins: 0,
    xpTotal: 0,
    // carrière
    games: 0,
    wins: 0,
    kills: 0,
    nearMisses: 0,
    pickups: 0,
    totalTime: 0,
    bestTime: 0,
    bestScore: 0,
    bestRank: 0,
    bestCombo: 0,
    // série de jours
    streak: 0,
    streakBest: 0,
    lastDay: '',
    // déblocages achetés (clés `type:id`)
    unlocked: [],
    // défis du jour
    day: '',
    challenges: [],
    // ce que le joueur a déjà « vu » (badges discrets)
    seen: { shop: '', daily: '' },
  };
}

/* ------------------------------------------------------------------ */
/* Profil                                                              */
/* ------------------------------------------------------------------ */

export class Profile {
  constructor(raw = null) {
    this.data = { ...emptyState(), ...(raw || {}) };
    this.data.unlocked = Array.isArray(this.data.unlocked) ? this.data.unlocked : [];
    this.data.challenges = Array.isArray(this.data.challenges) ? this.data.challenges : [];
    this.listeners = new Set();
  }

  /** Charge depuis le stockage (+ migration de l'ancien format). */
  static load() {
    const legacy = readJSON(LEGACY_KEY, null);
    const raw = readJSON(STORAGE_KEY, null) || (legacy ? { skin: legacy.skin, trail: legacy.trail, pseudo: legacy.pseudo } : null);
    const p = new Profile(raw);
    p.rollDay();
    return p;
  }

  save() {
    writeJSON(STORAGE_KEY, this.data);
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  #emit() {
    this.save();
    for (const fn of this.listeners) fn(this);
  }

  /* ---------------- accès rapides ---------------- */

  get pseudo() { return this.data.pseudo; }
  set pseudo(v) { this.data.pseudo = String(v || '').slice(0, 12); this.#emit(); }

  get skin() { return this.data.skin; }
  set skin(v) { this.data.skin = v; this.#emit(); }

  get trail() { return this.data.trail; }
  set trail(v) { this.data.trail = v; this.#emit(); }

  get form() { return this.data.form; }
  set form(v) { this.data.form = v; this.#emit(); }

  get blast() { return this.data.blast; }
  set blast(v) { this.data.blast = v; this.#emit(); }

  get coins() { return this.data.coins; }

  get xpTotal() { return this.data.xpTotal; }

  /** Niveau courant (1, 2, 3…). */
  get level() {
    return this.levelFromXp(this.data.xpTotal);
  }

  levelFromXp(total) {
    const { xpBase, xpStep } = CONFIG.progression;
    let lv = 1;
    let remaining = total;
    let need = xpBase;
    while (remaining >= need && lv < 100) {
      remaining -= need;
      lv++;
      need = xpBase + (lv - 1) * xpStep;
    }
    return lv;
  }

  /** XP accumulée dans le niveau courant + XP nécessaire pour le suivant. */
  get xpProgress() {
    const { xpBase, xpStep } = CONFIG.progression;
    let remaining = this.data.xpTotal;
    let lv = 1;
    let need = xpBase;
    while (remaining >= need && lv < 100) {
      remaining -= need;
      lv++;
      need = xpBase + (lv - 1) * xpStep;
    }
    return { into: Math.round(remaining), need, ratio: Math.min(1, remaining / need), level: lv };
  }

  /** Statistiques exposées aux conditions de déblocage. */
  get stats() {
    const d = this.data;
    return {
      level: this.level,
      wins: d.wins,
      kills: d.kills,
      nearMisses: d.nearMisses,
      streakBest: d.streakBest,
      streak: d.streak,
      bestTime: Math.round(d.bestTime),
      games: d.games,
      coins: d.coins,
      bestScore: d.bestScore,
      bestRank: d.bestRank,
    };
  }

  /* ---------------- déblocages ---------------- */

  static itemKey(type, id) {
    return `${type}:${id}`;
  }

  /** État d'un item de collection. */
  itemState(type, item) {
    const key = Profile.itemKey(type, item.id);
    const unlock = item.unlock || { kind: 'free' };
    const equipped =
      (type === 'skin' && this.data.skin === item.id) ||
      (type === 'trail' && this.data.trail === item.id) ||
      (type === 'form' && this.data.form === item.id) ||
      (type === 'blast' && this.data.blast === item.id);

    if (equipped) return { owned: true, equipped: true, unlock };

    if (unlock.kind === 'free') return { owned: true, equipped: false, unlock };
    if (unlock.kind === 'coins') {
      const owned = this.data.unlocked.includes(key);
      return { owned, equipped: false, unlock, canBuy: !owned && this.data.coins >= unlock.coins };
    }
    // 'stat'
    const value = this.stats[unlock.stat] || 0;
    const owned = value >= unlock.value;
    return { owned, equipped: false, unlock, progress: { value, target: unlock.value } };
  }

  /** Achète (pièces) ou équipe un item. Renvoie un statut lisible. */
  selectItem(type, item) {
    const state = this.itemState(type, item);
    const key = Profile.itemKey(type, item.id);

    if (!state.owned) {
      if (state.unlock.kind !== 'coins') return { ok: false, reason: 'locked' };
      if (this.data.coins < state.unlock.coins) return { ok: false, reason: 'poor' };
      this.data.coins -= state.unlock.coins;
      this.data.unlocked.push(key);
    }

    if (type === 'skin') this.data.skin = item.id;
    if (type === 'trail') this.data.trail = item.id;
    if (type === 'form') this.data.form = item.id;
    if (type === 'blast') this.data.blast = item.id;

    this.#emit();
    return { ok: true, bought: !state.owned };
  }

  /* ---------------- défis du jour ---------------- */

  /** Tire les défis du jour (déterministes) et réinitialise si besoin. */
  rollDay() {
    const today = dayKey();
    if (this.data.day === today && this.data.challenges.length === 3) {
      this.#checkStreak(today);
      return false;
    }

    this.#checkStreak(today);

    const rng = seededRng(hashString(today));
    const pool = [...CHALLENGE_POOL];
    const picked = [];
    while (picked.length < 3 && pool.length) {
      const i = Math.floor(rng() * pool.length);
      picked.push(pool.splice(i, 1)[0]);
    }

    this.data.day = today;
    this.data.challenges = picked.map((c) => ({
      id: c.id,
      progress: 0,
      done: false,
      claimed: false,
    }));
    this.save();
    return true;
  }

  /** Défis terminés dont la récompense attend d'être récupérée. */
  get claimableChallenges() {
    return this.challengesToday().filter((c) => c.done && !c.claimed);
  }

  /** Récupère la récompense d'un défi du jour. */
  claimChallenge(id) {
    const entry = this.data.challenges.find((c) => c.id === id);
    const def = CHALLENGE_POOL.find((c) => c.id === id);
    if (!entry || !def || !entry.done || entry.claimed) return { ok: false };
    const before = this.level;
    entry.claimed = true;
    this.data.xpTotal += def.xp;
    this.data.coins += def.coins;
    const after = this.level;
    if (after > before) this.data.coins += (after - before) * CONFIG.progression.coins.levelUp;
    this.save();
    return { ok: true, xp: def.xp, coins: def.coins, level: after, leveled: after > before };
  }

  /** Définition complète (avec libellé/objectifs) d'un défi du jour. */
  challengesToday() {
    return this.data.challenges
      .map((entry) => {
        const def = CHALLENGE_POOL.find((c) => c.id === entry.id);
        if (!def) return null;
        return { ...def, ...entry, remaining: Math.max(0, def.target - entry.progress) };
      })
      .filter(Boolean);
  }

  get challengesDoneCount() {
    return this.data.challenges.filter((c) => c.done).length;
  }

  /* ---------------- badges « nouveauté » ---------------- */

  #dailyHash() {
    return `${this.data.day}:${this.challengesDoneCount}:${this.data.streak}`;
  }

  #shopHash() {
    const bits = [];
    for (const type of ['skin', 'trail', 'form', 'blast']) {
      const list = type === 'skin' ? CONFIG.skins : type === 'trail' ? CONFIG.trails : type === 'form' ? CONFIG.forms : CONFIG.blasts;
      for (const item of list) {
        const st = this.itemState(type, item);
        if (st.canBuy) bits.push(`b:${type}:${item.id}`);
        else if (st.owned && !st.equipped && st.unlock?.kind === 'stat') bits.push(`u:${type}:${item.id}`);
      }
    }
    return bits.join('|');
  }

  /** Récompense à récupérer dans les Défis ? */
  get dailyBadge() {
    return this.data.challenges.some((c) => c.done && !c.claimed);
  }

  /** Nouveauté dans la collection (achat possible ou item débloqué) ? */
  get shopBadge() {
    const hash = this.#shopHash();
    return !!hash && (this.data.seen?.shop || '') !== hash;
  }

  markSeen(which) {
    this.data.seen = this.data.seen || {};
    if (which === 'daily') this.data.seen.daily = this.#dailyHash();
    if (which === 'shop') this.data.seen.shop = this.#shopHash();
    this.save();
  }

  #checkStreak(today) {
    const last = this.data.lastDay;
    if (last === today) return;
    if (!last) {
      this.data.streak = 1;
    } else {
      const diff = dayDiff(last, today);
      this.data.streak = diff === 1 ? this.data.streak + 1 : 1;
    }
    this.data.streakBest = Math.max(this.data.streakBest, this.data.streak);
    this.data.lastDay = today;
    // Petit cadeau de fidélité (une fois par jour).
    this.data.coins += 10 + Math.min(40, this.data.streak * 5);
    this.save();
  }

  /* ---------------- bilan d'une partie ---------------- */

  /**
   * Applique un résultat de partie. Renvoie un résumé pour l'UI :
   * { xp, coins, level, leveled, newLevels, challengesDone[], unlocks[] }
   */
  applyRun(result, { pickups = 0 } = {}) {
    this.rollDay();
    const xpCfg = CONFIG.progression.xp;
    const coinCfg = CONFIG.progression.coins;
    const before = { level: this.level, wins: this.data.wins, kills: this.data.kills, nearMisses: this.data.nearMisses, bestTime: this.data.bestTime, games: this.data.games, streakBest: this.data.streakBest };

    const rank = result.rank || 0; // 0 = pas de classement (mode survie)
    const survived = result.survived || 0;
    const near = result.nearMisses || 0;
    const kills = result.kills || 0;
    const win = result.kind === 'win';

    /* --- XP --- */
    let xp = xpCfg.participation;
    if (win) xp += xpCfg.win;
    else if (rank === 0) xp += 0;
    else if (rank === 1) xp += xpCfg.top1;
    else if (rank <= 3) xp += xpCfg.top3;
    else if (rank <= 5) xp += xpCfg.top5;
    xp += Math.round(survived * xpCfg.perSecond);
    xp += near * xpCfg.perNearMiss;
    xp += kills * xpCfg.perKill;

    /* --- pièces --- */
    let coins = Math.round(xp * coinCfg.perXpRatio) + near * coinCfg.perNearMiss + kills * coinCfg.perKill;

    /* --- carrière --- */
    const d = this.data;
    d.games += 1;
    d.kills += kills;
    d.nearMisses += near;
    d.pickups += pickups;
    d.totalTime += survived;
    d.xpTotal += xp;
    d.coins += coins;
    if (win) d.wins += 1;
    const isNewBestTime = survived > d.bestTime + 0.5;
    const isNewBestScore = (result.score || 0) > d.bestScore;
    if (isNewBestTime) d.bestTime = survived;
    if (isNewBestScore) d.bestScore = result.score || 0;
    if (win) d.bestRank = 1;
    else if (!d.bestRank || rank < d.bestRank) d.bestRank = rank;
    d.bestCombo = Math.max(d.bestCombo, result.bestCombo || 0);

    /* --- défis du jour --- */
    const challengesDone = [];
    for (const entry of d.challenges) {
      if (entry.done) continue;
      const def = CHALLENGE_POOL.find((c) => c.id === entry.id);
      if (!def) continue;

      let value = 0;
      if (def.stat === 'nearMisses') value = near;
      else if (def.stat === 'survived') value = survived;
      else if (def.stat === 'top3') value = rank <= 3 ? 1 : 0;
      else if (def.stat === 'games') value = 1;
      else if (def.stat === 'kills') value = kills;
      else if (def.stat === 'wins') value = win ? 1 : 0;
      else if (def.stat === 'pickups') value = pickups;

      entry.progress = def.scope === 'run' ? Math.max(entry.progress, value) : entry.progress + value;
      if (entry.progress >= def.target) {
        entry.progress = def.target;
        entry.done = true;
        // la récompense attend d'être récupérée dans le tiroir Défis
        entry.claimed = false;
        challengesDone.push(def);
      }
    }

    /* --- niveau --- */
    const afterLevel = this.level;
    const leveled = afterLevel > before.level;
    if (leveled) d.coins += (afterLevel - before.level) * coinCfg.levelUp;

    /* --- nouveaux déblocages (comparaison avant/après) --- */
    const unlocks = [];
    for (const item of this.#allItems()) {
      const type = item.type;
      const unlock = item.unlock || {};
      if (unlock.kind !== 'stat') continue;
      const prev = before[unlock.stat] ?? 0;
      const now = this.stats[unlock.stat] || 0;
      if (prev < unlock.value && now >= unlock.value) unlocks.push({ type, item });
    }
    // Un niveau peut aussi débloquer un item (stat 'level').
    for (const item of this.#allItems()) {
      const unlock = item.unlock || {};
      if (unlock.kind === 'stat' && unlock.stat === 'level' && before.level < unlock.value && afterLevel >= unlock.value) {
        if (!unlocks.some((u) => u.item.id === item.id)) unlocks.push({ type: item.type, item });
      }
    }

    this.#emit();

    return {
      xp: Math.round(xp),
      coins: Math.round(coins),
      level: afterLevel,
      leveled,
      newLevels: leveled ? afterLevel - before.level : 0,
      xpProgress: this.xpProgress,
      challengesDone,
      unlocks,
      newBestTime: isNewBestTime && d.games > 1,
      newBestScore: isNewBestScore && d.games > 1,
      streak: d.streak,
      streakBest: d.streakBest,
    };
  }

  /** Liste plate de tous les items de collection (pour les conditions). */
  #allItems() {
    const out = [];
    for (const s of CONFIG.skins) out.push({ type: 'skin', ...s, unlock: s.unlock });
    for (const t of CONFIG.trails) out.push({ type: 'trail', ...t, unlock: t.unlock });
    for (const f of CONFIG.forms) out.push({ type: 'form', ...f, unlock: f.unlock });
    for (const b of CONFIG.blasts) out.push({ type: 'blast', ...b, unlock: b.unlock });
    return out;
  }

  /** Texte Discord à coller après une partie. */
  shareText(result) {
    const rank = result.rank || 0; // 0 = pas de classement (mode survie)
    const medal = result.kind === 'win' ? '🏆' : rank <= 3 ? '🥉' : '💥';
    return [
      `${medal} **BoomCursor** — ${result.kind === 'win' ? `Victoire (1/${result.total})` : `Top ${rank}/${result.total}`}`,
      `⏱ ${Math.floor(result.survived / 60)}:${String(Math.floor(result.survived % 60)).padStart(2, '0')} · 🔥 ${result.nearMisses} frôlements · ☠️ ${result.kills} KO`,
      `⭐ ${result.score} pts · niveau ${this.level}`,
    ].join('\n');
  }

  /** Réinitialise tout (bouton « remettre à zéro »). */
  reset() {
    this.data = emptyState();
    this.rollDay();
    this.#emit();
  }
}
