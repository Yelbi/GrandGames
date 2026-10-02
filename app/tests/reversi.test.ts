import { describe, expect, it } from 'vitest';
import { applyMove, coord, flips, hasMove, initialBoard, other, scores, validMoves, winner } from '../shared/reversi';
import type { Board, Player } from '../shared/reversi';

/** Tablero a partir de 8 filas de texto: `x` negras (p1), `o` blancas (p2), `.` vacía. */
function boardOf(rows: string[]): Board {
  expect(rows).toHaveLength(8);
  return rows.flatMap((row) => {
    expect(row).toHaveLength(8);
    return [...row].map((ch) => (ch === 'x' ? 'p1' : ch === 'o' ? 'p2' : null));
  });
}

/** Columna 0: negra en la fila 6, blanca en la fila 7 → la casilla virtual 64
    (fila 8) "capturaría" la blanca si no se valida el índice. */
function edgeBoard(): Board {
  const b: Board = Array(64).fill(null);
  b[48] = 'p1';
  b[56] = 'p2';
  return b;
}

describe('reversi: índices inválidos', () => {
  it.each([64, -1, 100, -8, 27.5, Number.NaN, '19', null])('applyMove(%j) se rechaza', (i) => {
    expect(applyMove(edgeBoard(), i as number, 'p1')).toBeNull();
  });

  it('flips() de un índice fuera del tablero es vacío', () => {
    expect(flips(edgeBoard(), 64, 'p1')).toEqual([]);
  });

  it('una jugada legal sigue funcionando y el tablero mantiene 64 casillas', () => {
    const res = applyMove(initialBoard(), 19, 'p1');
    expect(res).not.toBeNull();
    expect(res!.board).toHaveLength(64);
    expect(res!.flipped).toEqual([27]);
  });
});

describe('reversi: las reglas son las del Othello', () => {
  // Nº de posiciones alcanzables tras N jugadas desde la apertura (valores conocidos
  // del Othello; un pase cuenta como jugada). Cualquier fallo al generar jugadas,
  // voltear fichas o pasar turno cambia alguno de estos números.
  function perft(board: Board, p: Player, depth: number): number {
    if (depth === 0) return 1;
    const moves = validMoves(board, p);
    if (!moves.length) return hasMove(board, other(p)) ? perft(board, other(p), depth - 1) : 1;
    let n = 0;
    for (const i of moves) n += perft(applyMove(board, i, p)!.board, other(p), depth - 1);
    return n;
  }

  it.each([[1, 4], [2, 12], [3, 56], [4, 244], [5, 1396], [6, 8200]])('tras %i jugadas hay %i posiciones', (depth, want) => {
    expect(perft(initialBoard(), 'p1', depth)).toBe(want);
  });

  it('las negras abren con D3, C4, F5 o E6', () => {
    expect(validMoves(initialBoard(), 'p1').map(coord)).toEqual(['D3', 'C4', 'F5', 'E6']);
  });

  it('voltea en las ocho direcciones a la vez', () => {
    // Una negra en cada extremo de las 8 líneas que pasan por D4, blancas en medio.
    const b = boardOf([
      'x..x..x.',
      '.o.o.o..',
      '..ooo...',
      'xoo.ooox',
      '..ooo...',
      '.o.o.o..',
      'x..x..x.',
      '........',
    ]);
    const res = applyMove(b, 27, 'p1')!;
    expect(res.flipped.sort((a, c) => a - c)).toEqual([9, 11, 13, 18, 19, 20, 25, 26, 28, 29, 30, 34, 35, 36, 41, 43, 45]);
    expect(scores(res.board)).toEqual({ p1: 26, p2: 0, empty: 38 });
  });

  it('no captura una fila que no acaba en una ficha propia', () => {
    const b = boardOf([
      '.ooo....',
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
    ]);
    expect(flips(b, 0, 'p1')).toEqual([]);
    expect(applyMove(b, 0, 'p1')).toBeNull();
  });
});

describe('reversi: pases y final de partida', () => {
  it('si el rival no puede mover, pasa y el turno vuelve a quien jugó', () => {
    // Negras juegan A1 y capturan B1. A las blancas solo les queda G8, encerrada
    // contra el borde: no pueden capturar nada. Las negras sí (F8 captura G8).
    const b = boardOf([
      '.ox.....',
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
      '......ox',
    ]);
    const res = applyMove(b, 0, 'p1')!;
    expect(res.flipped).toEqual([1]);
    expect(res.passed).toBe(true);
    expect(res.nextTurn).toBe('p1');
    expect(res.over).toBe(false);
  });

  it('si nadie puede mover, la partida termina aunque queden casillas vacías', () => {
    const b = boardOf([
      '.ox.....',
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
      '........',
    ]);
    const res = applyMove(b, 0, 'p1')!;
    expect(res.over).toBe(true);
    expect(res.passed).toBe(false);
    expect(scores(res.board)).toEqual({ p1: 3, p2: 0, empty: 61 });
    expect(winner(res.board)).toBe('p1');
  });

  it('con las mismas fichas es empate (sin ganador)', () => {
    const b = boardOf([
      'xxxxoooo',
      'xxxxoooo',
      'xxxxoooo',
      'xxxxoooo',
      'xxxxoooo',
      'xxxxoooo',
      'xxxxoooo',
      'xxxxoooo',
    ]);
    expect(winner(b)).toBeNull();
  });
});

describe('reversi: quién lleva las negras', () => {
  it('por defecto p1 lleva las negras (E4 y D5) y abre la partida', () => {
    const b = initialBoard();
    expect([b[28], b[35]]).toEqual(['p1', 'p1']);
    expect([b[27], b[36]]).toEqual(['p2', 'p2']);
  });

  it('initialBoard("p2") da las negras a p2: mismas casillas de apertura, pero suyas', () => {
    const b = initialBoard('p2');
    expect([b[28], b[35]]).toEqual(['p2', 'p2']);
    expect([b[27], b[36]]).toEqual(['p1', 'p1']);
    expect(validMoves(b, 'p2').map(coord)).toEqual(['D3', 'C4', 'F5', 'E6']);
  });
});
