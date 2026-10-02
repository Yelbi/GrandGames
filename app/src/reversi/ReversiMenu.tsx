import { useState } from 'react';
import type { FormEvent } from 'react';
import type { AiLevel } from '../../shared/reversiAI';
import { SKINS, SKIN_IDS, discAvatar, discSwatch } from './skins';
import { CLOCK_OPTIONS } from './prefs';
import type { MenuChoice, ReversiPrefs, Stats } from './prefs';

const CHOICES: { id: MenuChoice; kanji: string; eyebrow: string; label: string }[] = [
  { id: 'facil', kanji: '易', eyebrow: 'BOT · NIVEL 1', label: 'Fácil' },
  { id: 'normal', kanji: '中', eyebrow: 'BOT · NIVEL 2', label: 'Normal' },
  { id: 'dificil', kanji: '難', eyebrow: 'BOT · NIVEL 3', label: 'Difícil' },
  { id: 'local', kanji: '友', eyebrow: '2 JUGADORES', label: 'Local' },
  { id: 'online', kanji: '戦', eyebrow: 'ONLINE · SALAS', label: 'Competitivo' },
];

const LEVEL_NAME: Record<AiLevel, string> = { facil: 'Fácil', normal: 'Normal', dificil: 'Difícil' };
const SERIF = "'Shippori Mincho',serif";

const isBot = (c: MenuChoice): c is AiLevel => c === 'facil' || c === 'normal' || c === 'dificil';
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export interface ReversiMenuProps {
  /** What is selected (remembered between visits by the shell). */
  prefs: ReversiPrefs;
  onPrefs: (next: ReversiPrefs) => void;
  /** Your record against each bot level. */
  stats: Stats;
  /** False when this build has no game server to play online against. */
  onlineEnabled: boolean;
  /** Start a game with the current selection (against the bot, or local). */
  onStart: () => void;
  onCreateOnline: () => void;
  onJoinOnline: (code: string) => void;
  onBack: () => void;
}

