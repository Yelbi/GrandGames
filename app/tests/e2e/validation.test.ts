import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, sleep, startServer } from './harness';
import type { Msg, TestServer } from './harness';

let server: TestServer;
const clients: Client[] = [];

beforeAll(async () => { server = await startServer(); }, 60_000);
afterAll(async () => {
  clients.forEach((c) => c.close());
  await server.stop();
});

async function connect(): Promise<Client> {
  const c = await Client.connect(server.url);
  clients.push(c);
  return c;
}

/** Dos jugadores en una sala del juego `prefix` ('' | 'rv:' | 'c4:'), ya empezada. */
async function startedRoom(prefix: '' | 'rv:' | 'c4:', create: Record<string, unknown>, join: Record<string, unknown> = {}) {
  const a = await connect();
  const b = await connect();
  a.send({ t: `${prefix}create`, name: 'Ana', ...create });
  const joined = await a.next((m) => m.t === `${prefix}joined`);
  b.send({ t: `${prefix}join`, code: joined.code, name: 'Beto', ...join });
  await b.next((m) => m.t === `${prefix}joined`);
  a.send({ t: `${prefix}ready`, ready: true });
  b.send({ t: `${prefix}ready`, ready: true });
  await sleep(100);
  const firstGame = a.next((m) => m.t === `${prefix}game`);
  a.send({ t: `${prefix}start` });
  const game = await firstGame;
  return { a, b, game };
}

describe('4 en línea: permisos', () => {
  it('solo el anfitrión puede empezar la partida', async () => {
    const a = await connect();
    const b = await connect();
    a.send({ t: 'c4:create', name: 'Ana', bestOf: 3 });
    const joined = await a.next((m) => m.t === 'c4:joined');
    b.send({ t: 'c4:join', code: joined.code, name: 'Beto' });
    await b.next((m) => m.t === 'c4:joined');
    a.send({ t: 'c4:ready', ready: true });
    b.send({ t: 'c4:ready', ready: true });
    await sleep(100);
    const mark = a.mark();
    b.send({ t: 'c4:start' });
    const reply = await b.next((m) => m.t === 'c4:error' || m.t === 'c4:game');
    expect(reply).toMatchObject({ t: 'c4:error', message: 'Solo el anfitrión puede empezar.' });
    await sleep(100);
    expect(a.since(mark, 'c4:game')).toHaveLength(0);
  });
});

describe('servidor: validación de entradas', () => {
  it.each(['constructor', 'toString', '__proto__'])('rechaza crear una sala con dificultad %j', async (difficulty) => {
    const c = await connect();
    c.send({ t: 'create', mode: 'coop', difficulty, name: 'X' });
    const reply = await c.next((m) => m.t === 'error' || m.t === 'joined');
    expect(reply).toMatchObject({ t: 'error', message: 'Dificultad no válida.' });
  });

  it('buscaminas: ignora coordenadas no enteras y sigue aceptando las válidas', async () => {
    const { a } = await startedRoom('', { mode: 'coop', difficulty: 'facil' });
    const mark = a.mark();
    a.send({ t: 'flag', r: 'constructor', c: 'prototype' });
    a.send({ t: 'reveal', r: 'constructor', c: 'prototype' });
    a.send({ t: 'reveal', r: '1', c: '1' });
    a.send({ t: 'chord', r: -1, c: 99 });
    await sleep(250);
    expect(a.since(mark, 'game')).toHaveLength(0);
    expect(a.since(mark, 'error')).toHaveLength(0);

    a.send({ t: 'reveal', r: 4, c: 4 });
    const game = await a.next((m) => m.t === 'game');
    const g = game.game as { flagsRemaining: number; board: unknown[][] };
    expect(g.flagsRemaining).toBe(10);
    expect(g.board).toHaveLength(9);
  });

  it('reversi: rechaza índices fuera del tablero o no enteros', async () => {
    const { a } = await startedRoom('rv:', { skin: 'clasica' }, { skin: 'aro' });
    const mark = a.mark();
    for (const i of [64, -1, '19', 19.5]) a.send({ t: 'rv:move', i });
    await sleep(250);
    expect(a.since(mark, 'rv:game')).toHaveLength(0);

    a.send({ t: 'rv:move', i: 19 });
    const game = await a.next((m) => m.t === 'rv:game');
    const g = game.game as { board: unknown[]; turn: string };
    expect(g.board).toHaveLength(64);
    expect(g.turn).toBe('p2');
  });

  it('4 en línea: rechaza columnas inválidas sin gastar el turno', async () => {
    const { a } = await startedRoom('c4:', { bestOf: 3 });
    const mark = a.mark();
    for (const col of [-1, 7, 1.5, '3']) a.send({ t: 'c4:drop', col });
    await sleep(250);
    expect(a.since(mark, 'c4:game')).toHaveLength(0);

    a.send({ t: 'c4:drop', col: 3 });
    const game = (await a.next((m: Msg) => m.t === 'c4:game')).game as { board: number[]; turn: number };
    expect(game.board).toHaveLength(42);
    expect(game.board.filter(Boolean)).toHaveLength(1);
    expect(game.turn).toBe(2);
  });
});
