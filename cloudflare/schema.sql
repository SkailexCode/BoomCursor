-- Comptes BoomCursor (Cloudflare D1 / SQLite).
-- Exécuter une fois avec :
--   npx wrangler d1 execute boomcursor --file=cloudflare/schema.sql --remote
-- Les colonnes de style ont des valeurs par défaut pour ne pas effacer un
-- équipement existant lors de la première connexion Discord.
-- Les statistiques de partie viennent en complément : elles ne remplacent
-- jamais le profil ; un joueur sans compte reste un invité sans stats.

CREATE TABLE IF NOT EXISTS players (
  discord_id TEXT PRIMARY KEY,
  username   TEXT NOT NULL,
  avatar     TEXT,
  skin       TEXT NOT NULL DEFAULT 'orange',
  trail      TEXT NOT NULL DEFAULT 'fade',
  form       TEXT NOT NULL DEFAULT 'arrow',
  blast      TEXT NOT NULL DEFAULT 'classic',
  color      TEXT NOT NULL DEFAULT '#e8590c',
  -- Cumuls de progression (liés au compte Discord) :
  matches_played INTEGER NOT NULL DEFAULT 0,
  wins           INTEGER NOT NULL DEFAULT 0,
  eliminations   INTEGER NOT NULL DEFAULT 0,
  grazes_total   INTEGER NOT NULL DEFAULT 0,
  best_rank      INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

CREATE INDEX IF NOT EXISTS idx_players_updated_at ON players(updated_at);

-- Un match fini : mode, durée, vainqueur (premier du classement).
CREATE TABLE IF NOT EXISTS matches (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at    INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  duration_ms   INTEGER NOT NULL,
  mode          TEXT NOT NULL,
  code          TEXT,
  winner_discord_id TEXT
);

-- Résultats par joueur dans un match : rang, éliminations, frôlements.
CREATE TABLE IF NOT EXISTS match_players (
  match_id    INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  discord_id  TEXT NOT NULL,
  rank        INTEGER NOT NULL,
  kills       INTEGER NOT NULL DEFAULT 0,
  grazes      INTEGER NOT NULL DEFAULT 0,
  survived    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (match_id, discord_id)
);

CREATE INDEX IF NOT EXISTS idx_match_players_discord ON match_players(discord_id);
CREATE INDEX IF NOT EXISTS idx_matches_winner ON matches(winner_discord_id);
