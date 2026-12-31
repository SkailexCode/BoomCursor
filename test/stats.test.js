/**
 * Tests des statistiques de partie : module pur (buildMatchRows,
 * applyPlayerDelta), adaptateur D1 (recordMatchStats, loadLeaderboard)
 * et endpoints /api/stats + /api/leaderboard du Worker.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { buildMatchRows, applyPlayerDelta } from '../server/core/stats.js';
import { recordMatchStats, loadLeaderboard, loadPlayerStats } from '../cloudflare/stats.js';
import { SESSION_COOKIE, handleAccountsRequest, signSession } from '../cloudflare/accounts.js';

const SECRET = 'test-session-secret-with-at-least-32-characters';

/* ---------------- module pur ---------------- */

test('stats : buildMatchRows ignore les bots et les joueurs sans compte', () => {
  const sessions = new Map([
    ['h1', { data: { accountId: 'discord-1' } }],
    ['h2', { data: {} }], // invité
    ['h3', { data: { accountId: 'discord-3' } }],
  ]);
  const ranking = [
    { id: 'h1', rank: 1, kills: 3, grazes: 5, alive: false },
    { id: 'h2', rank: 2, kills: 1, grazes: 0, alive: true },
    { id: 'h3', rank: 3, kills: 0, grazes: 2, alive: false },
    { id: 'bot-1', rank: 4, kills: 9, grazes: 9, alive: false },
  ];
  const rows = buildMatchRows(ranking, sessions);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    discordId: 'discord-1',
    rank: 1,
    kills: 3,
    grazes: 5,
    survived: 0,
  });
  assert.deepEqual(rows[1], {
    discordId: 'discord-3',
    rank: 3,
    kills: 0,
    grazes: 2,
    survived: 0,
  });
});

test('stats : applyPlayerDelta cumule matchs, victoires, éliminations et meilleur rang', () => {
  const delta = applyPlayerDelta(
    { matches_played: 2, wins: 0, eliminations: 1 },
    {
      discordId: 'd',
      rank: 1,
      kills: 4,
      grazes: 7,
      survived: 0,
    },
  );
  assert.equal(delta.matches_played, 3);
  assert.equal(delta.wins, 1);
  assert.equal(delta.eliminations, 5);
  assert.equal(delta.grazes_total, 7);
  assert.equal(delta.best_rank, 1);

  // Un rang moins bon ne dégrade pas le meilleur rang.
  const delta2 = applyPlayerDelta(
    { best_rank: 1 },
    {
      discordId: 'd',
      rank: 5,
      kills: 0,
      grazes: 0,
      survived: 0,
    },
  );
  assert.equal(delta2.best_rank, 1);
});

/* ---------------- D1 mocké ---------------- */

function makeStatsDb() {
  const state = {
    matches: [],
    player: {
      discord_id: '123',
      username: 'Test',
      matches_played: 0,
      wins: 0,
      eliminations: 0,
      grazes_total: 0,
      best_rank: null,
    },
    leaderboard: [
      {
        discord_id: '123',
        username: 'Test',
        wins: 2,
        matches_played: 5,
        best_rank: 1,
        eliminations: 10,
      },
    ],
    recent: [
      {
        id: 1,
        started_at: 1,
        duration_ms: 1000,
        mode: 'public',
        code: null,
        rank: 1,
        kills: 0,
        grazes: 0,
      },
    ],
  };
  const db = {
    prepare(sql) {
      return {
        params: [],
        bind(...params) {
          this.params = params;
          return this;
        },
        async run() {
          if (/INSERT INTO matches/i.test(sql)) return { lastInsertRowid: 1 };
          if (/INSERT INTO match_players/i.test(sql)) {
            state.matches.push(this.params);
            return { success: true };
          }
          if (/UPDATE players/i.test(sql)) {
            state.player.matches_played += this.params[0];
            state.player.wins += this.params[1];
            state.player.eliminations += this.params[2];
            state.player.grazes_total += this.params[3];
            if (state.player.best_rank == null) state.player.best_rank = this.params[4];
            return { success: true };
          }
          return { success: true };
        },
        async first() {
          if (/FROM players/i.test(sql)) return state.player;
          return null;
        },
        async all() {
          if (/FROM matches/i.test(sql)) return state.recent;
          if (/matches_played > 0/i.test(sql)) return state.leaderboard;
          return [];
        },
      };
    },
  };
  return { db, state };
}

