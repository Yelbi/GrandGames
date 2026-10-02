/* Ciclo de vida de las salas, igual para los tres juegos online. Estos tests
   fijan el comportamiento antes de unificar el código de salas del servidor. */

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

interface GameDef {
  name: string;
  p: '' | 'rv:' | 'c4:';
  create: Record<string, unknown>;
  join: Record<string, unknown>;
  /** Una jugada legal del primer jugador al empezar. */
  firstMove: Record<string, unknown>;
  slots: [unknown, unknown];
}

const GAMES: GameDef[] = [
  { name: 'buscaminas', p: '', create: { mode: 'versus', difficulty: 'facil' }, join: {}, firstMove: { t: 'reveal', r: 4, c: 4 }, slots: ['p1', 'p2'] },
  { name: 'reversi', p: 'rv:', create: { skin: 'clasica' }, join: { skin: 'aro' }, firstMove: { t: 'rv:move', i: 19 }, slots: ['p1', 'p2'] },
  { name: '4 en línea', p: 'c4:', create: { bestOf: 3 }, join: {}, firstMove: { t: 'c4:drop', col: 3 }, slots: [1, 2] },
];

const is = (t: string) => (m: Msg) => m.t === t;
type Room = { code: string; phase: string; hostSlot: unknown; players: Array<{ slot: unknown; name: string; connected: boolean; ready: boolean; isHost: boolean }> };

describe.each(GAMES)('salas: $name', (g) => {
  async function lobby() {
    const a = await connect();
    const b = await connect();
    a.send({ t: `${g.p}create`, name: 'Ana', ...g.create });
    const ja = await a.next(is(`${g.p}joined`));
    b.send({ t: `${g.p}join`, code: ja.code, name: 'Beto', ...g.join });
    const jb = await b.next(is(`${g.p}joined`));
    await a.next((m) => m.t === `${g.p}room` && (m.room as Room).players.length === 2);
    return { a, b, code: ja.code as string, tokenA: ja.token as string, tokenB: jb.token as string, youA: ja.you, youB: jb.you };
  }

  async function started() {
    const l = await lobby();
    l.a.send({ t: `${g.p}ready`, ready: true });
    l.b.send({ t: `${g.p}ready`, ready: true });
    await l.a.next((m) => m.t === `${g.p}room` && (m.room as Room).players.every((p) => p.ready));
    l.a.send({ t: `${g.p}start` });
    await l.a.next(is(`${g.p}game`));
    await l.b.next(is(`${g.p}game`));
    return l;
  }

  it('crear y unirse: slots, anfitrión y token de reconexión', async () => {
    const l = await lobby();
    expect(l.youA).toEqual(g.slots[0]);
    expect(l.youB).toEqual(g.slots[1]);
    expect(l.tokenA).toMatch(/^[0-9a-f-]{36}$/);
    const room = (await (l.b.send({ t: `${g.p}ready`, ready: false }), l.b.next(is(`${g.p}room`)))).room as Room;
    expect(room.code).toBe(l.code);
    expect(room.phase).toBe('lobby');
    expect(room.hostSlot).toEqual(g.slots[0]);
    expect(room.players.map((p) => p.name)).toEqual(['Ana', 'Beto']);
  });

  it('errores al unirse: sala inexistente, llena y en curso', async () => {
    const x = await connect();
    x.send({ t: `${g.p}join`, code: 'ZZZZZ', name: 'X', ...g.join });
    expect((await x.next(is(`${g.p}error`))).code).toBe('NO_ROOM');

    const l = await lobby();
    x.send({ t: `${g.p}join`, code: l.code, name: 'X', ...g.join });
    expect((await x.next(is(`${g.p}error`))).code).toBe('FULL');

    const s = await started();
    x.send({ t: `${g.p}join`, code: s.code, name: 'X', ...g.join });
    expect((await x.next(is(`${g.p}error`))).code).toBe('IN_PROGRESS');
  });

  it('no se puede empezar sin que ambos estén listos', async () => {
    const l = await lobby();
    const mark = l.a.mark();
    l.a.send({ t: `${g.p}start` });
    await l.a.next(is(`${g.p}error`));
    expect(l.a.since(mark, `${g.p}game`)).toHaveLength(0);
  });

  it('reconexión: el rival ve "desconectado" y el jugador recupera su asiento con el token', async () => {
    const s = await started();
    s.b.close();
    const seen = await s.a.next((m) => m.t === `${g.p}room` && (m.room as Room).players.some((p) => !p.connected));
    expect((seen.room as Room).phase).toBe('playing');

    const b2 = await connect();
    b2.send({ t: `${g.p}rejoin`, code: s.code, token: s.tokenB });
    const joined = await b2.next(is(`${g.p}joined`));
    expect(joined.you).toEqual(g.slots[1]);
    await b2.next(is(`${g.p}game`));
    await s.a.next((m) => m.t === `${g.p}room` && (m.room as Room).players.every((p) => p.connected));
  });

  it('si otra conexión reclama el asiento, la anterior recibe el aviso antes de cerrarse', async () => {
    const s = await started();
    s.b.mark();
    const b2 = await connect();
    b2.send({ t: `${g.p}rejoin`, code: s.code, token: s.tokenB });
    await b2.next(is(`${g.p}joined`));
    // Sin el aviso, la conexión vieja (otra pestaña) volvería a reclamarlo en bucle.
    const told = await s.b.next(is(`${g.p}error`));
    expect(told.code).toBe('REPLACED');
  });

  it('un token falso no recupera ningún asiento', async () => {
    const s = await started();
    const x = await connect();
    x.send({ t: `${g.p}rejoin`, code: s.code, token: 'no-es-un-token' });
    expect((await x.next(is(`${g.p}error`))).code).toBe('NO_REJOIN');
  });

  it('abandonar a mitad de partida: el rival gana por abandono y el que sale queda libre', async () => {
    const s = await started();
    s.a.send(g.firstMove);
    await s.a.next(is(`${g.p}game`));
    s.a.mark();
    s.b.mark();
    s.b.send({ t: `${g.p}leave` });
    const left = await s.b.next(is(`${g.p}room`));
    expect((left.room as Room).code).toBe('');
    await s.a.next(is(`${g.p}peerLeft`));
    const room = await s.a.next(is(`${g.p}room`));
    expect((room.room as Room).phase).toBe('finished');
    expect((room.room as Room).players).toHaveLength(1);
  });

  it('revancha sin rival: vuelve a la sala de espera (no empieza una partida en solitario)', async () => {
    const s = await started();
    s.b.send({ t: `${g.p}leave` });
    await s.a.next((m) => m.t === `${g.p}room` && (m.room as Room).phase === 'finished');
    await sleep(100);
    s.a.mark(); // solo cuenta lo que llegue tras pedir la revancha
    s.a.send({ t: `${g.p}rematch` });
    const room = await s.a.next((m) => m.t === `${g.p}room` || m.t === `${g.p}game`);
    expect(room.t).toBe(`${g.p}room`);
    expect((room.room as Room).phase).toBe('lobby');
  });

  it('la sala se borra al quedar vacía (su código deja de existir)', async () => {
    const l = await lobby();
    l.a.send({ t: `${g.p}leave` });
    l.b.send({ t: `${g.p}leave` });
    await sleep(150);
    const x = await connect();
    x.send({ t: `${g.p}join`, code: l.code, name: 'X', ...g.join });
    expect((await x.next(is(`${g.p}error`))).code).toBe('NO_ROOM');
  });
});
