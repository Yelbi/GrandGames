import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { RECONNECT_GRACE_MS } from '../../shared/protocol';
import { coord, validMoves } from '../../shared/reversi';
import { ReversiLobby } from './ReversiLobby';
import { ReversiGame } from './ReversiGame';
import type { GameEnd } from './ReversiGame';
import { colorOf, endMessage, toColorView } from './onlineView';
import { flipDelays } from './useReversiGame';
import type { HistEntry } from './useReversiGame';
import type { RvRoomApi } from './useReversiRoom';

const EMPTY_SET: ReadonlySet<number> = new Set();
const NO_ANIM: Record<number, number> = {};
const NOTICE_MS = 3600;

function ConnectingPanel({ title, error, onBack }: { title: string; error?: string | null; onBack: () => void }) {
  return (
    <div style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <div style={{ width: 'min(440px,100%)', textAlign: 'center', background: 'linear-gradient(180deg,#211913,#191310)', border: '1px solid rgba(212,175,55,0.28)', borderRadius: 20, padding: 40 }}>
        <div style={{ fontFamily: "'Shippori Mincho',serif", fontSize: 26, fontWeight: 600, color: '#f1e8d6' }}>{title}</div>
        {error
          ? <p role="alert" style={{ color: '#d0705a', fontSize: 14, marginTop: 12 }}>{error}</p>
          : <p style={{ color: '#9a8c72', fontSize: 14, marginTop: 12 }}>Un momento…</p>}
        <button type="button" className="rv-ghost" onClick={onBack} style={{ marginTop: 20, height: 48, padding: '0 24px', borderRadius: 999, fontSize: 14 }}>‹ Menú</button>
      </div>
    </div>
  );
}

/** A short message that goes away on its own. */
function RvToast({ message, error, timeout, onDismiss }: { message: string; error?: boolean; timeout: number; onDismiss: () => void }) {
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useEffect(() => {
    const id = setTimeout(() => dismiss.current(), timeout);
    return () => clearTimeout(id);
  }, [message, timeout]);
  return <div className={`rv-toast${error ? ' rv-toast--error' : ''}`} role={error ? 'alert' : 'status'}>{message}</div>;
}

