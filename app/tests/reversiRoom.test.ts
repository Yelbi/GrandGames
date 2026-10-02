import { describe, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import { ReversiRoom } from '../server/reversiRoom';
import { validMoves } from '../shared/reversi';
import type { Board, Player } from '../shared/reversi';

const fakeWs = {} as WebSocket;

function startedRoom(): ReversiRoom {
  const room = new ReversiRoom('ABCDE');
  room.addPlayer(fakeWs, 'Ana', 'clasica');
  room.addPlayer(fakeWs, 'Beto', 'aro');
  room.start();
  return room;
}

/** Deja correr el reloj hasta que se agota el turno actual. */
function runOutTheClock(room: ReversiRoom): void {
  room.timer = 1;
  room.onSecond();
}

/** Primera jugada legal de `slot` en la posición actual. */
const firstMove = (room: ReversiRoom, slot: Player) => validMoves(room.board, slot)[0];

function boardOf(rows: string[]): Board {
  return rows.flatMap((row) => [...row].map((ch) => (ch === 'x' ? 'p1' : ch === 'o' ? 'p2' : null)));
}

describe('reversi online: tiempo agotado', () => {
  it('al agotarse el tiempo se juega una ficha legal y queda marcada como automática', () => {
    const room = startedRoom();
    runOutTheClock(room);
    const g = room.gameSnapshot();
    expect(g.moveNum).toBe(1);
    expect(g.last).toMatchObject({ by: 'p1', auto: true });
    expect([19, 26, 37, 44]).toContain(g.last!.i);
    expect(g.phase).toBe('playing');
  });

  it('una jugada hecha por el jugador no se marca como automática', () => {
    const room = startedRoom();
    expect(room.applyMove('p1', 19)).toBe(true);
    expect(room.gameSnapshot().last?.auto).toBeFalsy();
  });

  it('dos turnos seguidos sin jugar: pierde por inactividad (sin segunda ficha al azar)', () => {
    const room = startedRoom();
    runOutTheClock(room); // p1, primer aviso
    const afterFirst = room.gameSnapshot();
    expect(room.applyMove('p2', firstMove(room, 'p2'))).toBe(true);
    runOutTheClock(room); // p1 otra vez
    const g = room.gameSnapshot();
    expect(g.phase).toBe('finished');
    expect(g.result).toMatchObject({ winner: 'p2', kind: 'timeout', by: 'p1' });
    expect(g.moveNum).toBe(afterFirst.moveNum + 1); // solo contó la jugada de p2
  });

  it('jugar a tiempo borra el aviso: hace falta fallar dos turnos SEGUIDOS', () => {
    const room = startedRoom();
    runOutTheClock(room); // p1 falla
    room.applyMove('p2', firstMove(room, 'p2'));
    room.applyMove('p1', firstMove(room, 'p1')); // p1 juega a tiempo
    room.applyMove('p2', firstMove(room, 'p2'));
    runOutTheClock(room); // p1 falla de nuevo, pero no seguido
    expect(room.gameSnapshot().phase).toBe('playing');
    expect(room.gameSnapshot().last).toMatchObject({ by: 'p1', auto: true });
  });

  it('cada jugador lleva su propia cuenta', () => {
    const room = startedRoom();
    runOutTheClock(room); // p1
    runOutTheClock(room); // p2
    expect(room.gameSnapshot().phase).toBe('playing');
    expect(room.gameSnapshot().moveNum).toBe(2);
  });
});

describe('reversi online: cómo termina la partida', () => {
  it('abandonar: gana el rival y consta quién abandonó', () => {
    const room = startedRoom();
    room.resign('p1');
    expect(room.gameSnapshot().result).toMatchObject({ winner: 'p2', kind: 'resign', by: 'p1' });
  });

  it('salir de la sala a mitad de partida no es lo mismo que abandonar', () => {
    const room = startedRoom();
    room.forfeit('p2');
    expect(room.gameSnapshot().result).toMatchObject({ winner: 'p1', kind: 'left', by: 'p2' });
  });

  it('tablero lleno: gana quien tiene más fichas', () => {
    const room = startedRoom();
    room.board = boardOf(['xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxo.']);
    expect(room.applyMove('p1', 63)).toBe(true);
    expect(room.gameSnapshot().result).toMatchObject({ winner: 'p1', kind: 'full' });
  });

  it('sin jugadas para nadie con casillas libres: no dice que el tablero esté completo', () => {
    const room = startedRoom();
    room.board = boardOf(['.ox.....', '........', '........', '........', '........', '........', '........', '........']);
    expect(room.applyMove('p1', 0)).toBe(true);
    const result = room.gameSnapshot().result!;
    expect(result).toMatchObject({ winner: 'p1', kind: 'nomoves' });
    expect(result.reason).not.toMatch(/completo/i);
  });

  it('no se puede abandonar una partida que ya terminó (el resultado no cambia)', () => {
    const room = startedRoom();
    room.resign('p1');
    room.resign('p2');
    expect(room.gameSnapshot().result).toMatchObject({ winner: 'p2', by: 'p1' });
  });
});

describe('reversi online: los colores se alternan entre partidas', () => {
  it('la primera partida la abre el anfitrión con negras', () => {
    const room = new ReversiRoom('ABCDE');
    room.addPlayer(fakeWs, 'Ana', 'clasica');
    room.addPlayer(fakeWs, 'Beto', 'aro');
    expect(room.snapshot().black).toBe('p1'); // la sala de espera ya lo anuncia
    room.start();
    const g = room.gameSnapshot();
    expect(g.black).toBe('p1');
    expect(g.turn).toBe('p1');
    expect([g.board[28], g.board[35]]).toEqual(['p1', 'p1']);
  });

  it('en la revancha las negras (y la salida) pasan al otro jugador', () => {
    const room = startedRoom();
    room.resign('p1');
    expect(room.rematch()).toBe('lobby');
    expect(room.snapshot().black).toBe('p2');
    room.start();
    const g = room.gameSnapshot();
    expect(g.black).toBe('p2');
    expect(g.turn).toBe('p2');
    expect([g.board[28], g.board[35]]).toEqual(['p2', 'p2']);
    // …y solo p2 puede hacer la primera jugada.
    expect(room.applyMove('p1', 19)).toBe(false);
    expect(room.applyMove('p2', 19)).toBe(true);
  });

  it('a la tercera partida vuelven al anfitrión', () => {
    const room = startedRoom();
    room.resign('p1'); room.rematch(); room.start();
    room.resign('p1'); room.rematch(); room.start();
    expect(room.gameSnapshot().black).toBe('p1');
  });
});
