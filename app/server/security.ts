/* ============================================================
   Server security helpers: real client IP behind a proxy, a
   memory-bounded rate limiter, and a size-capped body reader.
   ============================================================ */

import type { IncomingMessage } from 'node:http';

/**
 * The client's IP. `X-Forwarded-For` is only trusted for the `trustedHops`
 * proxies we actually run behind: each proxy APPENDS the address it received
 * the connection from, so the real client is the Nth entry from the RIGHT.
 * Everything to its left was written by the client and can be forged — with
 * no trusted proxy (hops = 0) the header is ignored entirely.
 */
export function clientIp(req: IncomingMessage, trustedHops: number): string {
  const socketIp = req.socket?.remoteAddress || 'unknown';
  if (trustedHops <= 0) return socketIp;
  const raw = req.headers['x-forwarded-for'];
  const header = Array.isArray(raw) ? raw.join(',') : raw;
  if (!header) return socketIp;
  const chain = header.split(',').map((s) => s.trim()).filter(Boolean);
  return chain.length >= trustedHops ? chain[chain.length - trustedHops] : socketIp;
}

/** Proxies in front of the server: TRUST_PROXY_HOPS, or 1 on Render (which sets RENDER). */
export function trustedHopsFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.TRUST_PROXY_HOPS);
  if (env.TRUST_PROXY_HOPS && Number.isInteger(n) && n >= 0) return n;
  return env.RENDER ? 1 : 0;
}

/**
 * Sliding-window limiter: at most `max` hits per `windowMs` per key. Holds at
 * most `maxKeys` keys — when full, the oldest key is evicted — so a flood of
 * spoofed or distinct IPs can't grow memory without bound.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly maxKeys = 10_000,
    private readonly now: () => number = Date.now,
  ) {}

  get size(): number {
    return this.hits.size;
  }

  /** Record a hit; true when the key is over its budget. */
  hit(key: string): boolean {
    const now = this.now();
    const fresh = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    fresh.push(now);
    this.hits.delete(key); // re-insert → Map order doubles as LRU order
    this.hits.set(key, fresh);
    while (this.hits.size > this.maxKeys) {
      const oldest = this.hits.keys().next().value as string;
      this.hits.delete(oldest);
    }
    return fresh.length > this.max;
  }

  /** Hits for `key` inside the current window, without recording one. */
  count(key: string): number {
    const now = this.now();
    return (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs).length;
  }

  /** Drop expired entries (call periodically). */
  prune(): void {
    const now = this.now();
    for (const [key, times] of this.hits) {
      const fresh = times.filter((t) => now - t < this.windowMs);
      if (fresh.length) this.hits.set(key, fresh); else this.hits.delete(key);
    }
  }
}

export class PayloadTooLargeError extends Error {}

/** Read a request body, aborting (and discarding the rest) past `limit` bytes. */
export function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk: Buffer) => {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
        done = true;
        req.resume(); // drain without buffering so the 413 can still be sent
        reject(new PayloadTooLargeError('payload too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks).toString('utf8')); } });
    req.on('error', (e) => { if (!done) { done = true; reject(e); } });
  });
}
