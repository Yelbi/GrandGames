// @vitest-environment jsdom
/* La pantalla de un duelo en línea, alimentada con el estado que entrega el hook de
   sala (sin red): avisos de conexión, menú del duelo, mensajes finales y colores. */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RvGameSnapshot, RvRoomSnapshot } from '../../shared/protocol';
import { applyMove, initialBoard } from '../../shared/reversi';
import type { Player } from '../../shared/reversi';
import { ReversiOnline } from '../../src/reversi/ReversiOnline';
import type { RvRoomApi } from '../../src/reversi/useReversiRoom';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

function room(over: Partial<RvRoomSnapshot> = {}): RvRoomSnapshot {
  return {
    code: 'ABCDE', phase: 'playing', hostSlot: 'p1', black: 'p1',
    players: [
      { slot: 'p1', name: 'Ana', skin: 'clasica', connected: true, ready: false, isHost: true },
      { slot: 'p2', name: 'Beto', skin: 'aro', connected: true, ready: false, isHost: false },
    ],
    ...over,
  };
}

function game(over: Partial<RvGameSnapshot> = {}): RvGameSnapshot {
  return {
    phase: 'playing', board: initialBoard(), turn: 'p1', moveNum: 0, scores: { p1: 2, p2: 2 },
    timer: 28, turnSeconds: 30, black: 'p1', last: null, passedBy: null,
    skins: { p1: 'clasica', p2: 'aro' },
    ...over,
  };
}

function online(over: Partial<RvRoomApi> = {}): RvRoomApi {
  return {
    status: 'open', reconnecting: false, resuming: false, lost: false,
    you: 'p1' as Player, room: room(), game: game(), error: null, notice: null,
    send: vi.fn(), enter: vi.fn(), leave: vi.fn(), retry: vi.fn(), clearError: vi.fn(),
    createRoom: vi.fn(), joinRoom: vi.fn(), setSkin: vi.fn(), setReady: vi.fn(), start: vi.fn(),
    move: vi.fn(), resign: vi.fn(), rematch: vi.fn(),
    ...over,
  };
}

const show = (o: RvRoomApi) => render(<ReversiOnline online={o} onLeaveToMenu={vi.fn()} />);
const d3 = () => screen.getByRole('button', { name: /^D3/ });

