/* ============================================================
   Reversi — Bot opponents (pure)
   Three levels, matching the design's "Novato / Adepto / Maestro":

     facil    picks at random among the better half of its moves.
     normal   plays the square with the best positional value: it
              knows corners are gold and the squares next to them
              are traps, but never looks ahead.
     dificil  searches a few moves ahead (alpha-beta), weighs
              mobility and position, and solves the endgame exactly
              once few squares are left.

   Kept pure so the solo hook (and a potential server-side bot) can
   reuse it. The search runs on its own compact board so it stays
   well under a frame budget's worth of work on a phone.
   ============================================================ */

import type { Board, Player } from './reversi';
import { flips, validMoves } from './reversi';

export type AiLevel = 'facil' | 'normal' | 'dificil';

export interface AiOptions {
  /** Random source in [0, 1) — injectable so a game can be replayed exactly. */
  rng?: () => number;
  /** How many moves ahead the hard bot looks, at most. */
  maxDepth?: number;
  /** Time the hard bot may spend on one move (ms). */
  timeBudgetMs?: number;
}

const CORNERS = [0, 7, 56, 63];
const CORNER_SET = new Set(CORNERS);

/**
 * Classic positional weights: corners are gold, the squares next to them (C/X
 * squares) are traps that hand the corner to the opponent.
 */
const WEIGHTS: readonly number[] = [
  120, -20, 20, 5, 5, 20, -20, 120,
  -20, -40, -5, -5, -5, -5, -40, -20,
  20, -5, 15, 3, 3, 15, -5, 20,
  5, -5, 3, 3, 3, 3, -5, 5,
  5, -5, 3, 3, 3, 3, -5, 5,
  20, -5, 15, 3, 3, 15, -5, 20,
  -20, -40, -5, -5, -5, -5, -40, -20,
  120, -20, 20, 5, 5, 20, -20, 120,
];

const pick = <T>(arr: T[], rng: () => number): T => arr[Math.min(arr.length - 1, Math.floor(rng() * arr.length))];

/**
 * Pick a move for the bot, or null if it has none (caller then passes).
 */
export function pickMove(board: Board, p: Player, level: AiLevel, opts: AiOptions = {}): number | null {
  const rng = opts.rng ?? Math.random;
  const moves = validMoves(board, p);
  if (!moves.length) return null;

  if (level === 'dificil') return searchMove(board, p, moves, rng, opts);

  const scored = moves.map((i) => ({
    i,
    flips: flips(board, i, p).length,
    corner: CORNER_SET.has(i) ? 1 : 0,
    weight: WEIGHTS[i],
  }));

  if (level === 'normal') {
    // Best square by position; near-equal squares are a coin toss, so two games
    // against it don't go the same way.
    scored.sort((a, b) => (b.corner - a.corner) || (b.weight - a.weight) || (b.flips - a.flips));
    const top = scored[0];
    return pick(scored.filter((m) => m.corner === top.corner && top.weight - m.weight <= 2), rng).i;
  }

  // facil
  scored.sort((a, b) => (b.corner - a.corner) || (b.flips - a.flips));
  return pick(scored.slice(0, Math.max(1, Math.ceil(scored.length / 2))), rng).i;
}

/* ============================================================
   The hard bot's search.
   Board: Int8Array(64), 0 empty, 1 / 2 the two sides. Moves are
   made in place and undone, so a search allocates almost nothing.
   ============================================================ */

const DEFAULT_DEPTH = 5;
const DEFAULT_BUDGET_MS = 250;
/** With this many empty squares or fewer the rest of the game is solved exactly. */
const EXACT_EMPTIES = 10;
/** While at least this many squares are empty, near-equal moves are chosen at random. */
const OPENING_EMPTIES = 48;
const OPENING_MARGIN = 8;
/** A final result outweighs any positional judgement. */
const WIN_SCALE = 1000;

