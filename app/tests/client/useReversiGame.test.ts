// @vitest-environment jsdom
/* Partida de Reversi en el mismo dispositivo: contra el bot (con negras o con
   blancas, con o sin reloj, con deshacer) y entre dos personas. */

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialBoard } from '../../shared/reversi';
import { useReversiGame } from '../../src/reversi/useReversiGame';
import type { ReversiSoloApi } from '../../src/reversi/useReversiGame';

/** Azar reproducible para que cada test juegue siempre la misma partida. */
function seedRandom(seed: number): void {
  let a = seed >>> 0;
  vi.spyOn(Math, 'random').mockImplementation(() => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  });
}

beforeEach(() => { vi.useFakeTimers(); seedRandom(1); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

type H = { current: ReversiSoloApi };
/** Deja pasar el tiempo a pasos cortos, cada uno en su propio act (como en el navegador,
    donde React pinta entre un tick del reloj y el siguiente). */
function wait(ms: number): void {
  for (let left = ms; left > 0; left -= 250) act(() => { vi.advanceTimersByTime(Math.min(250, left)); });
}
const first = (h: H) => [...h.current.validSet][0];

/** Juega la primera casilla legal en cada turno humano hasta que `stop` se cumpla. */
function playUntil(h: H, stop: () => boolean, maxSteps = 600): void {
  for (let k = 0; k < maxSteps && !stop(); k++) {
    if (h.current.validSet.size && !h.current.over && !h.current.result && !h.current.dialog) {
      act(() => h.current.play(first(h)));
    } else {
      wait(250);
    }
  }
}

describe('contra el bot: color', () => {
  it('con negras empiezas tú', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil' }));
    expect(result.current.turn).toBe('p1');
    expect(result.current.human).toBe('p1');
    expect([...result.current.validSet].sort((a, b) => a - b)).toEqual([19, 26, 37, 44]);
  });

  it('con blancas abre el bot y luego te toca a ti', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil', human: 'p2' }));
    expect(result.current.validSet.size).toBe(0); // aún no es tu turno
    wait(3_000);
    expect(result.current.moveNum).toBe(1);
    expect(result.current.history[0].p).toBe('p1'); // jugaron las negras (el bot)
    expect(result.current.turn).toBe('p2');
    expect(result.current.validSet.size).toBeGreaterThan(0);
  });

  it('el resultado es desde tu lado también cuando llevas blancas', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil', human: 'p2' }));
    playUntil(result, () => result.current.result != null);
    const mine = result.current.p2Score, bots = result.current.p1Score;
    expect(result.current.result).toBe(mine > bots ? 'win' : mine < bots ? 'lose' : 'draw');
    expect(result.current.winner).toBe(mine > bots ? 'p2' : mine < bots ? 'p1' : null);
  });
});

describe('contra el bot: reloj', () => {
  it('por defecto no hay reloj: pasa un minuto y nadie juega por ti', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil' }));
    wait(60_000);
    expect(result.current.moveNum).toBe(0);
    expect(result.current.timer).toBeNull();
  });

  it('con reloj, al agotarse se juega una ficha por ti y queda marcada como automática', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil', clock: 30 }));
    expect(result.current.timer).toBe(30);
    wait(30_500);
    const mine = result.current.history.find((h) => h.p === 'p1' && !h.pass);
    expect(mine?.auto).toBe(true);
    expect(result.current.moveNum).toBeGreaterThanOrEqual(1);
  });

  it('el reloj no corre mientras piensa el bot', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil', clock: 30 }));
    act(() => result.current.play(first(result)));
    expect(result.current.turn).toBe('p2');
    wait(1_200); // el bot tarda al menos 1,4 s
    expect(result.current.turn).toBe('p2');
    expect(result.current.timer).toBe(30);
  });

  it('una jugada hecha a tiempo no se marca como automática', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil', clock: 30 }));
    act(() => result.current.play(19));
    expect(result.current.history[0]).toMatchObject({ p: 'p1', text: 'Tú · D3' });
    expect(result.current.history[0].auto).toBeFalsy();
  });
});