describe('duelo en línea: el botón superior no finge una pausa', () => {
  it('se llama «Menú» y su diálogo avisa de que el reloj sigue', () => {
    show(online());
    expect(screen.queryByRole('button', { name: /Pausa/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Menú/ }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toMatch(/el reloj sigue corriendo/i);
    expect(dialog.textContent).not.toMatch(/espera en silencio/i);
    expect(screen.getByRole('button', { name: 'Volver al duelo' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reiniciar partida' })).toBeNull();
  });

  it('«Abandonar» desde ese menú rinde la partida', () => {
    const o = online();
    show(o);
    fireEvent.click(screen.getByRole('button', { name: /Menú/ }));
    fireEvent.click(screen.getByRole('button', { name: /Abandonar/ }));
    expect(o.resign).toHaveBeenCalledTimes(1);
  });
});

describe('duelo en línea: jugar', () => {
  it('en tu turno, pulsar una jugada posible la envía', () => {
    const o = online();
    show(o);
    fireEvent.click(d3());
    expect(o.move).toHaveBeenCalledWith(19);
  });

  it('en el turno del rival el tablero no envía nada', () => {
    const o = online({ game: game({ turn: 'p2' }) });
    show(o);
    fireEvent.click(d3());
    expect(o.move).not.toHaveBeenCalled();
  });
});

describe('duelo en línea: avisos de conexión', () => {
  it('mientras se reconecta lo dice y bloquea el tablero', () => {
    const o = online({ status: 'closed', reconnecting: true });
    show(o);
    expect(screen.getByText(/Reconectando/)).toBeTruthy();
    fireEvent.click(d3());
    expect(o.move).not.toHaveBeenCalled();
  });

  it('si la reconexión se rinde, ofrece reintentar', () => {
    const o = online({ status: 'closed', lost: true, error: 'Se perdió la conexión con la sala.' });
    show(o);
    expect(screen.getByRole('alert').textContent).toMatch(/Se perdió la conexión/);
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(o.retry).toHaveBeenCalledTimes(1);
  });

  it('si el rival se cae, se ve su nombre y cuánto le queda para volver', () => {
    const players = room().players.map((p) => (p.slot === 'p2' ? { ...p, connected: false } : p));
    show(online({ room: room({ players }) }));
    expect(screen.getByText(/Beto se desconectó/)).toBeTruthy();
    expect(screen.getByText(/45 s/)).toBeTruthy();
    act(() => { vi.advanceTimersByTime(3_000); });
    expect(screen.getByText(/42 s/)).toBeTruthy();
  });

  it('con el rival conectado no hay aviso', () => {
    show(online());
    expect(screen.queryByText(/se desconectó/)).toBeNull();
    expect(screen.queryByText(/Reconectando/)).toBeNull();
  });

  it('muestra el aviso de que el otro jugador salió, y luego lo retira', () => {
    const o = online({ notice: 'El otro jugador salió de la sala.' });
    show(o);
    expect(screen.getByText('El otro jugador salió de la sala.')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(4_000); });
    expect(o.clearError).toHaveBeenCalled();
  });

  it('un error del servidor dentro de la sala también se ve', () => {
    show(online({ error: 'Ambos deben elegir ficha y estar listos.', room: room({ phase: 'lobby' }), game: null }));
    expect(screen.getByText('Ambos deben elegir ficha y estar listos.')).toBeTruthy();
  });
});

describe('duelo en línea: tiempo agotado', () => {
  const afterAuto = (by: Player) => {
    const res = applyMove(initialBoard(), 19, 'p1')!;
    return game({ board: res.board, turn: 'p2', moveNum: 1, scores: { p1: 4, p2: 1 }, last: { i: 19, flipped: res.flipped, by, auto: true } });
  };

  it('si el reloj jugó por ti, te lo dice y te avisa de la consecuencia', () => {
    const o = online({ game: game() });
    const view = show(o);
    view.rerender(<ReversiOnline online={{ ...o, game: afterAuto('p1') }} onLeaveToMenu={vi.fn()} />);
    expect(screen.getByRole('status').textContent).toMatch(/Se agotó tu tiempo/);
    expect(screen.getByRole('status').textContent).toMatch(/pierdes la partida/);
  });

  it('en el registro queda marcada como jugada automática', () => {
    const o = online({ game: game() });
    const view = show(o);
    view.rerender(<ReversiOnline online={{ ...o, game: afterAuto('p1') }} onLeaveToMenu={vi.fn()} />);
    expect(screen.getByText('Tú · D3').closest('li')!.textContent).toMatch(/tiempo agotado/i);
  });
});

describe('duelo en línea: final', () => {
  it('quien abandona lee que abandonó; no «abandonó el duelo» en tercera persona', () => {
    show(online({ game: game({ phase: 'finished', result: { winner: 'p2', reason: 'Abandono.', kind: 'resign', by: 'p1' } }), room: room({ phase: 'finished' }) }));
    const dialog = screen.getByRole('dialog', { name: 'Derrota' });
    expect(dialog.textContent).toContain('Abandonaste el duelo.');
  });

  it('el ganador por abandono del rival lee que fue el rival', () => {
    show(online({ you: 'p2', game: game({ phase: 'finished', result: { winner: 'p2', reason: 'Abandono.', kind: 'resign', by: 'p1' } }), room: room({ phase: 'finished' }) }));
    expect(screen.getByRole('dialog', { name: 'Victoria' }).textContent).toContain('Tu rival abandonó el duelo.');
  });
});

describe('duelo en línea: colores alternos', () => {
  it('cuando el invitado lleva negras, su tarjeta lo dice y abre él', () => {
    const o = online({ you: 'p2', room: room({ black: 'p2' }), game: game({ black: 'p2', board: initialBoard('p2'), turn: 'p2' }) });
    show(o);
    expect(screen.getByText('Tú · negras')).toBeTruthy();
    expect(screen.getByText('Ana · blancas')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^E4/ }).getAttribute('aria-label')).toBe('E4, ficha negra');
    fireEvent.click(d3());
    expect(o.move).toHaveBeenCalledWith(19);
  });
});

describe('sala de espera', () => {
  const lobby = (over: Partial<RvRoomSnapshot> = {}) => online({ room: room({ phase: 'lobby', ...over }), game: null });

  it('anuncia quién llevará las negras en la próxima partida', () => {
    show(lobby({ black: 'p2' }));
    expect(screen.getByText('Tú · blancas')).toBeTruthy();
  });

  it('no dice que el rival «está eligiendo diseño» (siempre viene elegido): dice que no está listo', () => {
    show(lobby());
    expect(screen.queryByText(/Eligiendo diseño/)).toBeNull();
    expect(screen.getByText(/Aún no está listo/)).toBeTruthy();
  });

  it('mientras se reconecta también lo avisa', () => {
    show(online({ status: 'closed', reconnecting: true, room: room({ phase: 'lobby' }), game: null }));
    expect(screen.getByText(/Reconectando/)).toBeTruthy();
  });
});
