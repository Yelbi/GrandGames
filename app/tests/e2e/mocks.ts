/* Servicios externos simulados para los tests e2e:
   - Upstash Redis (REST): los comandos que usa server/leaderboard.ts, en memoria.
   - Google tokeninfo: devuelve el payload registrado para cada id_token. */

import { createServer } from 'node:http';
import type { Server } from 'node:http';

type Zset = Map<string, number>;

export interface Mocks {
  url: string;
  upstashUrl: string;
  tokeninfoUrl: string;
  /** Registra la respuesta de tokeninfo para un id_token. */
  googleToken: (idToken: string, payload: Record<string, unknown>) => void;
  commands: string[][];
  stop: () => Promise<void>;
}

export async function startMocks(restToken = 'test-token'): Promise<Mocks> {
  const zsets = new Map<string, Zset>();
  const hashes = new Map<string, Map<string, string>>();
  const sets = new Map<string, Set<string>>();
  const strings = new Map<string, string>();
  const google = new Map<string, Record<string, unknown>>();
  const commands: string[][] = [];

  const hash = (k: string) => { if (!hashes.has(k)) hashes.set(k, new Map()); return hashes.get(k)!; };
  const zset = (k: string) => { if (!zsets.has(k)) zsets.set(k, new Map()); return zsets.get(k)!; };
  const set = (k: string) => { if (!sets.has(k)) sets.set(k, new Set()); return sets.get(k)!; };
  const sorted = (z: Zset) => [...z.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));

  function run(cmd: string[]): unknown {
    const [op, key, ...args] = cmd;
    switch (op.toUpperCase()) {
      case 'ZADD': {
        const flags = new Set<string>();
        while (['LT', 'GT', 'CH', 'NX', 'XX'].includes(args[0]?.toUpperCase())) flags.add(args.shift()!.toUpperCase());
        const z = zset(key);
        let changed = 0;
        for (let i = 0; i < args.length; i += 2) {
          const score = Number(args[i]);
          const member = args[i + 1];
          const prev = z.get(member);
          if (prev === undefined) { z.set(member, score); changed++; }
          else if (!flags.has('LT') || score < prev) {
            if (prev !== score) { z.set(member, score); if (flags.has('CH')) changed++; }
          }
        }
        return changed;
      }
      case 'ZRANK': {
        const i = sorted(zset(key)).findIndex(([m]) => m === args[0]);
        return i < 0 ? null : i;
      }
      case 'ZRANGE': {
        const all = sorted(zset(key));
        const stop = Number(args[1]);
        const slice = all.slice(Number(args[0]), stop < 0 ? undefined : stop + 1);
        return slice.flatMap(([m, s]) => [m, String(s)]);
      }
      case 'HSET': {
        const h = hash(key);
        let added = 0;
        for (let i = 0; i < args.length; i += 2) { if (!h.has(args[i])) added++; h.set(args[i], args[i + 1]); }
        return added;
      }
      case 'HSETNX': {
        const h = hash(key);
        if (h.has(args[0])) return 0;
        h.set(args[0], args[1]);
        return 1;
      }
      case 'HGET': return hash(key).get(args[0]) ?? null;
      case 'HMGET': return args.map((f) => hash(key).get(f) ?? null);
      case 'SET': {
        const nx = args.some((a) => a.toUpperCase() === 'NX');
        if (nx && strings.has(key)) return null;
        strings.set(key, args[0]);
        return 'OK';
      }
      case 'SADD': {
        const s = set(key);
        let added = 0;
        for (const m of args) if (!s.has(m)) { s.add(m); added++; }
        return added;
      }
      case 'SCARD': return set(key).size;
      case 'SISMEMBER': return set(key).has(args[0]) ? 1 : 0;
      default: throw new Error(`comando no simulado: ${op}`);
    }
  }

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://x');
    if (req.method === 'GET' && url.pathname === '/tokeninfo') {
      const payload = google.get(url.searchParams.get('id_token') || '');
      res.writeHead(payload ? 200 : 400, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload ?? { error: 'invalid_token' }));
      return;
    }
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.headers.authorization !== `Bearer ${restToken}`) { res.writeHead(401); res.end(); return; }
      try {
        const cmd = (JSON.parse(body) as unknown[]).map(String);
        commands.push(cmd);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ result: run(cmd) }));
      } catch (e) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: String((e as Error).message) }));
      }
    });
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as { port: number };
  const url = `http://127.0.0.1:${port}`;
  return {
    url,
    upstashUrl: url,
    tokeninfoUrl: `${url}/tokeninfo`,
    googleToken: (idToken, payload) => { google.set(idToken, payload); },
    commands,
    stop: () => new Promise<void>((r) => server.close(() => r())),
  };
}
