/* ============================================================
   Reversi — authoritative online room (server-side)
   Owns the board and validates every move. The same shared engine
   runs here as in solo play, so behavior is identical. Seats, host
   and lifecycle come from BaseRoom.

   Board cells hold the SEAT (p1 = host, p2 = joiner) that owns each
   disc; `black` is the seat playing black, which moves first. It
   alternates between the matches of a room, so nobody keeps the
   first move forever.
   ============================================================ */

import type { WebSocket } from 'ws';
import { applyMove, initialBoard, other, scores, validMoves, winner } from '../shared/reversi';
import type { Board, Player, SkinId } from '../shared/reversi';
import type { RvEndKind, RvGameResult, RvGameSnapshot, RvLastMove, RvPlayerInfo, RvRoomSnapshot } from '../shared/protocol';
import { BaseRoom } from './rooms/baseRoom';
import type { Seat, SecondResult } from './rooms/baseRoom';

const SLOTS: Player[] = ['p1', 'p2'];
export const RV_TURN_SECONDS = 30;
/** Turns in a row a player may let the clock run out before losing the match. */
export const RV_MAX_TIMEOUTS = 2;

/** Neutral wording for clients that don't know `kind` (older builds). */
const REASON: Record<RvEndKind, string> = {
  full: 'Tablero completo.',
  nomoves: 'Sin jugadas posibles para ninguno.',
  resign: 'Abandono.',
  left: 'Un jugador salió de la sala.',
  timeout: 'Tiempo agotado dos turnos seguidos.',
};

export interface RvPlayer extends Seat<Player> {
  skin: SkinId | null;
}

export class ReversiRoom extends BaseRoom<Player, RvPlayer> {
  /** Seat playing black in the current match. */
  black: Player = 'p1';
  /** Seat that will play black in the next one. */
  private nextBlack: Player = 'p1';
  board: Board = initialBoard();
  turn: Player = 'p1';
  moveNum = 0;
  timer = RV_TURN_SECONDS;
  last: RvLastMove | null = null;
  passedBy: Player | null = null;
  result: RvGameResult | null = null;
  /** Consecutive turns each seat let the clock run out. */
  private timeouts: Record<Player, number> = { p1: 0, p2: 0 };

  notReadyMessage = 'Ambos deben elegir ficha y estar listos.';

  constructor(code: string) {
    super(code, SLOTS);
  }

  protected defaultName(slot: Player): string {
    return slot === 'p1' ? 'Negras' : 'Blancas';
  }

  addPlayer(ws: WebSocket, name: string, skin: SkinId | null): RvPlayer | null {
    return this.seat(ws, name, { skin });
  }

  everyoneReady(): boolean {
    return super.everyoneReady() && [...this.players.values()].every((p) => !!p.skin);
  }

  setSkin(slot: Player, skin: SkinId): boolean {
    const p = this.players.get(slot);
    if (p && this.phase === 'lobby') { p.skin = skin; return true; }
    return false;
  }

  /** Ready requires a chosen disc skin. */
  setReady(slot: Player, ready: boolean): boolean {
    return !!this.players.get(slot)?.skin && super.setReady(slot, ready);
  }

  private resetBoard(black: Player): void {
    this.black = black;
    this.board = initialBoard(black);
    this.turn = black;
    this.moveNum = 0;
    this.timer = RV_TURN_SECONDS;
    this.last = null;
    this.passedBy = null;
    this.result = null;
    this.timeouts = { p1: 0, p2: 0 };
  }

  start(): void {
    this.resetBoard(this.nextBlack);
    this.nextBlack = other(this.black); // the rematch swaps colours
    this.phase = 'playing';
    for (const p of this.players.values()) p.ready = false;
  }

  resetToLobby(): void {
    this.phase = 'lobby';
    this.resetBoard(this.nextBlack);
    for (const p of this.players.values()) p.ready = false;
  }