export function ReversiMenu({ prefs, onPrefs, stats, onlineEnabled, onStart, onCreateOnline, onJoinOnline, onBack }: ReversiMenuProps) {
  const [code, setCode] = useState('');
  const { choice, skin } = prefs;
  const online = choice === 'online';
  const bot = isBot(choice);
  const codeOk = code.length === 5;
  const set = (patch: Partial<ReversiPrefs>) => onPrefs({ ...prefs, ...patch });

  const join = (e: FormEvent) => {
    e.preventDefault();
    if (codeOk) onJoinOnline(code);
  };

  const marks = bot ? stats[choice] : null;
  const played = marks ? marks.wins + marks.losses + marks.draws : 0;

  return (
    <div className="rv-menu">
      <div className="rv-menu__top">
        <button type="button" className="rv-ghost" onClick={onBack}>‹ GrandGames</button>
        <div className="rv-menu__suite">Grand Games</div>
        <span />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', margin: '14px 0 16px' }} aria-hidden="true">
        <div style={{ ...discAvatar('clasica', true, 64), zIndex: 1 }} />
        <div style={{ ...discAvatar('clasica', false, 64), marginLeft: -16 }} />
      </div>

      <h1 style={{ fontFamily: SERIF, fontSize: 'clamp(46px,7vw,84px)', fontWeight: 700, color: '#f1e8d6', margin: 0, lineHeight: 1, letterSpacing: '0.1em', textIndent: '0.1em', textShadow: '0 2px 30px rgba(212,175,55,0.15)' }}>REVERSI</h1>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '18px 0 24px' }} aria-hidden="true">
        <div style={{ width: 90, height: 1, background: 'linear-gradient(90deg, transparent, rgba(212,175,55,0.6))' }} />
        <div style={{ width: 7, height: 7, transform: 'rotate(45deg)', background: '#d4af37', boxShadow: '0 0 10px rgba(212,175,55,0.5)' }} />
        <div style={{ width: 90, height: 1, background: 'linear-gradient(90deg, rgba(212,175,55,0.6), transparent)' }} />
      </div>

      <div className="rv-section">
        <div className="rv-section__label">Elige tu desafío</div>
        <div className="rv-choices">
          {CHOICES.map((c) => {
            const off = c.id === 'online' && !onlineEnabled;
            return (
              <button
                key={c.id}
                type="button"
                className={`rv-choice${c.id === 'online' ? ' rv-choice--online' : ''}`}
                aria-pressed={choice === c.id}
                disabled={off}
                onClick={() => set({ choice: c.id })}
              >
                <span className="rv-choice__kanji" aria-hidden="true">{c.kanji}</span>
                <span className="rv-choice__eyebrow">{off ? 'REQUIERE SERVIDOR' : c.eyebrow}</span>
                <div className="rv-choice__label">{c.label}</div>
                <span className="rv-choice__ring" />
              </button>
            );
          })}
        </div>
        {marks && (
          <p className="rv-marks" style={{ margin: '10px 0 0' }}>
            {played === 0
              ? <>Aún no has terminado ninguna partida en {LEVEL_NAME[choice as AiLevel]}.</>
              : (
                <>
                  Tus marcas en {LEVEL_NAME[choice as AiLevel]}: <b>{plural(marks.wins, 'victoria', 'victorias')}</b> · {plural(marks.losses, 'derrota', 'derrotas')} · {plural(marks.draws, 'empate', 'empates')}
                  {marks.wins > 0 && <> · mejor diferencia <b>+{marks.bestMargin}</b></>}
                </>
              )}
          </p>
        )}
      </div>

      <div className="rv-section" style={{ marginTop: 22 }}>
        <div className="rv-section__label">Diseño de fichas</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px 22px', flexWrap: 'wrap' }}>
          <div className="rv-swatches">
            {SKIN_IDS.map((id) => (
              <button key={id} type="button" title={SKINS[id].label} aria-label={`Diseño ${SKINS[id].label}`} aria-pressed={skin === id} onClick={() => set({ skin: id })} style={discSwatch(id, skin === id)} />
            ))}
          </div>
          <div style={{ fontFamily: SERIF, fontSize: 14, letterSpacing: '0.1em', color: '#d4af37' }}>{SKINS[skin].label}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 16px', borderRadius: 999, border: '1px solid rgba(228,208,168,0.12)', background: 'rgba(0,0,0,0.25)' }} aria-hidden="true">
            <span style={discAvatar(skin, true, 28)} />
            <span style={{ fontSize: 12, letterSpacing: '0.14em', color: '#9a8c72' }}>CONTRA</span>
            <span style={discAvatar(skin, false, 28)} />
          </div>
        </div>
      </div>

      {!online && (
        <div className="rv-section" style={{ marginTop: 20 }}>
          <div className="rv-section__label">Opciones</div>
          <div className="rv-options">
            {bot && (
              <div className="rv-option">
                <span className="rv-option__label">Tu color</span>
                <button type="button" className="rv-ghost rv-seg" aria-pressed={prefs.color === 'black'} onClick={() => set({ color: 'black' })}>Negras · empiezas</button>
                <button type="button" className="rv-ghost rv-seg" aria-pressed={prefs.color === 'white'} onClick={() => set({ color: 'white' })}>Blancas</button>
              </div>
            )}
            <div className="rv-option">
              <span className="rv-option__label">Reloj</span>
              {CLOCK_OPTIONS.map((sec) => (
                <button key={sec} type="button" className="rv-ghost rv-seg" aria-pressed={prefs.clock === sec} onClick={() => set({ clock: sec })}>
                  {sec === 0 ? 'Sin reloj' : `${sec} s por turno`}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {online && (
        <form
          onSubmit={join}
          className="rv-section"
          style={{ marginTop: 20, padding: '16px 20px', boxSizing: 'border-box', borderRadius: 12, border: '1px dashed rgba(212,175,55,0.3)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, animation: 'rv-fadeUp 0.4s cubic-bezier(0.16,1,0.3,1) both' }}
        >
          <span style={{ fontSize: 13, color: '#9a8c72', flex: '1 1 260px' }}>
            Crea una sala y comparte el enlace, o únete a la de un amigo. 30 s por turno; los colores se alternan en cada revancha.
          </span>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5))}
            placeholder="CÓDIGO"
            aria-label="Código de la sala"
            autoComplete="off"
            autoCapitalize="characters"
            style={{ width: 130, height: 46, padding: '0 14px', borderRadius: 10, border: '1px solid rgba(228,208,168,0.25)', background: '#0d0906', color: '#e8c65a', fontFamily: SERIF, fontSize: 18, letterSpacing: '0.2em', textAlign: 'center', outline: 'none' }}
          />
          <button type="submit" className="rv-ghost" disabled={!codeOk} style={{ height: 46, padding: '0 22px', borderRadius: 999, fontSize: 15, opacity: codeOk ? 1 : 0.4 }}>Unirse</button>
        </form>
      )}

      {/* Always within reach: sticks to the bottom edge when the menu is taller than the screen. */}
      <div className="rv-menu__cta">
        <button type="button" className="rv-cta" onClick={online ? onCreateOnline : onStart}>
          {online ? 'Crear sala' : 'Comenzar partida'}
        </button>
      </div>

      <div style={{ marginTop: 'auto', paddingTop: 22, fontSize: 11, letterSpacing: '0.24em', color: '#6e6250' }}>GRAND GAMES · REVERSI 一.〇</div>
    </div>
  );
}
