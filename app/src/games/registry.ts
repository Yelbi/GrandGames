/* ============================================================
   Registry of the games in the GrandGames hub. The menu, the URL
   routes (#/<id>) and the app shell are all driven by this list.
   To add a game: build its app (props: GameAppProps) and its menu
   card, add the id to GAME_IDS (route.ts) and an entry here — and,
   if it plays online, a hub in server/games.ts.
   Each game's code is loaded on demand (lazy), so the menu doesn't
   download every game up front.
   ============================================================ */

import { lazy } from 'react';
import type { ComponentType, LazyExoticComponent } from 'react';
import type { GameId } from './route';
import type { GameAppProps } from './types';
import { BuscaminasCard } from '../menu/cards/BuscaminasCard';
import { ReversiCard } from '../menu/cards/ReversiCard';
import { CuatroCard } from '../menu/cards/CuatroCard';
import { SnakeCard } from '../menu/cards/SnakeCard';
import { BloquesCard } from '../menu/cards/BloquesCard';
import { Game2048Card } from '../menu/cards/Game2048Card';
import { MemoriaCard } from '../menu/cards/MemoriaCard';

export interface GameEntry {
  id: GameId;
  name: string;
  /** Menu card; `onPlay` opens the game. */
  Card: ComponentType<{ onPlay: () => void }>;
  App: LazyExoticComponent<ComponentType<GameAppProps>>;
}

export interface ComingSoonEntry {
  name: string;
  Card: ComponentType<{ onSoon: () => void }>;
}

export const GAMES: GameEntry[] = [
  {
    id: 'buscaminas',
    name: 'Buscaminas',
    Card: BuscaminasCard,
    App: lazy(() => import('../BuscaminasApp').then((m) => ({ default: m.BuscaminasApp }))),
  },
  {
    id: 'reversi',
    name: 'Reversi',
    Card: ReversiCard,
    App: lazy(() => import('../reversi/Reversi').then((m) => ({ default: m.Reversi }))),
  },
  {
    id: 'cuatro',
    name: '4 en línea',
    Card: CuatroCard,
    App: lazy(() => import('../cuatro/Cuatro').then((m) => ({ default: m.Cuatro }))),
  },
];

/** Teaser cards for games not built yet ("Próximamente"). */
export const COMING_SOON: ComingSoonEntry[] = [
  { name: 'Snake', Card: SnakeCard },
  { name: 'Bloques', Card: BloquesCard },
  { name: '2048', Card: Game2048Card },
  { name: 'Memoria', Card: MemoriaCard },
];

export function gameById(id: GameId | null): GameEntry | undefined {
  return id ? GAMES.find((g) => g.id === id) : undefined;
}
