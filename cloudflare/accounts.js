/**
 * Comptes BoomCursor — OAuth Discord + profil Cloudflare D1.
 *
 * Cette couche est volontairement indépendante du cœur de jeu : le
 * WebSocket autoritaire ne change pas et le jeu reste jouable en invité.
 * Les sessions sont des cookies HttpOnly signés (HMAC SHA-256), jamais
 * accessibles depuis le JavaScript du client. Le access token Discord n'est
 * ni stocké ni renvoyé au navigateur.
 */

import { CONFIG } from '../src/config.js';
import { loadPlayerStats, loadLeaderboard } from './stats.js';

export const SESSION_COOKIE = 'bc_session';
export const OAUTH_COOKIE = 'bc_oauth';

const DEFAULT_SESSION_SECONDS = 7 * 24 * 60 * 60;
const OAUTH_STATE_SECONDS = 10 * 60;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};

function bytesToBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value))
    throw new Error('invalid encoding');
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function randomToken(bytes = 32) {
  const value = new Uint8Array(bytes);
  crypto.getRandomValues(value);
  return bytesToBase64Url(value);
}

function jsonResponse(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}

function redirect(location, headers = {}) {
  return new Response(null, {
    status: 302,
    headers: { location, 'cache-control': 'no-store', ...headers },
  });
}

export function parseCookies(header = '') {
  const cookies = {};
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) cookies[key] = value;
  }
  return cookies;
}

function cookie(name, value, { maxAge, secure = true } = {}) {
  return [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    secure ? 'Secure' : '',
    `Max-Age=${Math.max(0, Math.floor(maxAge))}`,
  ]
    .filter(Boolean)
    .join('; ');
}

function appendCookies(response, cookies) {
  for (const value of cookies) response.headers.append('set-cookie', value);
  return response;
}

function secureCookie(request, env) {
  return new URL(request.url).protocol === 'https:' || env?.COOKIE_SECURE === 'true';
}

function clearCookie(name, request, env) {
  return cookie(name, '', { maxAge: 0, secure: secureCookie(request, env) });
}

function sessionCookie(request, env, value, maxAge) {
  return cookie(SESSION_COOKIE, value, { maxAge, secure: secureCookie(request, env) });
}

function oauthCookie(request, env, value, maxAge) {
  return cookie(OAUTH_COOKIE, value, { maxAge, secure: secureCookie(request, env) });
}

/** N'accepte que des chemins locaux ; jamais une URL arbitraire de redirection. */
export function safeReturnPath(value) {
  const path = String(value || '/');
  if (
    !path.startsWith('/') ||
    path.startsWith('//') ||
    path.includes('\\') ||
    /[\u0000-\u001f\u007f]/.test(path)
  ) {
    return '/';
  }
  return path.slice(0, 1024);
}

function withQuery(path, key, value) {
  const [beforeHash, hash] = String(path).split('#', 2);
  const separator = beforeHash.includes('?') ? '&' : '?';
  return `${beforeHash}${separator}${encodeURIComponent(key)}=${encodeURIComponent(value)}${hash ? `#${hash}` : ''}`;
}

function cleanText(value, maxLength) {
  return String(value || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, maxLength);
}

function validHex(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? value : fallback;
}

/**
 * Fusionne un profil entrant avec le profil existant. Les identifiants de
 * collection sont validés contre CONFIG ; les champs absents sont conservés.
 */
export function sanitizeAccountProfile(input = {}, current = {}) {
  const source = input && typeof input === 'object' ? input : {};
  const previous = current && typeof current === 'object' ? current : {};
  const pick = (key, list, fallback) => {
    const value = source[key] ?? previous[key] ?? fallback;
    return list.some((item) => item.id === value) ? value : fallback;
  };
  const skin = pick('skin', CONFIG.skins, CONFIG.skins[0].id);
  const skinDef = CONFIG.skins.find((item) => item.id === skin) || CONFIG.skins[0];
  const name =
    cleanText(
      source.name ??
        source.pseudo ??
        previous.name ??
        previous.pseudo ??
        previous.username ??
        'Curseur',
      12,
    ) || 'Curseur';
  return {
    name,
    skin,
    trail: pick('trail', CONFIG.trails, skinDef.trail || CONFIG.trails[0].id),
    form: pick('form', CONFIG.forms, CONFIG.forms[0].id),
    blast: pick('blast', CONFIG.blasts, CONFIG.blasts[0].id),
    color: validHex(source.color ?? previous.color, skinDef.color),
  };
}

