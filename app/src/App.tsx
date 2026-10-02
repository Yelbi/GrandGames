import { Suspense, useEffect } from 'react';
import { GrandGamesMenu } from './menu/GrandGamesMenu';
import { useProfile } from './menu/useProfile';
import { useRoute } from './games/useRoute';
import { gameById } from './games/registry';

/**
 * Top-level shell of the GrandGames suite. The URL (#/<game>) decides what's
 * on screen: the menu, or one game from the registry (loaded on demand).
 * Player identity (name + optional Google profile) is owned here and shared
 * with every game.
 */
export default function App() {
  const profile = useProfile();
  const { route, open, exit, dropInvite } = useRoute();
  const entry = gameById(route.game);

  // The tab is named after what's on screen (it used to say "Buscaminas" everywhere).
  const title = entry ? `GrandGames · ${entry.name}` : 'GrandGames';
  useEffect(() => { document.title = title; }, [title]);

  if (entry) {
    const GameApp = entry.App;
    return (
      <Suspense fallback={<Loading name={entry.name} />}>
        <GameApp key={entry.id} profile={profile} invite={route.invite} onInviteUsed={dropInvite} onExit={exit} />
      </Suspense>
    );
  }

  return <GrandGamesMenu profile={profile} onPlay={open} />;
}

function Loading({ name }: { name: string }) {
  return (
    <div role="status" style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-mid, #9aa3c7)', fontSize: 15 }}>
      Cargando {name}…
    </div>
  );
}
