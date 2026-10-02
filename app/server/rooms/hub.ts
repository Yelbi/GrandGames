/* ============================================================
   Game hub — the WebSocket side of every online game. Handles
   everything rooms have in common (create / join / rejoin with a
   reconnect grace window / leave / ready / start / rematch / the
   one-second timer) so each game only supplies its room class and
   its own moves. Messages are namespaced by `prefix` ('rv:', …).
   ============================================================ */

import type { WebSocket } from 'ws';
import { RECONNECT_GRACE_MS, makeRoomCode } from '../../shared/protocol';
import { JOIN_BLOCKED_MESSAGE, joinBlocked, recordJoinFailure } from '../connInfo';
import type { BaseRoom, Seat } from './baseRoom';

/** Window to reconnect after an unexpected disconnect (see shared/protocol). */
export const GRACE_MS = RECONNECT_GRACE_MS;
const MAX_NAME = 20;

export type OutMsg = { t: string } & Record<string, unknown>;
type InMsg = { t: string } & Record<string, unknown>;

export interface HubApi<R> {
  send(ws: WebSocket, msg: OutMsg): void;
  err(ws: WebSocket, message: string, code?: string): void;
  broadcastRoom(room: R): void;
  broadcastGame(room: R): void;
}

export interface MsgContext<Slot, P extends Seat<Slot>, R extends BaseRoom<Slot, P>> {
  ws: WebSocket;
  room: R;
  player: P;
  hub: HubApi<R>;
}

export interface HubConfig<Slot, P extends Seat<Slot>, R extends BaseRoom<Slot, P>, M extends InMsg> {
  /** Message namespace: '' for Buscaminas, 'rv:' Reversi, 'c4:' 4 en línea… */
  prefix: string;
  /** Error when joining a room whose match already started. */
  inProgressMessage: string;
  /** Validate a create/join message; returns an error text, or null if fine. */
  validate?(msg: M, kind: 'create' | 'join'): string | null;
  newRoom(code: string, msg: M): R;
  /** Seat a player from a create/join message (name already cleaned). */
  addPlayer(room: R, ws: WebSocket, name: string, msg: M): P | null;
  /** Extra fields on the `joined` message (e.g. Buscaminas' mode/difficulty). */
  joinedExtra?(room: R): Record<string, unknown>;
  /** The game's own messages (moves, resign…). `msg.t` is already un-prefixed. */
  onMessage?(type: string, msg: M, ctx: MsgContext<Slot, P, R>): void;
  /** A match just ended (e.g. submit a score). */
  onFinished?(room: R): void;
}

export interface GameHub {
  prefix: string;
  /** Handle a message whose `t` starts with this hub's prefix. */
  handle(ws: WebSocket, msg: InMsg): void;
  /** Socket closed (closing=true → keep the seat for GRACE_MS) or explicit leave. */
  drop(ws: WebSocket, closing: boolean): void;
  roomCount(): number;
}

function cleanName(raw: unknown): string {
  return String(raw ?? '').trim().slice(0, MAX_NAME);
}

