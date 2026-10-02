import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer, sleep } from './harness';
import type { TestServer } from './harness';
import { startMocks } from './mocks';
import type { Mocks } from './mocks';
import { losingMoves, winningMoves } from '../helpers';
import { DIFFICULTIES } from '../../shared/types';

const FACIL = DIFFICULTIES.facil;
let mocks: Mocks;
let server: TestServer;

beforeAll(async () => {
  mocks = await startMocks();
  server = await startServer({
    UPSTASH_REDIS_REST_URL: mocks.upstashUrl,
    UPSTASH_REDIS_REST_TOKEN: 'test-token',
    GOOGLE_TOKENINFO_URL: mocks.tokeninfoUrl,
    GOOGLE_CLIENT_ID: 'test-client',
    SERVER_SECRET: 'secreto-de-pruebas-0123456789abcdef',
    RATE_LIMIT_PER_MIN: '1000',
  });
}, 60_000);

afterAll(async () => {
  await server.stop();
  await mocks.stop();
});

async function post(path: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${server.http}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

async function ticket(difficulty = 'facil'): Promise<{ ticket: string; seed: number }> {
  const { status, json } = await post('/api/solo/ticket', { difficulty });
  expect(status).toBe(200);
  return json as unknown as { ticket: string; seed: number };
}

/** Pide ticket, "juega" en `playMs` de reloj real y envía la partida. */
async function honestWin(name: string, playMs = 1_100, session?: string) {
  const t = await ticket();
  const moves = winningMoves(FACIL, t.seed, playMs);
  await sleep(playMs + 50);
  return post('/api/score', { ticket: t.ticket, name, moves, session });
}

describe('clasificación: tiempos verificados', () => {
  it('ya no acepta un tiempo "a pelo" sin partida', async () => {
    const { status, json } = await post('/api/score', { difficulty: 'facil', name: 'Tramposo', timeMs: 600 });
    expect(status).toBe(400);
    expect(json.ok).toBe(false);
  });

  it('acepta una victoria real y la muestra en la tabla con el tiempo rejugado', async () => {
    const { status, json } = await honestWin('Honesta', 1_200);
    expect(status).toBe(200);
    expect(json).toMatchObject({ ok: true, rank: 1, timeMs: 1_200 });
    const top = await (await fetch(`${server.http}/api/leaderboard?difficulty=facil`)).json() as { entries: Array<{ name: string; timeMs: number }> };
    expect(top.entries).toContainEqual(expect.objectContaining({ name: 'Honesta', timeMs: 1_200 }));
  });

  it('un ticket solo se puede usar una vez', async () => {
    const t = await ticket();
    const moves = winningMoves(FACIL, t.seed, 1_050);
    await sleep(1_100);
    expect((await post('/api/score', { ticket: t.ticket, name: 'Uno', moves })).status).toBe(200);
    const again = await post('/api/score', { ticket: t.ticket, name: 'Uno', moves });
    expect(again.status).toBe(409);
    expect(again.json.code).toBe('USED_TICKET');
  });

  it('rechaza tiempos por debajo del mínimo de la dificultad', async () => {
    const t = await ticket();
    const res = await post('/api/score', { ticket: t.ticket, name: 'Rayo', moves: winningMoves(FACIL, t.seed, 300) });
    expect(res.status).toBe(400);
    expect(res.json.code).toBe('TOO_FAST');
  });

  it('rechaza partidas que "duran" más que el tiempo real transcurrido desde el ticket', async () => {
    const t = await ticket();
    const res = await post('/api/score', { ticket: t.ticket, name: 'Viajero', moves: winningMoves(FACIL, t.seed, 60_000) });
    expect(res.status).toBe(400);
    expect(res.json.code).toBe('CLOCK');
  });

  it('rechaza un ticket manipulado', async () => {
    const t = await ticket();
    const res = await post('/api/score', { ticket: `${t.ticket.slice(0, -2)}xx`, name: 'X', moves: winningMoves(FACIL, t.seed, 1_000) });
    expect(res.status).toBe(400);
    expect(res.json.code).toBe('BAD_TICKET');
  });

  it('rechaza una partida perdida', async () => {
    const t = await ticket();
    await sleep(1_600);
    const res = await post('/api/score', { ticket: t.ticket, name: 'Boom', moves: losingMoves(FACIL, t.seed) });
    expect(res.status).toBe(400);
    expect(res.json.code).toBe('NOT_WON');
  });

  it('no emite tickets para dificultades no clasificables', async () => {
    expect((await post('/api/solo/ticket', { difficulty: 'custom' })).status).toBe(400);
    expect((await post('/api/solo/ticket', { difficulty: 'constructor' })).status).toBe(400);
  });

  it('responde 413 a cuerpos enormes', async () => {
    const res = await post('/api/score', 'x'.repeat(200_000));
    expect(res.status).toBe(413);
  });
});

describe('clasificación: nombres protegidos con Google', () => {
  const now = () => Math.floor(Date.now() / 1000);

  it('rechaza un token de Google emitido para otra aplicación', async () => {
    mocks.googleToken('tok-otra-app', { aud: 'otra-app', sub: 's1', iss: 'https://accounts.google.com', exp: String(now() + 600) });
    const res = await post('/api/auth/google', { credential: 'tok-otra-app' });
    expect(res.status).toBe(401);
  });

  it('rechaza un token de Google caducado', async () => {
    mocks.googleToken('tok-viejo', { aud: 'test-client', sub: 's1', iss: 'https://accounts.google.com', exp: String(now() - 10) });
    expect((await post('/api/auth/google', { credential: 'tok-viejo' })).status).toBe(401);
  });

  it('una cuenta de Google reserva su nombre: ni invitados ni otras cuentas pueden usarlo', async () => {
    mocks.googleToken('tok-ana', { aud: 'test-client', sub: 'sub-ana', iss: 'https://accounts.google.com', exp: String(now() + 600), name: 'Ana García' });
    mocks.googleToken('tok-bob', { aud: 'test-client', sub: 'sub-bob', iss: 'accounts.google.com', exp: String(now() + 600), name: 'Bob' });
    const ana = await post('/api/auth/google', { credential: 'tok-ana' });
    expect(ana.status).toBe(200);
    const bob = await post('/api/auth/google', { credential: 'tok-bob' });
    const anaSession = ana.json.session as string;
    const bobSession = bob.json.session as string;
    expect(anaSession).toBeTruthy();

    const [owned, guest, other] = await Promise.all([
      honestWin('Ana', 1_100, anaSession),
      honestWin('ana ', 1_150),               // mismo nombre, otra capitalización, sin sesión
      honestWin('ANA', 1_150, bobSession),    // mismo nombre con OTRA cuenta
    ]);
    expect(owned.json.ok).toBe(true);
    expect(guest.status).toBe(403);
    expect(guest.json.code).toBe('NAME_TAKEN');
    expect(other.status).toBe(403);
    expect(other.json.code).toBe('NAME_TAKEN');
  });

  it('una sesión falsificada se trata como invitado', async () => {
    const res = await honestWin('Ana', 1_100, 'sesion.falsa');
    expect(res.json.code).toBe('NAME_TAKEN');
  });
});
