import { useCallback, useEffect, useRef, useState } from 'react';
import { wsUrl } from './config';

/* ============================================================
   useGameSocket — the client side of every online game room.
   One WebSocket to the game server with: a send queue while
   connecting, automatic reconnection (exponential backoff) that
   reclaims the seat with the reconnect token, an optional stored
   seat so a page reload returns to the room, and a clean leave.
   Each game wraps it with its own actions (useRoom,
   useReversiRoom, useCuatroRoom…); messages are namespaced by
   `prefix`, mirroring the server's hub (server/rooms/hub.ts).
   ============================================================ */

export type ConnStatus = 'idle' | 'connecting' | 'open' | 'closed';

export interface GameSocketState<Room, Game, Slot> {
  status: ConnStatus;
  reconnecting: boolean;
  /** A seat stored before a page reload is being reclaimed. */
  resuming: boolean;
  /** Automatic reconnection gave up; the seat may still be there — see `retry`. */
  lost: boolean;
  you: Slot | null;
  room: Room | null;
  game: Game | null;
  error: string | null;
  notice: string | null;
}

export interface GameSocketOptions<Game> {
  /** Message namespace shared with the server hub ('' | 'rv:' | 'c4:' …). */
  prefix: string;
  /** Merge a lightweight clock `tick` into the current game (null → ignore it). */
  applyTick?: (game: Game, tick: Record<string, unknown>) => Game | null;
  /**
   * Remember the seat (room code + reconnect token) in sessionStorage under this
   * key, so reloading the page returns to the room instead of forfeiting it.
   * Per tab: closing the tab forgets it.
   */
  resumeKey?: string;
  /** Reconnection schedule (defaults: 8 attempts, 500 ms doubling up to 8 s). */
  reconnect?: { maxAttempts?: number; baseDelayMs?: number };
}

export interface GameSocket<Room, Game, Slot> extends GameSocketState<Room, Game, Slot> {
  /** Send a message (prefix added here); queued until the socket is open. */
  send: (type: string, payload?: Record<string, unknown>) => void;
  /** Create or join a room: like `send`, but also opens the socket if needed. */
  enter: (type: 'create' | 'join', payload: Record<string, unknown>) => void;
  leave: () => void;
  /** Try to reclaim the seat again after the automatic reconnection gave up. */
  retry: () => void;
  clearError: () => void;
}

const MAX_RECONNECTS = 8;
const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 8000;
/** How long to wait for the server to confirm a leave before closing anyway. */
const LEAVE_ACK_MS = 1500;

type Envelope = { t: string } & Record<string, unknown>;
interface Seat { code: string; token: string }

/* ---- Stored seat (sessionStorage; every access is best-effort) ---- */

const seatKey = (key: string) => `grandgames.seat.${key}`;

function loadSeat(key: string | undefined): Seat | null {
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(seatKey(key));
    const seat = raw ? (JSON.parse(raw) as Partial<Seat>) : null;
    return seat && typeof seat.code === 'string' && typeof seat.token === 'string' ? { code: seat.code, token: seat.token } : null;
  } catch {
    return null;
  }
}

function storeSeat(key: string | undefined, seat: Seat | null): void {
  if (!key) return;
  try {
    if (seat) sessionStorage.setItem(seatKey(key), JSON.stringify(seat));
    else sessionStorage.removeItem(seatKey(key));
  } catch { /* storage blocked: the seat just isn't remembered */ }
}

/**
 * Leave the room (if any) and close the socket. Closing right after send()
 * can drop the "leave" — the server would then treat it as a network drop
 * and hold the seat for the whole grace window — so the socket is closed
 * once the server confirms (a room snapshot with no code), or after a short
 * wait. All handlers are detached: nothing reaches React state any more.
 * Returns whether the goodbye could be sent at all.
 */
function sayGoodbye(ws: WebSocket, prefix: string): boolean {
  ws.onclose = null;
  ws.onerror = null;
  if (ws.readyState !== WebSocket.OPEN) {
    ws.onmessage = null;
    ws.onopen = null;
    ws.close();
    return false;
  }
  ws.onmessage = (e) => {
    try {
      const m = JSON.parse(String(e.data)) as Envelope;
      if (m.t === `${prefix}room` && !(m.room as { code?: string } | undefined)?.code) ws.close();
    } catch { /* ignore */ }
  };
  // The server ignores a leave from a socket that isn't in a room.
  ws.send(JSON.stringify({ t: `${prefix}leave` }));
  setTimeout(() => { if (ws.readyState <= WebSocket.OPEN) ws.close(); }, LEAVE_ACK_MS);
  return true;
}

function idleState<Room, Game, Slot>(resuming = false): GameSocketState<Room, Game, Slot> {
  return { status: 'idle', reconnecting: false, resuming, lost: false, you: null, room: null, game: null, error: null, notice: null };
}

