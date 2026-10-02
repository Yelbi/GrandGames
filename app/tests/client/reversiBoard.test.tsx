// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyMove, initialBoard } from '../../shared/reversi';
import { ReversiBoard } from '../../src/reversi/ReversiBoard';
import type { ReversiBoardProps } from '../../src/reversi/ReversiBoard';

afterEach(cleanup);

function setup(over: Partial<ReversiBoardProps> = {}) {
  const onPlay = vi.fn();
  const props: ReversiBoardProps = {
    board: initialBoard(),
    validSet: new Set([19, 26, 37, 44]),
    blackSkin: 'clasica', whiteSkin: 'clasica',
    flipInfo: {}, newInfo: {}, lastMove: null, moveKey: 0, introGen: 1,
    showCoords: true, interactive: true, onPlay,
    ...over,
  };
  const view = render(<ReversiBoard {...props} />);
  return { ...view, onPlay, props };
}

const cell = (name: RegExp) => screen.getByRole('button', { name });

describe('tablero de reversi: lectura', () => {
  it('cada casilla dice su coordenada y lo que contiene', () => {
    setup();
    expect(cell(/^A1/).getAttribute('aria-label')).toBe('A1, vacía');
    expect(cell(/^E4/).getAttribute('aria-label')).toBe('E4, ficha negra');
    expect(cell(/^D4/).getAttribute('aria-label')).toBe('D4, ficha blanca');
    expect(cell(/^D3/).getAttribute('aria-label')).toBe('D3, vacía, jugada posible');
  });

  it('la última jugada queda señalada', () => {
    const after = applyMove(initialBoard(), 19, 'p1')!.board;
    setup({ board: after, validSet: new Set(), lastMove: 19 });
    expect(cell(/^D3/).getAttribute('aria-label')).toBe('D3, ficha negra, última jugada');
    expect(screen.getAllByRole('button').filter((b) => /última jugada/.test(b.getAttribute('aria-label') ?? ''))).toHaveLength(1);
  });
});

describe('tablero de reversi: jugar', () => {
  it('pulsar una jugada posible la juega; pulsar otra casilla no hace nada', () => {
    const { onPlay } = setup();
    fireEvent.click(cell(/^A1/));
    expect(onPlay).not.toHaveBeenCalled();
    fireEvent.click(cell(/^D3/));
    expect(onPlay).toHaveBeenCalledTimes(1);
    expect(onPlay).toHaveBeenCalledWith(19);
  });

  it('si no es tu turno el tablero no responde', () => {
    const { onPlay } = setup({ interactive: false });
    fireEvent.click(cell(/^D3/));
    expect(onPlay).not.toHaveBeenCalled();
  });

  it('se puede jugar con el teclado: las flechas mueven el foco y Enter coloca la ficha', () => {
    const { onPlay } = setup();
    // El foco empieza en la primera jugada posible (D3).
    const start = cell(/^D3/);
    expect(start.tabIndex).toBe(0);
    start.focus();

    fireEvent.keyDown(start, { key: 'ArrowDown' }); // D4
    expect(document.activeElement).toBe(cell(/^D4/));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' }); // C4, jugada posible
    expect(document.activeElement).toBe(cell(/^C4/));
    fireEvent.click(document.activeElement!); // Enter/Espacio en un botón = clic
    expect(onPlay).toHaveBeenCalledWith(26);
  });

  it('el foco no se sale del tablero por los bordes', () => {
    setup();
    const corner = cell(/^A1/);
    corner.focus();
    fireEvent.keyDown(corner, { key: 'ArrowUp' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(corner);
  });

  it('solo una casilla entra en el orden de tabulación', () => {
    setup();
    expect(screen.getAllByRole('button').filter((b) => b.tabIndex === 0)).toHaveLength(1);
  });
});

describe('tablero de reversi: animación de volteo', () => {
  it('una ficha volteada muestra primero su color anterior y espera su turno en la ola', () => {
    // Negras juegan D3 y voltean D4 (27), que era blanca.
    const res = applyMove(initialBoard(), 19, 'p1')!;
    const { container } = setup({ board: res.board, validSet: new Set(), flipInfo: { 27: 225 }, newInfo: { 19: 0 }, lastMove: 19, moveKey: 1 });
    const flipped = container.querySelector('[data-i="27"] .rv-disc')!;
    expect(flipped.classList.contains('rv-face--black')).toBe(true);
    expect(flipped.classList.contains('rv-disc--flip')).toBe(true);
    expect((flipped as HTMLElement).style.getPropertyValue('--d')).toBe('225ms');
    expect(flipped.querySelector('.rv-disc__old')!.classList.contains('rv-face--white')).toBe(true);
    // La recién colocada entra con su propia animación; las demás quedan quietas.
    expect(container.querySelector('[data-i="19"] .rv-disc')!.classList.contains('rv-disc--in')).toBe(true);
    expect(container.querySelector('[data-i="28"] .rv-disc')!.className).toBe('rv-disc rv-face--black');
  });
});
