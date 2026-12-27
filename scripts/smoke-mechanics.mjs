/**
 * Smoke-test des mécaniques souris en multijoueur réel (WS).
 *
 * Prérequis : serveur démarré avec le code à jour
 *   (npm run build && npm start)
 *   node scripts/smoke-mechanics.mjs
 *   BOOM_URL=http://127.0.0.1:3000 node scripts/smoke-mechanics.mjs
 *
 * Vérifie côté serveur autoritaire : impulsion chargée (charge mesurée
 * serveur + repli payload clampé + cooldown respecté), pose de mine et
 * détonation à l'approche, canalisation de vortex (drapeau snapshot).
 */

import { WebSocket } from 'ws';

const BASE = process.env.BOOM_URL || 'http://127.0.0.1:3000';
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

/* Dernière ligne de snapshot pour un joueur (ou null). */
function snapRow(socket, id) {
  return new Promise((resolve) => {
    let done = false;
    const handler = (snap) => {
      const row = (snap?.p || []).find((r) => r[0] === id);
      if (row) {
        done = true;
        socket.off('match:snap', handler);
        resolve(row);
      }
    };
    socket.on('match:snap', handler);
    setTimeout(() => {
      if (!done) {
        socket.off('match:snap', handler);
        resolve(null);
      }
    }, 3000);
  });
}

const host = connect('host');
const friend = connect('friend');
await Promise.all([waitFor(host, 'connect', 8000), waitFor(friend, 'connect', 8000)]);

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
friend.emit('room:join', { code: roomState.code, profile: profile('Friend') });
await waitFor(friend, 'room:state', 8000, (p) => p?.players?.length === 2);
host.emit('room:start');
const start = await waitFor(host, 'match:start', 10000);
check('match démarré', !!start);

const hostRow = await snapRow(host, host.id);
const friendRow = await snapRow(friend, friend.id);
check(
  'snapshots reçus (lignes étendues ≥ 8 champs)',
  !!hostRow && hostRow.length >= 8,
  `row=${hostRow}`,
);

/* --- 1. Impulsion chargée via payload clampé (repli serveur) --- */
const dashPromise = waitFor(friend, 'match:dash', 4000, (p) => p?.id === host.id);
host.emit('dash', { x: hostRow[1], y: hostRow[2], dx: 1, dy: 0, chargeMs: 900 });
const dash1 = await dashPromise.catch(() => null);
check('dash chargé (payload) : charge = 100 %', dash1?.charge === 1, `charge=${dash1?.charge}`);
check(
  'dash chargé (payload) : rayon ×1,35',
  dash1?.radius === Math.round(195 * 1.35),
  `radius=${dash1?.radius}`,
);

/* Cooldown : un second dash immédiat doit être refusé */
let secondDash = null;
const secondPromise = waitFor(host, 'match:dash', 1200, (p) => p?.id === host.id)
  .then((p) => {
    secondDash = p;
  })
  .catch(() => {});
host.emit('dash', { x: hostRow[1], y: hostRow[2], dx: 1, dy: 0, chargeMs: 900 });
await secondPromise;
check('cooldown serveur : second dash refusé', secondDash === null);

/* --- 2. Impulsion chargée mesurée par le serveur (charge-start) --- */
const dash2Promise = waitFor(host, 'match:dash', 5000, (p) => p?.id === friend.id);
friend.emit('charge-start');
await sleep(1000);
friend.emit('dash', { x: friendRow[1], y: friendRow[2], dx: 0, dy: 1, chargeMs: 0 });
const dash2 = await dash2Promise.catch(() => null);
check(
  'dash chargé (mesure serveur) : charge ≥ 90 %',
  dash2 && dash2.charge >= 0.9,
  `charge=${dash2?.charge}`,
);

/* --- 3. Vortex : drapeau snapshot on/off --- */
friend.emit('vortex', { on: true });
await sleep(450);
const rowOn = await snapRow(host, friend.id);
check('vortex actif dans le snapshot [7]=1', rowOn?.[7] === 1, `flag=${rowOn?.[7]}`);
friend.emit('vortex', { on: false });
await sleep(450);
const rowOff = await snapRow(host, friend.id);
check('vortex arrêté dans le snapshot [7]=0', rowOff?.[7] === 0, `flag=${rowOff?.[7]}`);

/* --- 4. Mine : pose diffusée puis détonation (le poseur est dessus) --- */
const minePromise = waitFor(friend, 'match:mine', 4000, (p) => p?.ownerId === host.id);
host.emit('mine');
const mine = await minePromise.catch(() => null);
check('mine posée et diffusée', !!mine?.id, `id=${mine?.id}`);
const boomPromise = waitFor(
  friend,
  'match:mine-boom',
  6000,
  (p) => p?.ownerId === host.id && !p?.expired,
);
const boom = await boomPromise.catch(() => null);
check(
  'mine détonée à l’approche (poseur debout dessus)',
  !!boom,
  boom ? `en (${boom.x}, ${boom.y})` : 'timeout',
);

host.disconnect();
friend.disconnect();
console.log(
  failures === 0
    ? '\nSMOKE MÉCANIQUES : TOUT PASSE ✅'
    : `\nSMOKE MÉCANIQUES : ${failures} ÉCHEC(S) ❌`,
);
process.exit(failures === 0 ? 0 : 1);
