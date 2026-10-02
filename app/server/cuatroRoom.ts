/* ============================================================
   4 en línea — authoritative online room (server-side)
   Owns the board and validates every drop. p1 = red = host (moves
   first each round), p2 = yellow = joiner. Best-of-N series with a
   per-turn timer. Same shared engine as solo play. Seats, host and
   lifecycle come from BaseRoom.
   ============================================================ */

import type { WebSocket } from 'ws';
import { drop as dropFn, emptyBoard, other, validCols } from '../shared/cuatro';
import type { Board, Player } from '../shared/cuatro';
import type { C4GameSnapshot, C4PlayerInfo, C4RoomSnapshot } from '../shared/protocol';
import { BaseRoom } from './rooms/baseRoom';
import type { Seat, SecondResult } from './rooms/baseRoom';

const SLOTS: Player[] = [1, 2];
export const C4_TURN_SECONDS = 30;
/** Round-over screen: both players press "Siguiente", or it advances alone after this. */
export const C4_NEXT_SECONDS = 12;

export type C4Player = Seat<Player>;

type GamePhase = 'playing' | 'roundover' | 'matchover';

export class CuatroRoom extends BaseRoom<Player, C4Player> {
  bestOf: number;

  board: Board = emptyBoard();
  turn: Player = 1;
  round = 1;
  starter: Player = 1;
  scores = { p1: 0, p2: 0 };
  timer = C4_TURN_SECONDS;
  last: { col: number; row: number; by: Player } | null = null;
  roundResult: { winner: 0 | Player; line: number[] } | null = null;
  matchWinner: Player | null = null;
  gamePhase: GamePhase = 'playing';
  /** Who pressed "Siguiente ronda" on the current round-over screen. */
  nextVotes = new Set<Player>();

  notReadyMessage = 'Ambos deben estar listos.';

  constructor(code: string, bestOf: number) {
    super(code, SLOTS);
    this.bestOf = bestOf === 1 || bestOf === 3 || bestOf === 5 ? bestOf : 3;
  }

  protected defaultName(slot: Player): string {
    return slot === 1 ? 'Rojas' : 'Amarillas';
  }

  addPlayer(ws: WebSocket, name: string): C4Player | null {
    return this.seat(ws, name, {});
  }

  private need(): number { return Math.ceil(this.bestOf / 2); }

  private resetBoard(starter: Player): void {
    this.board = emptyBoard();
    this.turn = starter;
    this.timer = C4_TURN_SECONDS;
    this.last = null;
    this.roundResult = null;
    this.gamePhase = 'playing';
    this.nextVotes.clear();
  }

  start(): void {
    this.scores = { p1: 0, p2: 0 };
    this.round = 1;
    this.starter = 1;
    this.matchWinner = null;
    this.phase = 'playing';
    for (const p of this.players.values()) p.ready = false;
    this.resetBoard(1);
  }

  resetToLobby(): void {
    this.phase = 'lobby';
    this.matchWinner = null;
    this.scores = { p1: 0, p2: 0 };
    this.round = 1;
    for (const p of this.players.values()) p.ready = false;
    this.resetBoard(1);
  }

  /** Apply a drop. Returns true if state changed (→ broadcast). */
  applyDrop(slot: Player, col: number): boolean {
    if (this.phase !== 'playing' || this.gamePhase !== 'playing' || slot !== this.turn) return false;
    const res = dropFn(this.board, col, slot);
    if (!res) return false;
    this.board = res.board;
    this.last = { col: res.col, row: res.row, by: slot };
    this.timer = C4_TURN_SECONDS;

    if (res.line || res.full) {
      const winner: 0 | Player = res.line ? slot : 0;
      if (winner === 1) this.scores.p1++;
      else if (winner === 2) this.scores.p2++;
      this.roundResult = { winner, line: res.line ?? [] };
      if (this.scores.p1 >= this.need() || this.scores.p2 >= this.need()) {
        this.gamePhase = 'matchover';
        this.phase = 'finished';
        this.matchWinner = this.scores.p1 > this.scores.p2 ? 1 : this.scores.p2 > this.scores.p1 ? 2 : null;
      } else {
        this.gamePhase = 'roundover';
        this.nextVotes.clear();
        this.timer = C4_NEXT_SECONDS;
      }
    } else {
      this.turn = other(slot);
    }
    return true;
  }

