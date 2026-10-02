import { useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { Player } from '../../shared/reversi';
import type { RvRoomSnapshot } from '../../shared/protocol';
import { currentBase, inviteLink } from '../games/route';
import { SKINS, SKIN_IDS, discAvatar, discSwatch } from './skins';
import type { SkinId } from './skins';

export interface ReversiLobbyProps {
  room: RvRoomSnapshot;
  you: Player;
  /** Connection notice (reconnecting…), if any. */
  banner?: ReactNode;
  onSetSkin: (skin: SkinId) => void;
  onReady: (ready: boolean) => void;
  onStart: () => void;
  onLeave: () => void;
}

const SERIF = "'Shippori Mincho',serif";

export function ReversiLobby({ room, you, banner, onSetSkin, onReady, onStart, onLeave }: ReversiLobbyProps) {
  const [copied, setCopied] = useState(false);
  const me = room.players.find((p) => p.slot === you) ?? null;
  const opp = room.players.find((p) => p.slot !== you) ?? null;
  // Colours alternate between matches: the room says who opens the next one.
  const youBlack = (room.black ?? 'p1') === you;
  const mySkin = me?.skin ?? 'clasica';

  const startEnabled = !!me?.isHost && room.players.length === 2 && room.players.every((p) => p.connected && p.ready && p.skin);
  const waitingFor = !opp ? 'Falta un rival: comparte el enlace.'
    : !opp.connected ? `${opp.name} se desconectó.`
      : !me?.ready ? 'Marca «Estoy listo» cuando quieras empezar.'
        : !opp.ready ? `Falta que ${opp.name} esté listo.`
          : null;

  // Copies an invite link: opening it lands straight in this room.
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink(currentBase(), 'reversi', room.code));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard blocked — code is visible */ }
  };

  const startBtn: CSSProperties = { flex: '0 0 auto', height: 52, padding: '0 34px', borderRadius: 999, fontSize: 16 };

  return (
    <div style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '32px 16px', animation: 'rv-fadeUp 0.5s cubic-bezier(0.16,1,0.3,1) both' }}>
      <div style={{ width: 'min(560px,100%)', boxSizing: 'border-box', background: 'linear-gradient(180deg,#211913,#191310)', border: '1px solid rgba(212,175,55,0.28)', borderRadius: 20, padding: 'clamp(20px,4vw,40px)', boxShadow: '0 30px 80px rgba(0,0,0,0.6), 0 0 60px rgba(212,175,55,0.08)', position: 'relative', overflow: 'hidden' }}>
        <span aria-hidden="true" style={{ position: 'absolute', right: -6, top: -30, fontFamily: SERIF, fontSize: 160, lineHeight: 1, color: 'rgba(212,175,55,0.05)', pointerEvents: 'none' }}>戦</span>
        <div style={{ fontFamily: SERIF, fontSize: 12, letterSpacing: '0.32em', color: '#d4af37', textTransform: 'uppercase' }}>Sala privada · 対戦</div>
        <h1 style={{ fontFamily: SERIF, fontSize: 30, fontWeight: 600, color: '#f1e8d6', margin: '8px 0 0' }}>Esperando el duelo</h1>

        {banner && <div style={{ marginTop: 18 }}>{banner}</div>}

        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginTop: 22 }}>
          <div style={{ flex: '1 1 180px', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14, borderRadius: 12, background: '#0d0906', border: '1px solid rgba(212,175,55,0.3)', boxShadow: 'inset 0 0 20px rgba(212,175,55,0.06)' }}>
            <span style={{ fontFamily: SERIF, fontSize: 28, letterSpacing: '0.3em', textIndent: '0.3em', color: '#e8c65a' }}>{room.code}</span>
          </div>
          <button type="button" className="rv-ghost" onClick={copy} style={{ height: 52, padding: '0 20px', borderRadius: 12, fontSize: 14 }}>{copied ? 'Enlace copiado' : 'Copiar enlace'}</button>
        </div>

        {/* Skin picker */}
        <div style={{ marginTop: 24, padding: 16, borderRadius: 14, background: 'rgba(0,0,0,0.25)', border: '1px solid rgba(212,175,55,0.18)' }}>
          <div style={{ fontFamily: SERIF, fontSize: 12, letterSpacing: '0.26em', color: '#d4af37', textTransform: 'uppercase' }}>Tu diseño de ficha</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 14, flexWrap: 'wrap' }}>
            {SKIN_IDS.map((id) => (
              <button key={id} type="button" title={SKINS[id].label} aria-label={`Diseño ${SKINS[id].label}`} aria-pressed={mySkin === id} onClick={() => onSetSkin(id)} style={discSwatch(id, mySkin === id)} />
            ))}
            <span style={{ fontFamily: SERIF, fontSize: 13, letterSpacing: '0.08em', color: '#d4af37' }}>{SKINS[mySkin].label}</span>
          </div>
        </div>

        {/* Players */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 18 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 16px', borderRadius: 14, background: 'rgba(0,0,0,0.25)', border: '1px solid rgba(228,208,168,0.12)' }}>
            <span style={discAvatar(mySkin, youBlack, 40)} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
              <span style={{ fontFamily: SERIF, fontSize: 16, color: '#f1e8d6' }}>Tú · {youBlack ? 'negras' : 'blancas'}</span>
              <span style={{ fontSize: 12, color: me?.ready ? '#e8c65a' : '#9a8c72' }}>{me?.ready ? 'Listo' : youBlack ? 'Abres la partida' : 'Juegas en segundo lugar'}</span>
            </div>
            <button
              type="button"
              aria-pressed={!!me?.ready}
              onClick={() => onReady(!me?.ready)}
              style={{
                marginLeft: 'auto', height: 40, padding: '0 18px', borderRadius: 999, fontSize: 13, flexShrink: 0,
                fontFamily: "'Zen Kaku Gothic New',sans-serif", cursor: 'pointer',
                transition: 'background 0.2s, color 0.2s, border-color 0.2s',
                background: me?.ready ? 'linear-gradient(180deg,#e8c65a,#c49a2c)' : 'transparent',
                color: me?.ready ? '#241a08' : '#cfc2ab',
                border: me?.ready ? '1px solid #8f6f1d' : '1px solid rgba(228,208,168,0.25)',
                boxShadow: me?.ready ? '0 4px 16px rgba(212,175,55,0.25)' : 'none',
              }}
            >
              {me?.ready ? 'Listo · 準備' : 'Estoy listo'}
            </button>
          </div>

          {opp ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 16px', borderRadius: 14, background: 'rgba(0,0,0,0.25)', border: '1px solid rgba(228,208,168,0.12)', animation: 'rv-fadeUp 0.4s cubic-bezier(0.16,1,0.3,1) both' }}>
              <span style={discAvatar(opp.skin ?? 'aro', !youBlack, 40)} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                <span style={{ fontFamily: SERIF, fontSize: 16, color: '#f1e8d6' }}>{opp.name} · {youBlack ? 'blancas' : 'negras'}</span>
                <span style={{ fontSize: 12, color: opp.ready && opp.connected ? '#e8c65a' : '#9a8c72' }}>
                  {!opp.connected ? 'Desconectado…' : opp.ready ? 'Listo' : 'Aún no está listo'}
                  {opp.skin ? ` · diseño ${SKINS[opp.skin].label}` : ''}
                </span>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 16px', borderRadius: 14, border: '1px dashed rgba(228,208,168,0.2)' }}>
              <span aria-hidden="true" style={{ width: 38, height: 38, borderRadius: '50%', border: '2px solid rgba(212,175,55,0.2)', borderTopColor: '#d4af37', animation: 'rv-spin 1s linear infinite', flexShrink: 0 }} />
              <span style={{ fontSize: 14, color: '#9a8c72' }}>Esperando rival… comparte el enlace</span>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 14, marginTop: 28 }}>
          {me?.isHost
            ? <button type="button" className="rv-cta" disabled={!startEnabled} onClick={onStart} style={startBtn}>Comenzar duelo</button>
            : <span style={{ flex: '1 1 200px', fontSize: 13, color: '#9a8c72' }}>El anfitrión iniciará el duelo cuando ambos estén listos.</span>}
          {me?.isHost && waitingFor && <span style={{ flex: '1 1 160px', fontSize: 13, color: '#9a8c72' }}>{waitingFor}</span>}
          <button type="button" className="rv-ghost" onClick={onLeave} style={{ marginLeft: 'auto', height: 50, padding: '0 20px', borderRadius: 999, fontSize: 14 }}>‹ Menú</button>
        </div>
      </div>
    </div>
  );
}
