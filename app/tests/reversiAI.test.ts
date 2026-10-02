import { describe, expect, it } from 'vitest';
import { applyMove, initialBoard, other, scores, validMoves } from '../shared/reversi';
import type { Board, MoveResult, Player } from '../shared/reversi';
import { pickMove } from '../shared/reversiAI';
import type { AiLevel } from '../shared/reversiAI';

/** Azar reproducible (mulberry32): la misma semilla da la misma partida. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Picker = (board: Board, p: Player) => number | null;

/** El difícil con profundidad fija y sin límite de tiempo: resultados reproducibles. */
const bot = (level: AiLevel, rng: () => number): Picker => (b, p) =>
  pickMove(b, p, level, { rng, maxDepth: 3, timeBudgetMs: Infinity });
const randomMover = (rng: () => number): Picker => (b, p) => {
  const vm = validMoves(b, p);
  return vm.length ? vm[Math.floor(rng() * vm.length)] : null;
};

/** Juega una partida entera; devuelve fichas negras − blancas y las jugadas. */
function play(black: Picker, white: Picker): { diff: number; moves: number[] } {
  let board: Board = initialBoard();
  let turn: Player = 'p1';
  const moves: number[] = [];
  for (;;) {
    const i: number | null = (turn === 'p1' ? black : white)(board, turn);
    const legal = validMoves(board, turn);
    expect(legal, `jugada ${i} de ${turn} tras ${moves.length} jugadas`).toContain(i);
    const res: MoveResult = applyMove(board, i!, turn)!;
    moves.push(i!);
    board = res.board;
    if (res.over) break;
    turn = res.nextTurn;
  }
  const s = scores(board);
  return { diff: s.p1 - s.p2, moves };
}

/** Victorias de `a` sobre `b` en `games` partidas, alternando colores. */
function wins(a: Picker, b: Picker, games: number): number {
  let n = 0;
  for (let g = 0; g < games; g++) {
    const aBlack = g % 2 === 0;
    const { diff } = play(aBlack ? a : b, aBlack ? b : a);
    if ((aBlack ? diff : -diff) > 0) n++;
  }
  return n;
}

describe('bot de reversi: jugadas legales', () => {
  it.each<AiLevel>(['facil', 'normal', 'dificil'])('%s juega partidas completas sin una sola jugada ilegal', (level) => {
    const rng = seeded(7);
    for (let g = 0; g < 4; g++) {
      if (g % 2) play(bot(level, rng), randomMover(rng));
      else play(randomMover(rng), bot(level, rng));
    }
  });

  it.each<AiLevel>(['facil', 'normal', 'dificil'])('%s devuelve null cuando no tiene jugadas', (level) => {
    const onlyBlack: Board = Array(64).fill(null);
    onlyBlack[0] = 'p1'; onlyBlack[1] = 'p1';
    expect(pickMove(onlyBlack, 'p1', level)).toBeNull();
    expect(pickMove(onlyBlack, 'p2', level)).toBeNull();
  });
});

describe('bot de reversi: los niveles van de menos a más', () => {
  it('normal gana con claridad a fácil', () => {
    const rng = seeded(11);
    expect(wins(bot('normal', rng), bot('facil', rng), 40)).toBeGreaterThanOrEqual(24);
  });

  it('difícil gana casi siempre a normal', () => {
    const rng = seeded(12);
    expect(wins(bot('dificil', rng), bot('normal', rng), 20)).toBeGreaterThanOrEqual(17);
  });

  it('jugando al azar no se le gana a difícil', () => {
    const rng = seeded(13);
    expect(wins(randomMover(rng), bot('dificil', rng), 20)).toBeLessThanOrEqual(1);
  });
});

describe('bot de reversi: difícil', () => {
  it('no repite siempre la misma partida (no se puede memorizar)', () => {
    const a = play(bot('dificil', seeded(1)), bot('dificil', seeded(1)));
    const b = play(bot('dificil', seeded(2)), bot('dificil', seeded(2)));
    expect(a.moves).not.toEqual(b.moves);
  });

  it('con la misma semilla la partida sí es idéntica (reproducible)', () => {
    const a = play(bot('dificil', seeded(5)), bot('normal', seeded(6)));
    const b = play(bot('dificil', seeded(5)), bot('normal', seeded(6)));
    expect(a.moves).toEqual(b.moves);
  });

  it('en el final (pocas casillas) elige la jugada que maximiza el resultado exacto', () => {
    // Mejor diferencia final para `p` con juego perfecto de ambos (fuerza bruta,
    // independiente del bot).
    function perfect(board: Board, p: Player, passed = false): number {
      const moves = validMoves(board, p);
      if (!moves.length) {
        if (passed) { const s = scores(board); return p === 'p1' ? s.p1 - s.p2 : s.p2 - s.p1; }
        return -perfect(board, other(p), true);
      }
      let best = -Infinity;
      for (const i of moves) best = Math.max(best, -perfect(applyMove(board, i, p)!.board, other(p)));
      return best;
    }

    const rng = seeded(21);
    let checked = 0;
    for (let g = 0; g < 6; g++) {
      // Una posición real con 6 casillas libres: partida al azar hasta ahí.
      let board: Board = initialBoard();
      let turn: Player = 'p1';
      let over = false;
      while (scores(board).empty > 6 && !over) {
        const res: MoveResult = applyMove(board, randomMover(rng)(board, turn)!, turn)!;
        board = res.board; turn = res.nextTurn; over = res.over;
      }
      if (over) continue;
      const choice = pickMove(board, turn, 'dificil', { rng, timeBudgetMs: Infinity })!;
      const got = -perfect(applyMove(board, choice, turn)!.board, other(turn));
      expect(got, `partida ${g}`).toBe(perfect(board, turn));
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(4);
  });

  it('respeta el tiempo: con un presupuesto corto responde enseguida con una jugada legal', () => {
    // Media partida (posición ancha), profundidad pedida inalcanzable.
    const rng = seeded(31);
    let board: Board = initialBoard();
    let turn: Player = 'p1';
    for (let k = 0; k < 20; k++) {
      const res: MoveResult = applyMove(board, randomMover(rng)(board, turn)!, turn)!;
      board = res.board; turn = res.nextTurn;
    }
    const t0 = Date.now();
    const i = pickMove(board, turn, 'dificil', { rng, maxDepth: 14, timeBudgetMs: 60 });
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(validMoves(board, turn)).toContain(i);
  });
});
