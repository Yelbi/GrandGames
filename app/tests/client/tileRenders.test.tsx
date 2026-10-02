// @vitest-environment jsdom
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Cuenta cuántas casillas procesa el tablero (una llamada a cellToTile por
// casilla y render): mide el trabajo real de React, no solo los memo que fallan.
const counter = vi.hoisted(() => ({ cells: 0 }));
vi.mock('../../src/lib/format', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/lib/format')>();
  return { ...mod, cellToTile: (c: Parameters<typeof mod.cellToTile>[0]) => { counter.cells++; return mod.cellToTile(c); } };
});

import { SoloGame } from '../../src/screens/SoloGame';

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
beforeEach(() => { vi.useFakeTimers(); counter.cells = 0; });
afterEach(() => { vi.useRealTimers(); });

describe('rendimiento: una bandera solo procesa su fila', () => {
  it('poner una bandera en Medio (16×16 = 256 casillas) no reprocesa el tablero entero', () => {
    const { container } = render(<SoloGame difficulty="medio" onMenu={() => {}} />);
    act(() => { fireEvent.click(container.querySelector('button[data-cell="8-8"]')!); });
    act(() => { vi.advanceTimersByTime(1_500); }); // termina la animación de apertura

    const hidden = container.querySelector('button[aria-label="Casilla oculta"]')!;
    counter.cells = 0;
    act(() => { fireEvent.contextMenu(hidden); });
    act(() => { vi.advanceTimersByTime(1_000); }); // animación de la bandera + limpieza

    expect(container.querySelector('button[aria-label="Casilla con bandera"]')).not.toBeNull();
    // Antes: 256 casillas × 3 pasadas (cambio, animación, limpieza) = 768.
    // Objetivo: solo la fila afectada (16) en cada pasada.
    expect(counter.cells).toBeLessThanOrEqual(16 * 3);
  });
});
