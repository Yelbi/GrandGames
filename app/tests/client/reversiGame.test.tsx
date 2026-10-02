// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Cuenta los renders del tablero conservando el memo (como boardRenders.test).
const counter = vi.hoisted(() => ({ renders: 0 }));
vi.mock('../../src/reversi/ReversiBoard', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/reversi/ReversiBoard')>();
  const Real = mod.ReversiBoard as unknown as { type: (p: unknown) => unknown } & ComponentType<unknown>;
  const counted = (p: unknown) => { counter.renders++; return Real.type(p); };
  return { ...mod, ReversiBoard: { ...Real, type: counted } };
});

import { applyMove, initialBoard } from '../../shared/reversi';
import { audio } from '../../src/audio/engine';
import { ReversiGame } from '../../src/reversi/ReversiGame';
import type { ReversiGameView } from '../../src/reversi/ReversiGame';

const VALID = new Set([19, 26, 37, 44]);
const NO_ANIM = {};

function view(over: Partial<ReversiGameView> = {}): ReversiGameView {
  return {
    board: initialBoard(), validSet: VALID, blackSkin: 'clasica', whiteSkin: 'clasica',
    flipInfo: NO_ANIM, newInfo: NO_ANIM, lastMove: null, introGen: 1, showCoords: true,
    interactive: true, onPlay: vi.fn(),
    modeLabel: 'BOT · FÁCIL', moveNum: 0, turn: 'p1',
    black: { name: 'Tú · negras', sub: 'Tu turno', score: 2, skin: 'clasica' },
    white: { name: 'Novato · blancas', sub: 'Meditando la jugada…', score: 2, skin: 'clasica' },
    timer: null, turnSeconds: 30, history: [], comboShow: false, comboText: '', notice: null,
    menu: {
      button: '‖ Pausa', open: false, eyebrow: 'Pausa · 静', kanji: '静', title: 'Un respiro',
      text: 'El tablero espera en silencio.', resumeLabel: 'Reanudar',
      onOpen: vi.fn(), onClose: vi.fn(), onRestart: vi.fn(), resignLabel: 'Abandonar', onResign: vi.fn(),
    },
    end: null,
    ...over,
  };
}

