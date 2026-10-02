// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSoloGame } from '../../src/game/useSoloGame';
import { MOVE_FLAG, MOVE_REVEAL, replaySolo } from '../../shared/replay';
import { resolveSpec } from '../../shared/types';
import { winningMoves } from '../helpers';

const SPEC = resolveSpec('facil');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
});
afterEach(() => { vi.useRealTimers(); });

function setup() {
  return renderHook(() => useSoloGame(SPEC, null));
}

describe('useSoloGame: partidas clasificadas', () => {
  it('una partida jugada con la semilla del servidor se verifica con el mismo tiempo', () => {
    const { result } = setup();
    let applied = false;
    act(() => { applied = result.current.seedBoard(777); });
    expect(applied).toBe(true);

    // Mismo recorrido que haría un jugador: una jugada cada 150 ms.
    const plan = winningMoves(SPEC, 777, 0);
    plan.forEach(([, r, c], i) => {
      if (i > 0) act(() => { vi.advanceTimersByTime(150); });
      act(() => { result.current.reveal(r, c); });
    });

    expect(result.current.status).toBe('won');
    const replay = replaySolo(SPEC, 777, result.current.getMoves());
    expect(replay).toMatchObject({ ok: true, won: true });
    expect(replay.timeMs).toBe(result.current.elapsedMs);
    expect(replay.timeMs).toBe((plan.length - 1) * 150);
  });

  it('la semilla ya no se puede cambiar después del primer clic', () => {
    const { result } = setup();
    act(() => { result.current.reveal(4, 4); });
    expect(result.current.seedBoard(1)).toBe(false);
  });

  it('registra banderas y no registra acciones que no cambian nada', () => {
    const { result } = setup();
    act(() => { result.current.seedBoard(777); });
    act(() => { result.current.flag(0, 0); });
    act(() => { vi.advanceTimersByTime(40); });
    act(() => { result.current.flag(0, 0); });
    act(() => { result.current.reveal(4, 4); });
    act(() => { result.current.reveal(4, 4); }); // ya revelada → no-op
    const kinds = result.current.getMoves().map((m) => m[0]);
    expect(kinds).toEqual([MOVE_FLAG, MOVE_FLAG, MOVE_REVEAL]);
    expect(result.current.getMoves().map((m) => m[3])).toEqual([0, 40, 40]);
  });

  it('una partida nueva empieza con el registro vacío', () => {
    const { result } = setup();
    act(() => { result.current.reveal(4, 4); });
    act(() => { result.current.reset(); });
    expect(result.current.getMoves()).toEqual([]);
    expect(result.current.seedBoard(5)).toBe(true);
  });
});
