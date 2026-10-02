import { useEffect, useId, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { Board, Player } from '../../shared/reversi';
import { audio } from '../audio/engine';
import { useSound } from '../audio/useSound';
import { ReversiBoard } from './ReversiBoard';
import { discAvatar, historyDot } from './skins';
import type { SkinId } from './skins';
import type { HistEntry } from './useReversiGame';

/* ============================================================
   Reversi — the game screen (presentational).
   Driven by the solo/local hook or by the online room; it knows
   nothing about bots or sockets. Everything is in COLOUR terms:
   p1 = black, p2 = white.
   ============================================================ */

export interface PlayerCard {
  name: string;
  /** Shown under the name while it is this colour's turn. */
  sub?: string;
  score: number;
  skin: SkinId;
}

/** The dialog behind the top-left button: a real pause, or (online) just a menu. */
export interface GameMenu {
  button: string;
  open: boolean;
  eyebrow: string;
  kanji: string;
  title: string;
  text: string;
  resumeLabel: string;
  onOpen: () => void;
  onClose: () => void;
  /** Start the same game over (not offered in an online duel). */
  onRestart?: () => void;
  resignLabel: string;
  onResign: () => void;
}

export interface GameEnd {
  tone: 'win' | 'lose' | 'draw';
  eyebrow: string;
  kanji: string;
  title: string;
  msg?: string;
  petals: boolean;
  rematchLabel: string;
  onRematch: () => void;
  onMenu: () => void;
}

export interface ReversiGameView {
  board: Board | null;
  validSet: ReadonlySet<number>;
  blackSkin: SkinId;
  whiteSkin: SkinId;
  flipInfo: Record<number, number>;
  newInfo: Record<number, number>;
  lastMove: number | null;
  introGen: number;
  showCoords: boolean;
  interactive: boolean;
  onPlay: (i: number) => void;

  modeLabel: string;
  moveNum: number;
  /** Colour to move. */
  turn: Player;
  black: PlayerCard;
  white: PlayerCard;

  /** Seconds left in the turn, or null when playing without a clock. */
  timer: number | null;
  turnSeconds: number;

  history: HistEntry[];
  /** The last move left the other side without a move (they passed). */
  lastPassed?: boolean;
  comboShow: boolean;
  comboText: string;
  /** Short announcement over the board (a pass, a move played by the clock). */
  notice: string | null;
  /** Connection notices and the like, shown above the board. */
  banner?: ReactNode;

  /** Take back a move (solo / local only). */
  onUndo?: () => void;
  canUndo?: boolean;
  undoTitle?: string;

  menu: GameMenu;
  end: GameEnd | null;
}

const SERIF = "'Shippori Mincho',serif";

/** Disc and result sounds. Silent on a new game or an undo (the move count doesn't grow). */
function useGameSounds(moveNum: number, flips: number, passed: boolean, end: GameEnd | null): void {
  const prevMove = useRef(moveNum);
  useEffect(() => {
    const prev = prevMove.current;
    prevMove.current = moveNum;
    if (moveNum <= prev) return;
    audio.play('rvPlace');
    if (flips) audio.play('rvFlip', flips);
    if (passed) audio.play('rvPass');
    // Only a new move should sound; `flips` and `passed` describe that same move.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moveNum]);

  const tone = end?.tone;
  useEffect(() => {
    if (tone === 'win') audio.play('win');
    else if (tone === 'lose') audio.play('lose');
  }, [tone]);
}

/** A modal dialog: named, focused on open, closes with Escape, keeps Tab inside. */
function RvDialog({ heading, headingSize, eyebrow, accent, kanji, kanjiStyle, onEscape, border, glow, width, backdrop, children }: {
  heading: string;
  headingSize: number;
  eyebrow: string;
  accent: string;
  kanji: string;
  kanjiStyle: CSSProperties;
  onEscape?: () => void;
  border: string;
  glow: string;
  width: number;
  backdrop?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement | null>(null);
  const escape = useRef(onEscape);
  escape.current = onEscape;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { escape.current?.(); return; }
      if (e.key !== 'Tab' || !panel.current) return;
      const items = panel.current.querySelectorAll<HTMLElement>('button:not([disabled])');
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!panel.current.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, []);

  return (
    <div className="rv-scrim">
      {backdrop}
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="rv-dialog"
        style={{ width: `min(${width}px,92vw)`, border: `1px solid ${border}`, boxShadow: `0 30px 80px rgba(0,0,0,0.7), 0 0 60px ${glow}` }}
      >
        <span className="rv-dialog__kanji" aria-hidden="true" style={kanjiStyle}>{kanji}</span>
        <div style={{ fontFamily: SERIF, fontSize: 12, letterSpacing: '0.3em', textTransform: 'uppercase', color: accent }}>{eyebrow}</div>
        <div id={titleId} style={{ fontFamily: SERIF, fontSize: headingSize, fontWeight: headingSize > 36 ? 700 : 600, color: '#f1e8d6', marginTop: 8, lineHeight: 1.1 }}>{heading}</div>
        {children}
      </div>
    </div>
  );
}

function Card({ card, black, active }: { card: PlayerCard; black: boolean; active: boolean }) {
  return (
    <div className={`rv-card${active ? ' rv-card--active' : ''}`}>
      <span style={discAvatar(card.skin, black, 40)} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
        <span style={{ fontFamily: SERIF, fontSize: 16, color: '#f1e8d6', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{card.name}</span>
        {active && card.sub && <span style={{ fontSize: 12, color: black ? '#e8c65a' : '#9a8c72' }}>{card.sub}</span>}
      </div>
      <span style={{ marginLeft: 'auto', fontFamily: SERIF, fontSize: 36, fontWeight: 700, color: '#f1e8d6', lineHeight: 1 }}>{card.score}</span>
    </div>
  );
}

export function ReversiGame(v: ReversiGameView) {
  const sound = useSound();
  useGameSounds(v.moveNum, Object.keys(v.flipInfo).length, !!v.lastPassed, v.end);

  const live = !v.end && !v.menu.open;
  const low = v.timer != null && v.timer <= 10;
  const timerPct = v.timer == null ? 1 : Math.max(0, Math.min(1, v.timer / v.turnSeconds));

  const end = v.end;
  const isWin = end?.tone === 'win', isLose = end?.tone === 'lose';
  const accent = isWin ? '#d4af37' : isLose ? '#c7452e' : '#9a8c72';

  const petals = end && isWin && end.petals
    ? Array.from({ length: 16 }, (_, k) => (
        <span key={k} className="rv-petal" style={{ left: ((k * 61) % 100) + '%', animationDuration: `${5 + (k % 4)}s`, animationDelay: `${(k * 0.37).toFixed(2)}s` }} />
      ))
    : null;

  return (
    <div className="rv-screen" style={{ animation: 'rv-fadeUp 0.4s cubic-bezier(0.16,1,0.3,1) both' }}>
      {/* Top bar */}
      <div className="rv-topbar">
        <button type="button" className="rv-ghost rv-pill" onClick={v.menu.onOpen}>{v.menu.button}</button>
        <div className="rv-wordmark">REVERSI</div>
        <div className="rv-topbar__right">
          <span className="rv-mode">{v.modeLabel}</span>
          <span style={{ fontSize: 12, color: '#9a8c72' }}>Jugada {v.moveNum}</span>
          {v.onUndo && (
            <button type="button" className="rv-ghost rv-pill rv-pill--sm" onClick={v.onUndo} disabled={!v.canUndo} title={v.undoTitle}>↶ Deshacer</button>
          )}
          <button
            type="button"
            className={`rv-ghost rv-pill rv-pill--sm${sound.sfx ? '' : ' rv-pill--off'}`}
            onClick={sound.toggleSfx}
            aria-pressed={sound.sfx}
            aria-label={sound.sfx ? 'Sonido: activado' : 'Sonido: desactivado'}
            title={sound.sfx ? 'Sonido: activado' : 'Sonido: desactivado'}
          >
            ♪
          </button>
        </div>
      </div>

      {v.banner}

      <div className="rv-layout">
        {/* Board + overlays */}
        <div style={{ position: 'relative' }}>
          <ReversiBoard
            board={v.board}
            validSet={v.validSet}
            blackSkin={v.blackSkin}
            whiteSkin={v.whiteSkin}
            flipInfo={v.flipInfo}
            newInfo={v.newInfo}
            lastMove={v.lastMove}
            moveKey={v.moveNum}
            introGen={v.introGen}
            showCoords={v.showCoords}
            interactive={v.interactive}
            onPlay={v.onPlay}
          />
          <div role="status" aria-live="polite" className="rv-notice-live">
            {v.notice && <div className="rv-notice">{v.notice}</div>}
          </div>
          {v.comboShow && <div className="rv-combo" aria-hidden="true">{v.comboText}</div>}
        </div>

        {/* Side panel */}
        <div className="rv-side">
          <Card card={v.black} black active={live && v.turn === 'p1'} />

          {v.timer != null && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 16px', borderRadius: 14, background: 'rgba(0,0,0,0.25)', border: '1px solid rgba(228,208,168,0.1)' }}>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 11, letterSpacing: '0.2em', color: '#9a8c72' }}>TIEMPO DE TURNO</span>
                <span style={{ fontFamily: SERIF, fontSize: 20, color: low ? '#e0704f' : '#e8c65a' }}>{v.timer}s</span>
              </div>
              <div className={`rv-timebar${low ? ' rv-timebar--low' : ''}`}>
                <i style={{ '--p': timerPct } as CSSProperties} />
              </div>
            </div>
          )}

          <Card card={v.white} black={false} active={live && v.turn === 'p2'} />

          {/* History */}
          <div style={{ borderRadius: 14, background: 'linear-gradient(180deg,#1c1510,#171009)', border: '1px solid rgba(228,208,168,0.1)', overflow: 'hidden' }}>
            <div style={{ padding: '12px 16px 10px', fontFamily: SERIF, fontSize: 12, letterSpacing: '0.28em', color: '#9a8c72', textTransform: 'uppercase', borderBottom: '1px solid rgba(228,208,168,0.08)' }}>Registro · 記録</div>
            {v.history.length === 0 ? (
              <div style={{ padding: '18px 16px', fontSize: 13, color: '#6e6250' }}>Aún no hay jugadas.</div>
            ) : (
              <ol className="rv-log">
                {v.history.map((h, k) => (
                  <li key={v.history.length - k}>
                    <span style={{ color: '#6e6250', fontSize: 12, width: 20 }}>{String(h.num).padStart(2, '0')}</span>
                    <span style={historyDot(h.p === 'p1')} />
                    <span style={{ color: '#cfc2ab', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{h.text}</span>
                    <span style={{ marginLeft: 'auto', color: '#d4af37', fontSize: 12, whiteSpace: 'nowrap' }}>
                      {h.auto && <span title="Jugada automática: se agotó el tiempo">⏱<span className="rv-sr"> tiempo agotado</span> </span>}
                      {h.pass ? 'paso' : '+' + h.flips}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      </div>

      {/* Menu / pause dialog */}
      {v.menu.open && !end && (
        <RvDialog
          width={420}
          border="rgba(212,175,55,0.35)"
          glow="rgba(0,0,0,0)"
          onEscape={v.menu.onClose}
          heading={v.menu.title}
          headingSize={32}
          eyebrow={v.menu.eyebrow}
          accent="#d4af37"
          kanji={v.menu.kanji}
          kanjiStyle={{ fontSize: 150, top: -34, right: -8, color: 'rgba(212,175,55,0.06)' }}
        >
          <div style={{ fontSize: 14, color: '#9a8c72', marginTop: 8, lineHeight: 1.5 }}>{v.menu.text}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 26 }}>
            <button type="button" className="rv-cta" onClick={v.menu.onClose} style={{ height: 50, borderRadius: 999, fontSize: 16 }}>{v.menu.resumeLabel}</button>
            {v.menu.onRestart && (
              <button type="button" className="rv-ghost" onClick={v.menu.onRestart} style={{ height: 48, borderRadius: 999, fontSize: 14 }}>Reiniciar partida</button>
            )}
            <button type="button" className="rv-danger" onClick={v.menu.onResign} style={{ height: 48, borderRadius: 999, fontSize: 14 }}>{v.menu.resignLabel}</button>
          </div>
        </RvDialog>
      )}

      {/* End dialog */}
      {end && (
        <RvDialog
          width={440}
          border={isWin ? 'rgba(212,175,55,0.5)' : isLose ? 'rgba(199,69,46,0.45)' : 'rgba(228,208,168,0.25)'}
          glow={isWin ? 'rgba(212,175,55,0.15)' : isLose ? 'rgba(199,69,46,0.12)' : 'rgba(0,0,0,0.3)'}
          backdrop={petals}
          heading={end.title}
          headingSize={42}
          eyebrow={end.eyebrow}
          accent={accent}
          kanji={end.kanji}
          kanjiStyle={{ fontSize: 170, top: -36, right: -10, color: 'rgba(212,175,55,0.07)' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 18, padding: '14px 18px', borderRadius: 12, background: 'rgba(0,0,0,0.3)', border: '1px solid rgba(228,208,168,0.1)' }}>
            <span style={discAvatar(v.blackSkin, true, 28)} />
            <span style={{ fontFamily: SERIF, fontSize: 26, color: '#f1e8d6' }}>{v.black.score}</span>
            <span style={{ flex: 1, textAlign: 'center', fontSize: 12, letterSpacing: '0.2em', color: '#6e6250' }}>FICHAS</span>
            <span style={{ fontFamily: SERIF, fontSize: 26, color: '#f1e8d6' }}>{v.white.score}</span>
            <span style={discAvatar(v.whiteSkin, false, 28)} />
          </div>
          {end.msg && <div style={{ fontSize: 14, color: '#9a8c72', marginTop: 14, lineHeight: 1.55 }}>{end.msg}</div>}
          <div style={{ display: 'flex', gap: 12, marginTop: 26 }}>
            <button type="button" className="rv-cta" onClick={end.onRematch} style={{ flex: 1, height: 50, borderRadius: 999, fontSize: 16 }}>{end.rematchLabel}</button>
            <button type="button" className="rv-ghost" onClick={end.onMenu} style={{ flex: 1, height: 50, borderRadius: 999, fontSize: 15 }}>Menú</button>
          </div>
        </RvDialog>
      )}
    </div>
  );
}
