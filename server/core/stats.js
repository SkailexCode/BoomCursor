/**
 * BoomCursor — server/core/stats.js
 * -------------------------------------------------------------
 * Statistiques de partie (pures, testables) : construit les lignes de
 * résultats à enregistrer pour un match fini, à partir du classement
 * (`match:end`) et des sessions (qui portent le `accountId` lié au
 * compte Discord via le cookie de session).
 *
 * Le cœur de jeu reste transport-agnostique : il ne connaît pas D1.
 * L'adaptateur Cloudflare (cloudflare/stats.js) reçoit les lignes et
 * les écrit dans la base. Le serveur Node ne passe pas de `recordStats`
 * (pas de base) : les stats ne sont enregistrées que sur le Worker.
 */

/**
 * Extrait, pour chaque joueur humain connecté avec un compte, la ligne
 * de résultat. Les bots, les invités (pas de compte) et les déconnexions
 * sont ignorés.
 *
 * @param {Array} ranking lignes de match:end { id, name, alive, rank, kills, grazes }
 * @param {Map} sessions sessions du cœur, `data.accountId` = discord_id
 * @returns {Array} lignes { discordId, rank, kills, grazes, survived }
 */
export function buildMatchRows(ranking, sessions) {
  if (!Array.isArray(ranking)) return [];
  const rows = [];
  for (const row of ranking) {
    if (!row || typeof row !== 'object') continue;
    const sess = sessions?.get?.(row.id);
    const accountId = sess?.data?.accountId;
    if (!accountId) continue; // invité ou bot : rien à enregistrer
    rows.push({
      discordId: String(accountId),
      rank: Number(row.rank) || 0,
      kills: Number(row.kills) || 0,
      grazes: Number(row.grazes) || 0,
      survived: row.alive ? 1 : 0,
    });
  }
  return rows;
}

/**
 * Calcule les cumuls à appliquer pour un joueur après un match.
 * Un match vaut 1 match_played ; un rang 1 vaut une victoire ; les
 * éliminations et frôlements s'additionnent. Le meilleur rang se
 * rafraîchit uniquement si le classement est meilleur.
 */
export function applyPlayerDelta(current, row) {
  const stats = {
    matches_played: (current?.matches_played || 0) + 1,
    wins: (current?.wins || 0) + (row.rank === 1 ? 1 : 0),
    eliminations: (current?.eliminations || 0) + row.kills,
    grazes_total: (current?.grazes_total || 0) + row.grazes,
    best_rank:
      current?.best_rank == null || row.rank < current.best_rank ? row.rank : current.best_rank,
  };
  return stats;
}
