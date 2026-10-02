import type { RvGameSnapshot } from '../../shared/protocol';
import { other } from '../../shared/reversi';
import type { Board, Player, SkinId } from '../../shared/reversi';

/* ============================================================
   Reversi online — from seats to colours.
   The server speaks in SEATS (p1 = host, p2 = joiner) and says
   which seat plays black this match (colours alternate between
   matches). Everything on screen is drawn in COLOUR space instead:
   p1 = black (moves first), p2 = white — the same convention the
   solo game and the engine use. This module translates.
   ============================================================ */

export interface RvColorView {
  board: Board;
  turn: Player;
  /** Your colour: 'p1' black, 'p2' white. */
  you: Player;
  /** p1 = black's discs, p2 = white's. */
  scores: { p1: number; p2: number };
  /** p1 = the design on the black discs, p2 = on the white ones. */
  skins: { p1: SkinId; p2: SkinId };
  last: { i: number; flipped: number[]; by: Player; auto: boolean } | null;
  passedBy: Player | null;
}

/** The colour a seat plays: 'p1' (black) if it holds the black discs. */
export function colorOf(seat: Player, black: Player): Player {
  return seat === black ? 'p1' : 'p2';
}

export function toColorView(game: RvGameSnapshot, you: Player): RvColorView {
  const black = game.black ?? 'p1';
  const c = (seat: Player) => colorOf(seat, black);
  // Host on black: seats and colours coincide, the board is used as it came
  // (same array → the board component doesn't redraw on clock ticks).
  const board = black === 'p1' ? game.board : game.board.map((cell) => (cell ? c(cell) : null));
  const white = other(black);
  return {
    board,
    turn: c(game.turn),
    you: c(you),
    scores: { p1: game.scores[black], p2: game.scores[white] },
    skins: { p1: game.skins[black], p2: game.skins[white] },
    last: game.last ? { i: game.last.i, flipped: game.last.flipped, by: c(game.last.by), auto: !!game.last.auto } : null,
    passedBy: game.passedBy ? c(game.passedBy) : null,
  };
}

const discs = (n: number) => `${n} ${n === 1 ? 'ficha' : 'fichas'}`;

/** The end-of-match line, worded for the player reading it. */
export function endMessage(game: RvGameSnapshot, you: Player): string | undefined {
  const result = game.result;
  if (!result) return undefined;
  const mine = result.by === you;
  switch (result.kind) {
    case 'resign':
      return mine ? 'Abandonaste el duelo.' : 'Tu rival abandonó el duelo.';
    case 'left':
      return mine ? 'Saliste de la sala.' : 'Tu rival salió de la sala.';
    case 'timeout':
      return mine ? 'Perdiste por inactividad: dejaste pasar dos turnos seguidos.' : 'Tu rival perdió por inactividad.';
    case 'full':
    case 'nomoves': {
      const lead = result.kind === 'full' ? 'Tablero completo' : 'Nadie puede mover';
      const { p1, p2 } = game.scores;
      if (result.winner == null) return `${lead}: empate a ${p1}.`;
      return `${lead}: ${result.winner === you ? 'ganaste' : 'perdiste'} por ${discs(Math.abs(p1 - p2))}.`;
    }
    default:
      return result.reason; // older server: only the plain text
  }
}
