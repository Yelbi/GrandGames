// @vitest-environment jsdom
/* Un enlace de invitación se une a la sala desde un efecto al montar. En
   desarrollo React (StrictMode) monta, desmonta y vuelve a montar: la unión
   no debe perderse por el cierre del socket en ese desmontaje simulado. */

import { StrictMode, createElement, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Client, startServer } from '../e2e/harness';
import type { Msg, TestServer } from '../e2e/harness';
import { useCuatroRoom } from '../../src/cuatro/useCuatroRoom';

let server: TestServer;
beforeAll(async () => { server = await startServer(); vi.stubEnv('VITE_WS_URL', server.url); }, 60_000);
afterAll(async () => { vi.unstubAllEnvs(); await server.stop(); });

const strict = ({ children }: { children: ReactNode }) => createElement(StrictMode, null, children);

describe('invitación en StrictMode', () => {
  it('unirse desde un efecto al montar funciona aunque React monte dos veces', async () => {
    const ana = await Client.connect(server.url);
    ana.send({ t: 'c4:create', name: 'Ana', bestOf: 3 });
    const code = (await ana.next((m: Msg) => m.t === 'c4:joined')).code as string;

    const beto = renderHook(() => {
      const room = useCuatroRoom();
      const used = useRef(false);
      useEffect(() => {
        if (used.current) return;
        used.current = true;
        room.joinRoom(code, 'Beto');
      }, [room]);
      return room;
    }, { wrapper: strict });

    await waitFor(() => expect(beto.result.current.room?.code).toBe(code), { timeout: 3_000 });
    await ana.next((m: Msg) => m.t === 'c4:room' && (m.room as { players: unknown[] }).players.length === 2);
    beto.unmount();
    ana.close();
  });
});
