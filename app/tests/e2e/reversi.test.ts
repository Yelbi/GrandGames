/* Reversi por el cable: lo que el servidor REAL contesta a los mensajes `rv:` que no
   comparte con los otros juegos (abandonar, quién lleva las negras en cada partida). Las
   reglas de la sala se prueban en tests/reversiRoom.test.ts; aquí, que llegan al cliente. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, sleep, startServer } from './harness';
import type { Msg, TestServer } from './harness';

let server: TestServer;
const open: Client[] = [];
beforeAll(async () => { server = await startServer(); }, 60_000);
afterAll(async () => { open.forEach((c) => c.close()); await server.stop(); });

async function connect(): Promise<Client> {
  const c = await Client.connect(server.url);
  open.push(c);
  return c;
}

type Game = {
  phase: string; board: Array<string | null>; turn: string; moveNum: number; black: string;
  last: { i: number; by: string; auto?: boolean } | null;
  result?: { winner: string | null; reason: string; kind?: string; by?: string };
};
type Room = { phase: string; black: string; players: Array<{ slot: string; ready: boolean }> };

const game = (m: Msg) => m.game as Game;
const isGame = (m: Msg) => m.t === 'rv:game';

/** Ana (anfitriona, p1) y Beto (invitado, p2) con la primera partida recién empezada. */
async function started() {
  const a = await connect();
  const b = await connect();
  a.send({ t: 'rv:create', name: 'Ana', skin: 'clasica' });
  const code = (await a.next((m) => m.t === 'rv:joined')).code as string;
  b.send({ t: 'rv:join', code, name: 'Beto', skin: 'aro' });
  await b.next((m) => m.t === 'rv:joined');
  a.send({ t: 'rv:ready', ready: true });
  b.send({ t: 'rv:ready', ready: true });
  await a.next((m) => m.t === 'rv:room' && (m.room as Room).players.length === 2 && (m.room as Room).players.every((p) => p.ready));
  a.send({ t: 'rv:start' });
  const first = game(await a.next(isGame));
  await b.next(isGame);
  return { a, b, code, first };
}

describe('reversi por el cable', () => {
  it('la primera partida la abre el anfitrión con las negras', async () => {
    const { first } = await started();
    expect(first.black).toBe('p1');
    expect(first.turn).toBe('p1');
    // Posición inicial: las negras ocupan E4 (28) y D5 (35).
    expect([first.board[28], first.board[35]]).toEqual(['p1', 'p1']);
    expect([first.board[27], first.board[36]]).toEqual(['p2', 'p2']);
  });

  it('rv:resign termina el duelo: gana el rival, consta quién abandonó y los dos siguen en la sala', async () => {
    const { a, b } = await started();
    a.mark();
    b.mark();
    b.send({ t: 'rv:resign' });
    for (const c of [a, b]) {
      const g = game(await c.next(isGame));
      expect(g.phase).toBe('finished');
      expect(g.result).toMatchObject({ winner: 'p1', kind: 'resign', by: 'p2' });
    }
    const room = (await a.next((m) => m.t === 'rv:room')).room as Room;
    expect(room.phase).toBe('finished');
    expect(room.players).toHaveLength(2); // abandonar la partida no es salir de la sala
  });

  it('abandonar dos veces no cambia el resultado', async () => {
    const { a, b } = await started();
    b.send({ t: 'rv:resign' });
    await a.next((m) => isGame(m) && game(m).phase === 'finished');
    const mark = a.mark();
    a.send({ t: 'rv:resign' }); // llega tarde: la partida ya tiene resultado
    await sleep(200);
    expect(a.since(mark, 'rv:game')).toHaveLength(0);
  });

  it('en la revancha las negras pasan al invitado, que abre la partida', async () => {
    const { a, b } = await started();
    b.send({ t: 'rv:resign' });
    await a.next((m) => isGame(m) && game(m).phase === 'finished');
    await b.next((m) => isGame(m) && game(m).phase === 'finished');
    a.mark();
    b.mark();

    // La revancha pasa por la sala de espera, que ya anuncia quién abrirá.
    a.send({ t: 'rv:rematch' });
    const lobby = (await b.next((m) => m.t === 'rv:room' && (m.room as Room).phase === 'lobby')).room as Room;
    expect(lobby.black).toBe('p2');
    a.send({ t: 'rv:ready', ready: true });
    b.send({ t: 'rv:ready', ready: true });
    await a.next((m) => m.t === 'rv:room' && (m.room as Room).players.every((p) => p.ready));
    a.send({ t: 'rv:start' });
    const second = game(await a.next((m) => isGame(m) && game(m).phase === 'playing'));
    await b.next((m) => isGame(m) && game(m).phase === 'playing');
    expect(second.black).toBe('p2');
    expect(second.turn).toBe('p2');
    expect([second.board[28], second.board[35]]).toEqual(['p2', 'p2']);
    expect(second.result).toBeUndefined();

    // Ana ya no abre: su jugada se ignora. La de Beto (D3) sí entra.
    const mark = a.mark();
    a.send({ t: 'rv:move', i: 19 });
    await sleep(200);
    expect(a.since(mark, 'rv:game')).toHaveLength(0);
    b.send({ t: 'rv:move', i: 19 });
    const moved = game(await a.next(isGame));
    expect(moved.last).toMatchObject({ i: 19, by: 'p2' });
    expect(moved.last!.auto).toBeUndefined(); // la puso él, no el reloj
    expect(moved.turn).toBe('p1');
  });
});