function discordUser(user) {
  const id = String(user?.id || '');
  if (!/^\d{1,32}$/.test(id)) throw new Error('invalid Discord user');
  const username = cleanText(user.username || user.global_name || 'Curseur', 32) || 'Curseur';
  const avatar =
    typeof user.avatar === 'string' && /^[A-Za-z0-9_]{1,128}$/.test(user.avatar)
      ? user.avatar
      : null;
  return { id, username, avatar };
}

function rowProfile(row) {
  const profile = sanitizeAccountProfile({
    name: row?.username || row?.name,
    skin: row?.skin,
    trail: row?.trail,
    form: row?.form,
    blast: row?.blast,
    color: row?.color,
  });
  return { ...profile, username: cleanText(row?.username || profile.name, 32) || profile.name };
}

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

/** Signe une charge utile de session { sub, exp } (exp en secondes Unix). */
export async function signSession(payload, secret) {
  if (!secret || !payload?.sub || !Number.isFinite(payload?.exp))
    throw new Error('invalid session');
  const encoded = bytesToBase64Url(
    encoder.encode(JSON.stringify({ sub: String(payload.sub), exp: payload.exp })),
  );
  const key = await hmacKey(secret);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(encoded));
  return `${encoded}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

/** Vérifie signature, expiration et identité ; retourne null si invalide. */
export async function verifySession(token, secret, nowMs = Date.now()) {
  try {
    if (!secret || typeof token !== 'string') return null;
    const [encoded, signature, extra] = token.split('.');
    if (!encoded || !signature || extra) return null;
    const key = await hmacKey(secret);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      base64UrlToBytes(signature),
      encoder.encode(encoded),
    );
    if (!valid) return null;
    const payload = JSON.parse(decoder.decode(base64UrlToBytes(encoded)));
    if (!/^\d{1,32}$/.test(String(payload?.sub || ''))) return null;
    if (!Number.isFinite(payload?.exp) || payload.exp <= Math.floor(nowMs / 1000)) return null;
    return { sub: String(payload.sub), exp: payload.exp };
  } catch {
    return null;
  }
}

export function accountConfig(env) {
  const clientId = String(env?.DISCORD_CLIENT_ID || '').trim();
  const clientSecret = String(env?.DISCORD_CLIENT_SECRET || '').trim();
  const sessionSecret = String(env?.SESSION_SECRET || '');
  return {
    enabled: Boolean(env?.DB && clientId && clientSecret && sessionSecret.length >= 32),
    clientId,
    clientSecret,
    sessionSecret,
    sessionSeconds: Math.min(
      30 * 24 * 60 * 60,
      Math.max(60, Number(env?.ACCOUNT_SESSION_SECONDS) || DEFAULT_SESSION_SECONDS),
    ),
  };
}

export function isAccountPath(pathname) {
  const path = String(pathname || '').replace(/\/+$/, '') || '/';
  return [
    '/api/auth/discord',
    '/api/auth/discord/callback',
    '/api/auth/me',
    '/api/auth/logout',
    '/api/account/profile',
    '/api/stats',
    '/api/leaderboard',
  ].includes(path);
}

function redirectUri(request, env) {
  const explicit = String(env?.ACCOUNTS_REDIRECT_URI || '').trim();
  if (explicit) return explicit;
  const origin = String(env?.PUBLIC_ORIGIN || '').trim();
  const base = origin ? new URL(origin) : new URL(request.url);
  return new URL('/api/auth/discord/callback', base).toString();
}

async function loadPlayer(env, discordId) {
  if (!env?.DB) return null;
  return env.DB.prepare('SELECT * FROM players WHERE discord_id = ?').bind(discordId).first();
}

async function discordIdentity(config, code, callbackUri, fetchImpl) {
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: 'authorization_code',
    code,
    redirect_uri: callbackUri,
  });
  const tokenResponse = await fetchImpl('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!tokenResponse.ok) throw new Error('Discord token exchange failed');
  const token = await tokenResponse.json();
  if (!token?.access_token) throw new Error('Discord token missing');
  const userResponse = await fetchImpl('https://discord.com/api/users/@me', {
    headers: { accept: 'application/json', authorization: `Bearer ${token.access_token}` },
  });
  if (!userResponse.ok) throw new Error('Discord user request failed');
  return discordUser(await userResponse.json());
}

async function oauthCallback(request, env, config, deps) {
  const url = new URL(request.url);
  const cookies = parseCookies(request.headers.get('cookie'));
  const stored = String(cookies[OAUTH_COOKIE] || '');
  const separator = stored.indexOf('.');
  const state = separator > 0 ? stored.slice(0, separator) : '';
  let returnTo = '/';
  try {
    if (separator > 0)
      returnTo = safeReturnPath(decoder.decode(base64UrlToBytes(stored.slice(separator + 1))));
  } catch {
    returnTo = '/';
  }
  const fail = () =>
    appendCookies(redirect(withQuery(returnTo, 'account', 'error')), [
      clearCookie(OAUTH_COOKIE, request, env),
    ]);

  try {
    if (url.searchParams.get('error')) return fail();
    const code = String(url.searchParams.get('code') || '');
    if (!code || !state || state !== url.searchParams.get('state')) return fail();
    const callbackUri = redirectUri(request, env);
    const user = await discordIdentity(config, code, callbackUri, deps.fetchImpl);
    const now = deps.now();
    await env.DB.prepare(
      `
      INSERT INTO players (discord_id, username, avatar, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(discord_id) DO UPDATE SET
        username = excluded.username,
        avatar = excluded.avatar,
        updated_at = excluded.updated_at
    `,
    )
      .bind(user.id, user.username, user.avatar, now)
      .run();
    const session = await signSession(
      { sub: user.id, exp: Math.floor(now / 1000) + config.sessionSeconds },
      config.sessionSecret,
    );
    const response = redirect(withQuery(returnTo, 'account', 'connected'));
    return appendCookies(response, [
      sessionCookie(request, env, session, config.sessionSeconds),
      clearCookie(OAUTH_COOKIE, request, env),
    ]);
  } catch {
    return fail();
  }
}

/**
 * Route les endpoints de compte. Retourne null pour les autres chemins afin
 * que le Worker puisse continuer vers les assets / WebSocket / health.
 */
export async function handleAccountsRequest(request, env, deps = {}) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (!isAccountPath(path)) return null;

  const config = accountConfig(env);
  const now = deps.now || (() => Date.now());
  const fetchImpl = deps.fetchImpl || ((...args) => globalThis.fetch(...args));
  const method = request.method || 'GET';

  try {
    if (path === '/api/auth/discord') {
      if (method !== 'GET')
        return jsonResponse({ error: 'Method not allowed' }, 405, { allow: 'GET' });
      if (!config.enabled) return jsonResponse({ error: 'Accounts are not configured' }, 503);
      const state = randomToken();
      const returnTo = safeReturnPath(url.searchParams.get('returnTo'));
      const encodedReturn = bytesToBase64Url(encoder.encode(returnTo));
      const authorize = new URL('https://discord.com/oauth2/authorize');
      authorize.search = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: redirectUri(request, env),
        response_type: 'code',
        scope: 'identify',
        state,
      }).toString();
      const response = redirect(authorize.toString());
      return appendCookies(response, [
        oauthCookie(request, env, `${state}.${encodedReturn}`, OAUTH_STATE_SECONDS),
      ]);
    }

    if (path === '/api/auth/discord/callback') {
      if (method !== 'GET')
        return jsonResponse({ error: 'Method not allowed' }, 405, { allow: 'GET' });
      if (!config.enabled) return jsonResponse({ error: 'Accounts are not configured' }, 503);
      return oauthCallback(request, env, config, { fetchImpl, now });
    }

    if (path === '/api/auth/me') {
      if (method !== 'GET')
        return jsonResponse({ error: 'Method not allowed' }, 405, { allow: 'GET' });
      if (!config.enabled)
        return jsonResponse({ enabled: false, authenticated: false, profile: null });
      const token = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE];
      const session = await verifySession(token, config.sessionSecret, now());
      if (!session) {
        const response = jsonResponse({ enabled: true, authenticated: false, profile: null });
        return token
          ? appendCookies(response, [clearCookie(SESSION_COOKIE, request, env)])
          : response;
      }
      const row = await loadPlayer(env, session.sub);
      if (!row) return jsonResponse({ enabled: true, authenticated: false, profile: null });
      return jsonResponse({ enabled: true, authenticated: true, profile: rowProfile(row) });
    }

    if (path === '/api/auth/logout') {
      if (method !== 'POST')
        return jsonResponse({ error: 'Method not allowed' }, 405, { allow: 'POST' });
      const response = jsonResponse({ ok: true, enabled: config.enabled });
      return appendCookies(response, [
        clearCookie(SESSION_COOKIE, request, env),
        clearCookie(OAUTH_COOKIE, request, env),
      ]);
    }

    if (path === '/api/account/profile') {
      if (method !== 'POST')
        return jsonResponse({ error: 'Method not allowed' }, 405, { allow: 'POST' });
      if (!config.enabled) return jsonResponse({ error: 'Accounts are not configured' }, 503);
      const token = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE];
      const session = await verifySession(token, config.sessionSecret, now());
      if (!session) return jsonResponse({ error: 'Authentication required' }, 401);
      const current = await loadPlayer(env, session.sub);
      if (!current) return jsonResponse({ error: 'Account not found' }, 404);
      const raw = await request.text();
      if (raw.length > 8192) return jsonResponse({ error: 'Profile too large' }, 413);
      let input;
      try {
        input = JSON.parse(raw || '{}');
      } catch {
        return jsonResponse({ error: 'Invalid JSON' }, 400);
      }
      const profile = sanitizeAccountProfile(input, current);
      const updatedAt = now();
      await env.DB.prepare(
        `
        UPDATE players SET
          username = ?, skin = ?, trail = ?, form = ?, blast = ?, color = ?, updated_at = ?
        WHERE discord_id = ?
      `,
      )
        .bind(
          profile.name,
          profile.skin,
          profile.trail,
          profile.form,
          profile.blast,
          profile.color,
          updatedAt,
          session.sub,
        )
        .run();
      return jsonResponse({ ok: true, profile: { ...profile, username: profile.name } });
    }

    if (path === '/api/stats') {
      if (method !== 'GET')
        return jsonResponse({ error: 'Method not allowed' }, 405, { allow: 'GET' });
      if (!config.enabled) return jsonResponse({ enabled: false, stats: null });
      const token = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE];
      const session = await verifySession(token, config.sessionSecret, now());
      if (!session) return jsonResponse({ error: 'Authentication required' }, 401);
      const stats = await loadPlayerStats(env, session.sub);
      if (!stats) return jsonResponse({ error: 'Account not found' }, 404);
      return jsonResponse({ ok: true, stats });
    }

    if (path === '/api/leaderboard') {
      if (method !== 'GET')
        return jsonResponse({ error: 'Method not allowed' }, 405, { allow: 'GET' });
      if (!config.enabled) return jsonResponse({ enabled: false, leaderboard: [] });
      const board = await loadLeaderboard(env, 100);
      return jsonResponse({ ok: true, leaderboard: board });
    }

    return jsonResponse({ error: 'Not found' }, 404);
  } catch {
    // Ne jamais renvoyer les secrets, tokens Discord ou détails D1 au client.
    return jsonResponse({ error: 'Account service unavailable' }, 500);
  }
}