beforeEach(() => { counter.renders = 0; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('pantalla de partida: reloj', () => {
  it('sin reloj no aparece el bloque de tiempo', () => {
    render(<ReversiGame {...view()} />);
    expect(screen.queryByText('TIEMPO DE TURNO')).toBeNull();
  });

  it('con reloj muestra los segundos que quedan', () => {
    render(<ReversiGame {...view({ timer: 12 })} />);
    expect(screen.getByText('TIEMPO DE TURNO')).toBeTruthy();
    expect(screen.getByText('12s')).toBeTruthy();
  });

  it('los ticks del reloj no vuelven a dibujar el tablero', () => {
    const base = view({ timer: 30 });
    const { rerender } = render(<ReversiGame {...base} />);
    const first = counter.renders;
    for (let t = 29; t >= 20; t--) rerender(<ReversiGame {...base} timer={t} />);
    expect(counter.renders).toBe(first);
    expect(screen.getByText('20s')).toBeTruthy();
  });
});

describe('pantalla de partida: avisos y turno', () => {
  it('un pase o una jugada automática se anuncian en una región viva', () => {
    render(<ReversiGame {...view({ notice: 'Novato pasa: no tiene jugadas.' })} />);
    expect(screen.getByRole('status').textContent).toBe('Novato pasa: no tiene jugadas.');
  });

  it('solo la tarjeta de quien tiene el turno muestra su subtítulo', () => {
    const { rerender } = render(<ReversiGame {...view({ turn: 'p1' })} />);
    expect(screen.queryByText('Tu turno')).toBeTruthy();
    expect(screen.queryByText('Meditando la jugada…')).toBeNull();
    rerender(<ReversiGame {...view({ turn: 'p2' })} />);
    expect(screen.queryByText('Tu turno')).toBeNull();
    expect(screen.queryByText('Meditando la jugada…')).toBeTruthy();
  });

  it('en el registro, una jugada hecha por el reloj se distingue de una elegida', () => {
    render(<ReversiGame {...view({
      history: [
        { num: 2, p: 'p2', text: 'Novato · C3', flips: 1 },
        { num: 1, p: 'p1', text: 'Tú · D3', flips: 1, auto: true },
      ],
    })} />);
    const auto = screen.getByText('Tú · D3').closest('li')!;
    const chosen = screen.getByText('Novato · C3').closest('li')!;
    expect(auto.textContent).toMatch(/tiempo agotado/i);
    expect(chosen.textContent).not.toMatch(/tiempo agotado/i);
  });
});

describe('pantalla de partida: deshacer', () => {
  it('sin la opción no hay botón', () => {
    render(<ReversiGame {...view()} />);
    expect(screen.queryByRole('button', { name: /Deshacer/ })).toBeNull();
  });

  it('activo cuando hay algo que deshacer; apagado cuando no', () => {
    const onUndo = vi.fn();
    const { rerender } = render(<ReversiGame {...view({ onUndo, canUndo: false })} />);
    const off = screen.getByRole('button', { name: /Deshacer/ }) as HTMLButtonElement;
    expect(off.disabled).toBe(true);
    rerender(<ReversiGame {...view({ onUndo, canUndo: true })} />);
    fireEvent.click(screen.getByRole('button', { name: /Deshacer/ }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });
});

describe('pantalla de partida: diálogos', () => {
  it('el menú de la partida es un diálogo con nombre, recibe el foco y Escape lo cierra', () => {
    const v = view();
    v.menu = { ...v.menu, open: true };
    render(<ReversiGame {...v} />);
    const dialog = screen.getByRole('dialog', { name: 'Un respiro' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(v.menu.onClose).toHaveBeenCalledTimes(1);
  });

  it('cada botón del menú hace lo suyo', () => {
    const v = view();
    v.menu = { ...v.menu, open: true };
    render(<ReversiGame {...v} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reiniciar partida' }));
    fireEvent.click(screen.getByRole('button', { name: 'Abandonar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reanudar' }));
    expect(v.menu.onRestart).toHaveBeenCalledTimes(1);
    expect(v.menu.onResign).toHaveBeenCalledTimes(1);
    expect(v.menu.onClose).toHaveBeenCalledTimes(1);
  });

  it('sin «reiniciar» (duelo en línea) no se ofrece', () => {
    const v = view();
    v.menu = { ...v.menu, open: true, onRestart: undefined };
    render(<ReversiGame {...v} />);
    expect(screen.queryByRole('button', { name: 'Reiniciar partida' })).toBeNull();
  });

  it('el resultado es un diálogo con el marcador y sus dos salidas', () => {
    const onRematch = vi.fn(), onMenu = vi.fn();
    render(<ReversiGame {...view({
      black: { name: 'Tú · negras', score: 40, skin: 'clasica' },
      white: { name: 'Novato · blancas', score: 24, skin: 'clasica' },
      end: { tone: 'win', eyebrow: '勝利 · Victoria', kanji: '勝', title: 'Victoria', msg: 'Dominaste el tablero.', petals: false, rematchLabel: 'Revancha', onRematch, onMenu },
    })} />);
    const dialog = screen.getByRole('dialog', { name: 'Victoria' });
    expect(dialog.textContent).toContain('Dominaste el tablero.');
    expect(dialog.textContent).toMatch(/40.*FICHAS.*24/);
    fireEvent.click(screen.getByRole('button', { name: 'Revancha' }));
    fireEvent.click(screen.getByRole('button', { name: 'Menú' }));
    expect(onRematch).toHaveBeenCalledTimes(1);
    expect(onMenu).toHaveBeenCalledTimes(1);
  });
});

describe('pantalla de partida: sonido', () => {
  it('colocar una ficha suena; deshacer no', () => {
    const play = vi.spyOn(audio, 'play').mockImplementation(() => {});
    const res = applyMove(initialBoard(), 19, 'p1')!;
    const { rerender } = render(<ReversiGame {...view()} />);
    expect(play).not.toHaveBeenCalled();

    rerender(<ReversiGame {...view({ board: res.board, moveNum: 1, lastMove: 19, flipInfo: { 27: 225 }, newInfo: { 19: 0 } })} />);
    expect(play.mock.calls.map((c) => c[0])).toEqual(['rvPlace', 'rvFlip']);

    play.mockClear();
    rerender(<ReversiGame {...view({ moveNum: 0, lastMove: null })} />); // deshecho
    expect(play).not.toHaveBeenCalled();
  });

  it('el botón de sonido refleja el ajuste y lo cambia', () => {
    const before = audio.sfxEnabled;
    render(<ReversiGame {...view()} />);
    const btn = screen.getByRole('button', { name: /Sonido/ });
    expect(btn.getAttribute('aria-pressed')).toBe(String(before));
    fireEvent.click(btn);
    expect(audio.sfxEnabled).toBe(!before);
    expect(screen.getByRole('button', { name: /Sonido/ }).getAttribute('aria-pressed')).toBe(String(!before));
    audio.setSfxEnabled(before);
  });
});
