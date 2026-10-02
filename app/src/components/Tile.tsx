import { memo } from 'react';
import type { CSSProperties, MouseEvent } from 'react';
import './tile.css';

export type TileState = 'hidden' | 'revealed' | 'flagged' | 'mine' | 'exploded' | 'wrongflag';
export type TileSize = 'sm' | 'md' | 'lg';
export type Owner = 'p1' | 'p2' | null;

export interface TileProps {
  state?: TileState;
  value?: number;
  /**
   * Size preset for a standalone tile. Omit it inside a board: the board sets
   * `--tile-px` once on its grid and every tile inherits it.
   */
  size?: TileSize;
  /** null | "p1" | "p2" — neon edge for co-op/versus ownership */
  owner?: Owner;
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
  onContextMenu?: (e: MouseEvent<HTMLButtonElement>) => void;
  /** Extra inline style — keep it for transient things (an animation delay). */
  style?: CSSProperties;
  className?: string;
  /** Value for the data-cell attribute (used for touch gesture delegation). */
  dataCell?: string;
  /** Keyboard cursor is on this cell → draw a focus ring. */
  cursor?: boolean;
  /** Tab order for the button (−1 keeps big boards to a single tab stop). */
  tabIndex?: number;
}

const ARIA: Record<TileState, string> = {
  flagged: 'Casilla con bandera',
  wrongflag: 'Bandera incorrecta: no había mina',
  hidden: 'Casilla oculta',
  mine: 'Mina',
  exploded: 'Mina',
  revealed: 'Casilla vacía',
};

/**
 * Tile — a single Minesweeper cell. The signature component.
 * Memoized: large boards re-render often, and most tiles don't change.
 * All of its look lives in tile.css as classes (see there why).
 */
export const Tile = memo(function Tile({
  state = 'hidden',
  value = 0,
  size,
  owner = null,
  onClick,
  onContextMenu,
  style,
  className,
  dataCell,
  cursor = false,
  tabIndex,
}: TileProps) {
  const isHidden = state === 'hidden' || state === 'flagged';
  const classes = [
    'ds-tile',
    isHidden ? 'ds-tile--hidden' : '',
    `ds-tile--${state}`,
    size ? `ds-tile--${size}` : '',
    owner ? `ds-tile--own-${owner}` : '',
    cursor ? 'ds-tile--cursor' : '',
    className ?? '',
  ].filter(Boolean).join(' ');

  return (
    <button
      type="button"
      onClick={onClick}
      onContextMenu={onContextMenu}
      className={classes}
      data-cell={dataCell}
      tabIndex={tabIndex}
      aria-label={state === 'revealed' && value > 0 ? `Casilla con ${value}` : ARIA[state]}
      style={style}
      // Hover highlight is pure CSS (.ds-tile--hidden:hover::after in index.css).
    >
      {state === 'flagged' && <span className="ds-tile__flag">⚑</span>}
      {state === 'wrongflag' && (
        <>
          <span className="ds-tile__flag ds-tile__flag--dim">⚑</span>
          <span aria-hidden className="ds-tile__x">✕</span>
        </>
      )}
      {(state === 'mine' || state === 'exploded') && <span className="ds-tile__mine">✸</span>}
      {state === 'revealed' && value > 0 && <span className={`ds-tile__num ds-tile__num--${value}`}>{value}</span>}
    </button>
  );
});
