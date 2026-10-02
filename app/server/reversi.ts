/* ============================================================
   Reversi — online game on the shared hub (`rv:` messages).
   Rooms, seats, reconnection and the turn clock come from
   rooms/hub.ts + reversiRoom.ts; this file only adds the disc
   skins, moves and resigning.
   ============================================================ */

import { createHub } from './rooms/hub';
import { ReversiRoom } from './reversiRoom';
import type { RvPlayer } from './reversiRoom';
import { isSkinId } from '../shared/reversi';
import type { Player, SkinId } from '../shared/reversi';
import type { RvClientMsg } from '../shared/protocol';

type Msg = RvClientMsg & Record<string, unknown>;

export const reversiHub = createHub<Player, RvPlayer, ReversiRoom, Msg>({
  prefix: 'rv:',
  inProgressMessage: 'El duelo ya está en curso.',

  validate: (msg) => (isSkinId(msg.skin) ? null : 'Diseño de ficha no válido.'),

  newRoom: (code) => new ReversiRoom(code),

  addPlayer: (room, ws, name, msg) => room.addPlayer(ws, name, msg.skin as SkinId),

  onMessage(type, msg, { room, player, hub }) {
    switch (type) {
      case 'skin':
        if (isSkinId(msg.skin) && room.setSkin(player.slot, msg.skin)) hub.broadcastRoom(room);
        return;
      case 'move':
        if (room.applyMove(player.slot, msg.i as number)) hub.broadcastGame(room);
        return;
      case 'resign':
        if (room.phase !== 'playing') return;
        room.finishByForfeit(player.slot, 'Abandonó el duelo.');
        hub.broadcastGame(room);
        return;
    }
  },
});