/** RAYS[i]: the squares along each of the 8 directions from i (only rays long enough to capture). */
const RAYS: number[][][] = (() => {
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  const out: number[][][] = [];
  for (let i = 0; i < 64; i++) {
    const x = i % 8, y = (i / 8) | 0;
    const rays: number[][] = [];
    for (const [dx, dy] of dirs) {
      const ray: number[] = [];
      let nx = x + dx, ny = y + dy;
      while (nx >= 0 && nx < 8 && ny >= 0 && ny < 8) { ray.push(ny * 8 + nx); nx += dx; ny += dy; }
      if (ray.length >= 2) rays.push(ray);
    }
    out.push(rays);
  }
  return out;
})();

/** Squares from most to least valuable: trying good moves first prunes far more. */
const ORDER: number[] = Array.from({ length: 64 }, (_, i) => i).sort((a, b) => WEIGHTS[b] - WEIGHTS[a]);

/** For each corner, the three squares touching it. */
const CORNER_NEIGHBOURS: Record<number, number[]> = { 0: [1, 8, 9], 7: [6, 14, 15], 56: [48, 49, 57], 63: [54, 55, 62] };

class Timeout extends Error {}

interface Ctx {
  b: Int8Array;
  /** Flipped squares of every move on the current line (undo stack). */
  stack: number[];
  nodes: number;
  deadline: number;
}

function canMove(b: Int8Array, i: number, pl: number): boolean {
  if (b[i] !== 0) return false;
  const op = 3 - pl;
  const rays = RAYS[i];
  for (let d = 0; d < rays.length; d++) {
    const ray = rays[d];
    if (b[ray[0]] !== op) continue;
    let k = 1;
    while (k < ray.length && b[ray[k]] === op) k++;
    if (k < ray.length && b[ray[k]] === pl) return true;
  }
  return false;
}

/** Play `pl` at `i` (assumed legal): pushes the flipped squares and returns how many. */
function make(ctx: Ctx, i: number, pl: number): number {
  const { b, stack } = ctx;
  const op = 3 - pl;
  const rays = RAYS[i];
  let n = 0;
  for (let d = 0; d < rays.length; d++) {
    const ray = rays[d];
    if (b[ray[0]] !== op) continue;
    let k = 1;
    while (k < ray.length && b[ray[k]] === op) k++;
    if (k < ray.length && b[ray[k]] === pl) {
      for (let j = 0; j < k; j++) { b[ray[j]] = pl; stack.push(ray[j]); }
      n += k;
    }
  }
  b[i] = pl;
  return n;
}

function unmake(ctx: Ctx, i: number, pl: number, n: number): void {
  const { b, stack } = ctx;
  const op = 3 - pl;
  for (let j = 0; j < n; j++) b[stack.pop()!] = op;
  b[i] = 0;
}

function mobility(b: Int8Array, pl: number): number {
  let n = 0;
  for (let i = 0; i < 64; i++) if (b[i] === 0 && canMove(b, i, pl)) n++;
  return n;
}

/** Final result for `pl`: disc difference, scaled above any heuristic. */
function finalScore(b: Int8Array, pl: number): number {
  let d = 0;
  for (let i = 0; i < 64; i++) if (b[i] === pl) d++; else if (b[i] !== 0) d--;
  return d * WIN_SCALE;
}

/** How good the position looks for `pl` (to move or not): position, mobility, and discs near the end. */
function evaluate(b: Int8Array, pl: number): number {
  const op = 3 - pl;
  let pos = 0, mine = 0, theirs = 0;
  for (let i = 0; i < 64; i++) {
    const c = b[i];
    if (c === 0) continue;
    if (c === pl) { pos += WEIGHTS[i]; mine++; } else { pos -= WEIGHTS[i]; theirs++; }
  }
  // The squares around a corner stop being traps once the corner is taken.
  for (const k of CORNERS) {
    const owner = b[k];
    if (owner === 0) continue;
    for (const n of CORNER_NEIGHBOURS[k]) {
      const c = b[n];
      if (c === 0) continue;
      const fixed = c === owner ? 10 : 0;
      pos += c === pl ? fixed - WEIGHTS[n] : WEIGHTS[n] - fixed;
    }
  }
  const mMe = mobility(b, pl), mOp = mobility(b, op);
  const mob = mMe + mOp ? (100 * (mMe - mOp)) / (mMe + mOp) : 0;
  const parity = 64 - mine - theirs < 14 ? (100 * (mine - theirs)) / (mine + theirs) : 0;
  return pos + 4 * mob + 3 * parity;
}

