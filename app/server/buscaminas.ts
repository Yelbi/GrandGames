/* ============================================================
   Buscaminas — online game (co-op / versus) on the shared hub.
   Messages are un-prefixed ('create', 'reveal', …). Everything
   room-related lives in rooms/hub.ts; this file only adds the
   board actions and the versus leaderboard submission.
   ============================================================ */

import type { WebSocket } from 'ws';
import { createHub } from './rooms/hub';
import { Room } from './room';
import type { Player } from './room';
import { verifySession } from './auth';
import { submitVersusScore } from './scoring';
import type { ClientMsg } from '../shared/protocol';
import { isDifficultyId, isPresetId } from '../shared/types';
import type { PlayerSlotId } from '../shared/types';

type Msg = ClientMsg & Record<string, unknown>;

/** Versus winner's clear time goes to the global leaderboard (preset boards only). */
function maybeSubmitVersusScore(room: Room): void {
  if (room.mode !== 'versus' || !room.result?.clear || !room.result.winner) return;
  if (!isPresetId(room.difficulty)) return;
  const p = room.players.get(room.result.winner);
  if (!p) return;
  submitVersusScore(room.difficulty, p.name, room.result.timeMs, p.owner)
    .catch((e) => console.error('leaderboard versus', e));
}

export const buscaminasHub = createHub<PlayerSlotId, Player, Room, Msg>({
  prefix: '',
  inProgressMessage: 'La partida ya está en curso.',

  validate(msg, kind) {
    if (kind !== 'create') return null;
    const m = msg as Extract<ClientMsg, { t: 'create' }>;
    if (m.mode !== 'coop' && m.mode !== 'versus') return 'Modo no válido para multijugador.';
    if (!isDifficultyId(m.difficulty)) return 'Dificultad no válida.';
    return null;
  },

  newRoom(code, msg) {
    const m = msg as Extract<ClientMsg, { t: 'create' }>;
    return new Room(code, m.mode, m.difficulty, m.custom);
  },

  addPlayer(room, ws: WebSocket, name, msg) {
    // A verified Google session credits a versus win to the name's owner.
    return room.addPlayer(ws, name, verifySession(msg.auth));
  },

  joinedExtra: (room) => ({ mode: room.mode, difficulty: room.difficulty }),

  onMessage(type, msg, { room, player, hub }) {
    const m = msg as { r: number; c: number };
    if (type === 'reveal' || type === 'chord') {
      if (room.applyReveal(player.slot, m.r, m.c, type)) hub.broadcastGame(room);
    } else if (type === 'flag') {
      if (room.applyFlag(player.slot, m.r, m.c)) hub.broadcastGame(room);
    }
  },

  onFinished: maybeSubmitVersusScore,
});
