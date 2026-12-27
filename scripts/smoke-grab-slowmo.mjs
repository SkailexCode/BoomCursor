/**
 * Smoke-test des systèmes ajoutés (saisie de dynamite arbitrée,
 * lancer clampé, réactions spectateur anti-spam, bonus Slow Motion).
 *
 * Prérequis : serveur démarré (npm run build && npm start).
 *   node scripts/smoke-grab-slowmo.mjs
 */
import { WebSocket } from 'ws';

const BASE = process.env.BOOM_URL || 'http://127.0.0.1:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
let skips = 0;
function check(label, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}
function skip(label, detail = '') {
  console.log(`SKIP  ${label}${detail ? ` — ${detail}` : ''}`);
  skips++;
}

function connect(name) {
  const url = BASE.replace(/\/+$/, '').replace(/^http/, 'ws') + '/ws';
  const socket = new WebSocket(url);
  const handlers = new Map();
  const fire = (ev, payload) => {
    for (const cb of [...(handlers.get(ev) || [])]) cb(payload);
  };
  socket.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    if (msg.event === '__id') {
      wrapper.id = msg.payload?.id || null;
      return;
    }
    if (msg.event === '__pong') return;
    fire(msg.event, msg.payload);
  });
  socket.on('open', () => fire('connect'));
  socket.on('error', (e) => {
    console.error(`[${name}] erreur WS:`, e.message);
    fire('connect_error', e);
  });
  const wrapper = {
    id: null,
    on(ev, cb) {
      const a = handlers.get(ev) || [];
      a.push(cb);
      handlers.set(ev, a);
      return wrapper;
    },
    off(ev, cb) {
      handlers.set(
        ev,
        (handlers.get(ev) || []).filter((f) => f !== cb),
      );
      return wrapper;
    },
    emit(ev, payload) {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ event: ev, payload }));
    },
    disconnect() {
      socket.close();
    },
  };
  return wrapper;
}

