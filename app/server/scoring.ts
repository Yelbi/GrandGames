/* ============================================================
   Leaderboard admission. Nothing reaches the global ranking on
   the client's word alone:
   - solo: a server ticket + the full move log, replayed on the
     ticket's seed (must be a real win, above the difficulty's
     minimum time and within the real time since the ticket);
   - versus: timed by the authoritative room itself.
   Both paths enforce Google name ownership.
   ============================================================ */

import { verifySession, verifyTicket } from './auth';
import { checkName, claimName, claimTicket, leaderboardEnabled, sanitizeName, submitScore } from './leaderboard';
import { SOLO_MIN_MS, replaySolo } from '../shared/replay';
import { resolveSpec } from '../shared/types';
import type { PresetId } from '../shared/types';

/** Leeway between the client's clock and ours (network + timer granularity). */
const CLOCK_SLACK_MS = 1_500;
const USED_TICKET_TTL_S = 4 * 60 * 60;

export interface ApiResult { status: number; body: Record<string, unknown>; }

const fail = (status: number, code: string, error: string): ApiResult =>
  ({ status, body: { ok: false, code, error } });

const NAME_ERRORS: Record<'taken' | 'limit', ApiResult> = {
  taken: fail(403, 'NAME_TAKEN', 'Ese nombre pertenece a otra cuenta de Google. Elige otro nombre.'),
  limit: fail(403, 'NAME_LIMIT', 'Tu cuenta ya reservó el máximo de nombres (3).'),
};

export async function submitSoloScore(input: unknown, now = Date.now()): Promise<ApiResult> {
  if (!leaderboardEnabled()) return { status: 200, body: { ok: false, enabled: false } };
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;

  const ticket = verifyTicket(body.ticket);
  if (!ticket) return fail(400, 'BAD_TICKET', 'Partida no válida para la clasificación.');

  const replay = replaySolo(resolveSpec(ticket.difficulty), ticket.seed, body.moves);
  if (!replay.ok) return fail(400, 'BAD_MOVES', 'El registro de la partida no es válido.');
  if (!replay.won) return fail(400, 'NOT_WON', 'Esa partida no terminó en victoria.');
  if (replay.timeMs < SOLO_MIN_MS[ticket.difficulty]) return fail(400, 'TOO_FAST', 'Tiempo imposible para esta dificultad.');
  if (replay.timeMs > now - ticket.issuedAt + CLOCK_SLACK_MS) {
    return fail(400, 'CLOCK', 'El tiempo no cuadra con el reloj del servidor.');
  }

  const owner = verifySession(body.session);
  const name = sanitizeName(body.name);
  const check = await checkName(name, owner);
  if (check !== 'ok') return NAME_ERRORS[check];

  if (!(await claimTicket(ticket.id, USED_TICKET_TTL_S))) {
    return fail(409, 'USED_TICKET', 'Esta partida ya se envió.');
  }
  await claimName(name, owner);
  const res = await submitScore(ticket.difficulty, name, replay.timeMs);
  return { status: 200, body: { enabled: true, ...res, timeMs: replay.timeMs } };
}

/** A versus win timed by the server. Skipped silently when the name isn't the winner's to use. */
export async function submitVersusScore(difficulty: PresetId, nameRaw: string, timeMs: number, owner: string | null): Promise<void> {
  if (!leaderboardEnabled()) return;
  const name = sanitizeName(nameRaw);
  if ((await checkName(name, owner)) !== 'ok') return;
  await claimName(name, owner);
  await submitScore(difficulty, name, timeMs);
}
