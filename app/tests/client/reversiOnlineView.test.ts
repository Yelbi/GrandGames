import { describe, expect, it } from 'vitest';
import type { RvGameSnapshot } from '../../shared/protocol';
import type { Board } from '../../shared/reversi';
import { endMessage, toColorView } from '../../src/reversi/onlineView';

/** Apertura + la jugada D3 de quien lleva las negras, tal como la manda el servidor. */
function snapshot(over: Partial<RvGameSnapshot> = {}): RvGameSnapshot {
  const board: Board = Array(64).fill(null);
  board[19] = 'p1'; board[27] = 'p1'; board[28] = 'p1'; board[35] = 'p1'; board[36] = 'p2';
  return {
    phase: 'playing', board, turn: 'p2', moveNum: 1, scores: { p1: 4, p2: 1 },
    timer: 30, turnSeconds: 30, black: 'p1',
    last: { i: 19, flipped: [27], by: 'p1' }, passedBy: null,
    skins: { p1: 'kamon', p2: 'aro' },
    ...over,
  };
}

describe('reversi online: de asientos a colores', () => {
  it('cuando el anfitrión (p1) lleva negras, la vista coincide con lo que manda el servidor', () => {
    const g = snapshot();
    const v = toColorView(g, 'p2');
    expect(v.board).toBe(g.board); // sin copiar: el tablero no cambia de identidad
    expect(v.turn).toBe('p2');
    expect(v.you).toBe('p2'); // el invitado juega con blancas
    expect(v.scores).toEqual({ p1: 4, p2: 1 });
    expect(v.skins).toEqual({ p1: 'kamon', p2: 'aro' });
    expect(v.last).toEqual({ i: 19, flipped: [27], by: 'p1', auto: false });
  });

  it('cuando el invitado (p2) lleva negras, todo se da la vuelta: sus fichas se pintan negras', () => {
    // Misma posición, pero las negras son del asiento p2 (revancha).
    const board: Board = Array(64).fill(null);
    board[19] = 'p2'; board[27] = 'p2'; board[28] = 'p2'; board[35] = 'p2'; board[36] = 'p1';
    const g = snapshot({ board, black: 'p2', turn: 'p1', scores: { p1: 1, p2: 4 }, last: { i: 19, flipped: [27], by: 'p2', auto: true }, passedBy: 'p1' });
    const v = toColorView(g, 'p2');

    expect(v.you).toBe('p1'); // el invitado ahora es «negras»
    expect([v.board[19], v.board[27], v.board[28], v.board[35]]).toEqual(['p1', 'p1', 'p1', 'p1']);
    expect(v.board[36]).toBe('p2');
    expect(v.turn).toBe('p2'); // le toca a las blancas (el anfitrión)
    expect(v.scores).toEqual({ p1: 4, p2: 1 }); // negras 4, blancas 1
    expect(v.skins).toEqual({ p1: 'aro', p2: 'kamon' }); // las negras llevan el diseño del invitado
    expect(v.last).toEqual({ i: 19, flipped: [27], by: 'p1', auto: true });
    expect(v.passedBy).toBe('p2');
  });

  it('un servidor antiguo no manda quién lleva negras: se asume p1', () => {
    const g = snapshot({ black: undefined });
    expect(toColorView(g, 'p1').you).toBe('p1');
  });

  it('en la apertura no hay última jugada', () => {
    expect(toColorView(snapshot({ last: null, moveNum: 0 }), 'p1').last).toBeNull();
  });
});

describe('reversi online: el mensaje final habla a quien lo lee', () => {
  const finished = (result: RvGameSnapshot['result']) => snapshot({ phase: 'finished', result });

  it.each([
    ['resign', 'p1', 'p1', 'Abandonaste el duelo.'],
    ['resign', 'p1', 'p2', 'Tu rival abandonó el duelo.'],
    ['left', 'p2', 'p1', 'Tu rival salió de la sala.'],
    ['timeout', 'p1', 'p1', 'Perdiste por inactividad: dejaste pasar dos turnos seguidos.'],
    ['timeout', 'p1', 'p2', 'Tu rival perdió por inactividad.'],
  ] as const)('%s de %s visto por %s', (kind, by, you, want) => {
    const winner = by === 'p1' ? 'p2' : 'p1';
    expect(endMessage(finished({ winner, reason: 'x', kind, by }), you)).toBe(want);
  });

  it('tablero lleno: dice por cuántas fichas', () => {
    const g = snapshot({ phase: 'finished', scores: { p1: 40, p2: 24 }, result: { winner: 'p1', reason: 'Tablero completo.', kind: 'full' } });
    expect(endMessage(g, 'p1')).toBe('Tablero completo: ganaste por 16 fichas.');
    expect(endMessage(g, 'p2')).toBe('Tablero completo: perdiste por 16 fichas.');
  });

  it('sin jugadas para nadie: no habla de tablero completo', () => {
    const g = snapshot({ phase: 'finished', scores: { p1: 3, p2: 0 }, result: { winner: 'p1', reason: 'x', kind: 'nomoves' } });
    expect(endMessage(g, 'p2')).toBe('Nadie puede mover: perdiste por 3 fichas.');
  });

  it('empate', () => {
    const g = snapshot({ phase: 'finished', scores: { p1: 32, p2: 32 }, result: { winner: null, reason: 'x', kind: 'full' } });
    expect(endMessage(g, 'p1')).toBe('Tablero completo: empate a 32.');
  });

  it('una sola ficha de diferencia va en singular', () => {
    const g = snapshot({ phase: 'finished', scores: { p1: 33, p2: 31 }, result: { winner: 'p1', reason: 'x', kind: 'full' } });
    expect(endMessage(g, 'p1')).toBe('Tablero completo: ganaste por 2 fichas.');
    const one = snapshot({ phase: 'finished', scores: { p1: 2, p2: 1 }, result: { winner: 'p1', reason: 'x', kind: 'nomoves' } });
    expect(endMessage(one, 'p1')).toBe('Nadie puede mover: ganaste por 1 ficha.');
  });

  it('un servidor antiguo solo manda el texto: se muestra tal cual', () => {
    expect(endMessage(finished({ winner: 'p1', reason: 'Tablero completo.' }), 'p1')).toBe('Tablero completo.');
  });

  it('sin resultado no hay mensaje', () => {
    expect(endMessage(snapshot(), 'p1')).toBeUndefined();
  });
});
