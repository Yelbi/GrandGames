import { describe, expect, it } from 'vitest';
import { applyMove, flips, initialBoard } from '../shared/reversi';
import type { Board } from '../shared/reversi';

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
