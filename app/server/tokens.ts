/* ============================================================
   Signed tokens (HMAC-SHA256). Used for solo-game tickets and
   Google-backed player sessions. Format:
     base64url(JSON{k: kind, exp, ...payload}) + "." + base64url(mac)
   The kind is part of the signed body, so a ticket can never be
   replayed as a session (or vice versa).
   ============================================================ */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export interface Signer {
  sign(kind: string, payload: Record<string, unknown>, ttlMs: number): string;
  verify(kind: string, token: unknown): Record<string, unknown> | null;
}

export function createSigner(secret: string, now: () => number = Date.now): Signer {
  const mac = (body: string) => createHmac('sha256', secret).update(body).digest();

  return {
    sign(kind, payload, ttlMs) {
      const body = Buffer.from(JSON.stringify({ ...payload, k: kind, exp: now() + ttlMs })).toString('base64url');
      return `${body}.${mac(body).toString('base64url')}`;
    },

    verify(kind, token) {
      if (typeof token !== 'string' || token.length > 4096) return null;
      const parts = token.split('.');
      if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
      const [body, sig] = parts;
      const expected = mac(body);
      const given = Buffer.from(sig, 'base64url');
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
      } catch {
        return null;
      }
      if (!data || data.k !== kind || typeof data.exp !== 'number' || data.exp <= now()) return null;
      return data;
    },
  };
}

/**
 * SERVER_SECRET signs tickets and sessions. Without it a random one is made at
 * boot: everything still works, but open tickets and every session die on each
 * restart (Render's free plan sleeps) — so production should always set it.
 */
export function secretFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  const s = env.SERVER_SECRET?.trim();
  if (s && s.length >= 16) return s;
  console.warn('[seguridad] SERVER_SECRET no está definido (o es corto): se usa uno aleatorio; las sesiones se perderán al reiniciar.');
  return randomBytes(32).toString('hex');
}
