import { afterEach, describe, expect, it } from 'vitest';
import { chord, createState, projectBoard, reveal, revealAllMines, toggleFlag } from '../shared/minesweeper';

// Coordenadas que un cliente malicioso puede mandar por el WebSocket: el JSON
// admite strings, decimales y números fuera del tablero.
const BAD_COORDS: Array<[unknown, unknown]> = [
  ['constructor', 'prototype'],
  ['__proto__', 'x'],
  [-1, 0],
  [0, 9],
  [9, 0],
  [1.5, 2],
  ['1', '1'],
  [null, null],
  [Number.NaN, 0],
];

afterEach(() => {
  // Si un test contamina el prototipo, que no arrastre a los demás.
  for (const k of ['flagged', 'revealed', 'revealedBy', 'flaggedBy', 'exploded']) {
    delete (Array.prototype as unknown as Record<string, unknown>)[k];
  }
});

describe('buscaminas: coordenadas inválidas', () => {
  it.each(BAD_COORDS)('toggleFlag(%j, %j) no hace nada', (r, c) => {
    const st = createState(9, 9, 10, true);
    expect(toggleFlag(st, r as number, c as number, 'p1')).toBeNull();
    expect(st.flags).toBe(0);
    expect(Object.prototype.hasOwnProperty.call(Array.prototype, 'flagged')).toBe(false);
  });

  it.each(BAD_COORDS)('reveal(%j, %j) no cambia el estado ni coloca las minas', (r, c) => {
    const st = createState(9, 9, 10, true);
    const res = reveal(st, r as number, c as number, 'p1');
    expect(res.changed).toBe(false);
    expect(st.started).toBe(false);
    expect(st.revealed).toBe(0);
    expect(Object.prototype.hasOwnProperty.call(Array.prototype, 'revealed')).toBe(false);
  });

  it.each(BAD_COORDS)('chord(%j, %j) no hace nada', (r, c) => {
    const st = createState(9, 9, 10, true);
    reveal(st, 4, 4, 'p1');
    const before = st.revealed;
    expect(chord(st, r as number, c as number, 'p1').changed).toBe(false);
    expect(st.revealed).toBe(before);
  });

  it('en un tablero versus la jugada inválida no gasta la protección del primer clic', () => {
    const st = createState(9, 9, 10, false);
    st.relocateFirst = true;
    reveal(st, 'constructor' as unknown as number, 'name' as unknown as number, 'p1');
    expect(st.firstRevealDone).toBe(false);
  });

  it('una coordenada válida sigue funcionando', () => {
    const st = createState(9, 9, 10, true);
    expect(reveal(st, 0, 0, 'p1').changed).toBe(true);
    expect(st.revealed).toBeGreaterThan(0);
  });
});

describe('buscaminas: tablero al perder', () => {
  /** Partida perdida con una bandera bien puesta y otra mal puesta. */
  function lostWithFlags() {
    const st = createState(9, 9, 10, true, 4242);
    reveal(st, 4, 4);
    const mines: Array<[number, number]> = [];
    const safeHidden: Array<[number, number]> = [];
    for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
      const cell = st.cells[r][c];
      if (cell.mine) mines.push([r, c]);
      else if (!cell.revealed) safeHidden.push([r, c]);
    }
    const [goodR, goodC] = mines[0];
    const [wrongR, wrongC] = safeHidden[0];
    const [boomR, boomC] = mines[1];
    toggleFlag(st, goodR, goodC);
    toggleFlag(st, wrongR, wrongC);
    reveal(st, boomR, boomC);
    revealAllMines(st);
    return { view: projectBoard(st, true), good: [goodR, goodC], wrong: [wrongR, wrongC], boom: [boomR, boomC], other: mines[2] };
  }

  it('marca las banderas mal puestas', () => {
    const { view, wrong } = lostWithFlags();
    expect(view[wrong[0]][wrong[1]]).toEqual({ s: 'wrongflag' });
  });

  it('las banderas bien puestas siguen siendo banderas', () => {
    const { view, good } = lostWithFlags();
    expect(view[good[0]][good[1]].s).toBe('flagged');
  });

  it('las demás minas se muestran y la pisada sale como explotada', () => {
    const { view, boom, other } = lostWithFlags();
    expect(view[boom[0]][boom[1]]).toEqual({ s: 'exploded' });
    expect(view[other[0]][other[1]]).toEqual({ s: 'mine' });
  });

  it('durante la partida una bandera nunca delata si es correcta', () => {
    const st = createState(9, 9, 10, true, 4242);
    reveal(st, 4, 4);
    let safe: [number, number] | null = null;
    for (let r = 0; r < 9 && !safe; r++) for (let c = 0; c < 9 && !safe; c++) {
      if (!st.cells[r][c].mine && !st.cells[r][c].revealed) safe = [r, c];
    }
    toggleFlag(st, safe![0], safe![1]);
    expect(projectBoard(st, false)[safe![0]][safe![1]].s).toBe('flagged');
  });
});
