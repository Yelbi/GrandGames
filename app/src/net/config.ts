/**
 * Network configuration.
 *
 * - In development, the Vite dev server proxies `/ws` to the local game
 *   server on :8787, so we use a same-origin URL.
 * - In production, the game server lives elsewhere (e.g. Render). Point the
 *   client at it by setting `VITE_WS_URL` at build time, e.g.
 *   `VITE_WS_URL=wss://buscaminas-ws.onrender.com`.
 *
 * If no server is configured in a production build, online multiplayer is
 * disabled in the UI (solo play still works fully offline).
 */
export function wsUrl(): string {
  const env = import.meta.env.VITE_WS_URL;
  if (env) return env.replace(/\/+$/, '');
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  if (import.meta.env.DEV) return `${proto}://${location.host}/ws`;
  return `${proto}://${location.hostname}:8787`;
}

/** Whether co-op / versus are available: always in dev, or when a WS URL is set. */
export const MULTIPLAYER_ENABLED: boolean = import.meta.env.DEV || !!import.meta.env.VITE_WS_URL;

/**
 * HTTP base for the REST API (same host as the WebSocket game server).
 * Dev: same-origin '' (Vite proxies /api → :8787). Prod: derived from VITE_WS_URL.
 */
export function apiBase(): string {
  const env = import.meta.env.VITE_WS_URL;
  if (env) return env.replace(/^ws/, 'http').replace(/\/+$/, '');
  if (import.meta.env.DEV) return '';
  // Match the page protocol so an https page never tries mixed content.
  const proto = location.protocol === 'https:' ? 'https' : 'http';
  return `${proto}://${location.hostname}:8787`;
}

/** The REST API needs the game server: always in dev, or when a WS URL is set. */
export const API_REACHABLE: boolean = MULTIPLAYER_ENABLED;

/** Wake the game server early (Render's free plan sleeps): fire-and-forget. */
export function warmUpServer(): void {
  if (!API_REACHABLE) return;
  fetch(`${apiBase()}/health`).catch(() => { /* offline: solo still works */ });
}