export function useGameSocket<Room extends { code: string }, Game, Slot>(
  options: GameSocketOptions<Game>,
): GameSocket<Room, Game, Slot> {
  const { prefix, resumeKey } = options;
  const maxAttempts = options.reconnect?.maxAttempts ?? MAX_RECONNECTS;
  const baseDelay = options.reconnect?.baseDelayMs ?? BASE_DELAY_MS;
  // A seat stored before a reload: shown as "resuming" from the very first render.
  const [state, setState] = useState(() => idleState<Room, Game, Slot>(!!loadSeat(resumeKey)));

  const wsRef = useRef<WebSocket | null>(null);
  const queueRef = useRef<Envelope[]>([]);
  const tokenRef = useRef<string | null>(null);
  const codeRef = useRef<string | null>(null);
  /** A `rejoin` was sent and hasn't been answered yet. */
  const rejoiningRef = useRef(false);
  const leavingRef = useRef(false);
  const attemptsRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectRef = useRef<(rejoin: boolean) => void>(() => {});
  const applyTickRef = useRef(options.applyTick);
  applyTickRef.current = options.applyTick;

  const patch = useCallback((p: Partial<GameSocketState<Room, Game, Slot>>) => setState((s) => ({ ...s, ...p })), []);

  /** Forget the seat everywhere (memory + storage): we are no longer in a room. */
  const forgetSeat = useCallback(() => {
    tokenRef.current = null; codeRef.current = null;
    storeSeat(resumeKey, null);
  }, [resumeKey]);

  const flush = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    for (const m of queueRef.current) ws.send(JSON.stringify(m));
    queueRef.current = [];
  }, []);

  const onMessage = useCallback((raw: string) => {
    let msg: Envelope;
    try { msg = JSON.parse(raw) as Envelope; } catch { return; }
    if (!msg || typeof msg.t !== 'string' || !msg.t.startsWith(prefix)) return;
    switch (msg.t.slice(prefix.length)) {
      case 'joined':
        rejoiningRef.current = false;
        tokenRef.current = msg.token as string;
        codeRef.current = msg.code as string;
        storeSeat(resumeKey, { code: codeRef.current, token: tokenRef.current });
        attemptsRef.current = 0;
        // `resuming` stays up until the room itself arrives (next message), so a
        // resume that succeeded is never seen as "over, with no room".
        patch({ you: msg.you as Slot, error: null, reconnecting: false, lost: false });
        break;
      case 'room': {
        const room = msg.room as Room;
        if (!room.code) {
          // The server confirmed we're out of the room.
          forgetSeat();
          patch({ room: null, game: null, you: null, reconnecting: false, resuming: false, lost: false });
        } else {
          patch({ room, resuming: false });
        }
        break;
      }
      case 'game':
        patch({ game: msg.game as Game });
        break;
      case 'tick':
        setState((s) => {
          const next = s.game && applyTickRef.current ? applyTickRef.current(s.game, msg) : null;
          return next ? { ...s, game: next } : s;
        });
        break;
      case 'error': {
        const code = msg.code;
        // Our seat is gone: the token was refused, the room no longer exists, or
        // another connection took the seat. A NO_ROOM that answers a *join* to
        // some other code while seated is different — the server kept us in our
        // room, so the client must stay in it too.
        const seatGone = code === 'NO_REJOIN' || code === 'REPLACED'
          || (code === 'NO_ROOM' && (rejoiningRef.current || !tokenRef.current));
        if (seatGone) {
          rejoiningRef.current = false;
          forgetSeat();
          setState((s) => ({
            ...s, room: null, game: null, you: null, reconnecting: false, resuming: false, lost: false,
            // A stored seat that no longer exists (the match ended while the page
            // was away) is not worth an error: the game just opens on its menu.
            error: s.resuming && code !== 'REPLACED' ? null : (msg.message as string),
          }));
        } else {
          patch({ error: msg.message as string });
        }
        break;
      }
      case 'peerLeft':
        patch({ notice: 'El otro jugador salió de la sala.' });
        break;
    }
  }, [patch, prefix, resumeKey, forgetSeat]);

  const onClose = useCallback((ws: WebSocket) => {
    if (wsRef.current !== ws) return; // stale socket — a newer one is already active
    patch({ status: 'closed' });
    if (leavingRef.current || !tokenRef.current || !codeRef.current) return; // not in a room / intentional
    attemptsRef.current += 1;
    if (attemptsRef.current > maxAttempts) {
      patch({ reconnecting: false, resuming: false, lost: true, error: 'Se perdió la conexión con la sala.' });
      return;
    }
    patch({ reconnecting: true });
    const delay = Math.min(MAX_DELAY_MS, baseDelay * 2 ** (attemptsRef.current - 1));
    reconnectTimerRef.current = setTimeout(() => {
      reconnectTimerRef.current = null;
      connectRef.current(true);
    }, delay);
  }, [patch, maxAttempts, baseDelay]);

  const connect = useCallback((rejoin: boolean) => {
    if (reconnectTimerRef.current) { clearTimeout(reconnectTimerRef.current); reconnectTimerRef.current = null; }
    // Never leave an orphaned socket with live handlers behind.
    const prev = wsRef.current;
    if (prev) {
      prev.onclose = null;
      prev.onmessage = null;
      try { prev.close(); } catch { /* already closed */ }
    }
    patch({ status: 'connecting', error: null });
    const ws = new WebSocket(wsUrl());
    wsRef.current = ws;
    ws.onopen = () => {
      patch({ status: 'open' });
      if (rejoin && tokenRef.current && codeRef.current) {
        rejoiningRef.current = true;
        ws.send(JSON.stringify({ t: `${prefix}rejoin`, code: codeRef.current, token: tokenRef.current }));
      } else {
        attemptsRef.current = 0;
        patch({ reconnecting: false });
      }
      flush();
    };
    ws.onmessage = (e) => onMessage(typeof e.data === 'string' ? e.data : '');
    ws.onclose = () => onClose(ws);
    ws.onerror = () => { /* surfaced via onclose */ };
  }, [patch, flush, onMessage, onClose, prefix]);

  useEffect(() => { connectRef.current = connect; }, [connect]);

  const ensureSocket = useCallback(() => {
    const ws = wsRef.current;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    connect(false);
  }, [connect]);

  const send = useCallback((type: string, payload: Record<string, unknown> = {}) => {
    const m: Envelope = { ...payload, t: `${prefix}${type}` };
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) { ws.send(JSON.stringify(m)); return; }
    if (tokenRef.current && codeRef.current) {
      // Seated but offline (a reconnection is under way). Opening a plain socket
      // here cancelled the pending `rejoin`: the client looked connected while
      // the server kept the seat as "disconnected" and forfeited the match when
      // the grace window ran out. The message is dropped instead — the room UI
      // is blocked while reconnecting — and the reconnection is only restarted
      // if it had already given up.
      const connecting = !!ws && ws.readyState === WebSocket.CONNECTING;
      if (!connecting && !reconnectTimerRef.current) {
        attemptsRef.current = 0;
        connectRef.current(true);
      }
      return;
    }
    queueRef.current.push(m);
    ensureSocket();
  }, [ensureSocket, prefix]);

  const enter = useCallback((type: 'create' | 'join', payload: Record<string, unknown>) => {
    leavingRef.current = false;
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      // Entering another room gives up any seat still being reclaimed.
      rejoiningRef.current = false;
      forgetSeat();
      patch({ resuming: false, lost: false });
    }
    ensureSocket();
    send(type, payload);
  }, [ensureSocket, send, forgetSeat, patch]);

  const leave = useCallback(() => {
    leavingRef.current = true;
    if (reconnectTimerRef.current) { clearTimeout(reconnectTimerRef.current); reconnectTimerRef.current = null; }
    rejoiningRef.current = false;
    forgetSeat();
    attemptsRef.current = 0;
    queueRef.current = [];
    const ws = wsRef.current;
    wsRef.current = null;
    if (ws) sayGoodbye(ws, prefix);
    setState(idleState());
    setTimeout(() => { leavingRef.current = false; }, 0);
  }, [prefix, forgetSeat]);

  const retry = useCallback(() => {
    if (!tokenRef.current || !codeRef.current) return;
    attemptsRef.current = 0;
    patch({ lost: false, reconnecting: true, error: null });
    connectRef.current(true);
  }, [patch]);

  const clearError = useCallback(() => patch({ error: null, notice: null }), [patch]);

  useEffect(() => {
    // (Re)mount: React's dev-only StrictMode unmounts and remounts once, which
    // tears the socket down — pick up anything still queued (e.g. an invite
    // join sent from an effect) instead of silently dropping it.
    if (queueRef.current.length) ensureSocket();
    else if (!tokenRef.current) {
      // A seat stored before a page reload: reclaim it (nothing is queued, so
      // the user hasn't asked for a different room in the meantime).
      const seat = loadSeat(resumeKey);
      if (seat) {
        tokenRef.current = seat.token; codeRef.current = seat.code;
        connectRef.current(true);
      }
    }
    // Tear down on unmount (e.g. back to the menu): leave the room properly,
    // so the server frees the seat now instead of holding it as a network drop.
    return () => {
      if (reconnectTimerRef.current) { clearTimeout(reconnectTimerRef.current); reconnectTimerRef.current = null; }
      const ws = wsRef.current;
      wsRef.current = null;
      // If the goodbye couldn't be sent (offline, or the page went away with the
      // socket already dead) the server still holds the seat: keep it stored so
      // coming back within the grace window returns to the match.
      if (ws && sayGoodbye(ws, prefix)) storeSeat(resumeKey, null);
      tokenRef.current = null; codeRef.current = null; rejoiningRef.current = false;
    };
  }, [prefix, resumeKey, ensureSocket]);

  return { ...state, send, enter, leave, retry, clearError };
}