test('stats : recordMatchStats écrit match + résultats et cumuls', async () => {
  const { db, state } = makeStatsDb();
  const sessions = new Map([['h1', { data: { accountId: '123' } }]]);
  const result = await recordMatchStats(
    { DB: db },
    {
      mode: 'private',
      code: 'ABC123',
      duration: 123.4,
      ranking: [{ id: 'h1', rank: 1, kills: 2, grazes: 3, alive: false }],
      sessions,
    },
  );
  assert.ok(result);
  assert.equal(result.rows, 1);
  assert.equal(result.winner, '123');
  assert.equal(state.matches.length, 1);
  assert.equal(state.player.matches_played, 1);
  assert.equal(state.player.wins, 1);
  assert.equal(state.player.eliminations, 2);
  assert.equal(state.player.grazes_total, 3);
  assert.equal(state.player.best_rank, 1);
});

test('stats : recordMatchStats sans D1 est sans effet', async () => {
  const result = await recordMatchStats(
    {},
    { mode: 'public', ranking: [{ id: 'h1' }], sessions: new Map() },
  );
  assert.equal(result, null);
});

test('stats : loadLeaderboard trie par victoires', async () => {
  const { db } = makeStatsDb();
  const board = await loadLeaderboard({ DB: db }, 100);
  assert.equal(board.length, 1);
  assert.equal(board[0].username, 'Test');
  assert.equal(board[0].rank, 1);
});

test('stats : loadPlayerStats retourne les cumuls', async () => {
  const { db } = makeStatsDb();
  const stats = await loadPlayerStats({ DB: db }, '123');
  assert.ok(stats);
  assert.equal(stats.username, 'Test');
  assert.equal(stats.matchesPlayed, 0);
});

/* ---------------- endpoints Worker ---------------- */

function makeRequest(path, cookie = null) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  return new Request(`https://boomcursor.test${path}`, { headers });
}

test('endpoints : /api/leaderboard est public et renvoie le classement', async () => {
  const { db } = makeStatsDb();
  const env = {
    DB: db,
    DISCORD_CLIENT_ID: 'id',
    DISCORD_CLIENT_SECRET: 'secret',
    SESSION_SECRET: SECRET,
  };
  const response = await handleAccountsRequest(makeRequest('/api/leaderboard'), env);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ok, true);
  assert.equal(data.leaderboard.length, 1);
});

test('endpoints : /api/stats exige une session', async () => {
  const { db } = makeStatsDb();
  const env = {
    DB: db,
    DISCORD_CLIENT_ID: 'id',
    DISCORD_CLIENT_SECRET: 'secret',
    SESSION_SECRET: SECRET,
  };
  // Sans cookie → 401.
  const anon = await handleAccountsRequest(makeRequest('/api/stats'), env);
  assert.equal(anon.status, 401);

  // Avec une session valide → stats.
  const session = await signSession(
    { sub: '123', exp: Math.floor(Date.now() / 1000) + 600 },
    SECRET,
  );
  const ok = await handleAccountsRequest(
    makeRequest('/api/stats', `${SESSION_COOKIE}=${session}`),
    env,
  );
  assert.equal(ok.status, 200);
  const data = await ok.json();
  assert.equal(data.ok, true);
  assert.equal(data.stats.username, 'Test');
});

test('endpoints : /api/stats sans D1 répond disabled', async () => {
  const env = {
    DISCORD_CLIENT_ID: 'id',
    DISCORD_CLIENT_SECRET: 'secret',
    SESSION_SECRET: SECRET,
  };
  const response = await handleAccountsRequest(makeRequest('/api/stats'), env);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.enabled, false);
});
