// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadPrefs, loadStats, recordGame, savePrefs } from '../../src/reversi/prefs';

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe('reversi: lo elegido en el menú se recuerda', () => {
  it('la primera vez: fácil, ficha clásica, negras y sin reloj', () => {
    expect(loadPrefs()).toEqual({ choice: 'facil', skin: 'clasica', color: 'black', clock: 0 });
  });

  it('lo guardado vuelve tal cual', () => {
    savePrefs({ choice: 'dificil', skin: 'kintsugi', color: 'white', clock: 30 });
    expect(loadPrefs()).toEqual({ choice: 'dificil', skin: 'kintsugi', color: 'white', clock: 30 });
  });

  it('un valor guardado que ya no es válido vuelve a su valor por defecto, sin tocar los demás', () => {
    localStorage.setItem('reversi.prefs', JSON.stringify({ choice: 'imposible', skin: 'constructor', color: 'white', clock: 9999 }));
    expect(loadPrefs()).toEqual({ choice: 'facil', skin: 'clasica', color: 'white', clock: 0 });
  });

  it('si lo guardado no es JSON, se ignora', () => {
    localStorage.setItem('reversi.prefs', '{no es json');
    expect(loadPrefs().choice).toBe('facil');
  });

  it('con el almacenamiento bloqueado (modo privado) no rompe', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('bloqueado'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('bloqueado'); });
    expect(() => savePrefs({ choice: 'normal', skin: 'aro', color: 'black', clock: 0 })).not.toThrow();
    expect(loadPrefs().choice).toBe('facil');
    expect(recordGame('facil', 'win', 10).facil.wins).toBe(1);
  });
});

describe('reversi: tus marcas contra el bot', () => {
  it('sin partidas, todo a cero', () => {
    const zero = { wins: 0, losses: 0, draws: 0, bestMargin: 0 };
    expect(loadStats()).toEqual({ facil: zero, normal: zero, dificil: zero });
  });

  it('cada resultado suma en su nivel y se conserva', () => {
    recordGame('dificil', 'win', 12);
    recordGame('dificil', 'lose', -20);
    recordGame('dificil', 'draw', 0);
    recordGame('facil', 'win', 40);
    expect(loadStats().dificil).toEqual({ wins: 1, losses: 1, draws: 1, bestMargin: 12 });
    expect(loadStats().facil).toEqual({ wins: 1, losses: 0, draws: 0, bestMargin: 40 });
    expect(loadStats().normal.wins).toBe(0);
  });

  it('la mejor diferencia solo sube con victorias más amplias', () => {
    recordGame('normal', 'win', 8);
    recordGame('normal', 'win', 30);
    recordGame('normal', 'win', 4);
    expect(loadStats().normal.bestMargin).toBe(30);
  });

  it('unas marcas guardadas corruptas se tratan como cero', () => {
    localStorage.setItem('reversi.stats', JSON.stringify({ facil: { wins: 'muchas', losses: -3 }, normal: null }));
    expect(loadStats().facil).toEqual({ wins: 0, losses: 0, draws: 0, bestMargin: 0 });
    expect(loadStats().normal).toEqual({ wins: 0, losses: 0, draws: 0, bestMargin: 0 });
  });
});
