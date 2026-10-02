// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App';

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}')))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); history.replaceState(null, '', '#/'); });

describe('título de la pestaña', () => {
  it('en el menú es el de la sala de juegos', () => {
    history.replaceState(null, '', '#/');
    render(<App />);
    expect(document.title).toBe('GrandGames');
  });

  it('dentro de un juego lleva su nombre (antes decía «Buscaminas» en todos)', async () => {
    history.replaceState(null, '', '#/reversi');
    render(<App />);
    await waitFor(() => expect(document.title).toBe('GrandGames · Reversi'));
  });
});
