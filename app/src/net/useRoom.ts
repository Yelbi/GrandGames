import { useMemo } from 'react';
import type { GameSnapshot, RoomSnapshot } from '../../shared/protocol';
import type { BoardSpec, DifficultyId, GameMode, PlayerSlotId } from '../../shared/types';
import { useGameSocket } from './useGameSocket';
import type { GameSocketState } from './useGameSocket';

/* Buscaminas online client (co-op / versus): un-prefixed messages on the
   shared game socket (connection, queue, reconnection: useGameSocket). */

export type { ConnStatus } from './useGameSocket';
export type RoomState = GameSocketState<RoomSnapshot, GameSnapshot, PlayerSlotId>;

export interface RoomApi extends RoomState {
  /** `auth`: session of a Google sign-in, so a versus win is credited to that account. */
  createRoom: (mode: GameMode, difficulty: DifficultyId, name: string, custom?: BoardSpec, auth?: string | null) => void;
  joinRoom: (code: string, name: string, auth?: string | null) => void;
  setReady: (ready: boolean) => void;
  start: () => void;
  reveal: (r: number, c: number) => void;
  flag: (r: number, c: number) => void;
  chord: (r: number, c: number) => void;
  rematch: () => void;
  leave: () => void;
  clearError: () => void;
}

/** Clock-only update between full snapshots. */
const applyTick = (game: GameSnapshot, tick: Record<string, unknown>): GameSnapshot | null =>
  game.phase === 'playing' ? { ...game, elapsedMs: tick.elapsedMs as number } : null;

export function useRoom(): RoomApi {
  const sock = useGameSocket<RoomSnapshot, GameSnapshot, PlayerSlotId>({ prefix: '', applyTick });
  const { send, enter } = sock;

  const actions = useMemo(() => ({
    createRoom: (mode: GameMode, difficulty: DifficultyId, name: string, custom?: BoardSpec, auth?: string | null) =>
      enter('create', { mode, difficulty, name, custom, auth: auth ?? undefined }),
    joinRoom: (code: string, name: string, auth?: string | null) =>
      enter('join', { code: code.trim().toUpperCase(), name, auth: auth ?? undefined }),
    setReady: (ready: boolean) => send('ready', { ready }),
    start: () => send('start'),
    reveal: (r: number, c: number) => send('reveal', { r, c }),
    flag: (r: number, c: number) => send('flag', { r, c }),
    chord: (r: number, c: number) => send('chord', { r, c }),
    rematch: () => send('rematch'),
  }), [send, enter]);

  return { ...sock, ...actions };
}
