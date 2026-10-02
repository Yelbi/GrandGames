import type { PresetId } from '../../shared/types';
import type { SoloMove } from '../../shared/replay';
import { API_REACHABLE, apiBase } from './config';

/** Leaderboard needs the game server: always in dev, or when a WS URL is set. */
export const LEADERBOARD_REACHABLE: boolean = API_REACHABLE;

export interface LbEntry { rank: number; name: string; timeMs: number; date: string | null; }
export interface LbResponse { enabled: boolean; difficulty: PresetId; entries: LbEntry[]; error?: string }

export async function fetchTop(difficulty: PresetId, limit = 20, signal?: AbortSignal): Promise<LbResponse> {
  const res = await fetch(`${apiBase()}/api/leaderboard?difficulty=${difficulty}&limit=${limit}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as LbResponse;
}

export interface SoloTicket { ticket: string; seed: number; }

/**
 * Ask the server for a ranked-game ticket: the board seed plus a signature
 * that lets the server replay and verify the game later. Null when the
 * leaderboard is off or the server is unreachable (the game is then unranked).
 */
export async function requestTicket(difficulty: PresetId, signal?: AbortSignal): Promise<SoloTicket | null> {
  if (!LEADERBOARD_REACHABLE) return null;
  try {
    const res = await fetch(`${apiBase()}/api/solo/ticket`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ difficulty }),
      signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { enabled?: boolean; ticket?: string; seed?: number };
    return data.enabled && data.ticket && Number.isInteger(data.seed) ? { ticket: data.ticket, seed: data.seed! } : null;
  } catch {
    return null;
  }
}

export interface SubmitResult {
  ok: boolean;
  enabled?: boolean;
  improved?: boolean;
  rank?: number | null;
  timeMs?: number;
  /** Machine-readable rejection reason (NAME_TAKEN, TOO_FAST, …). */
  code?: string;
  error?: string;
}

/** Submit a won ranked game (ticket + move log) for server verification. Never throws. */
export async function submitScore(input: { ticket: string; moves: SoloMove[]; name: string; session: string | null }): Promise<SubmitResult> {
  try {
    const res = await fetch(`${apiBase()}/api/score`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: input.ticket, moves: input.moves, name: input.name, session: input.session ?? undefined }),
    });
    return (await res.json()) as SubmitResult;
  } catch {
    return { ok: false, error: 'No se pudo contactar con el servidor.' };
  }
}

/** Trade a Google id_token for our own session (reserves the player's name). */
export async function exchangeGoogleCredential(credential: string): Promise<string | null> {
  if (!API_REACHABLE) return null;
  try {
    const res = await fetch(`${apiBase()}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { session?: string };
    return data.session || null;
  } catch {
    return null;
  }
}
