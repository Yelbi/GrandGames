import { describe, expect, it } from 'vitest';
import { adjacentAt, chord, createInfinite, isMine, isRevealed, reveal, toggleFlag, viewRect } from '../shared/infinite';
import type { InfiniteState } from '../shared/infinite';

/** Busca (seeds deterministas) un número revelado con exactamente `adj` minas
    alrededor y devuelve el estado, su posición y la de sus minas. */
function findNumber(adj: number): { st: InfiniteState; r: number; c: number; mines: Array<[number, number]> } {
  for (let seed = 1; seed < 20_000; seed++) {
    const st = createInfinite(seed);
    reveal(st, 0, 0);
    for (let r = -6; r <= 6; r++) {
      for (let c = -6; c <= 6; c++) {
        if (!isRevealed(st, r, c) || adjacentAt(st, r, c) !== adj) continue;
        const mines: Array<[number, number]> = [];
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if ((dr || dc) && isMine(st, r + dr, c + dc)) mines.push([r + dr, c + dc]);
          }
        }
        return { st, r, c, mines };
      }
    }
  }
  throw new Error('no se encontró un tablero de prueba');
}

describe('infinito: acorde junto a una mina ya explotada', () => {
  it('la mina explotada cuenta como bandera (número 1)', () => {
    const { st, r, c, mines } = findNumber(1);
    reveal(st, mines[0][0], mines[0][1]); // pierde una vida
    expect(st.lives).toBe(2);
    const res = chord(st, r, c);
    expect(res.changed).toBe(true);
    expect(res.hitMine).toBe(false);
  });

  it('mezcla de explotada + bandera (número 2)', () => {
    const { st, r, c, mines } = findNumber(2);
    reveal(st, mines[0][0], mines[0][1]);
    toggleFlag(st, mines[1][0], mines[1][1]);
    const res = chord(st, r, c);
    expect(res.hitMine).toBe(false);
    expect(st.lives).toBe(2);
  });

  it('sin banderas suficientes el acorde sigue sin hacer nada', () => {
    const { st, r, c } = findNumber(2);
    expect(chord(st, r, c).changed).toBe(false);
  });
});

describe('infinito: fin de partida', () => {
  it('las banderas mal puestas se marcan al terminar', () => {
    const st = createInfinite(31);
    reveal(st, 0, 0);
    // Una casilla segura oculta y una mina, cerca del inicio.
    let safe: [number, number] | null = null;
    let mine: [number, number] | null = null;
    for (let r = -8; r <= 8; r++) for (let c = -8; c <= 8; c++) {
      if (isRevealed(st, r, c)) continue;
      if (isMine(st, r, c)) mine ??= [r, c]; else safe ??= [r, c];
    }
    toggleFlag(st, safe![0], safe![1]);
    toggleFlag(st, mine![0], mine![1]);
    st.status = 'over';
    const r0 = Math.min(safe![0], mine![0]);
    const c0 = Math.min(safe![1], mine![1]);
    const view = viewRect(st, r0, c0, 20, 20, true);
    expect(view[safe![0] - r0][safe![1] - c0]).toEqual({ s: 'wrongflag' });
    expect(view[mine![0] - r0][mine![1] - c0]).toEqual({ s: 'flagged' });
  });
});

describe('infinito: apertura cortada por el tope', () => {
  /** Simula una apertura que se quedó a medias: un 0 revelado con un vecino
      seguro todavía oculto (lo que deja el FLOOD_CAP en campos muy abiertos). */
  function cutFlood() {
    for (let seed = 1; seed < 5_000; seed++) {
      const st = createInfinite(seed);
      reveal(st, 0, 0);
      for (let r = -3; r <= 3; r++) for (let c = -3; c <= 3; c++) {
        if (!isRevealed(st, r, c) || adjacentAt(st, r, c) !== 0) continue;
        const [nr, nc] = [r + 1, c + 1];
        if (!isRevealed(st, nr, nc)) continue;
        st.cells.delete(`${nr},${nc}`); // vuelve a estar oculta
        st.revealed -= 1;
        return { st, r, c, nr, nc };
      }
    }
    throw new Error('sin escenario');
  }

  it('pulsar un 0 con vecinos ocultos continúa la apertura', () => {
    const { st, r, c, nr, nc } = cutFlood();
    const before = st.revealed;
    const res = chord(st, r, c);
    expect(res.changed).toBe(true);
    expect(res.hitMine).toBe(false);
    expect(isRevealed(st, nr, nc)).toBe(true);
    expect(st.revealed).toBeGreaterThan(before);
  });

  it('un 0 sin vecinos ocultos no hace nada', () => {
    const st = createInfinite(7);
    reveal(st, 0, 0);
    expect(chord(st, 0, 0).changed).toBe(false);
  });
});
