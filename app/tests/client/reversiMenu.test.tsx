// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReversiMenu } from '../../src/reversi/ReversiMenu';
import type { ReversiMenuProps } from '../../src/reversi/ReversiMenu';
import type { ReversiPrefs, Stats } from '../../src/reversi/prefs';

afterEach(cleanup);

const PREFS: ReversiPrefs = { choice: 'facil', skin: 'clasica', color: 'black', clock: 0 };
const ZERO = { wins: 0, losses: 0, draws: 0, bestMargin: 0 };
const STATS: Stats = { facil: ZERO, normal: ZERO, dificil: ZERO };

function setup(over: Partial<ReversiMenuProps> = {}) {
  const props: ReversiMenuProps = {
    prefs: PREFS, onPrefs: vi.fn(), stats: STATS, onlineEnabled: true,
    onStart: vi.fn(), onCreateOnline: vi.fn(), onJoinOnline: vi.fn(), onBack: vi.fn(),
    ...over,
  };
  render(<ReversiMenu {...props} />);
  return props;
}
const btn = (name: RegExp | string) => screen.getByRole('button', { name });
const pressed = (name: RegExp) => btn(name).getAttribute('aria-pressed');

describe('menú de reversi: modos', () => {
  it('ofrece los tres niveles del bot, el modo local y el competitivo, con el elegido marcado', () => {
    setup({ prefs: { ...PREFS, choice: 'normal' } });
    expect([/Fácil/, /Normal/, /Difícil/, /Local/, /Competitivo/].map(pressed)).toEqual(['false', 'true', 'false', 'false', 'false']);
  });

  it('elegir otro modo lo comunica (para que quede recordado)', () => {
    const p = setup();
    fireEvent.click(btn(/Difícil/));
    expect(p.onPrefs).toHaveBeenCalledWith({ ...PREFS, choice: 'dificil' });
  });

  it('el botón principal empieza la partida contra el bot', () => {
    const p = setup();
    fireEvent.click(btn('Comenzar partida'));
    expect(p.onStart).toHaveBeenCalledTimes(1);
    expect(p.onCreateOnline).not.toHaveBeenCalled();
  });

  it('en modo local también empieza una partida (no crea ninguna sala)', () => {
    const p = setup({ prefs: { ...PREFS, choice: 'local' } });
    fireEvent.click(btn('Comenzar partida'));
    expect(p.onStart).toHaveBeenCalledTimes(1);
  });

  it('en competitivo el botón principal crea la sala', () => {
    const p = setup({ prefs: { ...PREFS, choice: 'online' } });
    fireEvent.click(btn('Crear sala'));
    expect(p.onCreateOnline).toHaveBeenCalledTimes(1);
    expect(p.onStart).not.toHaveBeenCalled();
  });

  it('sin servidor de juego, el competitivo aparece apagado y dice por qué', () => {
    setup({ onlineEnabled: false });
    const card = btn(/Competitivo/) as HTMLButtonElement;
    expect(card.disabled).toBe(true);
    expect(card.textContent).toMatch(/requiere servidor/i);
  });
});

describe('menú de reversi: opciones de la partida', () => {
  it('contra el bot se elige color y reloj', () => {
    const p = setup();
    expect(pressed(/Negras/)).toBe('true');
    expect(pressed(/Sin reloj/)).toBe('true');
    fireEvent.click(btn(/Blancas/));
    expect(p.onPrefs).toHaveBeenLastCalledWith({ ...PREFS, color: 'white' });
    fireEvent.click(btn(/30 s/));
    expect(p.onPrefs).toHaveBeenLastCalledWith({ ...PREFS, clock: 30 });
  });

  it('en local solo se elige el reloj: no hay «tu color»', () => {
    setup({ prefs: { ...PREFS, choice: 'local' } });
    expect(screen.queryByRole('button', { name: /Blancas/ })).toBeNull();
    expect(btn(/Sin reloj/)).toBeTruthy();
  });

  it('en competitivo no hay opciones: el reloj y los colores los pone la sala', () => {
    setup({ prefs: { ...PREFS, choice: 'online' } });
    expect(screen.queryByRole('button', { name: /Sin reloj/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Blancas/ })).toBeNull();
  });

  it('elegir un diseño de ficha lo comunica', () => {
    const p = setup();
    fireEvent.click(btn(/Kintsugi/));
    expect(p.onPrefs).toHaveBeenCalledWith({ ...PREFS, skin: 'kintsugi' });
    expect(pressed(/Clásica/)).toBe('true');
  });
});

describe('menú de reversi: unirse a una sala', () => {
  const online = { prefs: { ...PREFS, choice: 'online' as const } };

  it('con menos de 5 caracteres no se puede unir (ni con el botón ni con Enter)', () => {
    const p = setup(online);
    const input = screen.getByPlaceholderText('CÓDIGO');
    fireEvent.change(input, { target: { value: 'abc' } });
    expect((btn('Unirse') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(input.closest('form')!);
    expect(p.onJoinOnline).not.toHaveBeenCalled();
  });

  it('Enter en el código vale igual que pulsar «Unirse»; el código va en mayúsculas', () => {
    const p = setup(online);
    const input = screen.getByPlaceholderText('CÓDIGO');
    fireEvent.change(input, { target: { value: 'ab-c2x' } });
    expect((input as HTMLInputElement).value).toBe('ABC2X');
    fireEvent.submit(input.closest('form')!);
    expect(p.onJoinOnline).toHaveBeenCalledWith('ABC2X');
  });
});

describe('menú de reversi: tus marcas', () => {
  it('muestra el balance del nivel elegido', () => {
    setup({ prefs: { ...PREFS, choice: 'dificil' }, stats: { ...STATS, dificil: { wins: 3, losses: 1, draws: 2, bestMargin: 18 } } });
    const marks = screen.getByText(/Tus marcas/).closest('p')!.textContent!;
    expect(marks).toMatch(/3 victorias/);
    expect(marks).toMatch(/1 derrota(?!s)/);
    expect(marks).toMatch(/2 empates/);
    expect(marks).toMatch(/\+18/);
  });

  it('sin partidas en ese nivel lo dice', () => {
    setup();
    expect(screen.getByText(/Aún no has terminado ninguna partida/)).toBeTruthy();
  });

  it('en local y en competitivo no hay marcas', () => {
    setup({ prefs: { ...PREFS, choice: 'local' } });
    expect(screen.queryByText(/Tus marcas/)).toBeNull();
    expect(screen.queryByText(/Aún no has terminado/)).toBeNull();
  });
});
