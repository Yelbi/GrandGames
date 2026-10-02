import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, TouchEvent as ReactTouchEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Tile } from '../components/Tile';
import type { TileSize } from '../components/Tile';
import { cellToTile } from '../lib/format';
import { shareRows } from './shareRows';
import type { BoardView, CellView } from '../../shared/types';
import { audio } from '../audio/engine';
import { useFitTile } from './useFitTile';

type AnimType = 'reveal' | 'flagOn' | 'flagOff' | 'explode' | 'explodeBig';
interface AnimEntry { type: AnimType; id: number; delay: number; }
/** Running animations grouped by row → column. Only the rows an update
    touches get a new object, so the other (memoized) rows skip rendering. */
type RowAnims = Record<number, Record<number, AnimEntry>>;
type AnimReq = [r: number, c: number, type: AnimType, delay?: number];

const ANIM_CLASS: Record<AnimType, string> = {
  reveal: 'tile-reveal',
  flagOn: 'tile-flag-on',
  flagOff: 'tile-flag-off',
  explode: 'tile-explode',
  explodeBig: 'tile-explode-big',
};

const TILE_PX: Record<TileSize, number> = { sm: 28, md: 38, lg: 46 };
function vibrate(ms: number): void {
  const nav = navigator as Navigator & { vibrate?: (n: number) => boolean };
  try { nav.vibrate?.(ms); } catch { /* ignore */ }
}

/**
 * One board row. Memoized: it only renders when its cells (shared between
 * snapshots by shareRows), its animations or the keyboard cursor in it change
 * — one flag re-renders ~20 tiles instead of the whole board. Returns a
 * fragment, so the tiles stay direct children of the CSS grid. (Wrapping rows
 * in layout-contained boxes cut layout time, but each became a stacking
 * context and GPU compositing cost doubled — measured worse overall.)
 */
const BoardRow = memo(function BoardRow({ row, r, anims, cursorC }: {
  row: CellView[];
  r: number;
  anims: Record<number, AnimEntry> | undefined;
  /** Column of the keyboard cursor in this row, or -1. */
  cursorC: number;
}) {
  return (
    <>
      {row.map((cell, c) => {
        const t = cellToTile(cell);
        const anim = anims?.[c];
        return (
          <Tile
            // Stable key: an animation only swaps the class. Re-keying
            // remounted the tile (twice per animation) and re-laid out the grid.
            key={c}
            state={t.state}
            value={t.value}
            owner={t.owner}
            dataCell={`${r}-${c}`}
            tabIndex={-1}
            cursor={c === cursorC}
            className={anim ? ANIM_CLASS[anim.type] : undefined}
            style={anim?.delay ? { animationDelay: `${anim.delay}s` } : undefined}
          />
        );
      })}
    </>
  );
});

export interface GameBoardProps {
  view: BoardView;
  size: TileSize;
  interactive: boolean;
  onCell: (r: number, c: number) => void;
  onCellContext: (r: number, c: number) => void;
  /** Changes on every new game/match so the diff baseline resets without animating. */
  gameKey: string | number;
  finished: boolean;
  outcome?: 'win' | 'lose' | null;
  onSequenceDone?: () => void;
}

