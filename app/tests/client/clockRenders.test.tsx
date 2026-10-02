// @vitest-environment jsdom
import { act, fireEvent, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Cuenta cuántas veces se dibuja la cabecera (Hud) mientras corre el reloj.
const counter = vi.hoisted(() => ({ renders: 0, shown: [] as number[] }));
vi.mock('../../src/ui/Hud', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/ui/Hud')>();
  return {
    ...mod,
    Hud: (p: ComponentProps<typeof mod.Hud>) => {
      counter.renders++;
      counter.shown.push(Math.floor(p.elapsedMs / 1000));
      return mod.Hud(p);
    },
  };
});

import { SoloGame } from '../../src/screens/SoloGame';

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
beforeEach(() => { vi.useFakeTimers(); counter.renders = 0; counter.shown = []; });
afterEach(() => { vi.useRealTimers(); });

describe('rendimiento: el reloj redibuja solo cuando cambia el segundo', () => {
  it('en 3 s de partida la cabecera se dibuja ~3 veces, no 15', () => {
    const { container } = render(<SoloGame difficulty="facil" onMenu={() => {}} />);
    act(() => { fireEvent.click(container.querySelector('button[data-cell="4-4"]')!); });
    act(() => { vi.advanceTimersByTime(50); });
    counter.renders = 0;
    counter.shown = [];

    for (let i = 0; i < 15; i++) act(() => { vi.advanceTimersByTime(200); });

    expect(counter.renders).toBeLessThanOrEqual(4);
    // …y aun así muestra cada segundo.
    expect(counter.shown).toEqual(expect.arrayContaining([1, 2, 3]));
  });
});
