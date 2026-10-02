/* ============================================================
   4 en línea — online game on the shared hub (`c4:` messages).
   Rooms, seats, reconnection and the clocks come from
   rooms/hub.ts + cuatroRoom.ts; this file only adds the drops and
   the "next round" vote of a best-of-N series.
   ============================================================ */

import { createHub } from './rooms/hub';
import { CuatroRoom } from './cuatroRoom';
import type { C4Player } from './cuatroRoom';
import type { Player } from '../shared/cuatro';
import type { C4ClientMsg } from '../shared/protocol';

type Msg = C4ClientMsg & Record<string, unknown>;

export const cuatroHub = createHub<Player, C4Player, CuatroRoom, Msg>({
  prefix: 'c4:',
  inProgressMessage: 'El duelo ya está en curso.',

  newRoom: (code, msg) => new CuatroRoom(code, Number(msg.bestOf)),

  addPlayer: (room, ws, name) => room.addPlayer(ws, name),

  onMessage(type, msg, { room, player, hub }) {
    switch (type) {
      case 'drop':
        if (room.applyDrop(player.slot, msg.col as number)) hub.broadcastGame(room);
        return;
      case 'next':
        if (room.voteNext(player.slot)) hub.broadcastGame(room);
        return;
    }
  },
});
