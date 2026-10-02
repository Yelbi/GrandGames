import { useEffect, useRef, useState } from 'react';
import './reversi.css';
import type { GameAppProps } from '../games/types';
import { useAudioPrime } from '../audio/useSound';
import { MULTIPLAYER_ENABLED, warmUpServer } from '../net/config';
import type { AiLevel } from '../../shared/reversiAI';
import { ReversiMenu } from './ReversiMenu';
import { ReversiGame } from './ReversiGame';
import type { GameEnd, PlayerCard } from './ReversiGame';
import { ReversiOnline } from './ReversiOnline';
import { useReversiGame } from './useReversiGame';
import { useReversiRoom } from './useReversiRoom';
import { loadPrefs, loadStats, recordGame, savePrefs } from './prefs';
import type { ReversiPrefs } from './prefs';

const SHOW_COORDS = true;
const WIN_PETALS = true;

const MODE_LABEL: Record<AiLevel, string> = { facil: 'BOT · FÁCIL', normal: 'BOT · NORMAL', dificil: 'BOT · DIFÍCIL' };

type Screen = 'menu' | 'game' | 'online';

/**
 * Reversi — top-level shell launched from the GrandGames hub. Owns the screen
 * flow: menu → a game on this device (against the bot, or two people sharing
 * the screen), or menu → online (create/join a real room). All of them feed
 * the same presentational board (ReversiGame).
 */
