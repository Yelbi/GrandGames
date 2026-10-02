import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { applyMove, coord, initialBoard, other, scores, validMoves } from '../../shared/reversi';
import type { Board, Player } from '../../shared/reversi';
import { pickMove } from '../../shared/reversiAI';
import type { AiLevel } from '../../shared/reversiAI';

/* ============================================================
   Reversi — a game on this device, client-side: against the bot
   or between two people sharing the screen ("local").

   Colours are fixed by the engine: p1 = black (moves first), p2 =
   white. Against the bot, `human` says which colour you took; in
   local play both turns are human. Authoritative game state lives
   in a ref so the interval/timeout callbacks always read the
   latest, mirroring the buscaminas useSoloGame pattern. Online
   play uses a separate hook (useReversiRoom) with the same board UI.
   ============================================================ */

export type Result = 'win' | 'lose' | 'draw';
export type Opponent = 'bot' | 'local';

export interface HistEntry {
  num: number;
  p: Player;
  text: string;
  flips: number;
  pass?: boolean;
  /** Played by the clock because its owner ran out of time. */
  auto?: boolean;
}

export interface StartOptions {
  /** Bot level (kept, but unused, in local play). */
  mode: AiLevel;
  opponent?: Opponent;
  /** Your colour against the bot: 'p1' black (you open) or 'p2' white. */
  human?: Player;
  /** Seconds per turn; 0 = no clock. */
  clock?: number;
}

const OPP_NAME: Record<AiLevel, string> = { facil: 'Novato', normal: 'Adepto', dificil: 'Maestro' };
const COLOR_NAME: Record<Player, string> = { p1: 'Negras', p2: 'Blancas' };
const EMPTY_SET: ReadonlySet<number> = new Set();
const NOTICE_MS = 2600;

/** Everything needed to return to a position (undo). */
interface Snap {
  board: Board;
  turn: Player;
  history: HistEntry[];
  moveNum: number;
  lastMove: number | null;
}

interface State {
  board: Board | null;
  turn: Player;
  history: HistEntry[];
  moveNum: number;
  timer: number;
  clock: number;
  over: boolean;
  dialog: 'pause' | null;
  result: Result | null;
  winner: Player | null;
  resigned: boolean;
  comboShow: boolean;
  comboText: string;
  introGen: number;
  mode: AiLevel;
  opponent: Opponent;
  human: Player;
  /** Per-index flip-animation delays (ms) for the current move. */
  flipInfo: Record<number, number>;
  /** Per-index "drop in" delays (ms) for freshly placed discs. */
  newInfo: Record<number, number>;
  lastMove: number | null;
  notice: string | null;
  past: Snap[];
  usedUndo: boolean;
}

function menuState(): State {
  return {
    board: null, turn: 'p1', history: [], moveNum: 0, timer: 0, clock: 0,
    over: false, dialog: null, result: null, winner: null, resigned: false,
    comboShow: false, comboText: '', introGen: 0, mode: 'normal', opponent: 'bot', human: 'p1',
    flipInfo: {}, newInfo: {}, lastMove: null, notice: null, past: [], usedUndo: false,
  };
}

export interface ReversiSoloApi {
  board: Board | null;
  turn: Player;
  history: HistEntry[];
  moveNum: number;
  /** Seconds left in the turn, or null when playing without a clock. */
  timer: number | null;
  clock: number;
  over: boolean;
  dialog: 'pause' | null;
  /** Against the bot: from your side. Local play: from black's side. */
  result: Result | null;
  /** Colour that won (null on a draw, or while the game is still on). */
  winner: Player | null;
  resigned: boolean;
  comboShow: boolean;
  comboText: string;
  introGen: number;
  mode: AiLevel;
  opponent: Opponent;
  human: Player;
  oppName: string;
  p1Score: number;
  p2Score: number;
  validSet: ReadonlySet<number>;
  flipInfo: Record<number, number>;
  newInfo: Record<number, number>;
  /** Square of the last move (marked on the board). */
  lastMove: number | null;
  /** A short announcement: someone had to pass, or the clock played for them. */
  notice: string | null;
  canUndo: boolean;
  /** "Deshacer" was used: the game no longer counts for your record. */
  usedUndo: boolean;
  start: (options: StartOptions) => void;
  play: (i: number) => void;
  pause: () => void;
  resume: () => void;
  restart: () => void;
  resign: () => void;
  rematch: () => void;
  /** Take back your last move (and the bot's reply); in local play, the last move. */
  undo: () => void;
  /** Tear the session down (back to menu): stops timers and the bot. */
  stop: () => void;
}

/** Flip-animation delay of each turned disc: a wave spreading from the placed one. */
export function flipDelays(i: number, flipped: number[]): Record<number, number> {
  const x = i % 8, y = (i / 8) | 0;
  const out: Record<number, number> = {};
  for (const j of flipped) {
    const d = Math.max(Math.abs((j % 8) - x), Math.abs(((j / 8) | 0) - y));
    out[j] = 130 + d * 95;
  }
  return out;
}

