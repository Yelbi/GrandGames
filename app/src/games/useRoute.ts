import { useCallback, useEffect, useState } from 'react';
import { parseRoute, routeHash } from './route';
import type { GameId, Route } from './route';

/** Marks history entries pushed by the hub (so "exit" can go back to them). */
const HUB_STATE = { grandgames: true };

/**
 * The current hash route, kept in sync with the browser (back/forward).
 * `open(game)` pushes a history entry, so the browser's back button returns
 * to the menu; `exit()` goes back when we came from the menu, or replaces the
 * entry when the page was opened straight on a game (an invite link) — never
 * leaving the site.
 */
export function useRoute(): {
  route: Route;
  open: (game: GameId) => void;
  exit: () => void;
  /** Forget the invite once used, so a reload doesn't join the room again. */
  dropInvite: () => void;
} {
  const [route, setRoute] = useState<Route>(() => parseRoute(location.hash));

  useEffect(() => {
    const sync = () => setRoute(parseRoute(location.hash));
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  }, []);

  const open = useCallback((game: GameId) => {
    history.pushState(HUB_STATE, '', routeHash(game));
    setRoute({ game, invite: null });
  }, []);

  const exit = useCallback(() => {
    if ((history.state as typeof HUB_STATE | null)?.grandgames) {
      history.back(); // popstate → sync
    } else {
      history.replaceState(null, '', routeHash(null));
      setRoute({ game: null, invite: null });
    }
  }, []);

  const dropInvite = useCallback(() => {
    const current = parseRoute(location.hash);
    if (!current.invite) return;
    history.replaceState(history.state, '', routeHash(current.game));
    setRoute({ ...current, invite: null });
  }, []);

  return { route, open, exit, dropInvite };
}
