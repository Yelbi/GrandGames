/* ============================================================
   Player identity + solo-game tickets.
   - Google sign-in: the client sends the id_token it got from
     Google; we verify it with Google's tokeninfo endpoint and hand
     back our own signed session (30 days) holding the account id.
   - Tickets: a signed {difficulty, seed, issuedAt} that lets a solo
     game be replayed and verified before it enters the leaderboard.
   ============================================================ */

import { createSigner, secretFromEnv } from './tokens';
import { DEFAULT_GOOGLE_CLIENT_ID } from '../shared/google';
import type { PresetId } from '../shared/types';

const signer = createSigner(secretFromEnv());

const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;
/** A ranked solo game must be submitted within this window. */
const TICKET_TTL_MS = 3 * 60 * 60_000;

const TOKENINFO_URL = process.env.GOOGLE_TOKENINFO_URL || 'https://oauth2.googleapis.com/tokeninfo';
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || DEFAULT_GOOGLE_CLIENT_ID;
const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

/* ---- Sessions ---- */

export function issueSession(sub: string): string {
  return signer.sign('session', { sub }, SESSION_TTL_MS);
}

/** The Google account id behind a session token, or null (guest / forged / expired). */
export function verifySession(token: unknown): string | null {
  const data = signer.verify('session', token);
  return data && typeof data.sub === 'string' && data.sub ? data.sub : null;
}

export interface GoogleIdentity { sub: string; name: string; email: string; }

/** Verify a Google id_token (signature, audience, issuer, expiry) via tokeninfo. */
export async function verifyGoogleCredential(credential: unknown): Promise<GoogleIdentity | null> {
  if (typeof credential !== 'string' || !credential || credential.length > 8192) return null;
  const res = await fetch(`${TOKENINFO_URL}?id_token=${encodeURIComponent(credential)}`, {
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return null;
  const info = (await res.json()) as Record<string, unknown>;
  const exp = Number(info.exp);
  if (info.aud !== GOOGLE_CLIENT_ID) return null;
  if (!GOOGLE_ISSUERS.has(String(info.iss))) return null;
  if (!Number.isFinite(exp) || exp * 1000 <= Date.now()) return null;
  if (typeof info.sub !== 'string' || !info.sub) return null;
  return {
    sub: info.sub,
    name: typeof info.name === 'string' ? info.name : '',
    email: typeof info.email === 'string' ? info.email : '',
  };
}

/* ---- Solo tickets ---- */

export interface Ticket { difficulty: PresetId; seed: number; issuedAt: number; }

export function issueTicket(difficulty: PresetId, seed: number, issuedAt = Date.now()): string {
  return signer.sign('ticket', { d: difficulty, s: seed, iat: issuedAt }, TICKET_TTL_MS);
}

export function verifyTicket(token: unknown): (Ticket & { id: string }) | null {
  const data = signer.verify('ticket', token);
  if (!data || typeof data.d !== 'string' || !Number.isInteger(data.s) || typeof data.iat !== 'number') return null;
  return {
    difficulty: data.d as PresetId,
    seed: data.s as number,
    issuedAt: data.iat,
    // The MAC part is unique per ticket — used as its single-use key.
    id: String(token).split('.')[1],
  };
}
