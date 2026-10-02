import { useMemo } from 'react';
import type { RvGameSnapshot, RvRoomSnapshot } from '../../shared/protocol';
import type { Player, SkinId } from '../../shared/reversi';
import { useGameSocket } from '../net/useGameSocket';
import type { GameSocketState } from '../net/useGameSocket';

/* Reversi online client — `rv:` messages on the shared game socket
   (connection, queue, reconnection: useGameSocket). */

export type { ConnStatus } from '../net/useGameSocket';
export type RvRoomState = GameSocketState<RvRoomSnapshot, RvGameSnapshot, Player>;

export interface RvRoomApi extends RvRoomState {
  createRoom: (name: string, skin: SkinId) => void;
  joinRoom: (code: string, name: string, skin: SkinId) => void;
  setSkin: (skin: SkinId) => void;
  setReady: (ready: boolean) => void;
  start: () => void;
  move: (i: number) => void;
  resign: () => void;
  rematch: () => void;
  leave: () => void;
  clearError: () => void;
}

/** Turn clock between full snapshots. */
const applyTick = (game: RvGameSnapshot, tick: Record<string, unknown>): RvGameSnapshot | null =>
  game.phase === 'playing' ? { ...game, timer: tick.timer as number } : null;

export function useReversiRoom(): RvRoomApi {
  const sock = useGameSocket<RvRoomSnapshot, RvGameSnapshot, Player>({ prefix: 'rv:', applyTick });
  const { send, enter } = sock;

  const actions = useMemo(() => ({
    createRoom: (name: string, skin: SkinId) => enter('create', { name, skin }),
    joinRoom: (code: string, name: string, skin: SkinId) => enter('join', { code: code.trim().toUpperCase(), name, skin }),
    setSkin: (skin: SkinId) => send('skin', { skin }),
    setReady: (ready: boolean) => send('ready', { ready }),
    start: () => send('start'),
    move: (i: number) => send('move', { i }),
    resign: () => send('resign'),
    rematch: () => send('rematch'),
  }), [send, enter]);

  return { ...sock, ...actions };
}
