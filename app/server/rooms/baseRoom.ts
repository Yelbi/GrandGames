/* ============================================================
   BaseRoom — what every two-player online room shares: seats,
   host, reconnect tokens, readiness and the lobby → playing →
   finished lifecycle. Each game's room extends it with its own
   board and rules; the hub (hub.ts) drives it over WebSocket.
   ============================================================ */

import type { WebSocket } from 'ws';
import { makeReconnectToken } from '../../shared/protocol';

export type RoomPhase = 'lobby' | 'playing' | 'finished';

export interface Seat<Slot> {
  ws: WebSocket;
  slot: Slot;
  name: string;
  connected: boolean;
  ready: boolean;
  isHost: boolean;
  /** Secret for reconnecting to this seat (unguessable). */
  token: string;
  /** Pending removal after an unexpected disconnect. */
  graceTimer: ReturnType<typeof setTimeout> | null;
}

/** What the hub should broadcast after a one-second timer step. */
export type SecondResult = 'tick' | 'game' | null;

export abstract class BaseRoom<Slot, P extends Seat<Slot> = Seat<Slot>> {
  phase: RoomPhase = 'lobby';
  readonly players = new Map<Slot, P>();

  constructor(readonly code: string, protected readonly slots: readonly Slot[]) {}

  /* ---- Seats ---- */

  get hostSlot(): Slot {
    for (const p of this.players.values()) if (p.isHost) return p.slot;
    return this.slots[0];
  }

  freeSlot(): Slot | null {
    return this.slots.find((s) => !this.players.has(s)) ?? null;
  }

  isEmpty(): boolean {
    return this.players.size === 0;
  }

  /** Seat a new player in the first free slot (the first one in is the host). */
  protected seat(ws: WebSocket, name: string, extra: Omit<P, keyof Seat<Slot>>): P | null {
    const slot = this.freeSlot();
    if (slot === null) return null;
    const player = {
      ws, slot,
      name: name || this.defaultName(slot),
      connected: true, ready: false, isHost: this.players.size === 0,
      token: makeReconnectToken(), graceTimer: null,
      ...extra,
    } as P;
    this.players.set(slot, player);
    return player;
  }

  removePlayer(slot: Slot): void {
    const p = this.players.get(slot);
    if (p?.graceTimer) clearTimeout(p.graceTimer);
    this.players.delete(slot);
    if (![...this.players.values()].some((pp) => pp.isHost)) {
      const next = this.players.values().next().value as P | undefined;
      if (next) next.isHost = true;
    }
  }

  playerByToken(token: string): P | null {
    if (!token) return null;
    for (const p of this.players.values()) if (p.token === token) return p;
    return null;
  }

  /** Every seat taken and connected. */
  allPresent(): boolean {
    return this.players.size === this.slots.length && [...this.players.values()].every((p) => p.connected);
  }

  everyoneReady(): boolean {
    return this.allPresent() && [...this.players.values()].every((p) => p.ready);
  }

  /** Toggle a player's "Listo". False when not allowed (nothing to broadcast). */
  setReady(slot: Slot, ready: boolean): boolean {
    const p = this.players.get(slot);
    if (!p) return false;
    p.ready = ready;
    return true;
  }

  /* ---- Game lifecycle (per game) ---- */

  /** Shown when the host presses start before everyone is ready. */
  notReadyMessage = 'Ambos jugadores deben estar listos.';

  protected abstract defaultName(slot: Slot): string;
  abstract start(): void;
  /** A player left mid-game: end the match in the other's favour. */
  abstract forfeit(slot: Slot): void;
  abstract resetToLobby(): void;

  /**
   * "Revancha" after a finished match. Default: back to the lobby (both mark
   * ready again). Returns what changed so the hub knows what to broadcast.
   */
  rematch(): 'lobby' | 'game' | null {
    if (this.phase !== 'finished') return null;
    this.resetToLobby();
    return 'lobby';
  }

  /** One second of game time while playing (turn clocks, elapsed time…). */
  onSecond(): SecondResult {
    return null;
  }

  /** Payload of the lightweight `tick` message. */
  tickPayload(): Record<string, unknown> {
    return {};
  }

  /* ---- Snapshots ---- */

  abstract snapshot(): { code: string; phase: RoomPhase } & object;
  /** The game as seen by `slot` (games with hidden info differ per player). */
  abstract gameSnapshot(slot: Slot): object;
}
