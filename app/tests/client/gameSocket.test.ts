// @vitest-environment jsdom
/* useGameSocket contra el servidor REAL: volver a la sala tras recargar la página
   (el asiento se guarda en sessionStorage), no pelearse por el asiento entre dos
   pestañas, y recuperarse cuando la reconexión automática se rinde. Usa el
   protocolo de Reversi (`rv:`), pero el hook es el mismo para todos los juegos. */

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Client, sleep, startServer } from '../e2e/harness';
import type { Msg, TestServer } from '../e2e/harness';
import { useGameSocket } from '../../src/net/useGameSocket';
import type { GameSocketOptions } from '../../src/net/useGameSocket';

let server: TestServer;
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
afterEach(() => { sessionStorage.clear(); });

type Room = { code: string; players: Array<{ slot: string; connected: boolean }> };
const SEAT_KEY = 'grandgames.seat.reversi';

function useRv(extra: Partial<GameSocketOptions<unknown>> = {}) {
  return useGameSocket<Room, unknown, string>({ prefix: 'rv:', resumeKey: 'reversi', ...extra });
}

/** Una sala de Reversi creada por un cliente «crudo» (Ana), lista para que entre un invitado. */
async function hostedRoom(): Promise<{ ana: Client; code: string }> {
  const ana = await Client.connect(server.url);
  ana.send({ t: 'rv:create', name: 'Ana', skin: 'clasica' });
  const joined = await ana.next((m: Msg) => m.t === 'rv:joined');
  return { ana, code: joined.code as string };
}

const bothConnected = (ana: Client) =>
  ana.next((m: Msg) => m.t === 'rv:room' && (m.room as Room).players.length === 2 && (m.room as Room).players.every((p) => p.connected), 6_000);

describe('volver a la sala tras recargar la página', () => {
  it('una recarga a mitad de sala recupera el mismo asiento', async () => {
    const { ana, code } = await hostedRoom();
    const before = renderHook(() => useRv());
    act(() => before.result.current.enter('join', { code, name: 'Beto', skin: 'aro' }));
    await waitFor(() => expect(before.result.current.you).toBe('p2'));
    await bothConnected(ana);

    // Recarga: el socket muere de golpe y la página desaparece sin despedirse.
    act(() => { sockets[sockets.length - 1].close(); before.unmount(); });

    const after = renderHook(() => useRv());
    expect(after.result.current.resuming).toBe(true);
    await waitFor(() => expect(after.result.current.room?.code).toBe(code), { timeout: 5_000 });
    expect(after.result.current.you).toBe('p2');
    expect(after.result.current.resuming).toBe(false);
    await bothConnected(ana);

    after.unmount();
    ana.close();
  }, 15_000);

  it('salir de la sala olvida el asiento: la siguiente visita empieza de cero', async () => {
    const { ana, code } = await hostedRoom();
    const first = renderHook(() => useRv());
    act(() => first.result.current.enter('join', { code, name: 'Beto', skin: 'aro' }));
    await waitFor(() => expect(first.result.current.you).toBe('p2'));

    act(() => first.result.current.leave());
    first.unmount();

    const second = renderHook(() => useRv());
    expect(second.result.current.resuming).toBe(false);
    await sleep(300);
    expect(second.result.current.status).toBe('idle');
    second.unmount();
    ana.close();
  });

  it('un asiento guardado de una sala que ya no existe se descarta en silencio', async () => {
    sessionStorage.setItem(SEAT_KEY, JSON.stringify({ code: 'ZZZZZ', token: 'ya-no-vale' }));
    const h = renderHook(() => useRv());
    expect(h.result.current.resuming).toBe(true);
    await waitFor(() => expect(h.result.current.resuming).toBe(false), { timeout: 5_000 });
    expect(h.result.current.room).toBeNull();
    expect(h.result.current.error).toBeNull();
    expect(sessionStorage.getItem(SEAT_KEY)).toBeNull();
    h.unmount();
  });

  it('sin la opción de reanudar no se guarda ni se recupera nada', async () => {
    const { ana, code } = await hostedRoom();
    const plain = renderHook(() => useGameSocket<Room, unknown, string>({ prefix: 'rv:' }));
    act(() => plain.result.current.enter('join', { code, name: 'Beto', skin: 'aro' }));
    await waitFor(() => expect(plain.result.current.you).toBe('p2'));
    expect(sessionStorage.length).toBe(0);
    plain.unmount();
    ana.close();
  });
});

