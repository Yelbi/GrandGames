import { useCallback, useEffect, useRef, useState } from 'react';
import { wsUrl } from './config';

/* ============================================================
   useGameSocket — the client side of every online game room.
   One WebSocket to the game server with: a send queue while
   connecting, automatic reconnection (exponential backoff) that
   reclaims the seat with the reconnect token, and a clean leave.
   Each game wraps it with its own actions (useRoom,
   useReversiRoom, useCuatroRoom…); messages are namespaced by
   `prefix`, mirroring the server's hub (server/rooms/hub.ts).
   ============================================================ */

export type ConnStatus = 'idle' | 'connecting' | 'open' | 'closed';

export interface GameSocketState<Room, Game, Slot> {
  status: ConnStatus;
  reconnecting: boolean;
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
}

export interface GameSocket<Room, Game, Slot> extends GameSocketState<Room, Game, Slot> {
  /** Send a message (prefix added here); queued until the socket is open. */
  send: (type: string, payload?: Record<string, unknown>) => void;
  /** Create or join a room: like `send`, but also opens the socket if needed. */
  enter: (type: 'create' | 'join', payload: Record<string, unknown>) => void;
  leave: () => void;
  clearError: () => void;
}

const MAX_RECONNECTS = 8;
/** How long to wait for the server to confirm a leave before closing anyway. */
const LEAVE_ACK_MS = 1500;

type Envelope = { t: string } & Record<string, unknown>;

/**
 * Leave the room (if any) and close the socket. Closing right after send()
 * can drop the "leave" — the server would then treat it as a network drop
 * and hold the seat for the whole grace window — so the socket is closed
 * once the server confirms (a room snapshot with no code), or after a short
 * wait. All handlers are detached: nothing reaches React state any more.
 */
function sayGoodbye(ws: WebSocket, prefix: string): void {
  ws.onclose = null;
  ws.onerror = null;
  if (ws.readyState !== WebSocket.OPEN) {
    ws.onmessage = null;
    ws.onopen = null;
    ws.close();
    return;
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
}

function idleState<Room, Game, Slot>(): GameSocketState<Room, Game, Slot> {
  return { status: 'idle', reconnecting: false, you: null, room: null, game: null, error: null, notice: null };
}

export function useGameSocket<Room extends { code: string }, Game, Slot>(
  options: GameSocketOptions<Game>,
): GameSocket<Room, Game, Slot> {
  const { prefix } = options;
  const [state, setState] = useState(idleState<Room, Game, Slot>);

  const wsRef = useRef<WebSocket | null>(null);
  const queueRef = useRef<Envelope[]>([]);
  const tokenRef = useRef<string | null>(null);
  const codeRef = useRef<string | null>(null);
  const leavingRef = useRef(false);
  const attemptsRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectRef = useRef<(rejoin: boolean) => void>(() => {});
  const applyTickRef = useRef(options.applyTick);
  applyTickRef.current = options.applyTick;

  const patch = useCallback((p: Partial<GameSocketState<Room, Game, Slot>>) => setState((s) => ({ ...s, ...p })), []);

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
        tokenRef.current = msg.token as string;
        codeRef.current = msg.code as string;
        attemptsRef.current = 0;
        patch({ you: msg.you as Slot, error: null, reconnecting: false });
        break;
      case 'room': {
        const room = msg.room as Room;
        if (!room.code) {
          // The server confirmed we're out of the room.
          tokenRef.current = null; codeRef.current = null;
          patch({ room: null, game: null, you: null, reconnecting: false });
        } else {
          patch({ room });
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
      case 'error':
        if (msg.code === 'NO_REJOIN' || msg.code === 'NO_ROOM') {
          tokenRef.current = null; codeRef.current = null;
          patch({ room: null, game: null, you: null, reconnecting: false, error: msg.message as string });
        } else {
          patch({ error: msg.message as string });
        }
        break;
      case 'peerLeft':
        patch({ notice: 'El otro jugador salió de la sala.' });
        break;
    }
  }, [patch, prefix]);

  const onClose = useCallback((ws: WebSocket) => {
    if (wsRef.current !== ws) return; // stale socket — a newer one is already active
    patch({ status: 'closed' });
    if (leavingRef.current || !tokenRef.current || !codeRef.current) return; // not in a room / intentional
    attemptsRef.current += 1;
    if (attemptsRef.current > MAX_RECONNECTS) {
      patch({ reconnecting: false, error: 'Se perdió la conexión con la sala.' });
      return;
    }
    patch({ reconnecting: true });
    const delay = Math.min(8000, 500 * 2 ** (attemptsRef.current - 1));
    reconnectTimerRef.current = setTimeout(() => connectRef.current(true), delay);
  }, [patch]);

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
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
    else { queueRef.current.push(m); ensureSocket(); }
  }, [ensureSocket, prefix]);

  const enter = useCallback((type: 'create' | 'join', payload: Record<string, unknown>) => {
    leavingRef.current = false;
    ensureSocket();
    send(type, payload);
  }, [ensureSocket, send]);

  const leave = useCallback(() => {
    leavingRef.current = true;
    if (reconnectTimerRef.current) { clearTimeout(reconnectTimerRef.current); reconnectTimerRef.current = null; }
    tokenRef.current = null; codeRef.current = null; attemptsRef.current = 0;
    queueRef.current = [];
    const ws = wsRef.current;
    wsRef.current = null;
    if (ws) sayGoodbye(ws, prefix);
    setState(idleState());
    setTimeout(() => { leavingRef.current = false; }, 0);
  }, [prefix]);

  const clearError = useCallback(() => patch({ error: null, notice: null }), [patch]);

  useEffect(() => {
    // (Re)mount: React's dev-only StrictMode unmounts and remounts once, which
    // tears the socket down — pick up anything still queued (e.g. an invite
    // join sent from an effect) instead of silently dropping it.
    if (queueRef.current.length) ensureSocket();
    // Tear down on unmount (e.g. back to the menu): leave the room properly,
    // so the server frees the seat now instead of holding it as a network drop.
    return () => {
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) sayGoodbye(ws, prefix);
    };
  }, [prefix, ensureSocket]);

  return { ...state, send, enter, leave, clearError };
}
