import { describe, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import { C4_NEXT_SECONDS, CuatroRoom } from '../server/cuatroRoom';
import { drop, winLine } from '../shared/cuatro';

const fakeWs = {} as WebSocket;

/** Sala con los dos jugadores y la ronda 1 ganada por las rojas (columna 0). */
function roundOver(): CuatroRoom {
  const room = new CuatroRoom('ABCDE', 3);
  room.addPlayer(fakeWs, 'Ana');
  room.addPlayer(fakeWs, 'Beto');
  room.start();
  for (let i = 0; i < 3; i++) {
    expect(room.applyDrop(1, 0)).toBe(true);
    expect(room.applyDrop(2, 1)).toBe(true);
  }
  expect(room.applyDrop(1, 0)).toBe(true);
  expect(room.gamePhase).toBe('roundover');
  return room;
}

describe('4 en línea: paso a la siguiente ronda', () => {
  it('un solo jugador no puede saltarse la pantalla de resultado del otro', () => {
    const room = roundOver();
    room.voteNext(2);
    expect(room.gamePhase).toBe('roundover');
    expect(room.gameSnapshot().nextVotes).toEqual([2]);
  });

  it('votar dos veces no cuenta doble', () => {
    const room = roundOver();
    room.voteNext(1);
    room.voteNext(1);
    expect(room.gamePhase).toBe('roundover');
  });

  it('con los dos votos empieza la ronda 2 (y empieza el otro color)', () => {
    const room = roundOver();
    room.voteNext(1);
    expect(room.voteNext(2)).toBe(true);
    expect(room.gamePhase).toBe('playing');
    expect(room.round).toBe(2);
    expect(room.turn).toBe(2);
    expect(room.gameSnapshot().nextVotes).toEqual([]);
  });

  it('si nadie pulsa, la ronda avanza sola tras la cuenta atrás', () => {
    const room = roundOver();
    let advanced = false;
    for (let s = 0; s < C4_NEXT_SECONDS && !advanced; s++) advanced = room.tickRoundover();
    expect(advanced).toBe(true);
    expect(room.gamePhase).toBe('playing');
    expect(room.round).toBe(2);
  });

  it('no se puede votar fuera del final de ronda', () => {
    const room = new CuatroRoom('ABCDE', 3);
    room.addPlayer(fakeWs, 'Ana');
    room.addPlayer(fakeWs, 'Beto');
    room.start();
    expect(room.voteNext(1)).toBe(false);
  });
});

describe('4 en línea: tiempo agotado', () => {
  /** Tablero lleno sin 4 en línea salvo la casilla superior de la columna 0. */
  function almostFullDraw(): { board: number[]; color: 1 | 2 } {
    for (let shift = 0; shift < 4; shift++) {
      const b = Array.from({ length: 42 }, (_, i) => {
        const r = Math.floor(i / 7), c = i % 7;
        return ((Math.floor((c + shift) / 2) + r) % 2) + 1;
      });
      const full = drop(b.map((v, i) => (i === 0 ? 0 : v)) as never, 0, b[0] as 1 | 2);
      if (!winLine(b as never, 1) && !winLine(b as never, 2) && full && !full.line && full.full) {
        const color = b[0] as 1 | 2;
        b[0] = 0;
        return { board: b, color };
      }
    }
    throw new Error('sin patrón de tablas');
  }

  it('si la ficha automática acaba la ronda, empieza la cuenta atrás de la siguiente (no el reloj de turno)', () => {
    const room = new CuatroRoom('ABCDE', 3);
    room.addPlayer(fakeWs, 'Ana');
    room.addPlayer(fakeWs, 'Beto');
    room.start();
    const { board, color } = almostFullDraw();
    room.board = board as never;
    room.turn = color;
    room.timer = 1;
    expect(room.onSecond()).toBe('game');
    expect(room.gamePhase).toBe('roundover');
    expect(room.timer).toBe(C4_NEXT_SECONDS);
  });
});
