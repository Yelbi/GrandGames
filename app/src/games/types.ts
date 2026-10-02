import type { Profile } from '../menu/useProfile';

/** Props every game's top-level app receives from the GrandGames hub. */
export interface GameAppProps {
  /** Player identity shared by the whole suite (name, Google sign-in). */
  profile: Profile;
  /** Room code from an invite link: the game joins that room on open. */
  invite: string | null;
  /** Call once the invite was used (removes it from the URL). */
  onInviteUsed: () => void;
  /** Back to the GrandGames menu. */
  onExit: () => void;
}