export function Reversi({ profile, invite, onInviteUsed, onExit }: GameAppProps) {
  const playerName = profile.displayName;
  const game = useReversiGame();
  const online = useReversiRoom();
  const [prefs, setPrefsState] = useState<ReversiPrefs>(loadPrefs);
  const [stats, setStats] = useState(loadStats);
  // A seat kept from before a page reload: straight back to the duel.
  const [screen, setScreen] = useState<Screen>(() => (online.resuming ? 'online' : 'menu'));

  const setPrefs = (next: ReversiPrefs) => { setPrefsState(next); savePrefs(next); };

  // Sound effects get ready on the first click in the menu, not on the first move.
  useAudioPrime();

  // The game server sleeps when idle (free hosting): wake it while the player
  // is still in the menu, so creating a room doesn't wait for a cold start.
  useEffect(() => { warmUpServer(); }, []);

  // The stored seat turned out to be gone (the duel ended while the page was
  // away): there is nothing to return to, so open the menu instead.
  const wasResuming = useRef(online.resuming);
  useEffect(() => {
    if (wasResuming.current && !online.resuming && !online.room && !online.error) {
      online.leave();
      setScreen('menu');
    }
    wasResuming.current = online.resuming;
  }, [online]);

  const startGame = () => {
    if (prefs.choice === 'local') game.start({ mode: 'normal', opponent: 'local', clock: prefs.clock });
    else if (prefs.choice !== 'online') {
      game.start({ mode: prefs.choice, opponent: 'bot', human: prefs.color === 'white' ? 'p2' : 'p1', clock: prefs.clock });
    }
    setScreen('game');
  };
  const createOnline = () => { online.createRoom(playerName, prefs.skin); setScreen('online'); };
  const joinOnline = (code: string) => { online.joinRoom(code, playerName, prefs.skin); setScreen('online'); };

  // Opened from an invite link (#/reversi?sala=CODE): join that room once
  // (the disc design can still be changed in the lobby).
  const inviteUsedRef = useRef(false);
  useEffect(() => {
    if (!invite || inviteUsedRef.current) return;
    inviteUsedRef.current = true;
    online.joinRoom(invite, playerName, prefs.skin);
    setScreen('online');
    onInviteUsed();
  }, [invite, online, playerName, prefs.skin, onInviteUsed]);

  // A finished game against the bot goes into the player's record — once, and
  // only if it was played straight (no "Deshacer").
  const recordedGame = useRef(0);
  useEffect(() => {
    if (!game.result || game.opponent !== 'bot' || recordedGame.current === game.introGen) return;
    recordedGame.current = game.introGen;
    if (game.usedUndo) return;
    const mine = game.human === 'p1' ? game.p1Score : game.p2Score;
    const theirs = game.human === 'p1' ? game.p2Score : game.p1Score;
    setStats(recordGame(game.mode, game.result, mine - theirs));
  }, [game.result, game.opponent, game.introGen, game.usedUndo, game.human, game.mode, game.p1Score, game.p2Score]);

  const soloToMenu = () => { game.stop(); setScreen('menu'); };
  const onlineToMenu = () => setScreen('menu');

  if (screen === 'game') {
    const local = game.opponent === 'local';
    const card = (color: 'p1' | 'p2'): PlayerCard => {
      const colorName = color === 'p1' ? 'negras' : 'blancas';
      const score = color === 'p1' ? game.p1Score : game.p2Score;
      if (local) return { name: color === 'p1' ? 'Negras' : 'Blancas', sub: `Turno de las ${colorName}`, score, skin: prefs.skin };
      return color === game.human
        ? { name: `Tú · ${colorName}`, sub: 'Tu turno', score, skin: prefs.skin }
        : { name: `${game.oppName} · ${colorName}`, sub: 'Meditando la jugada…', score, skin: prefs.skin };
    };

    let end: GameEnd | null = null;
    if (game.result) {
      const base = { petals: WIN_PETALS, onRematch: game.rematch, onMenu: soloToMenu };
      if (local) {
        const w = game.winner;
        const loser = w === 'p1' ? 'blancas' : 'negras';
        const diff = Math.abs(game.p1Score - game.p2Score);
        end = {
          ...base,
          tone: w ? 'win' : 'draw',
          eyebrow: w === 'p1' ? '黒 · Negras' : w === 'p2' ? '白 · Blancas' : '引分 · Empate',
          kanji: w === 'p1' ? '黒' : w === 'p2' ? '白' : '和',
          title: w === 'p1' ? 'Ganan las negras' : w === 'p2' ? 'Ganan las blancas' : 'Empate',
          msg: !w ? 'Equilibrio perfecto. Ninguna laca prevaleció.'
            : game.resigned ? `Las ${loser} abandonaron la partida.`
              : `Terminan con ${diff} ${diff === 1 ? 'ficha' : 'fichas'} más que las ${loser}.`,
          rematchLabel: 'Otra partida',
        };
      } else {
        const r = game.result;
        end = {
          ...base,
          tone: r,
          eyebrow: r === 'win' ? '勝利 · Victoria' : r === 'lose' ? '敗北 · Derrota' : '引分 · Empate',
          kanji: r === 'win' ? '勝' : r === 'lose' ? '敗' : '和',
          title: r === 'win' ? 'Victoria' : r === 'lose' ? 'Derrota' : 'Empate',
          msg: r === 'win' ? 'Dominaste el tablero con serenidad. Las esquinas fueron tuyas.'
            : r === 'lose' ? (game.resigned ? 'Abandonaste el duelo. El tablero quedó en silencio.' : 'El rival controló los bordes. La próxima vez, paciencia.')
              : 'Equilibrio perfecto. Ninguna laca prevaleció.',
          rematchLabel: 'Revancha',
        };
      }
    }

    return (
      <div className="reversi">
        <ReversiGame
          board={game.board}
          validSet={game.validSet}
          blackSkin={prefs.skin}
          whiteSkin={prefs.skin}
          flipInfo={game.flipInfo}
          newInfo={game.newInfo}
          lastMove={game.lastMove}
          introGen={game.introGen}
          showCoords={SHOW_COORDS}
          interactive={game.validSet.size > 0}
          onPlay={game.play}
          modeLabel={local ? '2 JUGADORES · LOCAL' : MODE_LABEL[game.mode]}
          moveNum={game.moveNum}
          turn={game.turn}
          black={card('p1')}
          white={card('p2')}
          timer={game.timer}
          turnSeconds={game.clock || 30}
          history={game.history}
          lastPassed={!!game.history[0]?.pass}
          comboShow={game.comboShow}
          comboText={game.comboText}
          notice={game.notice}
          onUndo={game.undo}
          canUndo={game.canUndo}
          undoTitle={local ? 'Deshacer la última jugada' : 'Deshacer tu última jugada (la partida dejará de contar en tus marcas)'}
          menu={{
            button: '‖ Pausa',
            open: game.dialog === 'pause',
            eyebrow: 'Pausa · 静',
            kanji: '静',
            title: 'Un respiro',
            text: game.clock ? 'El tablero y el reloj esperan en silencio.' : 'El tablero espera en silencio.',
            resumeLabel: 'Reanudar',
            onOpen: game.pause,
            onClose: game.resume,
            onRestart: game.restart,
            resignLabel: 'Abandonar',
            onResign: game.resign,
          }}
          end={end}
        />
      </div>
    );
  }

  if (screen === 'online') {
    return (
      <div className="reversi">
        <ReversiOnline online={online} onLeaveToMenu={onlineToMenu} />
      </div>
    );
  }

  return (
    <div className="reversi">
      <ReversiMenu
        prefs={prefs}
        onPrefs={setPrefs}
        stats={stats}
        onlineEnabled={MULTIPLAYER_ENABLED}
        onStart={startGame}
        onCreateOnline={createOnline}
        onJoinOnline={joinOnline}
        onBack={onExit}
      />
    </div>
  );
}
