/* Arranca el servidor de juego REAL en un proceso aparte (puerto aleatorio) y
   ofrece un cliente WebSocket mínimo para los tests end-to-end. */

import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { WebSocket } from 'ws';

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export interface TestServer {
  port: number;
  url: string;
  http: string;
  stop: () => Promise<void>;
}

export async function startServer(extraEnv: Record<string, string> = {}): Promise<TestServer> {
  const port = 20_000 + Math.floor(Math.random() * 30_000);
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: APP_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      // Vacías a propósito: dotenv no pisa variables ya definidas, así un
      // app/.env local nunca hace que los tests escriban en la BD real.
      UPSTASH_REDIS_REST_URL: '',
      UPSTASH_REDIS_REST_TOKEN: '',
      ALLOWED_ORIGINS: '',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderr = '';
  child.stderr?.on('data', (d) => { stderr += String(d); });

  await new Promise<void>((resolve, reject) => {
    // Generoso: con toda la suite en paralelo arrancan varios servidores a la vez.
    const timer = setTimeout(() => reject(new Error(`el servidor no arrancó a tiempo\n${stderr}`)), 40_000);
    child.stdout?.on('data', (d) => {
      if (String(d).includes('servidor de juego')) { clearTimeout(timer); resolve(); }
    });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`el servidor salió (${code})\n${stderr}`)); });
  });

  return {
    port,
    url: `ws://127.0.0.1:${port}`,
    http: `http://127.0.0.1:${port}`,
    stop: () => new Promise<void>((resolve) => {
      if (child.exitCode != null) return resolve();
      child.once('exit', () => resolve());
      child.kill();
    }),
  };
}

export type Msg = { t: string; [k: string]: unknown };

/**
 * Cliente de prueba: guarda todos los mensajes y los lee EN ORDEN con un
 * cursor, así un mensaje que llegó antes de empezar a esperarlo no se pierde
 * (el servidor suele mandar varios seguidos, p. ej. peerLeft + room).
 */
export class Client {
  readonly ws: WebSocket;
  readonly inbox: Msg[] = [];
  private cursor = 0;
  private waiters: Array<{ pred: (m: Msg) => boolean; resolve: (m: Msg) => void }> = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data)) as Msg;
      this.inbox.push(msg);
      this.drain();
    });
  }

  /** Entrega mensajes pendientes al primer waiter, en orden de llegada. */
  private drain(): void {
    while (this.waiters.length) {
      const w = this.waiters[0];
      const i = this.inbox.findIndex((m, idx) => idx >= this.cursor && w.pred(m));
      if (i < 0) return;
      this.cursor = i + 1;
      this.waiters.shift();
      w.resolve(this.inbox[i]);
    }
  }

  static connect(url: string, headers: Record<string, string> = {}): Promise<Client> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, { headers });
      ws.once('open', () => resolve(new Client(ws)));
      ws.once('error', reject);
    });
  }

  send(msg: Record<string, unknown>): void {
    this.ws.send(JSON.stringify(msg));
  }

  /** El siguiente mensaje (desde el cursor) que cumpla `pred`; avanza el cursor. */
  next(pred: (m: Msg) => boolean, timeoutMs = 3000): Promise<Msg> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout esperando mensaje')), timeoutMs);
      this.waiters.push({ pred, resolve: (m) => { clearTimeout(timer); resolve(m); } });
      this.drain();
    });
  }

  /** Marca la posición actual del buzón (para comprobar "no llegó nada después")
      y adelanta el cursor: lo anterior ya no cuenta para next(). */
  mark(): number {
    this.cursor = this.inbox.length;
    return this.inbox.length;
  }

  since(mark: number, t?: string): Msg[] {
    return this.inbox.slice(mark).filter((m) => !t || m.t === t);
  }

  close(): void {
    this.ws.close();
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
