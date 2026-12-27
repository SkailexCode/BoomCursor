import test from 'node:test';
import assert from 'node:assert/strict';

import {
  OAUTH_COOKIE,
  SESSION_COOKIE,
  handleAccountsRequest,
  safeReturnPath,
  sanitizeAccountProfile,
  signSession,
  verifySession,
} from '../cloudflare/accounts.js';

const SECRET = 'test-session-secret-with-at-least-32-characters';
const NOW = 1_700_000_000_000;
const ENV = () => ({
  DB: makeDb().db,
  DISCORD_CLIENT_ID: 'discord-client-id',
  DISCORD_CLIENT_SECRET: 'discord-client-secret',
  SESSION_SECRET: SECRET,
});

function makeDb(initialRow = null) {
  const db = {
    row: initialRow,
    calls: [],
    prepare(sql) {
      const statement = {
        sql,
        params: [],
        bind(...params) {
          this.params = params;
          db.calls.push({ sql, params });
          return this;
        },
        async run() {
          if (/INSERT INTO players/i.test(sql)) {
            db.row = {
              discord_id: this.params[0],
              username: this.params[1],
              avatar: this.params[2],
              skin: 'orange',
              trail: 'fade',
              form: 'arrow',
              blast: 'classic',
              color: '#e8590c',
              updated_at: this.params[3],
            };
          } else if (/UPDATE players/i.test(sql)) {
            db.row = {
              ...db.row,
              username: this.params[0],
              skin: this.params[1],
              trail: this.params[2],
              form: this.params[3],
              blast: this.params[4],
              color: this.params[5],
              updated_at: this.params[6],
            };
          }
          return { success: true };
        },
        async first() {
          return db.row;
        },
      };
      return statement;
    },
  };
  return { db, calls: db.calls };
}

function responseCookies(response) {
  if (typeof response.headers.getSetCookie === 'function') return response.headers.getSetCookie();
  const value = response.headers.get('set-cookie');
  return value ? [value] : [];
}

function cookieValue(cookies, name) {
  const line = cookies.find((value) => value.startsWith(`${name}=`));
  return line?.match(new RegExp(`^${name}=([^;]+)`))?.[1] || '';
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('comptes : sanitisation du profil et retour local sécurisé', () => {
  const profile = sanitizeAccountProfile({
    name: '  A very long player name  ',
    skin: 'not-a-skin',
    trail: 'spark',
    color: 'not-a-color',
  });
  assert.equal(profile.name.length, 12);
  assert.equal(profile.skin, 'orange');
  assert.equal(profile.trail, 'spark');
  assert.equal(profile.color, '#e8590c');
  assert.equal(
    sanitizeAccountProfile({ skin: 'pink' }, { username: 'Alice', skin: 'blue' }).name,
    'Alice',
  );
  assert.equal(safeReturnPath('//evil.example'), '/');
  assert.equal(safeReturnPath('https://evil.example'), '/');
  assert.equal(safeReturnPath('/?room=ABCD'), '/?room=ABCD');
});

test('comptes : session signée, altération et expiration rejetées', async () => {
  const token = await signSession({ sub: '123456', exp: Math.floor(NOW / 1000) + 60 }, SECRET);
  assert.deepEqual(await verifySession(token, SECRET, NOW), {
    sub: '123456',
    exp: Math.floor(NOW / 1000) + 60,
  });
  assert.equal(await verifySession(`${token.slice(0, -1)}x`, SECRET, NOW), null);
  assert.equal(await verifySession(token, 'another-secret-that-is-long-enough', NOW), null);
  const expired = await signSession({ sub: '123456', exp: Math.floor(NOW / 1000) - 1 }, SECRET);
  assert.equal(await verifySession(expired, SECRET, NOW), null);
});

test('comptes : endpoint me reste désactivé sans configuration', async () => {
  const response = await handleAccountsRequest(new Request('https://game.example/api/auth/me'), {});
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { enabled: false, authenticated: false, profile: null });
  assert.equal(await handleAccountsRequest(new Request('https://game.example/health'), {}), null);
});

test('comptes : OAuth redirige vers Discord avec state, sans exposer le secret', async () => {
  const env = ENV();
  const response = await handleAccountsRequest(
    new Request('https://game.example/api/auth/discord?returnTo=%2F%3Froom%3DABCD'),
    env,
  );
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get('location'));
  assert.equal(location.origin, 'https://discord.com');
  assert.equal(location.searchParams.get('client_id'), 'discord-client-id');
  assert.equal(location.searchParams.get('scope'), 'identify');
  assert.ok(location.searchParams.get('state'));
  assert.equal(
    location.searchParams.get('redirect_uri'),
    'https://game.example/api/auth/discord/callback',
  );
  assert.ok(cookieValue(responseCookies(response), OAUTH_COOKIE));
  assert.equal(response.headers.get('location').includes(env.DISCORD_CLIENT_SECRET), false);
});

