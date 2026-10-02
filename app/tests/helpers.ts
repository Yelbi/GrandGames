import { createState, reveal } from '../shared/minesweeper';
import { MOVE_REVEAL } from '../shared/replay';
import type { SoloMove } from '../shared/replay';
import type { BoardSpec } from '../shared/types';

/**
 * "Juega perfecto" con la semilla: primer clic en el centro y después revela
 * cada casilla segura. Las jugadas se reparten para que la última ocurra en
 * `totalMs`.
 */
export function winningMoves(spec: BoardSpec, seed: number, totalMs: number): SoloMove[] {
  const st = createState(spec.rows, spec.cols, spec.mines, true, seed);
  const r0 = Math.floor(spec.rows / 2);
  const c0 = Math.floor(spec.cols / 2);
  const cells: Array<[number, number]> = [[r0, c0]];
  reveal(st, r0, c0);
  for (let r = 0; r < spec.rows; r++) {
    for (let c = 0; c < spec.cols; c++) {
      if (st.status !== 'playing') break;
      const cell = st.cells[r][c];
      if (cell.mine || cell.revealed) continue;
      reveal(st, r, c);
      cells.push([r, c]);
    }
  }
  if (st.status !== 'won') throw new Error('el solver no ganó');
  const step = cells.length > 1 ? totalMs / (cells.length - 1) : 0;
  return cells.map(([r, c], i): SoloMove => [MOVE_REVEAL, r, c, i === cells.length - 1 ? totalMs : Math.round(i * step)]);
}

/** Primer clic en el centro y luego pisa una mina. */
export function losingMoves(spec: BoardSpec, seed: number): SoloMove[] {
  const st = createState(spec.rows, spec.cols, spec.mines, true, seed);
  const r0 = Math.floor(spec.rows / 2);
  const c0 = Math.floor(spec.cols / 2);
  reveal(st, r0, c0);
  for (let r = 0; r < spec.rows; r++) {
    for (let c = 0; c < spec.cols; c++) {
      if (st.cells[r][c].mine) return [[MOVE_REVEAL, r0, c0, 0], [MOVE_REVEAL, r, c, 1500]];
    }
  }
  throw new Error('sin minas');
}
