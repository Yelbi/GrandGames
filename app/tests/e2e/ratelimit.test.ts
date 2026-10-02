import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, startServer } from './harness';
import type { TestServer } from './harness';

let server: TestServer;
beforeAll(async () => { server = await startServer(); }, 60_000);
afterAll(async () => { await server.stop(); });

describe('límites anti-abuso', () => {
  it('falsear X-Forwarded-For no esquiva el límite de peticiones', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 45; i++) {
      const res = await fetch(`${server.http}/api/leaderboard?difficulty=facil`, {
        headers: { 'X-Forwarded-For': `198.51.100.${i}` },
      });
      statuses.push(res.status);
    }
    expect(statuses).toContain(429);
  });

  it('limita los intentos fallidos de unirse a salas (fuerza bruta de códigos)', async () => {
    const c = await Client.connect(server.url);
    const codes: Array<string | undefined> = [];
    for (let i = 0; i < 25; i++) {
      c.send({ t: 'join', code: `ZZZ${String(i).padStart(2, '0')}`, name: 'X' });
      const reply = await c.next((m) => m.t === 'error');
      codes.push(reply.code as string | undefined);
    }
    c.close();
    expect(codes.slice(0, 20).every((code) => code === 'NO_ROOM')).toBe(true);
    expect(codes.slice(20).every((code) => code === 'RATE')).toBe(true);
  });

  it('el límite de intentos se comparte entre juegos (reversi y 4 en línea)', async () => {
    const c = await Client.connect(server.url);
    c.send({ t: 'rv:join', code: 'ZZZZZ', name: 'X', skin: 'clasica' });
    const rv = await c.next((m) => m.t === 'rv:error');
    c.send({ t: 'c4:join', code: 'ZZZZZ', name: 'X' });
    const c4 = await c.next((m) => m.t === 'c4:error');
    c.close();
    expect(rv.code).toBe('RATE');
    expect(c4.code).toBe('RATE');
  });
});
