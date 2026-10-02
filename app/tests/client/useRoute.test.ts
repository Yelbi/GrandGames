// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useRoute } from '../../src/games/useRoute';

beforeEach(() => {
  history.replaceState(null, '', '/');
});

describe('useRoute', () => {
  it('abrir un juego cambia la URL y "atrás" vuelve al menú', async () => {
    const { result } = renderHook(() => useRoute());
    expect(result.current.route.game).toBeNull();

    act(() => result.current.open('reversi'));
    expect(location.hash).toBe('#/reversi');
    expect(result.current.route.game).toBe('reversi');

    act(() => history.back());
    await waitFor(() => expect(result.current.route.game).toBeNull());
  });

  it('salir de un juego abierto desde el menú vuelve a esa entrada del historial', async () => {
    const { result } = renderHook(() => useRoute());
    act(() => result.current.open('cuatro'));
    const depth = history.length;
    act(() => result.current.exit());
    await waitFor(() => expect(result.current.route.game).toBeNull());
    expect(history.length).toBe(depth); // no apila entradas nuevas
  });

  it('salir de un juego abierto directamente (enlace) va al menú sin abandonar la web', () => {
    history.replaceState(null, '', '/#/buscaminas?sala=ABCDE');
    const { result } = renderHook(() => useRoute());
    expect(result.current.route).toEqual({ game: 'buscaminas', invite: 'ABCDE' });
    act(() => result.current.exit());
    expect(result.current.route.game).toBeNull();
    expect(location.hash).toBe('#/');
  });

  it('una vez usada, la invitación desaparece de la URL (recargar no vuelve a unirse)', () => {
    history.replaceState(null, '', '/#/cuatro?sala=K7P2Q');
    const { result } = renderHook(() => useRoute());
    act(() => result.current.dropInvite());
    expect(result.current.route).toEqual({ game: 'cuatro', invite: null });
    expect(location.hash).toBe('#/cuatro');
  });
});
