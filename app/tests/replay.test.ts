import { describe, expect, it } from 'vitest';
import { createState, reveal } from '../shared/minesweeper';
import { MOVE_FLAG, MOVE_REVEAL, replaySolo } from '../shared/replay';
import type { SoloMove } from '../shared/replay';
import type { BoardSpec } from '../shared/types';

const SPEC: BoardSpec = { rows: 9, cols: 9, mines: 10 };

/** Juega "perfecto" con la semilla: primer clic en el centro y luego revela
    todas las casillas seguras. Devuelve las jugadas con `stepMs` entre ellas. */
function winningMoves(seed: number, stepMs = 100): SoloMove[] {
  const st = createState(SPEC.rows, SPEC.cols, SPEC.mines, true, seed);
  const moves: SoloMove[] = [[MOVE_REVEAL, 4, 4, 0]];
  reveal(st, 4, 4);
  let t = 0;
  for (let r = 0; r < SPEC.rows; r++) {
    for (let c = 0; c < SPEC.cols; c++) {
      const cell = st.cells[r][c];
      if (cell.mine || cell.revealed || st.status !== 'playing') continue;
      t += stepMs;
      reveal(st, r, c);
      moves.push([MOVE_REVEAL, r, c, t]);
    }
  }
  expect(st.status).toBe('won');
  return moves;
}

function firstMine(seed: number): [number, number] {
  const st = createState(SPEC.rows, SPEC.cols, SPEC.mines, true, seed);
  reveal(st, 4, 4);
  for (let r = 0; r < SPEC.rows; r++) for (let c = 0; c < SPEC.cols; c++) if (st.cells[r][c].mine) return [r, c];
  throw new Error('sin minas');
}

describe('tablero con semilla', () => {
  it('misma semilla + mismo primer clic → mismas minas', () => {
    const a = createState(9, 9, 10, true, 1234);
    const b = createState(9, 9, 10, true, 1234);
    reveal(a, 2, 3);
    reveal(b, 2, 3);
    expect(a.cells.map((row) => row.map((c) => c.mine))).toEqual(b.cells.map((row) => row.map((c) => c.mine)));
  });
});

describe('replaySolo', () => {
  it('acepta una partida ganada y usa el tiempo de la última jugada', () => {
    const moves = winningMoves(99);
    const res = replaySolo(SPEC, 99, moves);
    expect(res).toMatchObject({ ok: true, won: true, timeMs: moves[moves.length - 1][3] });
  });

  it('una partida perdida no cuenta', () => {
    const [r, c] = firstMine(99);
    const res = replaySolo(SPEC, 99, [[MOVE_REVEAL, 4, 4, 0], [MOVE_REVEAL, r, c, 500]]);
    expect(res.won).toBe(false);
  });

  it('las jugadas de otra semilla no ganan', () => {
    expect(replaySolo(SPEC, 100, winningMoves(99)).won).toBe(false);
  });

  it('rechaza tiempos que retroceden', () => {
    const moves = winningMoves(99);
    moves[2] = [moves[2][0], moves[2][1], moves[2][2], 5];
    moves[3] = [moves[3][0], moves[3][1], moves[3][2], 1];
    expect(replaySolo(SPEC, 99, moves).ok).toBe(false);
  });

  it('rechaza jugadas después de ganar (el tiempo sería ambiguo)', () => {
    const moves = winningMoves(99);
    const last = moves[moves.length - 1][3];
    expect(replaySolo(SPEC, 99, [...moves, [MOVE_FLAG, 0, 0, last + 10]]).ok).toBe(false);
  });

  it.each([
    ['no es una lista', 'hola'],
    ['lista vacía', []],
    ['tupla corta', [[0, 1, 1]]],
    ['tipo de jugada desconocido', [[7, 1, 1, 0]]],
    ['tiempo negativo', [[0, 1, 1, -5]]],
    ['tiempo decimal', [[0, 1, 1, 0.5]]],
  ])('rechaza entradas mal formadas: %s', (_label, moves) => {
    expect(replaySolo(SPEC, 1, moves).ok).toBe(false);
  });

  it('rechaza listas de jugadas absurdamente largas', () => {
    const moves = Array.from({ length: 5000 }, (_, i): SoloMove => [MOVE_FLAG, 0, 0, i]);
    expect(replaySolo(SPEC, 1, moves).ok).toBe(false);
  });
});
