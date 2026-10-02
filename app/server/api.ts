/* ============================================================
   HTTP API: health, leaderboard, ranked solo games and Google
   sign-in. Every route is rate-limited per real client IP.
   ============================================================ */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { PayloadTooLargeError, RateLimiter, clientIp, readBody, trustedHopsFromEnv } from './security';
import { getTop, leaderboardEnabled } from './leaderboard';
import { issueSession, issueTicket, verifyGoogleCredential } from './auth';
import { submitSoloScore } from './scoring';
import { randomSeed } from '../shared/minesweeper';
import { isPresetId } from '../shared/types';

const TRUSTED_HOPS = trustedHopsFromEnv();
const limiter = new RateLimiter(Number(process.env.RATE_LIMIT_PER_MIN) || 40, 60_000);
setInterval(() => limiter.prune(), 5 * 60_000).unref?.();

const SMALL_BODY = 4 * 1024;
/** A ranked game's move log (a hard board can take ~1–2k actions). */
const SCORE_BODY = 64 * 1024;

function cors(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function json(res: ServerResponse, status: number, body: unknown): void {
  cors(res);
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

/** Short, safe error reason for debugging (no token leakage). */
function errReason(e: unknown): string {
  return String((e instanceof Error ? e.message : e) ?? 'error').slice(0, 200);
}

async function readJson(req: IncomingMessage, limit: number): Promise<Record<string, unknown>> {
  const raw = await readBody(req, limit);
  const data: unknown = JSON.parse(raw || '{}');
  return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
}

export interface ApiStats { rooms: number; }

export async function handleHttp(req: IncomingMessage, res: ServerResponse, stats: () => ApiStats): Promise<void> {
  const url = new URL(req.url || '/', 'http://localhost');
  if (req.method === 'OPTIONS') { cors(res); res.writeHead(204); res.end(); return; }

  if (url.pathname === '/health' || url.pathname === '/') {
    return json(res, 200, { ok: true, ...stats(), leaderboard: leaderboardEnabled() });
  }

  const route = `${req.method} ${url.pathname}`;
  const known = ['GET /api/leaderboard', 'POST /api/solo/ticket', 'POST /api/score', 'POST /api/auth/google'];
  if (!known.includes(route)) { cors(res); res.writeHead(404); res.end(); return; }
  if (limiter.hit(clientIp(req, TRUSTED_HOPS))) return json(res, 429, { error: 'Demasiadas peticiones.' });

  try {
    switch (route) {
      case 'GET /api/leaderboard': {
        const difficulty = url.searchParams.get('difficulty') || '';
        if (!isPresetId(difficulty)) return json(res, 400, { error: 'Dificultad no válida.' });
        if (!leaderboardEnabled()) return json(res, 200, { enabled: false, difficulty, entries: [] });
        const limit = Number(url.searchParams.get('limit')) || 20;
        return json(res, 200, { enabled: true, difficulty, entries: await getTop(difficulty, limit) });
      }

      case 'POST /api/solo/ticket': {
        const body = await readJson(req, SMALL_BODY);
        if (!isPresetId(body.difficulty)) return json(res, 400, { error: 'Dificultad no válida.' });
        if (!leaderboardEnabled()) return json(res, 200, { enabled: false });
        const seed = randomSeed();
        return json(res, 200, { enabled: true, seed, ticket: issueTicket(body.difficulty, seed) });
      }

      case 'POST /api/score': {
        const result = await submitSoloScore(await readJson(req, SCORE_BODY));
        return json(res, result.status, result.body);
      }

      case 'POST /api/auth/google': {
        const body = await readJson(req, 16 * 1024);
        const who = await verifyGoogleCredential(body.credential);
        if (!who) return json(res, 401, { error: 'No se pudo verificar la cuenta de Google.' });
        return json(res, 200, { session: issueSession(who.sub), name: who.name });
      }
    }
  } catch (e) {
    if (e instanceof PayloadTooLargeError) return json(res, 413, { error: 'Petición demasiado grande.' });
    if (e instanceof SyntaxError) return json(res, 400, { error: 'JSON no válido.' });
    console.error(route, e);
    return json(res, 502, { ok: false, error: 'Error con el servicio de clasificación.', reason: errReason(e) });
  }
}
