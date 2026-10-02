import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '../components';
import type { BadgeTone } from '../components';
import { Hud } from '../ui/Hud';
import { GameControls } from '../ui/GameControls';
import { ResultDialog, ResultReopen } from '../ui/ResultDialog';
import { GameBoard } from '../game/GameBoard';
import { useSoloGame } from '../game/useSoloGame';
import { boardHandlers } from '../game/boardHandlers';
import { formatClock } from '../lib/format';
import { requestTicket } from '../net/leaderboard';
import type { SubmitResult } from '../net/leaderboard';
import { isPresetId, resolveSpec } from '../../shared/types';
import type { BoardSpec, DifficultyId } from '../../shared/types';
import type { SoloMove } from '../../shared/replay';

const DIFF_TONE: Record<DifficultyId, BadgeTone> = { facil: 'lime', medio: 'yellow', dificil: 'red', custom: 'purple' };

/** A won ranked game, ready for the server to verify. */
export interface RankedWin { ticket: string; moves: SoloMove[]; }

type RankState =
  | { kind: 'none' }                       // not a ranked difficulty / leaderboard off
  | { kind: 'unranked' }                   // no ticket arrived before the first click
  | { kind: 'sending' }
  | { kind: 'done'; result: SubmitResult };

export function SoloGame({
  difficulty,
  custom,
  onMenu,
  onWin,
}: {
  difficulty: DifficultyId;
  custom?: BoardSpec;
  onMenu: () => void;
  /** Called once when a ranked (preset) game is won: submits it for verification. */
  onWin?: (win: RankedWin) => Promise<SubmitResult>;
}) {
  const cfg = resolveSpec(difficulty, custom);
  const game = useSoloGame(cfg, difficulty === 'custom' ? null : difficulty);
  const [flagMode, setFlagMode] = useState(false);
  const [seqDone, setSeqDone] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [rank, setRank] = useState<RankState>({ kind: 'none' });
  const submittedRef = useRef(false);
  const ticketRef = useRef<string | null>(null);
  const { seedBoard, getMoves, reveal, flag, chord } = game;

  // Stable props: GameBoard is memoized, so the 200 ms clock tick re-renders
  // this screen (HUD) without re-rendering the whole board.
  const handlers = useMemo(
    () => boardHandlers(game.board, flagMode, { reveal, flag, chord }),
    [game.board, flagMode, reveal, flag, chord],
  );
  const onSequenceDone = useCallback(() => setSeqDone(true), []);
  const playing = game.status === 'playing';
  const outcome = game.status === 'won' ? 'win' : game.status === 'lost' ? 'lose' : null;

  // New round → clear result gating.
  useEffect(() => { setSeqDone(false); setDismissed(false); submittedRef.current = false; }, [game.round]);

  // Each round asks the server for a ranked ticket. Its seed only applies if it
  // arrives before the first click places the mines — otherwise (offline, or
  // the server is still waking up) the round is simply unranked.
  useEffect(() => {
    ticketRef.current = null;
    setRank({ kind: 'none' });
    if (!onWin || !isPresetId(difficulty)) return;
    const ctrl = new AbortController();
    void requestTicket(difficulty, ctrl.signal).then((t) => {
      if (t && seedBoard(t.seed)) ticketRef.current = t.ticket;
    });
    return () => ctrl.abort();
  }, [game.round, difficulty, onWin, seedBoard]);

  // Submit the game to the leaderboard once, when it is won.
  useEffect(() => {
    if (game.status !== 'won' || submittedRef.current || !onWin || !isPresetId(difficulty)) return;
    submittedRef.current = true;
    const ticket = ticketRef.current;
    if (!ticket) { setRank({ kind: 'unranked' }); return; }
    setRank({ kind: 'sending' });
    void onWin({ ticket, moves: getMoves() }).then((result) => setRank({ kind: 'done', result }));
  }, [game.status, difficulty, onWin, getMoves]);

  return (
    <div className="board-stage pop-in">
      <Hud
        minesRemaining={game.flagsRemaining}
        elapsedMs={game.elapsedMs}
        left={<Badge tone={DIFF_TONE[difficulty]}>{cfg.label}</Badge>}
        right={game.bestMs != null
          ? <Badge tone="cyan">Récord {formatClock(game.bestMs)}</Badge>
          : <Badge tone="neutral">Sin récord</Badge>}
      />

      <GameBoard
        view={game.board}
        size={cfg.tile}
        interactive={playing}
        gameKey={game.round}
        finished={!playing}
        outcome={outcome}
        onSequenceDone={onSequenceDone}
        onCell={handlers.onCell}
        onCellContext={handlers.onCellContext}
      />

      <GameControls
        flagMode={flagMode}
        onToggleFlag={() => setFlagMode((v) => !v)}
        onNew={() => game.reset()}
        onLeave={onMenu}
      />

      {seqDone && !dismissed && (
        <ResultDialog
          won={game.status === 'won'}
          eyebrow={game.status === 'won' ? 'Partida terminada' : 'Boom'}
          title={game.status === 'won' ? '¡Campo despejado!' : 'Pisaste una mina'}
          onAgain={() => game.reset()}
          onMenu={onMenu}
          onInspect={() => setDismissed(true)}
        >
          {game.status === 'won' ? (
            <>
              Tiempo <b style={{ color: 'var(--neon-lime)' }}>{formatClock(game.elapsedMs)}</b>
              {game.newRecord && ' · ¡Nuevo récord personal!'}
              {!game.newRecord && game.bestMs != null && <> · Récord {formatClock(game.bestMs)}</>}
              {' '}· {cfg.mines} minas despejadas.
              <RankLine rank={rank} />
            </>
          ) : (
            <>Caíste tras <b style={{ color: 'var(--neon-cyan)' }}>{formatClock(game.elapsedMs)}</b>. La casilla resaltada es donde estaba la mina. Pulsa <b>Analizar tablero</b> para revisarlo.</>
          )}
        </ResultDialog>
      )}
      {seqDone && dismissed && (
        <ResultReopen won={game.status === 'won'} onClick={() => setDismissed(false)} />
      )}
    </div>
  );
}

/** One line under the win summary: what happened with the global leaderboard. */
function RankLine({ rank }: { rank: RankState }) {
  let text: string | null = null;
  let color = 'var(--text-mid)';
  if (rank.kind === 'unranked') {
    text = 'Partida sin clasificar: no se pudo contactar con el servidor antes de empezar.';
  } else if (rank.kind === 'sending') {
    text = 'Enviando a la clasificación global…';
  } else if (rank.kind === 'done') {
    const r = rank.result;
    if (r.enabled === false) return null;
    if (r.ok && r.improved) { text = `¡Puesto #${r.rank} en la clasificación global!`; color = 'var(--neon-lime)'; }
    else if (r.ok) text = `Clasificación global: tu mejor marca sigue en pie${r.rank ? ` (puesto #${r.rank})` : ''}.`;
    else {
      text = r.error || 'No se pudo guardar en la clasificación.';
      color = 'var(--neon-red)';
    }
  }
  if (!text) return null;
  return <span style={{ display: 'block', marginTop: 'var(--sp-2)', color }}>{text}</span>;
}