/** Value of the position for `pl`, who is to move. `depth` plies of look-ahead. */
function negamax(ctx: Ctx, pl: number, depth: number, alpha: number, beta: number, passed: boolean): number {
  if ((++ctx.nodes & 1023) === 0 && Date.now() > ctx.deadline) throw new Timeout();
  const { b } = ctx;
  let best = -Infinity;
  let any = false;
  for (let o = 0; o < 64; o++) {
    const i = ORDER[o];
    if (b[i] !== 0 || !canMove(b, i, pl)) continue;
    if (!any) {
      any = true;
      if (depth <= 0) return evaluate(b, pl);
    }
    const n = make(ctx, i, pl);
    const v = -negamax(ctx, 3 - pl, depth - 1, -beta, -alpha, false);
    unmake(ctx, i, pl, n);
    if (v > best) best = v;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  if (any) return best;
  // No move: the game is over if the other side just passed too; otherwise pass
  // (a pass costs no depth — the position hasn't changed).
  if (passed) return finalScore(b, pl);
  return -negamax(ctx, 3 - pl, depth, -beta, -alpha, true);
}

/**
 * Score every root move at `depth` and return those within `margin` of the best.
 * Moves that can't reach that band only get a bound, which is all we need.
 */
function rootSearch(ctx: Ctx, moves: number[], pl: number, depth: number, margin: number): { best: number; candidates: number[]; order: number[] } {
  const scored: Array<{ i: number; v: number }> = [];
  let best = -Infinity;
  for (const i of moves) {
    const n = make(ctx, i, pl);
    let v: number;
    try {
      v = -negamax(ctx, 3 - pl, depth - 1, -Infinity, -(best - margin - 1), false);
    } finally {
      unmake(ctx, i, pl, n);
    }
    scored.push({ i, v });
    if (v > best) best = v;
  }
  scored.sort((a, c) => c.v - a.v);
  return { best, candidates: scored.filter((m) => m.v >= best - margin).map((m) => m.i), order: scored.map((m) => m.i) };
}

function searchMove(board: Board, p: Player, legal: number[], rng: () => number, opts: AiOptions): number {
  const b = new Int8Array(64);
  let empties = 0;
  for (let i = 0; i < 64; i++) {
    const c = board[i];
    if (c == null) empties++; else b[i] = c === p ? 1 : 2;
  }
  const maxDepth = Math.max(1, opts.maxDepth ?? DEFAULT_DEPTH);
  const budget = opts.timeBudgetMs ?? DEFAULT_BUDGET_MS;
  const start = Date.now();
  const ctx: Ctx = { b, stack: [], nodes: 0, deadline: start + budget };

  let order = [...legal].sort((a, c) => WEIGHTS[c] - WEIGHTS[a]);
  let candidates = [order[0]];
  const margin = empties >= OPENING_EMPTIES ? OPENING_MARGIN : 0;

  try {
    for (let depth = 1; depth <= maxDepth; depth++) {
      const r = rootSearch(ctx, order, 1, depth, margin);
      candidates = r.candidates;
      order = r.order;
      // The next depth costs several times this one: don't start what can't finish.
      if (Date.now() - start > budget / 3) break;
    }
    if (empties <= EXACT_EMPTIES) {
      // Few squares left: play the rest of the game out. Gets a fresh allowance —
      // a perfect endgame is worth a slightly longer think.
      ctx.deadline = Date.now() + budget * 2;
      candidates = rootSearch(ctx, order, 1, 64, 0).candidates;
    }
  } catch (e) {
    if (!(e instanceof Timeout)) throw e;
    // Out of time mid-search: keep the answer of the last depth that finished.
    // (The aborted line left moves on the board; it is thrown away with ctx.)
  }
  return pick(candidates, rng);
}
