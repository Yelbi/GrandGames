/* ============================================================
   Per-connection info shared by every game subsystem: the real
   client IP of each socket, and a guard against brute-forcing
   room codes (counted per IP across ALL games).
   ============================================================ */

import type { WebSocket } from 'ws';
import { RateLimiter } from './security';

const ips = new WeakMap<WebSocket, string>();

export function setIp(ws: WebSocket, ip: string): void {
  ips.set(ws, ip);
}

export function ipOf(ws: WebSocket): string {
  return ips.get(ws) ?? 'unknown';
}

/** Failed joins ("no such room") allowed per IP in the window before blocking. */
const JOIN_FAIL_MAX = 20;
const JOIN_FAIL_WINDOW_MS = 10 * 60_000;
const joinFailures = new RateLimiter(JOIN_FAIL_MAX, JOIN_FAIL_WINDOW_MS);
setInterval(() => joinFailures.prune(), 5 * 60_000).unref?.();

export const JOIN_BLOCKED_MESSAGE = 'Demasiados intentos con códigos que no existen. Espera unos minutos.';

/** True when this socket's IP guessed too many wrong room codes recently. */
export function joinBlocked(ws: WebSocket): boolean {
  return joinFailures.count(ipOf(ws)) >= JOIN_FAIL_MAX;
}

export function recordJoinFailure(ws: WebSocket): void {
  joinFailures.hit(ipOf(ws));
}