  /** Apply a player's move. Returns true if the board changed (→ broadcast). */
  applyMove(slot: Player, i: number): boolean {
    if (!this.place(slot, i, false)) return false;
    this.timeouts[slot] = 0; // playing in time clears the inactivity warning
    return true;
  }

  private place(slot: Player, i: number, auto: boolean): boolean {
    if (this.phase !== 'playing' || slot !== this.turn) return false;
    const res = applyMove(this.board, i, slot);
    if (!res) return false;
    this.board = res.board;
    this.moveNum++;
    this.last = auto ? { i, flipped: res.flipped, by: slot, auto: true } : { i, flipped: res.flipped, by: slot };
    this.passedBy = res.passed ? other(slot) : null;
    this.turn = res.nextTurn;
    this.timer = RV_TURN_SECONDS;
    if (res.over) this.finishByCount();
    return true;
  }

  /**
   * The turn clock ran out. The first time, a random legal move is played so the
   * game never stalls; a player who lets it happen again on their very next
   * turn is away from the board and loses the match by inactivity.
   */
  timeoutMove(): boolean {
    if (this.phase !== 'playing') return false;
    const slot = this.turn;
    this.timeouts[slot] += 1;
    if (this.timeouts[slot] >= RV_MAX_TIMEOUTS) {
      this.finish(other(slot), 'timeout', slot);
      return true;
    }
    const vm = validMoves(this.board, slot);
    if (!vm.length) return false;
    return this.place(slot, vm[(Math.random() * vm.length) | 0], true);
  }

  /** Per-turn countdown; see `timeoutMove` for what happens at zero. */
  onSecond(): SecondResult {
    if (this.timer > 1) { this.timer -= 1; return 'tick'; }
    const changed = this.timeoutMove(); // a played move already reset the clock
    if (!changed) this.timer = RV_TURN_SECONDS;
    return changed ? 'game' : 'tick';
  }

  tickPayload(): Record<string, unknown> {
    return { timer: this.timer };
  }

  private finish(winnerSlot: Player | null, kind: RvEndKind, by?: Player): void {
    if (this.phase !== 'playing') return;
    this.phase = 'finished';
    this.result = by ? { winner: winnerSlot, reason: REASON[kind], kind, by } : { winner: winnerSlot, reason: REASON[kind], kind };
  }

  private finishByCount(): void {
    this.finish(winner(this.board), scores(this.board).empty === 0 ? 'full' : 'nomoves');
  }

  /** A player gives the match up: the other side wins. */
  resign(slot: Player): void {
    this.finish(other(slot), 'resign', slot);
  }

  /** A player left the room mid-match (or never came back): the other side wins. */
  forfeit(slot: Player): void {
    this.finish(other(slot), 'left', slot);
  }

  snapshot(): RvRoomSnapshot {
    const players: RvPlayerInfo[] = SLOTS.filter((s) => this.players.has(s)).map((s) => {
      const p = this.players.get(s)!;
      return { slot: p.slot, name: p.name, skin: p.skin, connected: p.connected, ready: p.ready, isHost: p.isHost };
    });
    return { code: this.code, phase: this.phase, hostSlot: this.hostSlot, players, black: this.black };
  }

  gameSnapshot(): RvGameSnapshot {
    const sc = scores(this.board);
    const p1 = this.players.get('p1');
    const p2 = this.players.get('p2');
    return {
      phase: this.phase === 'finished' ? 'finished' : 'playing',
      board: this.board,
      turn: this.turn,
      moveNum: this.moveNum,
      scores: { p1: sc.p1, p2: sc.p2 },
      timer: this.timer,
      turnSeconds: RV_TURN_SECONDS,
      black: this.black,
      last: this.last,
      passedBy: this.passedBy,
      skins: { p1: p1?.skin ?? 'clasica', p2: p2?.skin ?? 'aro' },
      result: this.result ?? undefined,
    };
  }
}
