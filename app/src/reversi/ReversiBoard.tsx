import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, MouseEvent } from 'react';
import { coord } from '../../shared/reversi';
import type { Board } from '../../shared/reversi';
import { faceBg } from './skins';
import type { SkinId } from './skins';

/* ============================================================
   Reversi — the board.
   Cells hold a colour: p1 = black, p2 = white (the engine's
   convention; online play is translated to it in onlineView.ts).

   Drawing cost matters here (an idle board used to keep the GPU
   busy): discs are plain flat elements styled from reversi.css —
   no per-disc filters, no permanent 3D layers. Only the discs
   turned by the last move animate, and only while they flip.
   The component is memoised, so the turn clock ticking in the
   parent never redraws the 64 cells.
   ============================================================ */

export interface ReversiBoardProps {
  board: Board | null;
  validSet: ReadonlySet<number>;
  /** Design on the black (p1) discs. */
  blackSkin: SkinId;
  /** Design on the white (p2) discs. */
  whiteSkin: SkinId;
  /** Flip-animation delay (ms) of each disc turned by the last move. */
  flipInfo: Record<number, number>;
  /** Drop-in delay (ms) of freshly placed discs. */
  newInfo: Record<number, number>;
  /** Square of the last move, or null. */
  lastMove: number | null;
  /** Changes with every move: lets a disc that flips twice in a row animate again. */
  moveKey: number;
  introGen: number;
  showCoords: boolean;
  interactive: boolean;
  onPlay: (i: number) => void;
}

const FILES = 'ABCDEFGH';
/** Per-cell intro delay: a diagonal wave. Static objects, so React never diffs them. */
const CELL_STYLE: CSSProperties[] = Array.from({ length: 64 }, (_, i) => (
  { '--cd': ((i % 8) + ((i / 8) | 0)) * 42 + 'ms' } as CSSProperties
));

const ARROWS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8 };

function label(i: number, owner: Board[number], valid: boolean, last: boolean): string {
  const what = owner === 'p1' ? 'ficha negra' : owner === 'p2' ? 'ficha blanca' : 'vacía';
  return `${coord(i)}, ${what}${valid ? ', jugada posible' : ''}${last ? ', última jugada' : ''}`;
}

function ReversiBoardImpl({
  board, validSet, blackSkin, whiteSkin, flipInfo, newInfo, lastMove, moveKey, introGen, showCoords, interactive, onPlay,
}: ReversiBoardProps) {
  const gridRef = useRef<HTMLDivElement | null>(null);
  // Roving tabindex: one cell is in the tab order; arrows move it.
  const [focusIdx, setFocusIdx] = useState<number | null>(null);
  const firstValid = useMemo(() => (validSet.size ? Math.min(...validSet) : 27), [validSet]);
  const tabIdx = focusIdx ?? firstValid;

  // The designs only depend on the two skins: computed once, shared by every disc.
  const faces = useMemo(
    () => ({ '--rv-face-b': faceBg(blackSkin, true), '--rv-face-w': faceBg(whiteSkin, false) }) as CSSProperties,
    [blackSkin, whiteSkin],
  );

  // A new game starts with the focus back on a playable square.
  useEffect(() => { setFocusIdx(null); }, [introGen]);

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
    if (!el) return;
    const i = Number(el.dataset.i);
    setFocusIdx(i);
    if (interactive && validSet.has(i)) onPlay(i);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = ARROWS[e.key];
    if (step === undefined) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
    if (!el) return;
    e.preventDefault();
    const from = Number(el.dataset.i);
    const x = from % 8;
    // Stay on the board: no wrapping from one row or edge to the next.
    if ((step === -1 && x === 0) || (step === 1 && x === 7)) return;
    const to = from + step;
    if (to < 0 || to > 63) return;
    setFocusIdx(to);
    gridRef.current?.querySelector<HTMLElement>(`[data-i="${to}"]`)?.focus();
  };

  const cells = [];
  for (let i = 0; i < 64; i++) {
    const owner = board ? board[i] : null;
    const valid = validSet.has(i);
    const last = i === lastMove;
    const flipDelay = flipInfo[i];
    const dropDelay = newInfo[i];
    const flipping = owner != null && flipDelay !== undefined;
    const dropping = owner != null && dropDelay !== undefined;
    const face = owner === 'p1' ? 'black' : 'white';
    cells.push(
      <button
        key={i}
        type="button"
        data-i={i}
        className={`rv-cell${valid ? ' rv-cell--valid' : ''}${last ? ' rv-cell--last' : ''}`}
        aria-label={label(i, owner, valid, last)}
        aria-disabled={!(interactive && valid)}
        tabIndex={i === tabIdx ? 0 : -1}
        style={CELL_STYLE[i]}
      >
        {showCoords && i % 8 === 0 && <span className="rv-rank" aria-hidden="true">{((i / 8) | 0) + 1}</span>}
        {showCoords && ((i / 8) | 0) === 7 && <span className="rv-file" aria-hidden="true">{FILES[i % 8]}</span>}
        {valid && <span className="rv-ring" aria-hidden="true" />}
        {owner && (
          <span
            // Remount a disc that flips (or drops in) so its animation runs again.
            key={flipping ? `f${moveKey}` : dropping ? `n${moveKey}` : 'd'}
            className={`rv-disc rv-face--${face}${flipping ? ' rv-disc--flip' : ''}${dropping ? ' rv-disc--in' : ''}`}
            style={flipping || dropping ? ({ '--d': (flipping ? flipDelay : dropDelay) + 'ms' } as CSSProperties) : undefined}
            aria-hidden="true"
          >
            {flipping && <span className={`rv-disc__old rv-face--${face === 'black' ? 'white' : 'black'}`} />}
          </span>
        )}
      </button>,
    );
  }

  return (
    <div className="rv-board">
      <div className="rv-board__inner">
        <div
          ref={gridRef}
          role="group"
          aria-label="Tablero de Reversi"
          className={`rv-grid rv-grid--${introGen % 2 ? 'a' : 'b'}`}
          style={faces}
          onClick={onClick}
          onKeyDown={onKeyDown}
        >
          {cells}
        </div>
      </div>
    </div>
  );
}

export const ReversiBoard = memo(ReversiBoardImpl);
