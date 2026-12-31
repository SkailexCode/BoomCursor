/**
 * BoomCursor — cloudflare/stats.js
 * -------------------------------------------------------------
 * Adaptateur D1 des statistiques de partie. Le cœur (server/core/stats.js)
 * fournit les lignes pures ; ce module écrit dans la base Cloudflare :
 *   - un enregistrement `matches` + `match_players` par match fini,
 *   - la mise à jour des cumuls sur `players` (matchs, victoires,
 *     éliminations, frôlements, meilleur rang).
 *
 * Sans binding D1 (`env.DB`), toutes les fonctions sont sans effet :
 * le jeu reste jouable en invité, sans stats persistées.
 */

import { buildMatchRows, applyPlayerDelta } from '../server/core/stats.js';

const now = () => Date.now();

/** Enregistre un match fini pour tous les joueurs comptés. */
export async function recordMatchStats(env, { mode, code, duration, ranking, sessions }) {
  if (!env?.DB) return null;
  const rows = buildMatchRows(ranking, sessions);
  if (rows.length === 0) return null;

  const startedAt = now();
  const winner = rows.find((r) => r.rank === 1)?.discordId || null;

  const matchInfo = await env.DB.prepare(
    `INSERT INTO matches (started_at, duration_ms, mode, code, winner_discord_id)
     VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(startedAt, Math.max(0, Math.round(duration || 0)), mode || 'public', code || null, winner)
    .run();
  const matchId = matchInfo.lastInsertRowid;

  const insertResult = env.DB.prepare(
    `INSERT INTO match_players (match_id, discord_id, rank, kills, grazes, survived)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const updateStats = env.DB.prepare(
    `UPDATE players SET
       matches_played = matches_played + ?,
       wins = wins + ?,
       eliminations = eliminations + ?,
       grazes_total = grazes_total + ?,
       best_rank = COALESCE(best_rank, ?),
       updated_at = ?
     WHERE discord_id = ?`,
  );

  for (const row of rows) {
    await insertResult
      .bind(matchId, row.discordId, row.rank, row.kills, row.grazes, row.survived)
      .run();
    const delta = applyPlayerDelta({}, row);
    await updateStats
      .bind(
        delta.matches_played,
        delta.wins,
        delta.eliminations,
        delta.grazes_total,
        delta.best_rank,
        now(),
        row.discordId,
      )
      .run();
  }

  return { matchId, rows: rows.length, winner };
}

/** Statistiques cumulées + résumé du joueur. */
export async function loadPlayerStats(env, discordId) {
  if (!env?.DB) return null;
  const row = await env.DB.prepare(
    `SELECT p.*,
            (SELECT COUNT(*) FROM match_players mp WHERE mp.discord_id = p.discord_id) AS matches_count,
            (SELECT COUNT(*) FROM matches m WHERE m.winner_discord_id = p.discord_id) AS wins_count
     FROM players p WHERE p.discord_id = ?`,
  )
    .bind(String(discordId))
    .first();
  if (!row) return null;
  return {
    discordId: row.discord_id,
    username: row.username,
    matchesPlayed: row.matches_played,
    wins: row.wins,
    eliminations: row.eliminations,
    grazes: row.grazes_total,
    bestRank: row.best_rank,
    recent: await loadRecentMatches(env, discordId, 5),
  };
}

/** Derniers matchs du joueur (ordre décroissant). */
export async function loadRecentMatches(env, discordId, limit = 10) {
  if (!env?.DB) return [];
  const rows = await env.DB.prepare(
    `SELECT m.id, m.started_at, m.duration_ms, m.mode, m.code,
            (SELECT mp.rank FROM match_players mp WHERE mp.match_id = m.id AND mp.discord_id = ?) AS rank,
            (SELECT mp.kills FROM match_players mp WHERE mp.match_id = m.id AND mp.discord_id = ?) AS kills,
            (SELECT mp.grazes FROM match_players mp WHERE mp.match_id = m.id AND mp.discord_id = ?) AS grazes
     FROM matches m
     WHERE m.id IN (SELECT match_id FROM match_players WHERE discord_id = ?)
     ORDER BY m.id DESC
     LIMIT ?`,
  )
    .bind(
      String(discordId),
      String(discordId),
      String(discordId),
      String(discordId),
      Math.min(50, Math.max(1, limit)),
    )
    .all();
  return rows.map((r) => ({
    id: r.id,
    at: r.started_at,
    durationMs: r.duration_ms,
    mode: r.mode,
    code: r.code,
    rank: r.rank,
    kills: r.kills,
    grazes: r.grazes,
  }));
}

/** Classement : top N par victoires (départage par ratio, puis matchs). */
export async function loadLeaderboard(env, limit = 100) {
  if (!env?.DB) return [];
  const rows = await env.DB.prepare(
    `SELECT discord_id, username, wins, matches_played, best_rank, eliminations
     FROM players
     WHERE matches_played > 0
     ORDER BY wins DESC,
              CASE WHEN matches_played > 0 THEN wins * 1.0 / matches_played ELSE 0 END DESC,
              best_rank ASC,
              eliminations DESC
     LIMIT ?`,
  )
    .bind(Math.min(200, Math.max(1, limit)))
    .all();
  return rows.map((r, i) => ({
    rank: i + 1,
    discordId: r.discord_id,
    username: r.username,
    wins: r.wins,
    matchesPlayed: r.matches_played,
    bestRank: r.best_rank,
    eliminations: r.eliminations,
  }));
}
