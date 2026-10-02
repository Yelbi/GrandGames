// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** AudioContext mínimo que cuenta los sonidos creados. */
const made = { noise: 0, tones: 0 };
class FakeParam { value = 0; setValueAtTime() { return this; } exponentialRampToValueAtTime() { return this; } }
class FakeNode { connect(n: unknown) { return n; } start() {} stop() {} }
class FakeCtx {
  currentTime = 0;
  state = 'running';
  destination = new FakeNode();
  createGain() { return Object.assign(new FakeNode(), { gain: new FakeParam() }); }
  createOscillator() { made.tones++; return Object.assign(new FakeNode(), { type: 'sine', frequency: new FakeParam() }); }
  createBufferSource() { made.noise++; return Object.assign(new FakeNode(), { buffer: null }); }
  createBiquadFilter() { return Object.assign(new FakeNode(), { type: 'lowpass', frequency: new FakeParam() }); }
  createBuffer(_c: number, len: number) { return { getChannelData: () => new Float32Array(len) }; }
  resume() { return Promise.resolve(); }
}

beforeEach(() => {
  vi.useFakeTimers();
  made.noise = 0; made.tones = 0;
  (window as unknown as { AudioContext: unknown }).AudioContext = FakeCtx;
  vi.resetModules();
});
afterEach(() => { vi.useRealTimers(); });

describe('audio: cascada de explosiones', () => {
  it('una explosión cada 33 ms no crea 66 sonidos superpuestos en 2 s', async () => {
    const { audio } = await import('../../src/audio/engine');
    audio.setSfxEnabled(true);
    for (let i = 0; i < 66; i++) {
      audio.play('explode');
      vi.advanceTimersByTime(33);
    }
    // ~1 cada 80 ms → unas 27; antes, 66.
    expect(made.noise).toBeLessThanOrEqual(30);
    expect(made.noise).toBeGreaterThanOrEqual(20);
  });

  it('sonidos distintos no se limitan entre sí (la bandera suena aunque haya explosiones)', async () => {
    const { audio } = await import('../../src/audio/engine');
    audio.setSfxEnabled(true);
    audio.play('explode');
    const before = made.tones;
    audio.play('flagOn');
    expect(made.tones).toBe(before + 1);
  });
});
