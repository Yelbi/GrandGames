// @vitest-environment jsdom
/* Hooks de conexión de los tres juegos online contra el servidor REAL:
   crear sala, unirse, caída de red con reconexión automática y salir. */

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startServer } from '../e2e/harness';
import type { TestServer } from '../e2e/harness';
import { useRoom } from '../../src/net/useRoom';
import { useReversiRoom } from '../../src/reversi/useReversiRoom';
import { useCuatroRoom } from '../../src/cuatro/useCuatroRoom';

let server: TestServer;

// Registra cada WebSocket que abren los hooks para poder "cortar la red".
const sockets: WebSocket[] = [];
const RealWS = globalThis.WebSocket;
class TrackedWS extends RealWS {
  constructor(url: string | URL, protocols?: string | string[]) {
    super(url, protocols);
    sockets.push(this);
  }
}

beforeAll(async () => {
  server = await startServer();
  vi.stubEnv('VITE_WS_URL', server.url);
  globalThis.WebSocket = TrackedWS as unknown as typeof WebSocket;
}, 60_000);
afterAll(async () => {
  globalThis.WebSocket = RealWS;
  vi.unstubAllEnvs();
  await server.stop();
});

interface HookState {
  status: string;
  reconnecting: boolean;
  you: unknown;
  room: { code: string; players: Array<{ connected: boolean }> } | null;
  error: string | null;
  joinRoom: (code: string, name: string) => void;
  setReady: (ready: boolean) => void;
  leave: () => void;
}

const HOOKS: Array<{ name: string; use: () => HookState; create: (h: HookState) => void; join: (h: HookState, code: string) => void }> = [
  {
    name: 'buscaminas',
    use: () => useRoom() as unknown as HookState,
    create: (h) => (h as unknown as ReturnType<typeof useRoom>).createRoom('coop', 'facil', 'Ana'),
    join: (h, code) => (h as unknown as ReturnType<typeof useRoom>).joinRoom(code, 'Beto'),
  },
  {
    name: 'reversi',
    use: () => useReversiRoom() as unknown as HookState,
    create: (h) => (h as unknown as ReturnType<typeof useReversiRoom>).createRoom('Ana', 'clasica'),
    join: (h, code) => (h as unknown as ReturnType<typeof useReversiRoom>).joinRoom(code, 'Beto', 'aro'),
  },
  {
    name: '4 en línea',
    use: () => useCuatroRoom() as unknown as HookState,
    create: (h) => (h as unknown as ReturnType<typeof useCuatroRoom>).createRoom('Ana', 3),
    join: (h, code) => (h as unknown as ReturnType<typeof useCuatroRoom>).joinRoom(code, 'Beto'),
  },
];

describe.each(HOOKS)('hook de sala: $name', (g) => {
  it('crea, se une, se reconecta tras un corte y sale', async () => {
    const a = renderHook(() => g.use());
    const b = renderHook(() => g.use());

    act(() => g.create(a.result.current));
    await waitFor(() => expect(a.result.current.room?.code).toMatch(/^[A-Z0-9]{5}$/));
    const code = a.result.current.room!.code;

    act(() => g.join(b.result.current, code));
    await waitFor(() => expect(a.result.current.room?.players).toHaveLength(2));
    expect(b.result.current.room?.code).toBe(code);

    // Corte de red en B: el hook debe reconectar solo y recuperar su asiento.
    const bSocket = sockets[sockets.length - 1];
    act(() => bSocket.close());
    await waitFor(() => expect(b.result.current.reconnecting).toBe(true));
    await waitFor(() => expect(b.result.current.reconnecting).toBe(false), { timeout: 5_000 });
    await waitFor(() => expect(a.result.current.room?.players.every((p) => p.connected)).toBe(true));
    expect(b.result.current.room?.code).toBe(code);
    expect(b.result.current.status).toBe('open');

    // Salir: B vuelve a estado inicial y A ve que se fue.
    act(() => b.result.current.leave());
    expect(b.result.current.room).toBeNull();
    await waitFor(() => expect(a.result.current.room?.players).toHaveLength(1));

    a.unmount();
    b.unmount();
  }, 15_000);

  it('pulsar algo mientras se reconecta no hace perder el asiento', async () => {
    const a = renderHook(() => g.use());
    const b = renderHook(() => g.use());
    act(() => g.create(a.result.current));
    await waitFor(() => expect(a.result.current.room?.code).toBeTruthy());
    act(() => g.join(b.result.current, a.result.current.room!.code));
    await waitFor(() => expect(a.result.current.room?.players).toHaveLength(2));

    // Corte de red en B. Mientras espera el reintento, B (que no sabe que se cayó)
    // pulsa un botón: antes eso abría una conexión nueva SIN reclamar el asiento y
    // cancelaba el reintento → B quedaba "conectado" pero fuera de la sala.
    const bSocket = sockets[sockets.length - 1];
    act(() => bSocket.close());
    await waitFor(() => expect(b.result.current.reconnecting).toBe(true));
    act(() => b.result.current.setReady(true));

    await waitFor(() => expect(a.result.current.room?.players.every((p) => p.connected)).toBe(true), { timeout: 5_000 });
    expect(b.result.current.reconnecting).toBe(false);
    expect(b.result.current.status).toBe('open');
    expect(b.result.current.room?.code).toBe(a.result.current.room!.code);
    a.unmount();
    b.unmount();
  }, 15_000);

  it('salir del juego (desmontar) estando en una sala libera el asiento al momento', async () => {
    const a = renderHook(() => g.use());
    const b = renderHook(() => g.use());
    act(() => g.create(a.result.current));
    await waitFor(() => expect(a.result.current.room?.code).toBeTruthy());
    act(() => g.join(b.result.current, a.result.current.room!.code));
    await waitFor(() => expect(a.result.current.room?.players).toHaveLength(2));

    b.unmount(); // p. ej. "atrás" del navegador → vuelve al menú
    // Sin despedida el servidor guardaría el asiento 45 s como "desconectado".
    await waitFor(() => expect(a.result.current.room?.players).toHaveLength(1), { timeout: 2_000 });
    a.unmount();
  });

  it('unirse a un código inexistente deja un error visible', async () => {
    const h = renderHook(() => g.use());
    act(() => g.join(h.result.current, 'ZZZZZ'));
    await waitFor(() => expect(h.result.current.error).toBe('No existe una sala con ese código.'));
    expect(h.result.current.room).toBeNull();
    h.unmount();
  });
});
