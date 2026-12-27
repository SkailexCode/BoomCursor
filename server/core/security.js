/**
 * BoomCursor — server/core/security.js
 * -------------------------------------------------------------
 * Durcissement transport partagé Node / Worker (fonctions pures,
 * testables) : taille maximale des messages WebSocket, allowlist
 * d'origines pour l'upgrade WS, en-têtes de sécurité HTTP (CSP,
 * HSTS, anti-sniffing, anti-clickjacking) et extraction de l'IP
 * cliente pour le rate-limit par IP.
 *
 * Allowlist par défaut : les pages servies par ce même serveur
 * (pas d'en-tête Origin = client non navigateur, ex. smoke-tests),
 * localhost (dev), la page GitHub Pages du projet et les sous-
 * domaines workers.dev (déploiements Cloudflare du jeu). Toute
 * autre origine peut être autorisée via la variable d'environnement
 * ALLOWED_ORIGINS (liste séparée par des virgules, motifs
 * `https://party.example.com` ou `*.example.com` acceptés).
 */

/** Taille maximale d'un message WebSocket entrant (les messages du jeu font quelques centaines d'octets). */
export const WS_MAX_PAYLOAD_BYTES = 64 * 1024;

const DEFAULT_ALLOWED_HOSTS = new Set(['skailexcode.github.io']);
const DEFAULT_ALLOWED_SUFFIXES = ['.workers.dev'];

function parseUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** Parse une liste d'origines/motifs (chaîne séparée par des virgules ou tableau). */
export function parseAllowedOrigins(value) {
  if (!value) return [];
  const list = Array.isArray(value) ? value : String(value).split(',');
  return list
    .map((v) =>
      String(v || '')
        .trim()
        .toLowerCase(),
    )
    .filter(Boolean);
}

/**
 * Une origine de navigateur peut-elle ouvrir le WebSocket ?
 * Sans en-tête Origin (client non navigateur) : oui — les garde-fous
 * sont alors `maxPayload` et les rate-limits du cœur de jeu.
 */
export function isAllowedOrigin(origin, allowedOrigins = []) {
  if (!origin) return true;
  const url = parseUrl(origin);
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
  if (DEFAULT_ALLOWED_HOSTS.has(host)) return true;
  if (DEFAULT_ALLOWED_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  for (const raw of allowedOrigins) {
    const pattern = String(raw || '')
      .trim()
      .toLowerCase();
    if (!pattern) continue;
    if (pattern.startsWith('*.')) {
      if (host.endsWith(pattern.slice(1))) return true;
      continue;
    }
    if (pattern.includes('://')) {
      const expected = parseUrl(pattern);
      if (expected && expected.origin === url.origin) return true;
    } else if (pattern === host) {
      return true;
    }
  }
  return false;
}

/** Politique CSP complète (en-tête HTTP). */
export function buildContentSecurityPolicy(allowedOrigins = []) {
  const extraConnect = [];
  for (const raw of allowedOrigins) {
    const pattern = String(raw || '')
      .trim()
      .toLowerCase();
    if (!pattern) continue;
    if (pattern.startsWith('*.')) {
      extraConnect.push(`https://${pattern}`, `wss://${pattern}`);
      continue;
    }
    const parsed = parseUrl(pattern.includes('://') ? pattern : `https://${pattern}`);
    if (!parsed) continue;
    extraConnect.push(
      parsed.origin,
      parsed.origin.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:'),
    );
  }
  const connectSrc = [
    "'self'",
    'https://*.workers.dev',
    'wss://*.workers.dev',
    'http://localhost:*',
    'ws://localhost:*',
    'http://127.0.0.1:*',
    'ws://127.0.0.1:*',
    'https://skailexcode.github.io',
    'wss://skailexcode.github.io',
    ...extraConnect,
  ].join(' ');
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    `connect-src ${connectSrc}`,
    "worker-src 'self' blob:",
  ].join('; ');
}

/**
 * Version pour balise `<meta http-equiv>` (GitHub Pages ne permet pas
 * d'en-têtes HTTP) : `frame-ancestors` y est ignoré par les navigateurs,
 * il est donc retiré — l'en-tête HTTP du Worker/Node le réajoute.
 * À garder synchronisée avec buildContentSecurityPolicy().
 */
export function buildMetaContentSecurityPolicy(allowedOrigins = []) {
  return buildContentSecurityPolicy(allowedOrigins).replace("frame-ancestors 'none'; ", '');
}

/** Jeu d'en-têtes de sécurité à appliquer à toutes les réponses HTTP. */
export function securityHeaders(allowedOrigins = []) {
  return {
    'content-security-policy': buildContentSecurityPolicy(allowedOrigins),
    'strict-transport-security': 'max-age=63072000; includeSubDomains',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  };
}

/** Applique les en-têtes de sécurité à une Response (Worker/DO), en préservant corps et cookies. */
export function applySecurityHeaders(response, allowedOrigins = []) {
  if (!response) return response;
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(securityHeaders(allowedOrigins))) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * IP cliente depuis les en-têtes d'un Worker Cloudflare
 * (CF-Connecting-IP est posé par l'edge Cloudflare).
 */
export function ipFromHeaders(headers) {
  const cfIp = headers?.get?.('CF-Connecting-IP');
  if (cfIp) return cfIp.trim();
  const forwarded = headers?.get?.('X-Forwarded-For');
  if (forwarded) return forwarded.split(',')[0].trim();
  return null;
}

/**
 * IP cliente d'une requête Node. X-Forwarded-For n'est honoré que si
 * TRUST_PROXY est activé (déploiement derrière un reverse-proxy de
 * confiance), sinon chaque client pourrait usurper son IP.
 */
export function ipFromNodeRequest(req, trustProxy = false) {
  if (trustProxy) {
    const forwarded = req?.headers?.['x-forwarded-for'];
    if (forwarded) return String(forwarded).split(',')[0].trim();
  }
  const address = req?.socket?.remoteAddress || null;
  if (address && address.startsWith('::ffff:')) return address.slice('::ffff:'.length);
  return address;
}