describe('probar otro código estando ya en una sala', () => {
  it('un código inexistente no te saca de la sala en la que estás', async () => {
    const { ana, code } = await hostedRoom();
    const h = renderHook(() => useRv());
    act(() => h.result.current.enter('join', { code, name: 'Beto', skin: 'aro' }));
    await waitFor(() => expect(h.result.current.you).toBe('p2'));
    await bothConnected(ana);

    act(() => h.result.current.enter('join', { code: 'ZZZZZ', name: 'Beto', skin: 'aro' }));
    await waitFor(() => expect(h.result.current.error).toBe('No existe una sala con ese código.'));
    // El servidor NO lo sacó de la sala (rechazó el cambio): el cliente debe seguir en ella.
    expect(h.result.current.room?.code).toBe(code);
    expect(h.result.current.you).toBe('p2');

    h.unmount();
    ana.close();
  });
});

describe('la misma partida abierta en dos pestañas', () => {
  it('la pestaña vieja se entera y deja de reclamar el asiento', async () => {
    const { ana, code } = await hostedRoom();
    const oldTab = renderHook(() => useRv());
    act(() => oldTab.result.current.enter('join', { code, name: 'Beto', skin: 'aro' }));
    await waitFor(() => expect(oldTab.result.current.you).toBe('p2'));

    // Pestaña duplicada: mismo sessionStorage, así que reclama el mismo asiento.
    const newTab = renderHook(() => useRv());
    await waitFor(() => expect(newTab.result.current.room?.code).toBe(code), { timeout: 5_000 });
    await waitFor(() => expect(oldTab.result.current.room).toBeNull());
    expect(oldTab.result.current.error).toMatch(/otra pestaña/i);

    // Sin el aviso, las dos pestañas se quitaban el asiento cada medio segundo.
    await sleep(1_600);
    expect(newTab.result.current.status).toBe('open');
    expect(newTab.result.current.reconnecting).toBe(false);
    expect(newTab.result.current.you).toBe('p2');
    expect(oldTab.result.current.you).toBeNull();

    oldTab.unmount();
    newTab.unmount();
    ana.close();
  }, 15_000);
});

describe('cuando la reconexión automática se rinde', () => {
  it('queda marcada como perdida y «reintentar» recupera el asiento', async () => {
    const { ana, code } = await hostedRoom();
    const h = renderHook(() => useRv({ reconnect: { maxAttempts: 2, baseDelayMs: 20 } }));
    act(() => h.result.current.enter('join', { code, name: 'Beto', skin: 'aro' }));
    await waitFor(() => expect(h.result.current.you).toBe('p2'));
    await bothConnected(ana);

    // El servidor deja de ser alcanzable: los reintentos fallan hasta agotarse.
    vi.stubEnv('VITE_WS_URL', 'ws://127.0.0.1:9');
    act(() => sockets[sockets.length - 1].close());
    await waitFor(() => expect(h.result.current.lost).toBe(true), { timeout: 8_000 });
    expect(h.result.current.reconnecting).toBe(false);
    expect(h.result.current.room?.code).toBe(code); // sigue en pantalla: no se tira la partida

    vi.stubEnv('VITE_WS_URL', server.url);
    act(() => h.result.current.retry());
    await waitFor(() => expect(h.result.current.status).toBe('open'), { timeout: 5_000 });
    await waitFor(() => expect(h.result.current.lost).toBe(false));
    await bothConnected(ana);

    h.unmount();
    ana.close();
  }, 20_000);
});
