// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { GAMES, gameById } from '../../src/games/registry';
import { GAME_IDS } from '../../src/games/route';

describe('registro de juegos', () => {
  it('cada ruta de juego tiene su entrada en el registro, y al revés', () => {
    expect(GAMES.map((g) => g.id).sort()).toEqual([...GAME_IDS].sort());
  });

  it('los ids no se repiten', () => {
    expect(new Set(GAMES.map((g) => g.id)).size).toBe(GAMES.length);
  });

  it('gameById encuentra cada juego y devuelve undefined para el menú', () => {
    for (const id of GAME_IDS) expect(gameById(id)?.id).toBe(id);
    expect(gameById(null)).toBeUndefined();
  });
});
