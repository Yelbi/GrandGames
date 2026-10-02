import { describe, expect, it } from 'vitest';
import { inviteLink, parseRoute, routeHash } from '../../src/games/route';

describe('rutas por hash', () => {
  it.each([
    ['', { game: null, invite: null }],
    ['#/', { game: null, invite: null }],
    ['#/buscaminas', { game: 'buscaminas', invite: null }],
    ['#/reversi', { game: 'reversi', invite: null }],
    ['#/cuatro?sala=ABCDE', { game: 'cuatro', invite: 'ABCDE' }],
    ['#/cuatro?sala=abc12', { game: 'cuatro', invite: 'ABC12' }],
  ])('%j → %j', (hash, route) => {
    expect(parseRoute(hash)).toEqual(route);
  });

  it('un juego desconocido lleva al menú', () => {
    expect(parseRoute('#/ajedrez')).toEqual({ game: null, invite: null });
    expect(parseRoute('#/constructor')).toEqual({ game: null, invite: null });
  });

  it.each(['#/cuatro?sala=ABC', '#/cuatro?sala=ABCDEF', '#/cuatro?sala=AB<D>', '#/cuatro?sala='])('ignora códigos de sala mal formados (%s)', (hash) => {
    expect(parseRoute(hash)).toEqual({ game: 'cuatro', invite: null });
  });

  it('construye el hash y el enlace de invitación', () => {
    expect(routeHash(null)).toBe('#/');
    expect(routeHash('reversi')).toBe('#/reversi');
    expect(routeHash('cuatro', 'ABCDE')).toBe('#/cuatro?sala=ABCDE');
    expect(inviteLink('https://juegos.example/app/', 'buscaminas', 'K7P2Q')).toBe('https://juegos.example/app/#/buscaminas?sala=K7P2Q');
  });

  it('ida y vuelta', () => {
    expect(parseRoute(routeHash('cuatro', 'ZX9Q2'))).toEqual({ game: 'cuatro', invite: 'ZX9Q2' });
  });
});
