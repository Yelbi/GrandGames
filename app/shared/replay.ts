/* ============================================================
   Buscaminas — solo-game replay (pure, shared)
   A ranked solo game is played on a server-issued seed while the
   client logs every action. The server re-runs that log with the
   SAME engine to confirm it really is a win, instead of trusting
   a bare "I won in N ms" from the client.
   ============================================================ */

import { chord, createState, reveal, toggleFlag } from './minesweeper';
import type { BoardSpec, PresetId } from './types';

export const MOVE_REVEAL = 0;
export const MOVE_FLAG = 1;
export const MOVE_CHORD = 2;
export type MoveKind = typeof MOVE_REVEAL | typeof MOVE_FLAG | typeof MOVE_CHORD;

/** [kind, row, col, ms since the first action of the game]. */
export type SoloMove = [kind: MoveKind, r: number, c: number, t: number];

/**
 * Fastest time the global leaderboard accepts per preset — world-record
 * territory, so no honest player is ever rejected, while a scripted "win"
 * can't claim an impossible time.
 */
export const SOLO_MIN_MS: Record<PresetId, number> = { facil: 1_000, medio: 5_000, dificil: 20_000 };

const MAX_TIME_MS = 24 * 60 * 60_000;

/** Generous cap on the log length (a real game needs far fewer actions). */
export function maxMoves(spec: BoardSpec): number {
  return spec.rows * spec.cols * 3;
}

export interface ReplayResult {
  /** The log is well-formed and consistent (it may still be a loss). */
  ok: boolean;
  won: boolean;
  /** Time of the winning action (ms since the first action). */
  timeMs: number;
  reason?: string;
}

const bad = (reason: string): ReplayResult => ({ ok: false, won: false, timeMs: 0, reason });

function isMove(m: unknown): m is SoloMove {
  if (!Array.isArray(m) || m.length !== 4) return false;
  const [k, r, c, t] = m as unknown[];
  return (k === MOVE_REVEAL || k === MOVE_FLAG || k === MOVE_CHORD)
    && Number.isInteger(r) && Number.isInteger(c)
    && Number.isInteger(t) && (t as number) >= 0 && (t as number) <= MAX_TIME_MS;
}

export function replaySolo(spec: BoardSpec, seed: number, moves: unknown): ReplayResult {
  if (!Array.isArray(moves) || moves.length === 0) return bad('sin jugadas');
  if (moves.length > maxMoves(spec)) return bad('demasiadas jugadas');

  const st = createState(spec.rows, spec.cols, spec.mines, true, seed);
  let lastT = 0;
  for (let i = 0; i < moves.length; i++) {
    const m: unknown = moves[i];
    if (!isMove(m)) return bad('jugada mal formada');
    const [kind, r, c, t] = m;
    if (t < lastT) return bad('el tiempo retrocede');
    lastT = t;
    // Anything after the game ended would make the final time ambiguous.
    if (st.status !== 'playing') return bad('jugadas después del final');
    if (kind === MOVE_REVEAL) reveal(st, r, c);
    else if (kind === MOVE_CHORD) chord(st, r, c);
    else toggleFlag(st, r, c);
  }
  return { ok: true, won: st.status === 'won', timeMs: lastT };
}
