/* ============================================================
   Registry of online games. Each entry is a hub (rooms/hub.ts)
   whose messages share its `prefix`. To add a game: write its
   room class + hub config and list it here — index.ts routes and
   cleans up every registered hub automatically.
   ============================================================ */

import type { GameHub } from './rooms/hub';
import { buscaminasHub } from './buscaminas';
import { reversiHub } from './reversi';
import { cuatroHub } from './cuatro';

/** Longest prefix first: Buscaminas' empty prefix must be the fallback. */
export const GAME_HUBS: GameHub[] = [reversiHub, cuatroHub, buscaminasHub]
  .sort((a, b) => b.prefix.length - a.prefix.length);

export function hubFor(type: string): GameHub | undefined {
  return GAME_HUBS.find((h) => type.startsWith(h.prefix));
}
