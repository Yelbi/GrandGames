import type { BoardView, CellView } from '../../shared/types';

/** Two cell views render identically (state, number and owner). */
export function sameCell(a: CellView, b: CellView): boolean {
  if (a === b) return true;
  if (a.s !== b.s) return false;
  const av = a as { v?: number; by?: unknown };
  const bv = b as { v?: number; by?: unknown };
  return av.v === bv.v && (av.by ?? null) === (bv.by ?? null);
}

function sameRow(a: CellView[], b: CellView[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!sameCell(a[i], b[i])) return false;
  return true;
}

/**
 * Structural sharing between two board snapshots: every row whose cells are
 * unchanged keeps the PREVIOUS array, so memoized row components skip it
 * without looking at its tiles. Every action builds a fresh BoardView (solo
 * projection, or JSON from the server) — without this, one flag re-processes
 * all tiles (up to 1600) on every render.
 */
export function shareRows(prev: BoardView | null, next: BoardView): BoardView {
  if (!prev || prev.length !== next.length) return next;
  let changed = false;
  const out = next.map((row, r) => {
    if (sameRow(prev[r], row)) return prev[r];
    changed = true;
    return row;
  });
  return changed ? out : prev;
}
