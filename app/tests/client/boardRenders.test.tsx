// @vitest-environment jsdom
import { act, fireEvent, render } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Cuenta los renders del tablero sin cambiar su semántica: si GameBoard es un
// componente memo, el contador envuelve su función interna (memo se conserva).
const counter = vi.hoisted(() => ({ renders: 0 }));
vi.mock('../../src/game/GameBoard', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/game/GameBoard')>();
  const Real = mod.GameBoard as unknown as { type?: ComponentType<unknown> } & ComponentType<unknown>;
  const inner = (Real.type ?? Real) as (p: unknown) => unknown;
  const counted = (p: unknown) => { counter.renders++; return inner(p); };
  return { ...mod, GameBoard: Real.type ? { ...Real, type: counted } : counted };
});

import { SoloGame } from '../../src/screens/SoloGame';

beforeAll(() => {
  // jsdom no trae ResizeObserver (lo usa useFitTile).
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
beforeEach(() => { vi.useFakeTimers(); counter.renders = 0; });
afterEach(() => { vi.useRealTimers(); });

describe('rendimiento: el reloj no redibuja el tablero', () => {
  it('con la partida en marcha, los ticks del reloj no vuelven a pintar el tablero', () => {
    const { container } = render(<SoloGame difficulty="facil" onMenu={() => {}} />);
    act(() => { fireEvent.click(container.querySelector('button[data-cell="4-4"]')!); });
    // Deja terminar la animación de revelado (el tablero limpia su propio estado
    // ~600 ms después: ese render es legítimo, no viene del reloj).
    act(() => { vi.advanceTimersByTime(1_500); });
    const afterClick = counter.renders;

    // 10 ticks de 200 ms, cada uno en su propio act (como en el navegador).
    for (let i = 0; i < 10; i++) act(() => { vi.advanceTimersByTime(200); });
    expect(counter.renders).toBe(afterClick);
  });
});
