// @vitest-environment jsdom
import { act, fireEvent, render } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Cuenta cuántas casillas procesa el tablero infinito por render.
const counter = vi.hoisted(() => ({ cells: 0 }));
vi.mock('../../src/lib/format', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/lib/format')>();
  return { ...mod, cellToTile: (c: Parameters<typeof mod.cellToTile>[0]) => { counter.cells++; return mod.cellToTile(c); } };
});

import { InfiniteGame } from '../../src/screens/InfiniteGame';

beforeAll(() => {
  // jsdom no trae PointerEvent: sin él los eventos llegan sin clientX y no hay arrastre.
  if (!('PointerEvent' in window)) {
    class PointerEventPolyfill extends MouseEvent {
      pointerId: number;
      pointerType: string;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.pointerType = init.pointerType ?? 'mouse';
      }
    }
    (window as unknown as { PointerEvent: unknown }).PointerEvent = PointerEventPolyfill;
  }
  // jsdom no mide nada: el ResizeObserver falso informa un viewport de 600×400.
  globalThis.ResizeObserver = class {
    constructor(private cb: ResizeObserverCallback) {}
    observe() { this.cb([{ contentRect: { width: 600, height: 400 } } as ResizeObserverEntry], this as unknown as ResizeObserver); }
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
beforeEach(() => { counter.cells = 0; });

function drag(el: Element, from: [number, number], to: [number, number]) {
  fireEvent.pointerDown(el, { button: 0, clientX: from[0], clientY: from[1], pointerId: 1, pointerType: 'mouse' });
  fireEvent.pointerMove(el, { clientX: to[0], clientY: to[1], pointerId: 1, pointerType: 'mouse' });
}

describe('rendimiento: arrastrar el mapa infinito', () => {
  it('moverse dentro de la misma casilla no reprocesa ninguna casilla', () => {
    const { container } = render(<InfiniteGame onMenu={() => {}} />);
    const viewport = container.querySelector('.inf-viewport')!;
    expect(container.querySelectorAll('button[data-cell]').length).toBeGreaterThan(100);
    // 1 px no cruza ningún borde de casilla (paso de 38 px).
    act(() => drag(viewport, [300, 200], [300, 200]));
    counter.cells = 0;
    act(() => { fireEvent.pointerMove(viewport, { clientX: 290, clientY: 200, pointerId: 1, pointerType: 'mouse' }); });
    act(() => { fireEvent.pointerMove(viewport, { clientX: 288, clientY: 199, pointerId: 1, pointerType: 'mouse' }); });
    expect(counter.cells).toBe(0);
  });

  it('cruzar el borde de una columna solo procesa la columna nueva, no toda la ventana', () => {
    const { container } = render(<InfiniteGame onMenu={() => {}} />);
    const viewport = container.querySelector('.inf-viewport')!;
    const visible = container.querySelectorAll('button[data-cell]').length;
    const cellsShown = () => new Set([...container.querySelectorAll('button[data-cell]')].map((b) => b.getAttribute('data-cell')));
    const before = cellsShown();
    act(() => drag(viewport, [300, 200], [300, 200]));
    counter.cells = 0;
    act(() => { fireEvent.pointerMove(viewport, { clientX: 300 - 40, clientY: 200, pointerId: 1, pointerType: 'mouse' }); });
    // El arrastre ocurrió de verdad: aparecen casillas nuevas.
    expect([...cellsShown()].some((k) => !before.has(k))).toBe(true);
    // ~1 columna (≈ una docena de casillas), no las ~ventana completa.
    expect(counter.cells).toBeLessThan(visible / 4);
  });
});