  /** Advance to the next round (alternating starter). */
  private nextRound(): boolean {
    if (this.gamePhase !== 'roundover') return false;
    this.round++;
    this.starter = other(this.starter);
    this.resetBoard(this.starter);
    return true;
  }

  /**
   * A player presses "Siguiente ronda". The round only advances once BOTH have
   * — so nobody can skip the other's result screen. Returns true when the
   * state changed (→ broadcast).
   */
  voteNext(slot: Player): boolean {
    if (this.phase !== 'playing' || this.gamePhase !== 'roundover' || this.nextVotes.has(slot)) return false;
    this.nextVotes.add(slot);
    if (SLOTS.every((s) => this.nextVotes.has(s))) this.nextRound();
    return true;
  }

  /** One second of the round-over countdown; true when it advanced the round. */
  tickRoundover(): boolean {
    if (this.phase !== 'playing' || this.gamePhase !== 'roundover') return false;
    if (this.timer > 1) { this.timer -= 1; return false; }
    return this.nextRound();
  }

  /** New match straight away after a decided series (the hub only calls this
      with both players present; otherwise the room goes back to the lobby). */
  rematch(): 'game' | null {
    if (this.gamePhase !== 'matchover') return null;
    this.scores = { p1: 0, p2: 0 };
    this.round = 1;
    this.starter = 1;
    this.matchWinner = null;
    this.phase = 'playing';
    this.resetBoard(1);
    return 'game';
  }

  /** Per-turn countdown (timeout → random legal drop), or the round-over countdown. */
  onSecond(): SecondResult {
    if (this.gamePhase === 'roundover') return this.tickRoundover() ? 'game' : 'tick';
    if (this.gamePhase !== 'playing') return null;
    if (this.timer > 1) { this.timer -= 1; return 'tick'; }
    // A successful drop already set the right clock (next turn, or the
    // round-over countdown if it ended the round): only reset when none was possible.
    const changed = this.timeoutMove();
    if (!changed) this.timer = C4_TURN_SECONDS;
    return changed ? 'game' : 'tick';
  }

  tickPayload(): Record<string, unknown> {
    return { timer: this.timer };
  }

  forfeit(slot: Player): void {
    this.finishByForfeit(slot);
  }

  /** On a turn timeout, auto-drop a random legal column. */
  timeoutMove(): boolean {
    if (this.phase !== 'playing' || this.gamePhase !== 'playing') return false;
    const v = validCols(this.board);
    if (!v.length) return false;
    return this.applyDrop(this.turn, v[(Math.random() * v.length) | 0]);
  }

  /** A player leaves/resigns mid-match → the other wins the series. */
  finishByForfeit(loser: Player): void {
    if (this.phase === 'lobby') return;
    this.gamePhase = 'matchover';
    this.phase = 'finished';
    this.matchWinner = other(loser);
    this.roundResult = null;
  }

  snapshot(): C4RoomSnapshot {
    const players: C4PlayerInfo[] = SLOTS.filter((s) => this.players.has(s)).map((s) => {
      const p = this.players.get(s)!;
      return { slot: p.slot, name: p.name, connected: p.connected, ready: p.ready, isHost: p.isHost };
    });
    return { code: this.code, phase: this.phase, hostSlot: this.hostSlot, bestOf: this.bestOf, players };
  }

  gameSnapshot(): C4GameSnapshot {
    return {
      phase: this.gamePhase,
      board: this.board,
      turn: this.turn,
      round: this.round,
      scores: this.scores,
      bestOf: this.bestOf,
      timer: this.timer,
      turnSeconds: C4_TURN_SECONDS,
      last: this.last,
      roundResult: this.roundResult ?? undefined,
      matchWinner: this.gamePhase === 'matchover' ? this.matchWinner : undefined,
      nextVotes: SLOTS.filter((s) => this.nextVotes.has(s)),
      nextSeconds: C4_NEXT_SECONDS,
    };
  }
}