describe('contra el bot: deshacer', () => {
  it('al empezar no hay nada que deshacer', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil' }));
    expect(result.current.canUndo).toBe(false);
    act(() => result.current.undo());
    expect(result.current.moveNum).toBe(0);
  });

  it('devuelve la posición anterior a tu última jugada, quitando también la respuesta del bot', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil' }));
    act(() => result.current.play(19));
    wait(3_000);
    expect(result.current.moveNum).toBe(2);
    expect(result.current.canUndo).toBe(true);

    act(() => result.current.undo());
    expect(result.current.moveNum).toBe(0);
    expect(result.current.board).toEqual(initialBoard());
    expect(result.current.turn).toBe('p1');
    expect(result.current.history).toEqual([]);
    expect(result.current.lastMove).toBeNull();
    expect(result.current.usedUndo).toBe(true);
    expect(result.current.canUndo).toBe(false);
  });

  it('deshacer mientras el bot piensa cancela su jugada', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil' }));
    act(() => result.current.play(19));
    act(() => result.current.undo());
    wait(5_000);
    expect(result.current.moveNum).toBe(0);
    expect(result.current.turn).toBe('p1');
  });

  it('una partida nueva empieza sin la marca de «usó deshacer»', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil' }));
    act(() => result.current.play(19));
    act(() => result.current.undo());
    act(() => result.current.rematch());
    expect(result.current.usedUndo).toBe(false);
  });
});

describe('contra el bot: final de la partida', () => {
  it('la última jugada queda señalada en el tablero', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil' }));
    act(() => result.current.play(19));
    expect(result.current.lastMove).toBe(19);
    wait(3_000);
    expect(result.current.lastMove).not.toBe(19); // ahora marca la del bot
    expect(result.current.board![result.current.lastMove!]).toBe('p2');
  });

  it('con la partida terminada ya no se puede abrir la pausa (no quedan dos diálogos)', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil' }));
    playUntil(result, () => result.current.over);
    expect(result.current.result).toBeNull(); // el diálogo de resultado llega 1,4 s después
    act(() => result.current.pause());
    expect(result.current.dialog).toBeNull();
    wait(1_500);
    expect(result.current.result).not.toBeNull();
    expect(result.current.dialog).toBeNull();
  });

  it('abandonar es una derrota y nada la cambia después', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil' }));
    act(() => result.current.play(19));
    act(() => result.current.pause());
    act(() => result.current.resign());
    expect(result.current.result).toBe('lose');
    expect(result.current.winner).toBe('p2');
    wait(10_000);
    expect(result.current.result).toBe('lose');
    expect(result.current.resigned).toBe(true);
  });

  it('cuando alguien no puede mover, el pase se anuncia (no solo en el registro)', () => {
    const { result } = renderHook(() => useReversiGame());
    let announced: string | null = null;
    for (let g = 0; g < 12 && !announced; g++) {
      act(() => result.current.start({ mode: 'facil' }));
      playUntil(result, () => {
        const passed = result.current.history[0]?.pass;
        if (passed && result.current.notice) announced = result.current.notice;
        return !!announced || result.current.result != null;
      });
    }
    expect(announced).toMatch(/pasa/i);
  });
});

describe('dos jugadores en el mismo dispositivo', () => {
  it('los dos turnos son de personas: ningún bot mueve', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil', opponent: 'local' }));
    act(() => result.current.play(19));
    expect(result.current.turn).toBe('p2');
    expect(result.current.validSet.size).toBeGreaterThan(0); // las blancas también eligen
    wait(6_000);
    expect(result.current.moveNum).toBe(1); // nadie jugó por ellas
    act(() => result.current.play(first(result)));
    expect(result.current.moveNum).toBe(2);
    expect(result.current.turn).toBe('p1');
  });

  it('el registro habla de negras y blancas, no de «tú» y el bot', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil', opponent: 'local' }));
    act(() => result.current.play(19));
    act(() => result.current.play(first(result)));
    expect(result.current.history.map((h) => h.text.split(' · ')[0])).toEqual(['Blancas', 'Negras']);
  });

  it('deshacer quita una sola jugada y devuelve el turno a quien la hizo', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil', opponent: 'local' }));
    act(() => result.current.play(19));
    act(() => result.current.play(first(result)));
    act(() => result.current.undo());
    expect(result.current.moveNum).toBe(1);
    expect(result.current.turn).toBe('p2');
    expect(result.current.lastMove).toBe(19);
  });

  it('abandona quien tiene el turno: gana el otro color', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil', opponent: 'local' }));
    act(() => result.current.play(19)); // turno de las blancas
    act(() => result.current.resign());
    expect(result.current.winner).toBe('p1');
    expect(result.current.resigned).toBe(true);
  });

  it('al terminar, el ganador es el color con más fichas', () => {
    const { result } = renderHook(() => useReversiGame());
    act(() => result.current.start({ mode: 'facil', opponent: 'local' }));
    playUntil(result, () => result.current.result != null);
    const { p1Score, p2Score } = result.current;
    expect(result.current.winner).toBe(p1Score > p2Score ? 'p1' : p2Score > p1Score ? 'p2' : null);
  });
});
