import { describe, expect, it } from 'vitest';
import { drop, emptyBoard, findRow } from '../shared/cuatro';

describe('4 en línea: columnas inválidas', () => {
  it.each([-1, 7, 42, 1.5, Number.NaN, '3', null])('drop(col=%j) se rechaza', (col) => {
    expect(drop(emptyBoard(), col as number, 1)).toBeNull();
  });

  it('findRow() de una columna fuera del tablero es -1', () => {
    expect(findRow(emptyBoard(), 7)).toBe(-1);
    expect(findRow(emptyBoard(), -1)).toBe(-1);
  });

  it('una columna válida sigue funcionando y el tablero mantiene 42 casillas', () => {
    const res = drop(emptyBoard(), 3, 1);
    expect(res).not.toBeNull();
    expect(res!.row).toBe(5);
    expect(res!.board).toHaveLength(42);
  });
});
