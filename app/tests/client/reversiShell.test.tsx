// @vitest-environment jsdom
/* Reversi de principio a fin dentro del navegador simulado: menú → partida contra el
   bot o entre dos personas → resultado → menú; y la vuelta a un duelo en línea tras
   recargar la página (contra el servidor real). */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client, startServer } from '../e2e/harness';
import type { Msg, TestServer } from '../e2e/harness';
import { audio } from '../../src/audio/engine';
import type { Profile } from '../../src/menu/useProfile';
import { Reversi } from '../../src/reversi/Reversi';

const profile: Profile = {
  name: 'Ana', displayName: 'Ana', google: null, signedIn: false, session: null,
  setName: () => {}, setGoogle: () => {}, signOut: () => {},
};

const fetchSpy = vi.fn(() => Promise.resolve(new Response('ok')));

function open(invite: string | null = null) {
  return render(<Reversi profile={profile} invite={invite} onInviteUsed={() => {}} onExit={() => {}} />);
}

const btn = (name: RegExp | string) => screen.getByRole('button', { name });
const click = (name: RegExp | string) => fireEvent.click(btn(name));
/** Deja pasar el tiempo a pasos cortos, como en el navegador (React pinta entre ticks). */
function wait(ms: number): void {
  for (let left = ms; left > 0; left -= 250) act(() => { vi.advanceTimersByTime(Math.min(250, left)); });
}
/** Rinde la partida en curso y vuelve al menú. */
function resignToMenu(): void {
  click(/Pausa/);
  click('Abandonar');
  click('Menú');
}

describe('reversi: partidas en este dispositivo', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', fetchSpy);
    let a = 1;
    vi.spyOn(Math, 'random').mockImplementation(() => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
    sessionStorage.clear();
    fetchSpy.mockClear();
  });

  it('al entrar despierta el servidor de juego (por si está dormido)', () => {
    open();
    expect(fetchSpy.mock.calls.some((c) => String((c as unknown[])[0]).endsWith('/health'))).toBe(true);
  });

  it('los efectos de sonido se preparan con el primer gesto en el menú, no en la primera jugada', () => {
    const prime = vi.spyOn(audio, 'prime');
    open();
    expect(prime).not.toHaveBeenCalled();
    fireEvent.pointerDown(window);
    fireEvent.pointerDown(window);
    expect(prime).toHaveBeenCalledTimes(1);
  });

  it('recuerda el nivel y el diseño al volver al menú, y también en la siguiente visita', () => {
    const first = open();
    click(/Difícil/);
    click(/Kintsugi/);
    click('Comenzar partida');
    resignToMenu();
    expect(btn(/Difícil/).getAttribute('aria-pressed')).toBe('true');
    expect(btn(/Kintsugi/).getAttribute('aria-pressed')).toBe('true');

    first.unmount();
    open();
    expect(btn(/Difícil/).getAttribute('aria-pressed')).toBe('true');
    expect(btn(/Kintsugi/).getAttribute('aria-pressed')).toBe('true');
  });

  it('sin reloj por defecto; con «30 s por turno» aparece el tiempo', () => {
    open();
    click('Comenzar partida');
    expect(screen.queryByText('TIEMPO DE TURNO')).toBeNull();
    resignToMenu();
    click(/30 s/);
    click('Comenzar partida');
    expect(screen.getByText('TIEMPO DE TURNO')).toBeTruthy();
    expect(screen.getByText('30s')).toBeTruthy();
  });

  it('con blancas: el bot lleva las negras y abre la partida', () => {
    open();
    click(/Blancas/);
    click('Comenzar partida');
    expect(screen.getByText('Novato · negras')).toBeTruthy();
    expect(screen.getByText('Tú · blancas')).toBeTruthy();
    expect(screen.getByText('Jugada 0')).toBeTruthy();
    wait(3_000);
    expect(screen.getByText('Jugada 1')).toBeTruthy();
    expect(document.querySelectorAll('.rv-cell--valid').length).toBeGreaterThan(0); // ahora te toca
  });

  it('se puede deshacer la última jugada contra el bot', () => {
    open();
    click('Comenzar partida');
    expect((btn(/Deshacer/) as HTMLButtonElement).disabled).toBe(true);
    click(/^D3/);
    wait(3_000);
    expect(screen.getByText('Jugada 2')).toBeTruthy();
    click(/Deshacer/);
    expect(screen.getByText('Jugada 0')).toBeTruthy();
  });

  it('una partida terminada contra el bot suma a tus marcas; si usaste deshacer, no cuenta', () => {
    open();
    click('Comenzar partida');
    resignToMenu();
    expect(screen.getByText(/Tus marcas/).closest('p')!.textContent).toMatch(/0 victorias · 1 derrota ·/);

    click('Comenzar partida');
    click(/^D3/);
    click(/Deshacer/);
    resignToMenu();
    expect(screen.getByText(/Tus marcas/).closest('p')!.textContent).toMatch(/0 victorias · 1 derrota ·/);
  });
});

