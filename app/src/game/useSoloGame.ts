import { useCallback, useEffect, useRef, useState } from 'react';
import {
  chord as chordFn,
  createState,
  flagAllMines,
  flagsRemaining,
  projectBoard,
  reveal as revealFn,
  revealAllMines,
  toggleFlag,
} from '../../shared/minesweeper';
import { MOVE_CHORD, MOVE_FLAG, MOVE_REVEAL } from '../../shared/replay';
import type { MoveKind, SoloMove } from '../../shared/replay';
import type { BoardView, GameState, GameStatus, ResolvedSpec } from '../../shared/types';

interface Snap {
  board: BoardView;
  status: GameStatus;
  flagsRemaining: number;
  revealed: number;
}

export interface SoloApi {
  round: number;
  board: BoardView;
  status: GameStatus;
  flagsRemaining: number;
  revealed: number;
  elapsedMs: number;
  bestMs: number | null;
  /** True only when the game just won AND beat the previous best time. */
  newRecord: boolean;
  reveal: (r: number, c: number) => void;
  flag: (r: number, c: number) => void;
  chord: (r: number, c: number) => void;
  reset: () => void;
  /**
   * Use a server-issued seed for this round's mines (ranked game). Only works
   * before the first reveal places the mines; returns whether it applied.
   */
  seedBoard: (seed: number) => boolean;
  /** Every effective action of the round, for server-side verification. */
  getMoves: () => SoloMove[];
}

function build(st: GameState): Snap {
  return {
    // Reveal mines only on a loss; on a win, leave them (correct flags stay flags).
    board: projectBoard(st, st.status === 'lost'),
    status: st.status,
    flagsRemaining: flagsRemaining(st),
    revealed: st.revealed,
  };
}

function readBest(key: string | null): number | null {
  if (!key) return null;
  try {
    const v = localStorage.getItem(`buscaminas.best.${key}`);
    return v ? Number(v) : null;
  } catch {
    return null;
  }
}
function writeBest(key: string, ms: number): void {
  try { localStorage.setItem(`buscaminas.best.${key}`, String(ms)); } catch { /* ignore */ }
}

function freshState(spec: ResolvedSpec): GameState {
  return createState(spec.rows, spec.cols, spec.mines, true);
}

/**
 * Solo game state machine. `spec` resolves the board dimensions (supports the
 * custom difficulty); `bestKey` is the localStorage suffix for best time, or
 * null to disable persistence (e.g. for custom boards).
 */
export function useSoloGame(spec: ResolvedSpec, bestKey: string | null): SoloApi {
  const specRef = useRef(spec);
  specRef.current = spec;

  // Lazily created: `useRef(freshState(spec))` would build (and throw away) a
  // whole board on every render — i.e. on every 200 ms timer tick.
  const stateRef = useRef<GameState | null>(null);
  if (stateRef.current === null) stateRef.current = freshState(spec);
  const movesRef = useRef<SoloMove[]>([]);
  const [snap, setSnap] = useState<Snap>(() => build(stateRef.current!));
  const [started, setStarted] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [bestMs, setBestMs] = useState<number | null>(() => readBest(bestKey));
  const [newRecord, setNewRecord] = useState(false);
  const [round, setRound] = useState(0);
  const startRef = useRef<number | null>(null);

  const commit = useCallback(() => setSnap(build(stateRef.current!)), []);

  const reset = useCallback(() => {
    stateRef.current = freshState(specRef.current);
    movesRef.current = [];
    startRef.current = null;
    setStarted(false);
    setElapsedMs(0);
    setNewRecord(false);
    setBestMs(readBest(bestKey));
    setSnap(build(stateRef.current));
    setRound((n) => n + 1);
  }, [bestKey]);

  /** Start the clock on the first action; returns ms since it started. */
  const clock = useCallback((now: number): number => {
    if (startRef.current == null) {
      startRef.current = now;
      setStarted(true);
    }
    return now - startRef.current;
  }, []);

  const record = (kind: MoveKind, r: number, c: number, t: number) => {
    movesRef.current.push([kind, r, c, t]);
  };

  /** `t` is the same timestamp logged for the final move, so the time shown,
      the local record and the one the server replays are identical. */
  const finalizeIfOver = useCallback((t: number) => {
    const st = stateRef.current!;
    if (st.status === 'playing') return;
    setElapsedMs(t);
    if (st.status === 'lost') revealAllMines(st);
    if (st.status === 'won') {
      flagAllMines(st);
      const prev = bestKey ? readBest(bestKey) : null;
      const beat = bestKey != null && (prev == null || t < prev);
      if (beat) { writeBest(bestKey!, t); setBestMs(t); }
      setNewRecord(beat);
    }
  }, [bestKey]);

  const reveal = useCallback((r: number, c: number) => {
    const st = stateRef.current!;
    if (st.status !== 'playing') return;
    const t = clock(Date.now());
    const res = revealFn(st, r, c, null);
    if (!res.changed) return;
    record(MOVE_REVEAL, r, c, t);
    finalizeIfOver(t);
    commit();
  }, [clock, finalizeIfOver, commit]);

  const chord = useCallback((r: number, c: number) => {
    const st = stateRef.current!;
    if (st.status !== 'playing') return;
    const t = clock(Date.now());
    const res = chordFn(st, r, c, null);
    if (!res.changed) return;
    record(MOVE_CHORD, r, c, t);
    finalizeIfOver(t);
    commit();
  }, [clock, finalizeIfOver, commit]);

  const flag = useCallback((r: number, c: number) => {
    const st = stateRef.current!;
    if (st.status !== 'playing') return;
    const t = clock(Date.now());
    if (toggleFlag(st, r, c, null) === null) return;
    record(MOVE_FLAG, r, c, t);
    commit();
  }, [clock, commit]);

  const seedBoard = useCallback((seed: number): boolean => {
    const st = stateRef.current!;
    if (st.started) return false; // mines already placed with a local seed
    st.seed = seed;
    return true;
  }, []);

  const getMoves = useCallback(() => movesRef.current.slice(), []);

  // Live timer while playing. Polls often (so the display is never late) but
  // only commits when the shown second changes: 1 re-render/s instead of 5.
  useEffect(() => {
    if (snap.status !== 'playing' || !started) return;
    const id = setInterval(() => {
      if (startRef.current == null) return;
      const t = Date.now() - startRef.current;
      setElapsedMs((prev) => (Math.floor(prev / 1000) === Math.floor(t / 1000) ? prev : t));
    }, 200);
    return () => clearInterval(id);
  }, [snap.status, started]);

  return {
    round,
    board: snap.board,
    status: snap.status,
    flagsRemaining: snap.flagsRemaining,
    revealed: snap.revealed,
    elapsedMs,
    bestMs,
    newRecord,
    reveal, flag, chord, reset, seedBoard, getMoves,
  };
}