function waitFor(socket, event, timeoutMs, pred = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timeout ${event}`));
    }, timeoutMs);
    const handler = (payload) => {
      if (!pred(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };
    socket.on(event, handler);
  });
}

const host = connect('host');
const actor = connect('actor');
await Promise.all([waitFor(host, 'connect', 8000), waitFor(actor, 'connect', 8000)]);
const profile = (name) => ({
  name,
  color: '#e8590c',
  skin: 'orange',
  trail: 'fade',
  form: 'arrow',
  blast: 'classic',
});
host.emit('room:create', profile('Host'));
const roomState = await waitFor(host, 'room:state', 8000, (p) => p?.code);
actor.emit('room:join', { code: roomState.code, profile: profile('Actor') });
await waitFor(actor, 'room:state', 8000, (p) => p?.players?.length === 2);
const startP = waitFor(host, 'match:start', 8000);
const startA = waitFor(actor, 'match:start', 8000);
host.emit('room:start');
const [startHost, startActor] = await Promise.all([startP, startA]);
check('match démarré', !!startHost && !!startActor, `total=${startActor?.total}`);

let lastSnap = null;
const reactionsSeen = [];
const slowmosSeen = [];
const grabsSeen = [];
actor.on('match:snap', (s) => {
  lastSnap = s;
});
actor.on('match:tnt-grab', (g) => grabsSeen.push(g));
host.on('match:reaction', (r) => reactionsSeen.push(r));
host.on('match:slowmo', (s) => slowmosSeen.push(s));
await sleep(1200);

const selfRow = () => lastSnap?.p?.find((r) => r[0] === actor.id);
check(
  'snapshot : champ slowmo présent',
  lastSnap && 'slowmo' in lastSnap,
  `slowmo=${JSON.stringify(lastSnap?.slowmo)}`,
);
check(
  'snapshot : ligne joueur [8] stock slow-mo',
  !!selfRow() && selfRow().length > 8,
  `longueur=${selfRow()?.length}`,
);

/** Marche (pos plausibles côté serveur) vers (tx,ty) ; rend la distance finale. */
async function walkTo(getTarget, timeoutMs, stopDist = 55) {
  const deadline = Date.now() + timeoutMs;
  let last = {
    x: startActor.players.find((p) => p.id === actor.id)?.x || 0,
    y: startActor.players.find((p) => p.id === actor.id)?.y || 0,
  };
  while (Date.now() < deadline) {
    const row = selfRow();
    if (!row || row[3] === 0) return { dist: Infinity, alive: false };
    const me = { x: row[1], y: row[2] };
    last = me;
    const target = getTarget();
    if (!target) {
      await sleep(120);
      continue;
    }
    const dx = target.x - me.x;
    const dy = target.y - me.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= stopDist) return { dist, alive: true };
    const step = Math.min(dist, 135);
    actor.emit('pos', {
      x: Math.round(me.x + (dx / dist) * step),
      y: Math.round(me.y + (dy / dist) * step),
    });
    await sleep(55);
  }
  const row = selfRow();
  return { dist: Infinity, alive: !!row && row[3] === 1, last };
}

function nearestTnt() {
  const row = selfRow();
  if (!row || !lastSnap?.tnt?.length) return null;
  let best = null;
  for (const t of lastSnap.tnt) {
    const d = Math.hypot(t.x - row[1], t.y - row[2]);
    if (!best || d < best.d) best = { d, x: t.x, y: t.y, id: t.id };
  }
  return best;
}

/* --- saisie arbitrée + lancer clampé --- */
{
  const deadline = Date.now() + 30000;
  let grabbed = null;
  while (Date.now() < deadline && !grabbed) {
    const w = await walkTo(() => nearestTnt(), 6000);
    if (!w.alive) break;
    if (w.dist === Infinity) continue;
    actor.emit('grab-start', {});
    try {
      grabbed = await waitFor(
        actor,
        'match:tnt-grab',
        2500,
        (g) => g.op === 'grab' && g.heldBy === actor.id,
      );
    } catch {
      /* on réessaie vers la TNT suivante */
    }
  }
  check(
    'saisie de dynamite arbitrée serveur',
    !!grabbed,
    grabbed ? `id=${grabbed.id}` : 'aucune saisie confirmée en 30 s',
  );
  if (grabbed) {
    actor.emit('grab-throw', { id: grabbed.id, vx: 99999, vy: 99999 });
    try {
      const thrown = await waitFor(
        actor,
        'match:tnt-grab',
        3000,
        (g) => g.op === 'throw' && g.id === grabbed.id,
      );
      const mag = Math.hypot(thrown.vx || 0, thrown.vy || 0);
      check(
        'lancer clampé au plafond config (1450)',
        mag <= 1450.01,
        `|v|=${Math.round(mag)} (vx=${thrown.vx}, vy=${thrown.vy})`,
      );
    } catch {
      check('lancer clampé au plafond config (1450)', false, 'aucun accusé throw reçu');
    }
  }
}

/* --- réactions : diffusion + anti-spam serveur --- */
{
  const before = reactionsSeen.length;
  actor.emit('reaction', { emoji: '🔥' });
  actor.emit('reaction', { emoji: '💀' }); // dans le cooldown → ignorée
  await sleep(900);
  const got = reactionsSeen.slice(before);
  check(
    'réaction diffusée aux autres joueurs',
    got.some((r) => r.emoji === '🔥' && r.byId === actor.id),
    JSON.stringify(got),
  );
  check(
    'anti-spam réaction (cooldown serveur)',
    got.filter((r) => r.byId === actor.id).length === 1,
    `reçues=${got.length}`,
  );
}

/* --- bonus Slow Motion : si un exemplaire apparaît, on le ramasse --- */
{
  let slowmoPkg = null;
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline && !slowmoPkg) {
    const row = selfRow();
    if (!row || row[3] === 0) break;
    slowmoPkg = lastSnap?.pickups?.find((pk) => pk.type === 'slowmo') || null;
    if (!slowmoPkg) {
      await sleep(400);
      continue;
    }
    const target = { x: slowmoPkg.x, y: slowmoPkg.y };
    await walkTo(() => target, 8000, 30);
    const r2 = selfRow();
    if (r2 && r2[8] === 1) {
      actor.emit('slowmo');
      try {
        const s = await waitFor(host, 'match:slowmo', 3000, (x) => x.byId === actor.id);
        check(
          'slow-mo global activé (diffusé à tous)',
          Math.abs((s.leftSec || 0) - 4) < 0.6,
          `leftSec=${s.leftSec} par=${s.byName}`,
        );
        // anti-cumul : sans stock, une 2e demande ne rediffuse pas
        const n = slowmosSeen.length;
        actor.emit('slowmo');
        await sleep(900);
        check(
          'anti-cumul slow-mo respecté',
          slowmosSeen.length === n,
          `diffusions=${slowmosSeen.length}`,
        );
      } catch {
        check('slow-mo global activé (diffusé à tous)', false, 'aucune diffusion match:slowmo');
      }
      break;
    }
    slowmoPkg = null;
  }
  if (!slowmoPkg && selfRow()?.[8] !== 1)
    skip(
      'ramassage slow-mo bout-en-bout',
      'aucun sablier apparu dans la fenêtre (aléatoire) — couvert par les tests unitaires',
    );
}

console.log(
  `\n${failures === 0 ? 'TOUT PASSE' : failures + ' échec(s)'}${skips ? ` · ${skips} skip(s)` : ''}`,
);
host.disconnect();
actor.disconnect();
process.exit(failures ? 1 : 0);
