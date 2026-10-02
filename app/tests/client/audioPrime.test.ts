// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* Crear el AudioContext cuesta ~100–200 ms del hilo principal. Si ocurre con el
   primer sonido, ese parón cae justo en la primera jugada de la partida. */

const made = { contexts: 0, musicPlays: 0 };
class FakeParam { value = 0; setValueAtTime() { return this; } exponentialRampToValueAtTime() { return this; } }
class FakeNode { connect(n: unknown) { return n; } start() {} stop() {} }
class FakeCtx {
  currentTime = 0;
  state = 'running';
  sampleRate = 8000;
  destination = new FakeNode();
  constructor() { made.contexts++; }
  createGain() { return Object.assign(new FakeNode(), { gain: new FakeParam() }); }
  createOscillator() { return Object.assign(new FakeNode(), { type: 'sine', frequency: new FakeParam() }); }
  createBufferSource() { return Object.assign(new FakeNode(), { buffer: null }); }
  createBiquadFilter() { return Object.assign(new FakeNode(), { type: 'lowpass', frequency: new FakeParam() }); }
  createBuffer(_c: number, len: number) { return { getChannelData: () => new Float32Array(len) }; }
  resume() { return Promise.resolve(); }
}

beforeEach(() => {
  made.contexts = 0; made.musicPlays = 0;
  (window as unknown as { AudioContext: unknown }).AudioContext = FakeCtx;
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => { made.musicPlays++; return Promise.resolve(); });
  vi.resetModules();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('audio: preparación', () => {
  it('prime() deja el motor listo sin arrancar la música (que es de Buscaminas)', async () => {
    const { audio } = await import('../../src/audio/engine');
    audio.prime();
    expect(made.contexts).toBe(1);
    expect(made.musicPlays).toBe(0);
  });

  it('con el motor preparado, el primer sonido ya no crea nada', async () => {
    const { audio } = await import('../../src/audio/engine');
    audio.prime();
    audio.play('rvPlace');
    audio.play('rvFlip', 3);
    expect(made.contexts).toBe(1);
  });
});
