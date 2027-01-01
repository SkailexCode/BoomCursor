/**
 * BoomCursor — replay/share.js
 * -------------------------------------------------------------
 * Partage d'un replay via un lien `?replay=<token>` (principe de
 * `?room=`). Le replay est compressé (deflate) puis encodé en base64
 * URL-safe pour tenir dans une URL. Au chargement, on décode et on
 * ouvre le lecteur.
 *
 * Repli : si `CompressionStream` est absent (navigateurs très anciens),
 * on garde le JSON brut encodé (plus gros, mais fonctionnel).
 */

/** Encode un replay (objet JSON) en token URL-safe. */
export async function encodeReplay(data, { maxDuration = 90 } = {}) {
  let payload = data;
  // Joueur minimal : on ne garde que les champs consommés par le
  // lecteur (frames/events/meta/duration) pour réduire la taille.
  if (data && typeof data === 'object') {
    payload = {
      v: data.meta?.version ?? 1,
      meta: {
        version: data.meta?.version ?? 1,
        app: data.meta?.app ?? 'BoomCursor',
        mode: data.meta?.mode ?? 'solo',
        players: Array.isArray(data.meta?.players)
          ? data.meta.players.map((p) => ({
              id: p.id,
              name: p.name,
              color: p.color,
              isHuman: !!p.isHuman,
            }))
          : [],
      },
      duration: Math.min(data.duration ?? 0, maxDuration),
      frames: (data.frames || []).slice(0, 30000),
      events: (data.events || []).slice(0, 20000),
    };
  }
  const json = JSON.stringify(payload);

  const buf = await deflate(json);
  return bytesToBase64Url(buf);
}

/** Décode un token `?replay=` en objet replay (ou null si invalide). */
export async function decodeReplay(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    const buf = base64UrlToBytes(token);
    const json = await inflate(buf);
    const data = JSON.parse(json);
    if (!data || !Array.isArray(data.frames) || data.frames.length < 2) return null;
    return data;
  } catch {
    return null;
  }
}

/* ---------------- compression / base64 ---------------- */

async function deflate(str) {
  if (typeof CompressionStream === 'function') {
    const cs = new CompressionStream('deflate');
    const stream = new Blob([str], { type: 'application/json' }).stream().pipeThrough(cs);
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }
  // Repli : pas de compression (JSON brut, encodé tel quel).
  return new TextEncoder().encode(str);
}

async function inflate(buf) {
  if (typeof DecompressionStream === 'function') {
    // Si l'encodage a utilisé le repli (pas de compression), on
    // décode comme texte brut d'abord : on essaie les deux.
    const asText = new TextDecoder().decode(buf);
    try {
      const ds = new DecompressionStream('deflate');
      const stream = new Blob([buf]).stream().pipeThrough(ds);
      const out = await new Response(stream).text();
      return out;
    } catch {
      return asText;
    }
  }
  return new TextDecoder().decode(buf);
}

function bytesToBase64Url(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + pad;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
