/* ============================================================
   Hash routes for the GrandGames hub:
     #/                     → game menu
     #/<game>               → a game (e.g. #/cuatro)
     #/<game>?sala=ABCDE    → a game, joining that online room (invite link)
   Hash-based so it works on any static host (Vercel) with no
   rewrites, and the browser's back button returns to the menu.
   ============================================================ */

export const GAME_IDS = ['buscaminas', 'reversi', 'cuatro'] as const;
export type GameId = (typeof GAME_IDS)[number];

export interface Route {
  game: GameId | null;
  /** Room code from an invite link, if any. */
  invite: string | null;
}

const ROOM_CODE = /^[A-Z0-9]{5}$/;

export function isGameId(x: unknown): x is GameId {
  return typeof x === 'string' && (GAME_IDS as readonly string[]).includes(x);
}

export function parseRoute(hash: string): Route {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const game = isGameId(path) ? path : null;
  const code = (new URLSearchParams(query).get('sala') || '').toUpperCase();
  return { game, invite: game && ROOM_CODE.test(code) ? code : null };
}

export function routeHash(game: GameId | null, invite?: string | null): string {
  if (!game) return '#/';
  return invite ? `#/${game}?sala=${invite}` : `#/${game}`;
}

/** Shareable link that opens `game` and joins room `code` (base = origin + path). */
export function inviteLink(base: string, game: GameId, code: string): string {
  return `${base}${routeHash(game, code)}`;
}

/** The current page's base URL (origin + path, no hash). */
export function currentBase(): string {
  return `${location.origin}${location.pathname}`;
}