describe('reversi: dos jugadores en el mismo dispositivo', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('fetch', fetchSpy); });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    localStorage.clear();
    sessionStorage.clear();
  });

  function startLocal(): void {
    open();
    click(/Local/);
    click('Comenzar partida');
  }

  it('las dos personas juegan por turnos y nadie mueve por ellas', () => {
    startLocal();
    expect(screen.getByText('2 JUGADORES · LOCAL')).toBeTruthy();
    expect(screen.getByText('Negras')).toBeTruthy();
    expect(screen.getByText('Blancas')).toBeTruthy();

    click(/^D3/); // negras
    expect(screen.getByText('Jugada 1')).toBeTruthy();
    wait(8_000);
    expect(screen.getByText('Jugada 1')).toBeTruthy(); // ningún bot respondió

    fireEvent.click(document.querySelector('.rv-cell--valid')!); // blancas eligen
    expect(screen.getByText('Jugada 2')).toBeTruthy();
    expect(screen.getByText('Turno de las negras')).toBeTruthy();
  });

  it('el resultado nombra al color ganador, no «victoria» o «derrota»', () => {
    startLocal();
    click(/Pausa/);
    click('Abandonar'); // tenían el turno las negras
    const dialog = screen.getByRole('dialog', { name: 'Ganan las blancas' });
    expect(dialog.textContent).toMatch(/negras abandonaron/i);
    expect(screen.queryByText('Derrota')).toBeNull();
  });

  it('una partida local no cuenta en las marcas contra el bot', () => {
    startLocal();
    click(/Pausa/);
    click('Abandonar');
    click('Menú');
    click(/Fácil/);
    expect(screen.getByText(/Aún no has terminado ninguna partida/)).toBeTruthy();
  });
});

describe('reversi: volver a un duelo en línea tras recargar', () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await startServer();
    vi.stubEnv('VITE_WS_URL', server.url);
    vi.stubGlobal('fetch', fetchSpy);
  }, 60_000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await server.stop();
  });
  afterEach(() => { cleanup(); sessionStorage.clear(); localStorage.clear(); });

  it('con un asiento guardado, entra directamente a la sala (sin pasar por el menú)', async () => {
    // Antes de la «recarga»: Ana crea la sala y Beto entra desde esta pestaña.
    const ana = await Client.connect(server.url);
    ana.send({ t: 'rv:create', name: 'Ana', skin: 'clasica' });
    const code = (await ana.next((m: Msg) => m.t === 'rv:joined')).code as string;
    const beto = await Client.connect(server.url);
    beto.send({ t: 'rv:join', code, name: 'Beto', skin: 'aro' });
    const seat = await beto.next((m: Msg) => m.t === 'rv:joined');
    sessionStorage.setItem('grandgames.seat.reversi', JSON.stringify({ code, token: seat.token }));
    beto.close(); // la página se recarga: su conexión muere

    open();
    expect(screen.queryByText('Elige tu desafío')).toBeNull();
    await waitFor(() => expect(screen.getByText(code)).toBeTruthy(), { timeout: 5_000 });
    expect(screen.getByText('Esperando el duelo')).toBeTruthy();
    ana.close();
  }, 15_000);

  it('si la sala guardada ya no existe, abre el menú sin mostrar ningún error', async () => {
    sessionStorage.setItem('grandgames.seat.reversi', JSON.stringify({ code: 'ZZZZZ', token: 'caducado' }));
    open();
    await waitFor(() => expect(screen.getByText('Elige tu desafío')).toBeTruthy(), { timeout: 5_000 });
    expect(screen.queryByRole('alert')).toBeNull();
  }, 15_000);
});
