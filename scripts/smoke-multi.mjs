/**
 * Smoke-test multijoueur bout-en-bout (manuel, hors CI rapide).
 *
 * Prérequis : un serveur BoomCursor démarré (npm run build && npm start).
 *   node scripts/smoke-multi.mjs            # salon + anti-triche + bonus
 *   node scripts/smoke-multi.mjs --events   # + attend le 1er événement (~17 s)
 *   BOOM_URL=http://127.0.0.1:3000 node scripts/smoke-multi.mjs
 *
 * Simule deux amis : création de salon, jonction par code, départ par
 * l'hôte, snapshots, puis vérifie que le serveur refuse un téléportage
 * et un spam de dash, et que bonus/événements sont bien autoritaires.
 */

import { WebSocket } from 'ws';

const BASE = process.env.BOOM_URL || 'http://127.0.0.1:3000';
const WITH_EVENTS = process.argv.includes('--events');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(label, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

function connect(name) {
  const url = `${BASE.replace(/\/+$/, '').replace(/^http/, 'ws')}/ws`;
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
      const arr = handlers.get(ev) || [];
      arr.push(cb);
      handlers.set(ev, arr);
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
      reject(new Error(`timeout en attente de ${event}`));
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

/* --- statique durci + health --- */
{
  const health = await (await fetch(`${BASE}/health`)).json();
  check('/health', health.ok === true, JSON.stringify(health));
  const git = await fetch(`${BASE}/.git/config`);
  check('GET /.git/config bloqué', git.status === 404, `HTTP ${git.status}`);
  const env = await fetch(`${BASE}/.env`);
  check('GET /.env bloqué', env.status === 404, `HTTP ${env.status}`);
  const home = await fetch(`${BASE}/`);
  check('GET / sert le jeu', home.status === 200 && (await home.text()).includes('BoomCursor'));
}

const host = connect('host');
const friend = connect('friend');
await Promise.all([waitFor(host, 'connect', 8000), waitFor(friend, 'connect', 8000)]);
console.log(`connectés : host=${host.id} friend=${friend.id}`);

/* --- salon privé : création + jonction par code --- */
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
const code = roomState.code;
check('salon créé avec code', /^[A-Z0-9]{6}$/.test(code), code);

friend.emit('room:join', { code, profile: profile('Friend') });
const joined = await waitFor(
  friend,
  'room:state',
  8000,
  (p) => p?.players?.some((pl) => pl.id === friend.id) && p.players.length === 2,
);
check('ami rejoint le salon (2 joueurs)', joined.players.length === 2);

/* --- seul l'hôte lance ; les deux clients reçoivent match:start --- */
friend.emit('room:start');
await sleep(400);
const startP = waitFor(host, 'match:start', 8000);
const startF = waitFor(friend, 'match:start', 8000);
host.emit('room:start');
const [startHost, startFriend] = await Promise.all([startP, startF]);
check('match démarré des deux côtés', !!startHost && !!startFriend, `total=${startHost?.total}`);
check(
  'salon complété par des bots (8 curseurs)',
  startHost.total === 8,
  `total=${startHost.total}`,
);

const myStart = startFriend.players.find((p) => p.id === friend.id);
check('position de spawn connue', !!myStart, `(${myStart?.x}, ${myStart?.y})`);

/* --- snapshots : forme attendue (bonus + événement présents) --- */
let lastSnap = null;
const dashEvents = [];
const pickupSpawns = [];
const arenaEvents = [];
friend.on('match:snap', (s) => {
  lastSnap = s;
});
friend.on('match:dash', (d) => {
  if (d.id === friend.id) dashEvents.push(d);
});
friend.on('match:pickup-spawn', (d) => pickupSpawns.push(d));
friend.on('match:event', (d) => arenaEvents.push(d));
// Fenêtre courte : on valide l'anti-triche AU PLUS VITE après le
// départ (avant que la zone/la TNT n'elimine le joueur — le système
// de rotation ancien ferme plus vite), « friend » reste vivant.
await sleep(200);
check('snapshots reçus', !!lastSnap && Array.isArray(lastSnap.p) && lastSnap.p.length === 8);
check('snapshot expose pickups + event', Array.isArray(lastSnap.pickups) && !!lastSnap.event);

/* --- anti-téléportage : comme un vrai client (pos à 20 Hz), un saut
       brutal entre deux messages est ramené à la distance plausible --- */
for (let i = 0; i < 6; i++) {
  friend.emit('pos', { x: myStart.x, y: myStart.y });
  await sleep(40);
}
friend.emit('pos', { x: 900, y: 900 });
await sleep(350);
const selfRow = lastSnap?.p?.find((r) => r[0] === friend.id);
const distSpawn = selfRow ? Math.hypot(selfRow[1] - myStart.x, selfRow[2] - myStart.y) : Infinity;
const distTarget = selfRow ? Math.hypot(selfRow[1] - 900, selfRow[2] - 900) : Infinity;
check(
  'téléportage refusé (position pas teleportée vers la cible)',
  distSpawn < 600 && distTarget > 500,
  'deplacement=' +
    Math.round(distSpawn) +
    ' px · distance cible=' +
    Math.round(distTarget) +
    ' px · vivant=' +
    selfRow?.[3],
);

/* --- anti-spam dash : deux dashs immédiats = un seul accepté --- */
for (let i = 0; i < 4; i++) {
  friend.emit('pos', { x: myStart.x, y: myStart.y });
  await sleep(40);
}
friend.emit('dash', { x: myStart.x, y: myStart.y, dx: 1, dy: 0 });
await sleep(100);
friend.emit('dash', { x: myStart.x, y: myStart.y, dx: 1, dy: 0 });
await sleep(400);
const friendAlive = selfRow?.[3] === 1;
check(
  'cooldown dash serveur respecté',
  friendAlive ? dashEvents.length === 1 : dashEvents.length === 0,
  'dashs=' + dashEvents.length + ' · vivant=' + friendAlive,
);

/* --- bonus autoritaires : un pickup finit par apparaître (fenêtre
       élargie : intervalle serveur 7,5–13 s, hors de la zone à risque) --- */
{
  const deadline = Date.now() + 20000;
  let seen = false;
  while (Date.now() < deadline && !seen) {
    if (lastSnap?.pickups?.length > 0 || pickupSpawns.length > 0) seen = true;
    else await sleep(300);
  }
  check('un bonus apparaît côté serveur', seen, `spawn events=${pickupSpawns.length}`);
}

/* --- événement d'arène (optionnel, ~17 s) --- */
if (WITH_EVENTS) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline && arenaEvents.length === 0) await sleep(300);
  check(
    "un événement d'arène est annoncé en ligne",
    arenaEvents.some((e) => e.type === 'arena-event'),
    JSON.stringify(arenaEvents[0] || null),
  );
}

host.disconnect();
friend.disconnect();
console.log(
  failures === 0 ? '\nSMOKE MULTI : TOUT PASSE ✅' : `\nSMOKE MULTI : ${failures} ÉCHEC(S) ❌`,
);
process.exit(failures === 0 ? 0 : 1);
