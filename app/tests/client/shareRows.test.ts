import { describe, expect, it } from 'vitest';
import { shareRows } from '../../src/game/shareRows';
import type { BoardView } from '../../shared/types';

const board = (): BoardView => [
  [{ s: 'hidden' }, { s: 'hidden' }],
  [{ s: 'revealed', v: 1, by: null }, { s: 'flagged', by: 'p1' }],
  [{ s: 'hidden' }, { s: 'mine' }],
];

describe('shareRows (filas estables entre renders)', () => {
  it('sin anterior devuelve el tablero nuevo tal cual', () => {
    const next = board();
    expect(shareRows(null, next)).toBe(next);
  });

  it('las filas iguales conservan la referencia anterior; la que cambia es nueva', () => {
    const prev = board();
    const next = board();
    next[1][1] = { s: 'hidden' };
    const out = shareRows(prev, next);
    expect(out[0]).toBe(prev[0]);
    expect(out[2]).toBe(prev[2]);
    expect(out[1]).toBe(next[1]);
    expect(out).toEqual(next);
  });

  it('sin ningún cambio devuelve el tablero anterior entero (React no hace nada)', () => {
    const prev = board();
    expect(shareRows(prev, board())).toBe(prev);
  });

  it('distingue número, estado y dueño de la casilla', () => {
    const prev = board();
    const n1 = board(); n1[1][0] = { s: 'revealed', v: 2, by: null };
    const n2 = board(); n2[1][1] = { s: 'flagged', by: 'p2' };
    expect(shareRows(prev, n1)[1]).not.toBe(prev[1]);
    expect(shareRows(prev, n2)[1]).not.toBe(prev[1]);
  });

  it('si cambian las dimensiones usa el tablero nuevo', () => {
    const prev = board();
    const next = board().slice(0, 2);
    expect(shareRows(prev, next)).toBe(next);
  });
});