const isHumanTurn = (st: State) => st.opponent === 'local' || st.turn === st.human;

/** Index in `past` that "Deshacer" goes back to, or -1. */
function undoTarget(st: State): number {
  if (st.opponent === 'local') return st.past.length - 1;
  for (let k = st.past.length - 1; k >= 0; k--) if (st.past[k].turn === st.human) return k;
  return -1;
}

export function useReversiGame(): ReversiSoloApi {
  const [s, setS] = useState<State>(menuState);
  const sRef = useRef(s);
  useEffect(() => { sRef.current = s; }, [s]);

  const botT = useRef<ReturnType<typeof setTimeout>>();
  const comboT = useRef<ReturnType<typeof setTimeout>>();
  const endT = useRef<ReturnType<typeof setTimeout>>();
  const noticeT = useRef<ReturnType<typeof setTimeout>>();
  const lastStart = useRef<StartOptions>({ mode: 'normal' });

  const playRef = useRef<(i: number, auto?: boolean) => void>(() => {});
  const botMoveRef = useRef<() => void>(() => {});

  const update = useCallback((patch: Partial<State>) => setS((prev) => ({ ...prev, ...patch })), []);

  const clearTimers = useCallback(() => {
    clearTimeout(botT.current); clearTimeout(comboT.current);
    clearTimeout(endT.current); clearTimeout(noticeT.current);
  }, []);

  const announce = useCallback((text: string) => {
    clearTimeout(noticeT.current);
    noticeT.current = setTimeout(() => update({ notice: null }), NOTICE_MS);
    return text;
  }, [update]);

  const finish = useCallback((board: Board) => {
    const st = sRef.current;
    const { p1, p2 } = scores(board);
    const winner: Player | null = p1 > p2 ? 'p1' : p2 > p1 ? 'p2' : null;
    const side = st.opponent === 'local' ? 'p1' : st.human; // whose "win" this is
    update({ winner, result: winner == null ? 'draw' : winner === side ? 'win' : 'lose' });
  }, [update]);

  const play = useCallback((i: number, auto = false) => {
    const st = sRef.current;
    if (!st.board || st.over || st.dialog || st.result) return;
    const p = st.turn;
    const res = applyMove(st.board, i, p);
    if (!res) return; // illegal

    const local = st.opponent === 'local';
    const who = (pl: Player) => (local ? COLOR_NAME[pl] : pl === st.human ? 'Tú' : OPP_NAME[st.mode]);
    const num = st.moveNum + 1;
    const entry: HistEntry = { num, p, text: `${who(p)} · ${coord(i)}`, flips: res.flipped.length };
    if (auto) entry.auto = true;
    const hist: HistEntry[] = [entry, ...st.history];

    let notice: string | null = null;
    if (auto) notice = announce('Se agotó el tiempo: jugada automática.');
    if (res.passed) {
      const passer = other(p);
      const plural = local; // "las blancas pasan" vs "Maestro pasa" / "pasas"
      hist.unshift({
        num, p: passer, flips: 0, pass: true,
        text: plural ? `${COLOR_NAME[passer]} pasan turno` : passer === st.human ? 'Tú pasas turno' : `${OPP_NAME[st.mode]} pasa turno`,
      });
      notice = announce(
        plural ? `Las ${COLOR_NAME[passer].toLowerCase()} pasan: no tienen jugadas.`
          : passer === st.human ? 'Pasas turno: no tienes jugadas.'
            : `${OPP_NAME[st.mode]} pasa: no tiene jugadas.`,
      );
    }

    const combo = res.flipped.length >= 4;
    update({
      board: res.board, turn: res.nextTurn, history: hist, moveNum: num,
      timer: st.clock, over: res.over, comboShow: combo,
      comboText: '¡Cascada ×' + res.flipped.length + '!',
      flipInfo: flipDelays(i, res.flipped), newInfo: { [i]: 0 }, lastMove: i,
      notice: notice ?? (res.over ? null : st.notice),
      past: [...st.past, { board: st.board, turn: st.turn, history: st.history, moveNum: st.moveNum, lastMove: st.lastMove }],
    });

    if (combo) { clearTimeout(comboT.current); comboT.current = setTimeout(() => update({ comboShow: false }), 1700); }
    if (res.over) { endT.current = setTimeout(() => finish(res.board), 1400); }
    else if (!local && res.nextTurn !== st.human) { botT.current = setTimeout(() => botMoveRef.current(), 1400 + Math.random() * 800); }
  }, [update, finish, announce]);
  playRef.current = play;

  const botMove = useCallback(() => {
    const st = sRef.current;
    if (!st.board || st.over || st.dialog || st.result || st.opponent !== 'bot' || st.turn === st.human) return;
    const i = pickMove(st.board, st.turn, st.mode);
    if (i != null) playRef.current(i);
  }, []);
  botMoveRef.current = botMove;

  const start = useCallback((options: StartOptions) => {
    clearTimers();
    lastStart.current = options;
    const human = options.human ?? 'p1';
    const opponent = options.opponent ?? 'bot';
    const clock = Math.max(0, options.clock ?? 0);
    update({
      board: initialBoard(), turn: 'p1', history: [], moveNum: 0, timer: clock, clock,
      over: false, dialog: null, result: null, winner: null, resigned: false, comboShow: false,
      mode: options.mode, opponent, human, introGen: sRef.current.introGen + 1,
      flipInfo: {}, newInfo: { 27: 750, 28: 840, 35: 930, 36: 1020 },
      lastMove: null, notice: null, past: [], usedUndo: false,
    });
    // Playing white: the bot (black) opens once the board has appeared.
    if (opponent === 'bot' && human === 'p2') botT.current = setTimeout(() => botMoveRef.current(), 1600);
  }, [update, clearTimers]);

  // Once the game is over nothing is left to pause (the result dialog is on its way).
  const pause = useCallback(() => {
    const st = sRef.current;
    if (st.board && !st.over && !st.result) update({ dialog: 'pause' });
  }, [update]);

  const resume = useCallback(() => {
    update({ dialog: null });
    const st = sRef.current;
    if (st.opponent === 'bot' && st.turn !== st.human && !st.over && !st.result) {
      clearTimeout(botT.current);
      botT.current = setTimeout(() => botMoveRef.current(), 900);
    }
  }, [update]);

  const restart = useCallback(() => start(lastStart.current), [start]);
  const rematch = restart;

  const resign = useCallback(() => {
    const st = sRef.current;
    if (!st.board || st.over || st.result) return; // nothing left to give up
    clearTimers();
    // Against the bot you are the one giving up; in local play, whoever is to move.
    const loser = st.opponent === 'local' ? st.turn : st.human;
    const winner = other(loser);
    update({
      winner, result: st.opponent === 'local' ? (winner === 'p1' ? 'win' : 'lose') : 'lose',
      resigned: true, dialog: null, over: true, comboShow: false, notice: null,
    });
  }, [update, clearTimers]);

  const undo = useCallback(() => {
    const st = sRef.current;
    if (!st.board || st.over || st.result || st.dialog) return;
    const k = undoTarget(st);
    if (k < 0) return;
    clearTimers();
    const snap = st.past[k];
    update({
      board: snap.board, turn: snap.turn, history: snap.history, moveNum: snap.moveNum, lastMove: snap.lastMove,
      past: st.past.slice(0, k), timer: st.clock, comboShow: false, notice: null,
      flipInfo: {}, newInfo: {}, usedUndo: true,
    });
  }, [update, clearTimers]);

  const stop = useCallback(() => {
    clearTimers();
    update({ board: null, over: false, dialog: null, result: null, winner: null, comboShow: false, notice: null, past: [] });
  }, [update, clearTimers]);

  // Optional per-turn countdown. It only drains on a human's turn (the bot's
  // "meditation" doesn't eat your time); on timeout a random legal move is
  // played so the game never stalls.
  useEffect(() => {
    const id = setInterval(() => {
      const st = sRef.current;
      if (!st.board || !st.clock || st.over || st.dialog || st.result || !isHumanTurn(st)) return;
      if (st.timer <= 1) {
        const vm = validMoves(st.board, st.turn);
        if (vm.length) playRef.current(vm[(Math.random() * vm.length) | 0], true);
        else update({ timer: st.clock });
      } else {
        update({ timer: st.timer - 1 });
      }
    }, 1000);
    return () => clearInterval(id);
  }, [update]);

  useEffect(() => clearTimers, [clearTimers]);

  const { board, turn } = s;
  const canPlay = !!board && !s.over && !s.result && !s.dialog && isHumanTurn(s);
  const validSet = useMemo(
    () => (board && canPlay ? new Set(validMoves(board, turn)) : EMPTY_SET),
    [board, turn, canPlay],
  );
  const sc = useMemo(() => (board ? scores(board) : { p1: 2, p2: 2, empty: 60 }), [board]);

  return {
    board, turn, history: s.history, moveNum: s.moveNum,
    timer: s.clock ? s.timer : null, clock: s.clock,
    over: s.over, dialog: s.dialog, result: s.result, winner: s.winner, resigned: s.resigned,
    comboShow: s.comboShow, comboText: s.comboText, introGen: s.introGen,
    mode: s.mode, opponent: s.opponent, human: s.human,
    oppName: s.opponent === 'local' ? COLOR_NAME.p2 : OPP_NAME[s.mode],
    p1Score: sc.p1, p2Score: sc.p2, validSet, flipInfo: s.flipInfo, newInfo: s.newInfo,
    lastMove: s.lastMove, notice: s.notice,
    canUndo: !!board && !s.over && !s.result && undoTarget(s) >= 0, usedUndo: s.usedUndo,
    start, play, pause, resume, restart, resign, rematch, undo, stop,
  };
}