export function createHub<Slot, P extends Seat<Slot>, R extends BaseRoom<Slot, P>, M extends InMsg>(
  config: HubConfig<Slot, P, R, M>,
): GameHub {
  const { prefix } = config;
  const rooms = new Map<string, R>();
  const ctxOf = new Map<WebSocket, { code: string; slot: Slot }>();
  const T = (t: string) => `${prefix}${t}`;

  const send = (ws: WebSocket, msg: OutMsg) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };
  const err = (ws: WebSocket, message: string, code?: string) => send(ws, { t: T('error'), message, code });
  const toConnected = (room: R, make: (p: P) => OutMsg) => {
    for (const p of room.players.values()) if (p.connected) send(p.ws, make(p));
  };
  const broadcastRoom = (room: R) => { const snap = room.snapshot(); toConnected(room, () => ({ t: T('room'), room: snap })); };
  const broadcastGame = (room: R) => toConnected(room, (p) => ({ t: T('game'), game: room.gameSnapshot(p.slot) }));
  const hub: HubApi<R> = { send, err, broadcastRoom, broadcastGame };

  const joined = (ws: WebSocket, room: R, player: P) =>
    send(ws, { t: T('joined'), code: room.code, you: player.slot, token: player.token, ...config.joinedExtra?.(room) });

  /** Remove a player now: forfeit if mid-game, promote host, delete empty room. */
  function removeNow(room: R, slot: Slot): void {
    const wasPlaying = room.phase === 'playing';
    if (wasPlaying) room.forfeit(slot);
    room.removePlayer(slot);
    if (room.isEmpty()) {
      rooms.delete(room.code);
      return;
    }
    toConnected(room, () => ({ t: T('peerLeft'), slot }));
    broadcastRoom(room);
    if (wasPlaying) {
      broadcastGame(room);
      config.onFinished?.(room);
    }
  }

  /** Leave this socket's current room, if any, without a goodbye snapshot. */
  function detach(ws: WebSocket): void {
    const ctx = ctxOf.get(ws);
    if (!ctx) return;
    ctxOf.delete(ws);
    const room = rooms.get(ctx.code);
    const player = room?.players.get(ctx.slot);
    if (room && player && player.ws === ws) removeNow(room, ctx.slot);
  }

  function drop(ws: WebSocket, closing: boolean): void {
    const ctx = ctxOf.get(ws);
    ctxOf.delete(ws);
    if (!ctx) return;
    const room = rooms.get(ctx.code);
    const player = room?.players.get(ctx.slot);
    if (!room || !player || player.ws !== ws) return; // a newer socket took the seat

    if (!closing) {
      // Explicit "leave": free the seat now and tell this client it's out.
      removeNow(room, ctx.slot);
      send(ws, { t: T('room'), room: { ...room.snapshot(), code: '', phase: 'lobby', players: [] } });
      return;
    }
    // Unexpected close: hold the seat so the player can reconnect.
    player.connected = false;
    if (player.graceTimer) clearTimeout(player.graceTimer);
    player.graceTimer = setTimeout(() => {
      player.graceTimer = null;
      const r = rooms.get(ctx.code);
      const p = r?.players.get(ctx.slot);
      if (r && p && !p.connected) removeNow(r, ctx.slot);
    }, GRACE_MS);
    broadcastRoom(room); // the other player sees "Desconectado"
  }

  function handle(ws: WebSocket, raw: InMsg): void {
    const msg = raw as M;
    const type = raw.t.slice(prefix.length);
    const ctx = ctxOf.get(ws);
    const room = ctx ? rooms.get(ctx.code) : undefined;
    const player = ctx && room ? room.players.get(ctx.slot) : undefined;

    switch (type) {
      case 'create': {
        const invalid = config.validate?.(msg, 'create');
        if (invalid) return err(ws, invalid);
        detach(ws); // one seat per socket: no ghost player left behind
        let code = makeRoomCode();
        while (rooms.has(code)) code = makeRoomCode();
        const newRoom = config.newRoom(code, msg);
        const seat = config.addPlayer(newRoom, ws, cleanName(raw.name), msg);
        if (!seat) return err(ws, 'No se pudo crear la sala.');
        rooms.set(code, newRoom);
        ctxOf.set(ws, { code, slot: seat.slot });
        joined(ws, newRoom, seat);
        broadcastRoom(newRoom);
        return;
      }

      case 'join': {
        if (joinBlocked(ws)) return err(ws, JOIN_BLOCKED_MESSAGE, 'RATE');
        const code = String(raw.code ?? '').trim().toUpperCase();
        const invalid = config.validate?.(msg, 'join');
        if (invalid) return err(ws, invalid);
        if (ctx?.code === code) return err(ws, 'Ya estás en esta sala.');
        const target = rooms.get(code);
        if (!target) { recordJoinFailure(ws); return err(ws, 'No existe una sala con ese código.', 'NO_ROOM'); }
        if (target.phase !== 'lobby') return err(ws, config.inProgressMessage, 'IN_PROGRESS');
        if (target.freeSlot() === null) return err(ws, 'La sala está llena.', 'FULL');
        detach(ws);
        const seat = config.addPlayer(target, ws, cleanName(raw.name), msg);
        if (!seat) return err(ws, 'La sala está llena.', 'FULL');
        ctxOf.set(ws, { code, slot: seat.slot });
        joined(ws, target, seat);
        broadcastRoom(target);
        return;
      }

      case 'rejoin': {
        const code = String(raw.code ?? '').trim().toUpperCase();
        const target = rooms.get(code);
        if (!target) return err(ws, 'La sala ya no existe.', 'NO_ROOM');
        const seat = target.playerByToken(String(raw.token ?? ''));
        if (!seat) return err(ws, 'No se pudo reconectar a la sala.', 'NO_REJOIN');
        if (ctx && ctx.code !== code) detach(ws);
        const oldWs = seat.ws;
        if (oldWs && oldWs !== ws) {
          ctxOf.delete(oldWs);
          // Tell a still-open connection (the same match in another tab) that it
          // was replaced: without this it would reclaim the seat right back and
          // the two tabs would steal it from each other forever.
          err(oldWs, 'La partida se abrió en otra pestaña o dispositivo.', 'REPLACED');
          try { oldWs.close(); } catch { /* already closed */ }
        }
        if (seat.graceTimer) { clearTimeout(seat.graceTimer); seat.graceTimer = null; }
        seat.ws = ws;
        seat.connected = true;
        ctxOf.set(ws, { code, slot: seat.slot });
        joined(ws, target, seat);
        broadcastRoom(target);
        if (target.phase !== 'lobby') send(ws, { t: T('game'), game: target.gameSnapshot(seat.slot) });
        return;
      }

      case 'leave':
        drop(ws, false);
        return;
    }

    if (!room || !player) return;

    switch (type) {
      case 'ready':
        if (room.phase === 'lobby' && room.setReady(player.slot, !!raw.ready)) broadcastRoom(room);
        return;

      case 'start':
        if (room.phase !== 'lobby') return;
        if (!player.isHost) return err(ws, 'Solo el anfitrión puede empezar.');
        if (!room.everyoneReady()) return err(ws, room.notReadyMessage);
        room.start();
        broadcastRoom(room);
        broadcastGame(room);
        return;

      case 'rematch': {
        if (room.phase !== 'finished') return; // never wipe a live match
        let changed: 'lobby' | 'game' | null;
        if (room.allPresent()) {
          changed = room.rematch();
        } else {
          // The rival is gone: there is no rematch to play, wait in the lobby.
          room.resetToLobby();
          changed = 'lobby';
        }
        if (!changed) return;
        broadcastRoom(room);
        if (changed === 'game') broadcastGame(room);
        return;
      }

      default: {
        const before = room.phase;
        config.onMessage?.(type, msg, { ws, room, player, hub });
        if (before === 'playing' && room.phase === 'finished') {
          broadcastRoom(room);
          config.onFinished?.(room);
        }
      }
    }
  }

  // One clock for all of this game's rooms: turn timers, elapsed time…
  setInterval(() => {
    for (const room of rooms.values()) {
      if (room.phase !== 'playing') continue;
      const result = room.onSecond();
      if (result === 'game') broadcastGame(room);
      else if (result === 'tick') {
        const payload = room.tickPayload();
        toConnected(room, () => ({ t: T('tick'), ...payload }));
      }
      if ((room.phase as string) === 'finished') {
        broadcastRoom(room);
        config.onFinished?.(room);
      }
    }
  }, 1000).unref?.();

  return { prefix, handle, drop, roomCount: () => rooms.size };
}
