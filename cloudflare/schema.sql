-- Comptes BoomCursor (Cloudflare D1 / SQLite).
-- Exécuter une fois avec :
--   npx wrangler d1 execute boomcursor --file=cloudflare/schema.sql --remote
-- Les colonnes de style ont des valeurs par défaut pour ne pas effacer un
-- équipement existant lors de la première connexion Discord.

CREATE TABLE IF NOT EXISTS players (
  discord_id TEXT PRIMARY KEY,
  username   TEXT NOT NULL,
  avatar     TEXT,
  skin       TEXT NOT NULL DEFAULT 'orange',
  trail      TEXT NOT NULL DEFAULT 'fade',
  form       TEXT NOT NULL DEFAULT 'arrow',
  blast      TEXT NOT NULL DEFAULT 'classic',
  color      TEXT NOT NULL DEFAULT '#e8590c',
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

CREATE INDEX IF NOT EXISTS idx_players_updated_at ON players(updated_at);