/** "The rival dropped": how long the server will still hold their seat. */
function RivalAway({ name }: { name: string }) {
  const [left, setLeft] = useState(Math.round(RECONNECT_GRACE_MS / 1000));
  useEffect(() => {
    const id = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="rv-banner" role="status">
      <span className="rv-banner__dot" aria-hidden="true" />
      <span>{name} se desconectó · tiene {left} s para volver o pierde la partida.</span>
    </div>
  );
}

const END_COPY = {
  win: { eyebrow: '勝利 · Victoria', kanji: '勝', title: 'Victoria' },
  lose: { eyebrow: '敗北 · Derrota', kanji: '敗', title: 'Derrota' },
  draw: { eyebrow: '引分 · Empate', kanji: '和', title: 'Empate' },
} as const;

export function ReversiOnline({ online, onLeaveToMenu }: { online: RvRoomApi; onLeaveToMenu: () => void }) {
  const { room, game, you } = online;

  const [history, setHistory] = useState<HistEntry[]>([]);
  const [introGen, setIntroGen] = useState(0);
  const [combo, setCombo] = useState<{ show: boolean; text: string }>({ show: false, text: '' });
  const [notice, setNotice] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const lastMoveRef = useRef(0);
  const prevPhaseRef = useRef<string | undefined>(undefined);
  const comboT = useRef<ReturnType<typeof setTimeout>>();
  const noticeT = useRef<ReturnType<typeof setTimeout>>();

  const rival = useMemo(() => (room && you ? room.players.find((p) => p.slot !== you) ?? null : null), [room, you]);
  const oppName = rival?.name ?? 'Rival';
  const black = game?.black ?? 'p1';

  // New game → reset local log + intro animation.
  useEffect(() => {
    const phase = room?.phase;
    if (phase === 'playing' && prevPhaseRef.current !== 'playing') {
      setHistory([]);
      setIntroGen((g) => g + 1);
      setMenuOpen(false);
      setNotice(null);
      lastMoveRef.current = 0;
    }
    prevPhaseRef.current = phase;
  }, [room?.phase]);

  // Accumulate the move log, the combo and the announcements from each new
  // snapshot (clock ticks don't bump moveNum).
  useEffect(() => {
    if (!game || !you || !game.last || game.moveNum <= lastMoveRef.current) return;
    lastMoveRef.current = game.moveNum;
    const { last } = game;
    const mine = last.by === you;
    const entry: HistEntry = {
      num: game.moveNum, p: colorOf(last.by, black),
      text: (mine ? 'Tú' : oppName) + ' · ' + coord(last.i), flips: last.flipped.length,
    };
    if (last.auto) entry.auto = true;
    const extra: HistEntry[] = [];
    let say: string | null = null;
    if (last.auto) {
      say = mine
        ? 'Se agotó tu tiempo: el servidor jugó por ti. Si vuelve a pasar, pierdes la partida.'
        : `Se agotó el tiempo de ${oppName}: jugada automática.`;
    }
    if (game.passedBy) {
      const iPass = game.passedBy === you;
      extra.push({ num: game.moveNum, p: colorOf(game.passedBy, black), text: iPass ? 'Tú pasas turno' : oppName + ' pasa turno', flips: 0, pass: true });
      say = iPass ? 'Pasas turno: no tienes jugadas.' : `${oppName} pasa: no tiene jugadas.`;
    }
    setHistory((h) => [...extra, entry, ...h]);
    if (say) {
      setNotice(say);
      clearTimeout(noticeT.current);
      noticeT.current = setTimeout(() => setNotice(null), NOTICE_MS);
    }
    if (last.flipped.length >= 4) {
      setCombo({ show: true, text: '¡Cascada ×' + last.flipped.length + '!' });
      clearTimeout(comboT.current);
      comboT.current = setTimeout(() => setCombo((c) => ({ ...c, show: false })), 1700);
    }
  }, [game, you, oppName, black]);

  useEffect(() => () => { clearTimeout(comboT.current); clearTimeout(noticeT.current); }, []);

  // `last` and `board` keep their identity across clock ticks (a tick copies the
  // snapshot around them), so none of this is recomputed — or redrawn — per second.
  const last = game?.last ?? null;
  const anim = useMemo(
    () => (last ? { flipInfo: flipDelays(last.i, last.flipped), newInfo: { [last.i]: 0 } as Record<number, number> } : { flipInfo: NO_ANIM, newInfo: NO_ANIM }),
    [last],
  );
  const rawBoard = game?.board ?? null;
  const board = useMemo(
    () => (!rawBoard || black === 'p1' ? rawBoard : rawBoard.map((c) => (c ? colorOf(c, black) : null))),
    [rawBoard, black],
  );

  const connected = online.status === 'open' && !online.reconnecting && !online.lost;
  const myColor = you ? colorOf(you, black) : 'p1';
  const myTurn = !!game && !!you && game.phase === 'playing' && !game.result && game.turn === you;
  const canMove = myTurn && connected && !menuOpen;
  const validSet = useMemo(
    () => (board && canMove ? new Set(validMoves(board, myColor)) : EMPTY_SET),
    [board, canMove, myColor],
  );

  const leaveToMenu = () => { online.leave(); onLeaveToMenu(); };

  /* ---- Connection notices (shared by the lobby and the game) ---- */
  let banner: ReactNode = null;
  if (online.lost) {
    banner = (
      <div className="rv-banner rv-banner--alert" role="alert">
        <span>Se perdió la conexión con la sala.</span>
        <button type="button" className="rv-ghost" onClick={online.retry}>Reintentar</button>
      </div>
    );
  } else if (!connected) {
    banner = (
      <div className="rv-banner" role="status">
        <span className="rv-banner__dot" aria-hidden="true" />
        <span>Reconectando… no cierres esta página.</span>
      </div>
    );
  } else if (rival && !rival.connected && room?.phase === 'playing') {
    banner = <RivalAway name={rival.name} />;
  }

  const toasts = (
    <>
      {online.notice && <RvToast message={online.notice} timeout={3200} onDismiss={online.clearError} />}
      {online.error && !online.lost && !online.notice && <RvToast error message={online.error} timeout={4500} onDismiss={online.clearError} />}
    </>
  );

  if (!room || !you) {
    const title = online.error ? 'No se pudo entrar'
      : online.resuming ? 'Volviendo a tu sala…'
        : online.status === 'closed' ? 'Sin conexión'
          : online.reconnecting ? 'Reconectando…' : 'Conectando con la sala…';
    return <ConnectingPanel title={title} error={online.error} onBack={leaveToMenu} />;
  }

  if (room.phase === 'lobby') {
    return (
      <>
        <ReversiLobby
          room={room}
          you={you}
          banner={banner}
          onSetSkin={online.setSkin}
          onReady={online.setReady}
          onStart={online.start}
          onLeave={leaveToMenu}
        />
        {toasts}
      </>
    );
  }

  if (!game || !board) return <ConnectingPanel title="Cargando duelo…" onBack={leaveToMenu} />;

  const v = toColorView(game, you);
  const nameOf = (color: 'p1' | 'p2') => (color === v.you ? 'Tú' : oppName);
  const subOf = (color: 'p1' | 'p2') => (color === v.you ? 'Tu turno' : 'Turno del rival');

  const outcome = game.result ? (game.result.winner == null ? 'draw' : game.result.winner === you ? 'win' : 'lose') : null;
  const end: GameEnd | null = outcome && {
    tone: outcome, ...END_COPY[outcome],
    msg: endMessage(game, you), petals: true,
    rematchLabel: 'Revancha', onRematch: online.rematch, onMenu: leaveToMenu,
  };

  return (
    <>
      <ReversiGame
        board={board}
        validSet={validSet}
        blackSkin={v.skins.p1}
        whiteSkin={v.skins.p2}
        flipInfo={anim.flipInfo}
        newInfo={anim.newInfo}
        lastMove={last ? last.i : null}
        introGen={introGen}
        showCoords
        interactive={canMove}
        onPlay={online.move}
        modeLabel="COMPETITIVO"
        moveNum={game.moveNum}
        turn={v.turn}
        black={{ name: `${nameOf('p1')} · negras`, sub: subOf('p1'), score: v.scores.p1, skin: v.skins.p1 }}
        white={{ name: `${nameOf('p2')} · blancas`, sub: subOf('p2'), score: v.scores.p2, skin: v.skins.p2 }}
        timer={game.timer}
        turnSeconds={game.turnSeconds}
        history={history}
        lastPassed={!!game.passedBy}
        comboShow={combo.show}
        comboText={combo.text}
        notice={notice}
        banner={banner}
        menu={{
          // Online nothing can be paused: this is only a way out of the duel.
          button: '☰ Menú',
          open: menuOpen,
          eyebrow: 'Duelo en curso · 対戦',
          kanji: '戦',
          title: 'Menú del duelo',
          text: myTurn
            ? 'El reloj sigue corriendo: es tu turno y tu rival está esperando.'
            : 'El reloj sigue corriendo: en línea la partida no se detiene.',
          resumeLabel: 'Volver al duelo',
          onOpen: () => setMenuOpen(true),
          onClose: () => setMenuOpen(false),
          resignLabel: 'Abandonar duelo',
          onResign: () => { setMenuOpen(false); online.resign(); },
        }}
        end={end}
      />
      {toasts}
    </>
  );
}
