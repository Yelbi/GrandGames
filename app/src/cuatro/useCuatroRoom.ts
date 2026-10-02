import { useMemo } from 'react';
import type { C4GameSnapshot, C4RoomSnapshot } from '../../shared/protocol';
import type { Player } from '../../shared/cuatro';
import { useGameSocket } from '../net/useGameSocket';
import type { GameSocketState } from '../net/useGameSocket';

/* 4 en línea online client — `c4:` messages on the shared game socket
   (connection, queue, reconnection: useGameSocket). */

export type { ConnStatus } from '../net/useGameSocket';
export type C4RoomState = GameSocketState<C4RoomSnapshot, C4GameSnapshot, Player>;

export interface C4RoomApi extends C4RoomState {
  createRoom: (name: string, bestOf: number) => void;
  joinRoom: (code: string, name: string) => void;
  setReady: (ready: boolean) => void;
  start: () => void;
  drop: (col: number) => void;
  next: () => void;
  rematch: () => void;
  leave: () => void;
  clearError: () => void;
}

/** Turn clock while playing; the next-round countdown on the round-over screen. */
const applyTick = (game: C4GameSnapshot, tick: Record<string, unknown>): C4GameSnapshot | null =>
  game.phase !== 'matchover' ? { ...game, timer: tick.timer as number } : null;

export function useCuatroRoom(): C4RoomApi {
  const sock = useGameSocket<C4RoomSnapshot, C4GameSnapshot, Player>({ prefix: 'c4:', applyTick });
  const { send, enter } = sock;

  const actions = useMemo(() => ({
    createRoom: (name: string, bestOf: number) => enter('create', { name, bestOf }),
    joinRoom: (code: string, name: string) => enter('join', { code: code.trim().toUpperCase(), name }),
    setReady: (ready: boolean) => send('ready', { ready }),
    start: () => send('start'),
    drop: (col: number) => send('drop', { col }),
    next: () => send('next'),
    rematch: () => send('rematch'),
  }), [send, enter]);

  return { ...sock, ...actions };
}