test('comptes : callback Discord crée le profil D1 et une session HttpOnly', async () => {
  const { db } = makeDb();
  const env = { ...ENV(), DB: db };
  const now = () => NOW;
  const start = await handleAccountsRequest(
    new Request('https://game.example/api/auth/discord?returnTo=%2F%3Froom%3DABCD'),
    env,
    { now },
  );
  const authorize = new URL(start.headers.get('location'));
  const state = authorize.searchParams.get('state');
  const oauth = cookieValue(responseCookies(start), OAUTH_COOKIE);
  const fetchImpl = async (url) => {
    if (String(url).includes('/oauth2/token'))
      return jsonResponse({ access_token: 'discord-token-ne-pas-exposer' });
    if (String(url).includes('/users/@me')) {
      return jsonResponse({ id: '123456', username: 'Alice', avatar: 'avatar_hash' });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  const callback = await handleAccountsRequest(
    new Request(
      `https://game.example/api/auth/discord/callback?code=code&state=${encodeURIComponent(state)}`,
      {
        headers: { cookie: `${OAUTH_COOKIE}=${oauth}` },
      },
    ),
    env,
    { now, fetchImpl },
  );
  assert.equal(callback.status, 302);
  assert.match(callback.headers.get('location'), /account=connected/);
  assert.match(callback.headers.get('location'), /room=ABCD/);
  assert.equal(db.row.discord_id, '123456');
  assert.equal(db.row.username, 'Alice');
  const cookies = responseCookies(callback);
  const session = cookieValue(cookies, SESSION_COOKIE);
  assert.ok(session);
  assert.match(
    cookies.find((line) => line.startsWith(`${SESSION_COOKIE}=`)),
    /HttpOnly/,
  );
  assert.match(
    cookies.find((line) => line.startsWith(`${SESSION_COOKIE}=`)),
    /Secure/,
  );
  assert.equal((await verifySession(session, SECRET, NOW))?.sub, '123456');
  assert.equal(callback.headers.get('location').includes('discord-token-ne-pas-exposer'), false);
});

test('comptes : me lit le profil et refuse une session falsifiée', async () => {
  const { db } = makeDb({
    discord_id: '123456',
    username: 'Alice',
    skin: 'blue',
    trail: 'dots',
    form: 'chunky',
    blast: 'star',
    color: '#1971c2',
  });
  const env = { ...ENV(), DB: db };
  const token = await signSession({ sub: '123456', exp: Math.floor(NOW / 1000) + 60 }, SECRET);
  const response = await handleAccountsRequest(
    new Request('https://game.example/api/auth/me', {
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
    }),
    env,
    { now: () => NOW },
  );
  const body = await response.json();
  assert.equal(body.authenticated, true);
  assert.equal(body.profile.name, 'Alice');
  assert.equal(body.profile.skin, 'blue');

  const forged = await handleAccountsRequest(
    new Request('https://game.example/api/auth/me', {
      headers: { cookie: `${SESSION_COOKIE}=${token}x` },
    }),
    env,
    { now: () => NOW },
  );
  assert.equal((await forged.json()).authenticated, false);
});

test('comptes : mise à jour authentifiée conserve les valeurs valides', async () => {
  const { db } = makeDb({
    discord_id: '123456',
    username: 'Alice',
    skin: 'blue',
    trail: 'dots',
    form: 'arrow',
    blast: 'classic',
    color: '#1971c2',
  });
  const env = { ...ENV(), DB: db };
  const token = await signSession({ sub: '123456', exp: Math.floor(NOW / 1000) + 60 }, SECRET);
  const response = await handleAccountsRequest(
    new Request('https://game.example/api/account/profile', {
      method: 'POST',
      headers: { cookie: `${SESSION_COOKIE}=${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Alice2', skin: 'pink', trail: 'invalid', form: 'needle' }),
    }),
    env,
    { now: () => NOW },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.profile.name, 'Alice2');
  assert.equal(body.profile.skin, 'pink');
  assert.equal(body.profile.trail, 'dots');
  assert.equal(body.profile.form, 'needle');
  assert.equal(db.row.skin, 'pink');

  const anonymous = await handleAccountsRequest(
    new Request('https://game.example/api/account/profile', { method: 'POST', body: '{}' }),
    env,
    { now: () => NOW },
  );
  assert.equal(anonymous.status, 401);
});
