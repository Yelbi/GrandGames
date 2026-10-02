import { isSkinId } from '../../shared/reversi';
import type { SkinId } from '../../shared/reversi';
import type { AiLevel } from '../../shared/reversiAI';

/* ============================================================
   Reversi — what the player chose last time (menu selection) and
   their record against each bot level. Both live in localStorage;
   anything stored that no longer makes sense falls back to its
   default instead of breaking the menu.
   ============================================================ */

export type MenuChoice = AiLevel | 'local' | 'online';
export type DiscColor = 'black' | 'white';

export interface ReversiPrefs {
  choice: MenuChoice;
  skin: SkinId;
  /** Your colour against the bot (black moves first). */
  color: DiscColor;
  /** Seconds per turn against the bot / in local play; 0 = no clock. */
  clock: number;
}

export const CLOCK_OPTIONS = [0, 30] as const;
const CHOICES: MenuChoice[] = ['facil', 'normal', 'dificil', 'local', 'online'];
const LEVELS: AiLevel[] = ['facil', 'normal', 'dificil'];
const PREFS_KEY = 'reversi.prefs';
const STATS_KEY = 'reversi.stats';

export const DEFAULT_PREFS: ReversiPrefs = { choice: 'facil', skin: 'clasica', color: 'black', clock: 0 };

function read(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null; // storage blocked or not JSON
  }
}

function write(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked */ }
}

export function loadPrefs(): ReversiPrefs {
  const v = (read(PREFS_KEY) ?? {}) as Partial<Record<keyof ReversiPrefs, unknown>>;
  return {
    choice: CHOICES.includes(v.choice as MenuChoice) ? (v.choice as MenuChoice) : DEFAULT_PREFS.choice,
    skin: isSkinId(v.skin) ? v.skin : DEFAULT_PREFS.skin,
    color: v.color === 'white' || v.color === 'black' ? v.color : DEFAULT_PREFS.color,
    clock: (CLOCK_OPTIONS as readonly unknown[]).includes(v.clock) ? (v.clock as number) : DEFAULT_PREFS.clock,
  };
}

export function savePrefs(prefs: ReversiPrefs): void {
  write(PREFS_KEY, prefs);
}

export interface LevelStats {
  wins: number;
  losses: number;
  draws: number;
  /** Widest win so far, in discs. */
  bestMargin: number;
}
export type Stats = Record<AiLevel, LevelStats>;

const count = (x: unknown): number => (typeof x === 'number' && Number.isInteger(x) && x >= 0 ? x : 0);

export function loadStats(): Stats {
  const v = (read(STATS_KEY) ?? {}) as Partial<Record<AiLevel, Partial<Record<keyof LevelStats, unknown>> | null>>;
  const level = (l: AiLevel): LevelStats => {
    const s = v[l] ?? {};
    // A record with any nonsense in it is not trusted at all.
    const fields = [s.wins, s.losses, s.draws, s.bestMargin];
    if (fields.some((f) => f !== undefined && count(f) !== f)) return { wins: 0, losses: 0, draws: 0, bestMargin: 0 };
    return { wins: count(s.wins), losses: count(s.losses), draws: count(s.draws), bestMargin: count(s.bestMargin) };
  };
  return { facil: level('facil'), normal: level('normal'), dificil: level('dificil') };
}

/** Add a finished game against the bot to the record. `margin` = your discs − the bot's. */
export function recordGame(level: AiLevel, outcome: 'win' | 'lose' | 'draw', margin: number): Stats {
  const stats = loadStats();
  if (!LEVELS.includes(level)) return stats;
  const s = { ...stats[level] };
  if (outcome === 'win') { s.wins += 1; s.bestMargin = Math.max(s.bestMargin, Math.round(margin)); }
  else if (outcome === 'lose') s.losses += 1;
  else s.draws += 1;
  const next = { ...stats, [level]: s };
  write(STATS_KEY, next);
  return next;
}
