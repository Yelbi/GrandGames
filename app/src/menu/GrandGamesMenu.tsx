import { useRef, useState } from 'react';
import './menu.css';
import { Toast } from '../ui/Toast';
import type { Profile } from './useProfile';
import { GrandGamesHeader } from './GrandGamesHeader';
import { ProfileBar } from './ProfileBar';
import { COMING_SOON, GAMES } from '../games/registry';
import type { GameId } from '../games/route';

/** Show the not-yet-built games as "Próximamente" placeholders. */
const SHOW_SOON = true;

/**
 * GrandGames hub — the app's landing screen. Each game keeps its own visual
 * identity. The playable games come from the registry (games/registry.ts) and
 * their cards open them; the "Próximamente" teasers just raise a toast.
 */
export function GrandGamesMenu({
  profile,
  onPlay,
}: {
  profile: Profile;
  onPlay: (game: GameId) => void;
}) {
  const [toast, setToast] = useState<string | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);

  const notifySoon = (name: string) => setToast(`«${name}» llegará pronto.`);
  const goProfile = () => {
    const el = profileRef.current;
    if (el) {
      window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 84, behavior: 'smooth' });
    }
  };

  return (
    <div className="gg-menu">
      <GrandGamesHeader profile={profile} onSignIn={goProfile} />

      <main className="gg-main">
        <div className="gg-hero">
          <h1 className="gg-hero__title">Elige tu <span className="accent">juego</span></h1>
          <p className="gg-hero__sub">
            Una sala, muchos mundos: cada juego tiene su propio estilo y su propia clasificación dentro.
          </p>
        </div>

        <ProfileBar ref={profileRef} profile={profile} />

        <div className="gg-grid">
          {GAMES.map(({ id, Card }) => <Card key={id} onPlay={() => onPlay(id)} />)}
          {SHOW_SOON && COMING_SOON.map(({ name, Card }) => <Card key={name} onSoon={() => notifySoon(name)} />)}
        </div>

        <p className="gg-footer">GrandGames · una sala, muchos mundos</p>
      </main>

      {toast && <Toast message={toast} onDismiss={() => setToast(null)} timeout={2600} />}
    </div>
  );
}
