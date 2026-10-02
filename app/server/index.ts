/* ============================================================
   GrandGames — realtime game server
   One small authoritative WebSocket server for every online game
   (Buscaminas co-op/versus, Reversi, 4 en línea…), plus the HTTP
   API (health, leaderboard, sign-in). Each game is a hub listed in
   games.ts; solo play runs on the client and never reaches here.
   Run with: npm run dev:server  (or npm run server)
   ============================================================ */

// Load app/.env (if present) BEFORE anything reads process.env — e.g. the
// leaderboard's UPSTASH_* vars. Existing real env vars (Render) always win, and
// a missing .env is a harmless no-op, so this is safe in production.
import 'dotenv/config';
import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { handleHttp } from './api';
import { clientIp, trustedHopsFromEnv } from './security';
import { setIp } from './connInfo';
import { GAME_HUBS, hubFor } from './games';

const PORT = Number(process.env.PORT) || 8787;
const TRUSTED_HOPS = trustedHopsFromEnv();

const httpServer = createServer((req, res) => {
  const rooms = GAME_HUBS.reduce((n, h) => n + h.roomCount(), 0);
  handleHttp(req, res, () => ({ rooms })).catch((e) => {
    console.error('http error', e);
    if (!res.headersSent) { res.writeHead(500); res.end(); }
  });
});

// Optional origin allow-list. Set ALLOWED_ORIGINS (comma-separated, e.g.
// "https://buscaminas.vercel.app") in production to reject other origins.
// Left unset in dev/demo so the Vite proxy and local testing keep working.
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',').map((s) => s.trim()).filter(Boolean);

// Client messages are tiny JSON (a name + coordinates at most) — cap the frame
// size so a hostile client can't buffer megabytes server-side.
const wss = new WebSocketServer({ server: httpServer, maxPayload: 4 * 1024 });

// Per-socket message budget: gameplay is human clicks, so this is generous.
// Messages over budget are silently dropped until the window resets.
const MSG_WINDOW_MS = 4_000;
const MSG_MAX_PER_WINDOW = 100;
const msgBudget = new WeakMap<WebSocket, { count: number; resetAt: number }>();
function overMessageBudget(ws: WebSocket): boolean {
  const now = Date.now();
  let b = msgBudget.get(ws);
  if (!b || now >= b.resetAt) {
    b = { count: 0, resetAt: now + MSG_WINDOW_MS };
    msgBudget.set(ws, b);
  }
  b.count++;
  return b.count > MSG_MAX_PER_WINDOW;
}

function parse(raw: string): ({ t: string } & Record<string, unknown>) | null {
  try {
    const msg: unknown = JSON.parse(raw);
    return msg && typeof msg === 'object' && typeof (msg as { t?: unknown }).t === 'string'
      ? (msg as { t: string } & Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** A socket is gone: every game frees (or holds, for reconnection) its seat. */
function dropEverywhere(ws: WebSocket): void {
  for (const hub of GAME_HUBS) hub.drop(ws, true);
}

// Heartbeat: detect half-open sockets and terminate them (→ close → grace).
const alive = new WeakMap<WebSocket, boolean>();

wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
  // Origin check (replaces the deprecated `verifyClient` option).
  if (allowedOrigins.length) {
    const origin = req.headers.origin || '';
    if (!allowedOrigins.includes(origin)) { ws.close(1008, 'origin not allowed'); return; }
  }
  setIp(ws, clientIp(req, TRUSTED_HOPS));
  alive.set(ws, true);
  ws.on('pong', () => alive.set(ws, true));
  ws.on('message', (data) => {
    if (overMessageBudget(ws)) return;
    const msg = parse(data.toString());
    if (!msg) return;
    if (msg.t === 'ping') { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ t: 'pong' })); return; }
    const hub = hubFor(msg.t);
    if (!hub) return;
    try {
      hub.handle(ws, msg);
    } catch (e) {
      console.error('handler error', e);
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ t: `${hub.prefix}error`, message: 'Error interno del servidor.' }));
    }
  });
  ws.on('close', () => dropEverywhere(ws));
  ws.on('error', () => dropEverywhere(ws));
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (alive.get(ws) === false) { ws.terminate(); continue; }
    alive.set(ws, false);
    try { ws.ping(); } catch { /* ignore */ }
  }
}, 30_000);
wss.on('close', () => clearInterval(heartbeat));

httpServer.listen(PORT, () => {
  console.log(`[grandgames] servidor de juego en ws://localhost:${PORT}`);
});