export const GameBoard = memo(function GameBoard({
  view, size, interactive, onCell, onCellContext, gameKey, finished, outcome, onSequenceDone,
}: GameBoardProps) {
  const cols = view[0]?.length || 0;
  const [fitRef, tilePx] = useFitTile(cols, TILE_PX[size] ?? 38, { minPx: 18 });

  // Every action brings a brand-new BoardView; share the unchanged rows with
  // the previous one so memoized rows (BoardRow) skip them entirely.
  const sharedRef = useRef<BoardView | null>(null);
  const board = useMemo(() => {
    const shared = shareRows(sharedRef.current, view);
    sharedRef.current = shared;
    return shared;
  }, [view]);

  const [anims, setAnims] = useState<RowAnims>({});
  const [seqStep, setSeqStep] = useState(-1);
  const [shake, setShake] = useState(false);
  const [celebrate, setCelebrate] = useState(false);
  const [cursor, setCursor] = useState({ r: 0, c: 0 }); // keyboard cursor
  // The cursor ring is for keyboard play: shown once the arrows/Enter/F are
  // used, hidden again on mouse/touch (clicks don't need it, and moving it
  // re-rendered rows on every click).
  const [showCursor, setShowCursor] = useState(false);

  const prevRef = useRef<BoardView | null>(null);
  const prevKeyRef = useRef(gameKey);
  const idRef = useRef(0);
  const mineIndexRef = useRef<Map<string, number>>(new Map());
  const seqRanForRef = useRef<string | number | null>(null);
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  // Touch state for tap vs. long-press (flag) handling.
  const pressRef = useRef<{ r: number; c: number; x: number; y: number; moved: boolean; handled: boolean } | null>(null);
  const longTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTouchRef = useRef(0);

  // Stable helpers (they only touch refs and state setters).
  const addTimer = useCallback((fn: () => void, ms: number) => { timersRef.current.push(setTimeout(fn, ms)); }, []);
  const clearTimers = useCallback(() => { timersRef.current.forEach(clearTimeout); timersRef.current = []; }, []);

  /** Queue a batch of cell animations with ONE state update and ONE cleanup
      timer — a big flood fill animates hundreds of cells at once, and doing
      this per cell would mean O(n²) object copies plus n timers. */
  const pushAnims = useCallback((entries: AnimReq[], cleanup = true) => {
    if (!entries.length) return;
    const add: RowAnims = {};
    let maxDelay = 0;
    for (const [r, c, type, delay = 0] of entries) {
      (add[r] ??= {})[c] = { type, id: ++idRef.current, delay };
      if (delay > maxDelay) maxDelay = delay;
    }
    // Copy only the touched rows: untouched rows keep their object identity.
    setAnims((p) => {
      const n = { ...p };
      for (const r in add) n[r] = { ...p[r], ...add[r] };
      return n;
    });
    // Cascade explosions skip cleanup (board is frozen until reset).
    if (cleanup) {
      addTimer(() => setAnims((p) => {
        const n = { ...p };
        for (const r in add) {
          if (!n[r]) continue;
          const row = { ...n[r] };
          for (const c in add[r]) if (row[c]?.id === add[r][c].id) delete row[c];
          if (Object.keys(row).length) n[r] = row; else delete n[r];
        }
        return n;
      }), 600 + maxDelay * 1000);
    }
  }, [addTimer]);

  // Reset everything when a new game/match starts.
  useEffect(() => {
    clearTimers();
    setAnims({});
    setSeqStep(-1);
    setShake(false);
    setCelebrate(false);
    setCursor({ r: 0, c: 0 });
    mineIndexRef.current = new Map();
    seqRanForRef.current = null;
    prevRef.current = null;
    prevKeyRef.current = gameKey;
  }, [gameKey, clearTimers]);

  // Diff the board on every change → micro-animations + SFX (skipped during the end sequence).
  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = board;
    if (!prev || prevKeyRef.current !== gameKey) { prevKeyRef.current = gameKey; return; }
    if (finished) return;

    const revealed: Array<[number, number]> = [];
    const entries: AnimReq[] = [];
    let flagOn = 0, flagOff = 0;
    for (let r = 0; r < board.length; r++) {
      if (prev[r] === board[r]) continue; // shared row → nothing changed in it
      for (let c = 0; c < board[r].length; c++) {
        const a = prev[r]?.[c]; const b = board[r][c];
        if (!a) continue;
        if (a.s !== 'revealed' && b.s === 'revealed') revealed.push([r, c]);
        else if (a.s !== 'flagged' && b.s === 'flagged') { entries.push([r, c, 'flagOn']); flagOn++; }
        else if (a.s === 'flagged' && b.s === 'hidden') { entries.push([r, c, 'flagOff']); flagOff++; }
      }
    }
    if (revealed.length) {
      const oy = revealed.reduce((s, [r]) => s + r, 0) / revealed.length;
      const ox = revealed.reduce((s, [, c]) => s + c, 0) / revealed.length;
      for (const [r, c] of revealed) {
        const d = Math.hypot(r - oy, c - ox);
        entries.push([r, c, 'reveal', Math.min(0.32, d * 0.018)]);
      }
    }
    pushAnims(entries);
    if (flagOn) audio.play('flagOn');
    if (flagOff) audio.play('flagOff');
    if (revealed.length === 1) audio.play('reveal');
    else if (revealed.length > 1) audio.play('open', revealed.length);
  }, [board, gameKey, finished, pushAnims]);

  // End-of-game sequence: cascading explosions (lose) or celebration (win).
  useEffect(() => {
    if (!finished || !outcome) return;
    if (seqRanForRef.current === gameKey) return;
    seqRanForRef.current = gameKey;

    if (outcome === 'win') {
      audio.play('win');
      setCelebrate(true);
      addTimer(() => onSequenceDone?.(), 1300);
      return;
    }

    // Lose: order mines by distance from the detonated one, then cascade.
    let exploded: [number, number] | null = null;
    const mines: Array<[number, number]> = [];
    for (let r = 0; r < board.length; r++) {
      for (let c = 0; c < board[r].length; c++) {
        const s = board[r][c].s;
        if (s === 'exploded') exploded = [r, c];
        else if (s === 'mine') mines.push([r, c]);
      }
    }
    const origin = exploded ?? mines[0] ?? [0, 0];
    mines.sort((a, b) => Math.hypot(a[0] - origin[0], a[1] - origin[1]) - Math.hypot(b[0] - origin[0], b[1] - origin[1]));
    const idx = new Map<string, number>();
    mines.forEach(([r, c], i) => idx.set(`${r}-${c}`, i));
    mineIndexRef.current = idx;

    audio.play('bigExplode');
    setShake(true);
    addTimer(() => setShake(false), 520);
    if (exploded) pushAnims([[exploded[0], exploded[1], 'explodeBig']]);
    setSeqStep(0);

    // Detonate in capped batches: total time stays ~≤2.2s and the number of
    // timers stays bounded regardless of how many mines the board has.
    const total = mines.length;
    const SPAN = Math.min(2200, Math.max(700, total * 16));
    const TICK = 33;
    const ticks = Math.max(1, Math.ceil(SPAN / TICK));
    const perTick = Math.max(1, Math.ceil(total / ticks));
    let i = 0;
    const interval = setInterval(() => {
      const start = i;
      const end = Math.min(total, i + perTick);
      const batch: AnimReq[] = [];
      for (; i < end; i++) batch.push([mines[i][0], mines[i][1], 'explode']);
      pushAnims(batch, false);
      if (end > start) audio.play('explode');
      setSeqStep(i);
      if (i >= total) {
        clearInterval(interval);
        addTimer(() => onSequenceDone?.(), 700);
      }
    }, TICK);
    timersRef.current.push(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished, outcome, gameKey]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  // During a loss, hide mines that haven't detonated yet so they cascade in.
  // Shared again, so each explosion tick only re-renders rows whose mines appeared.
  const displayRef = useRef<BoardView | null>(null);
  const display = useMemo<BoardView>(() => {
    if (!finished || outcome !== 'lose') return (displayRef.current = board);
    const idx = mineIndexRef.current;
    const next = board.map((row, r) => row.map((cell, c): CellView => {
      if (cell.s === 'exploded') return cell;
      if (cell.s === 'mine') {
        const i = idx.get(`${r}-${c}`);
        return i != null && i < seqStep ? cell : { s: 'hidden' };
      }
      return cell;
    }));
    return (displayRef.current = shareRows(displayRef.current, next));
  }, [board, finished, outcome, seqStep]);

  /* ---- Input: events are delegated to the grid container (one handler for
     the whole board instead of a closure per tile, so memoized tiles only
     re-render when their cell actually changes). ---- */
  const cellFromTarget = (target: EventTarget | null): { r: number; c: number } | null => {
    const btn = (target as HTMLElement | null)?.closest?.('button[data-cell]') as HTMLElement | null;
    const cell = btn?.dataset.cell;
    if (!cell) return null;
    const [r, c] = cell.split('-').map(Number);
    return { r, c };
  };

  const onGridClick = (e: ReactMouseEvent) => {
    if (!interactive) return;
    if (Date.now() - lastTouchRef.current < 600) return; // touch already handled it
    const cell = cellFromTarget(e.target);
    if (cell) { setCursor(cell); setShowCursor(false); onCell(cell.r, cell.c); }
  };

  const onGridContext = (e: ReactMouseEvent) => {
    e.preventDefault();
    if (!interactive) return;
    const cell = cellFromTarget(e.target);
    if (cell) { setCursor(cell); setShowCursor(false); onCellContext(cell.r, cell.c); }
  };

  /* ---- Keyboard: arrows move a cursor, Enter/Space reveal (or chord), F flags.
     Tiles are tabIndex=-1, so a big board is a single tab stop, not hundreds. ---- */
  const onGridKeyDown = (e: ReactKeyboardEvent) => {
    if (!interactive) return;
    const rows = view.length;
    const ncols = view[0]?.length || 0;
    if (!rows || !ncols) return;
    let { r, c } = cursor;
    switch (e.key) {
      case 'ArrowUp': r = Math.max(0, r - 1); break;
      case 'ArrowDown': r = Math.min(rows - 1, r + 1); break;
      case 'ArrowLeft': c = Math.max(0, c - 1); break;
      case 'ArrowRight': c = Math.min(ncols - 1, c + 1); break;
      case 'Home': c = 0; break;
      case 'End': c = ncols - 1; break;
      case 'Enter':
      case ' ': e.preventDefault(); setShowCursor(true); onCell(cursor.r, cursor.c); return;
      case 'f': case 'F': e.preventDefault(); setShowCursor(true); onCellContext(cursor.r, cursor.c); return;
      default: return;
    }
    e.preventDefault();
    setShowCursor(true);
    setCursor({ r, c });
  };

  /* ---- Touch: tap to reveal, long-press to flag ---- */
  const cellFromTouch = (e: ReactTouchEvent): { r: number; c: number } | null => cellFromTarget(e.target);
  const onTouchStart = (e: ReactTouchEvent) => {
    if (!interactive) return;
    const cell = cellFromTouch(e);
    if (!cell) return;
    const t = e.touches[0];
    pressRef.current = { r: cell.r, c: cell.c, x: t.clientX, y: t.clientY, moved: false, handled: false };
    if (longTimerRef.current) clearTimeout(longTimerRef.current);
    longTimerRef.current = setTimeout(() => {
      const p = pressRef.current;
      if (p && !p.moved) { p.handled = true; vibrate(18); onCellContext(p.r, p.c); }
    }, 420);
  };
  const onTouchMove = (e: ReactTouchEvent) => {
    const p = pressRef.current;
    if (!p) return;
    const t = e.touches[0];
    if (Math.hypot(t.clientX - p.x, t.clientY - p.y) > 12) {
      p.moved = true;
      if (longTimerRef.current) { clearTimeout(longTimerRef.current); longTimerRef.current = null; }
    }
  };
  const onTouchEnd = (e: ReactTouchEvent) => {
    if (longTimerRef.current) { clearTimeout(longTimerRef.current); longTimerRef.current = null; }
    const p = pressRef.current;
    pressRef.current = null;
    lastTouchRef.current = Date.now();
    if (!interactive || !p || p.moved || p.handled) return;
    e.preventDefault(); // suppress the synthetic click
    setShowCursor(false);
    onCell(p.r, p.c);
  };

  return (
    <div ref={fitRef} className="board-fit">
      <div
        className={`game-board${shake ? ' board-shake' : ''}${celebrate ? ' board-win' : ''}`}
        style={{
          display: 'inline-block', padding: 'var(--sp-4)', borderRadius: 'var(--r-lg)',
          background: 'var(--surface-1)', border: '1px solid var(--line)',
          boxShadow: 'var(--shadow-lg), inset 0 0 0 1px rgba(25,227,255,0.04)',
        }}
      >
        <div
          className="game-board__grid"
          aria-label="Tablero de buscaminas. Usa las flechas para moverte, Enter para revelar y F para poner bandera."
          aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Enter F"
          tabIndex={interactive ? 0 : -1}
          onClick={onGridClick}
          onContextMenu={onGridContext}
          onKeyDown={onGridKeyDown}
          // Keep focus on the grid (the single Tab stop), never on an individual
          // tile — otherwise a clicked-then-focused tile's native Enter would
          // fire alongside onKeyDown and double the action.
          onMouseDown={(e) => { if ((e.target as HTMLElement).closest('button[data-cell]')) e.preventDefault(); }}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          style={{
            display: 'grid', gridTemplateColumns: `repeat(${cols}, ${tilePx}px)`, gap: 'var(--tile-gap)', touchAction: 'manipulation',
            // One size for every tile (inherited): tiles carry no inline style.
            ['--tile-px' as string]: `${tilePx}px`,
          }}
        >
          {display.map((row, r) => (
            <BoardRow
              key={r}
              row={row}
              r={r}
              anims={anims[r]}
              cursorC={showCursor && interactive && cursor.r === r ? cursor.c : -1}
            />
          ))}
        </div>
      </div>
    </div>
  );
});
