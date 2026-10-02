import { describe, expect, it } from 'vitest';
import { isDifficultyId, isGameMode } from '../shared/types';

describe('validación de dificultad y modo', () => {
  it.each(['facil', 'medio', 'dificil', 'custom'])('%s es una dificultad válida', (d) => {
    expect(isDifficultyId(d)).toBe(true);
  });

  // `DIFFICULTIES[x]` es truthy para las claves heredadas de Object.prototype,
  // que es justo lo que el servidor usaba para validar.
  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty', '', 3, null, undefined])('%j no es una dificultad válida', (d) => {
    expect(isDifficultyId(d)).toBe(false);
  });

  it('reconoce los modos de juego', () => {
    expect(isGameMode('solo')).toBe(true);
    expect(isGameMode('coop')).toBe(true);
    expect(isGameMode('versus')).toBe(true);
    expect(isGameMode('constructor')).toBe(false);
  });
});
