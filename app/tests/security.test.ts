import { describe, expect, it } from 'vitest';
import type { IncomingMessage } from 'node:http';
import { RateLimiter, clientIp } from '../server/security';

function req(xff: string | undefined, remote = '10.0.0.9'): IncomingMessage {
  return {
    headers: xff === undefined ? {} : { 'x-forwarded-for': xff },
    socket: { remoteAddress: remote },
  } as unknown as IncomingMessage;
}

describe('clientIp', () => {
  it('sin proxy de confianza ignora X-Forwarded-For (lo escribe el cliente)', () => {
    expect(clientIp(req('6.6.6.6'), 0)).toBe('10.0.0.9');
  });

  it('con 1 proxy toma la ÚLTIMA IP (la que añadió el proxy), no la primera', () => {
    expect(clientIp(req('6.6.6.6, 203.0.113.5'), 1)).toBe('203.0.113.5');
    expect(clientIp(req('203.0.113.5'), 1)).toBe('203.0.113.5');
  });

  it('con 2 proxies toma la penúltima', () => {
    expect(clientIp(req('6.6.6.6, 203.0.113.5, 10.1.1.1'), 2)).toBe('203.0.113.5');
  });

  it('si la cabecera trae menos saltos de los esperados usa la conexión', () => {
    expect(clientIp(req(undefined), 1)).toBe('10.0.0.9');
    expect(clientIp(req('203.0.113.5'), 2)).toBe('10.0.0.9');
  });
});

describe('RateLimiter', () => {
  it('limita a N peticiones por ventana y clave', () => {
    const rl = new RateLimiter(3, 60_000);
    expect([1, 2, 3].map(() => rl.hit('a'))).toEqual([false, false, false]);
    expect(rl.hit('a')).toBe(true);
    expect(rl.hit('b')).toBe(false);
  });

  it('la ventana caduca', () => {
    let now = 0;
    const rl = new RateLimiter(1, 1000, 100, () => now);
    expect(rl.hit('a')).toBe(false);
    expect(rl.hit('a')).toBe(true);
    now = 1001;
    expect(rl.hit('a')).toBe(false);
  });

  it('no crece sin límite con claves distintas (IPs falsas)', () => {
    const rl = new RateLimiter(5, 60_000, 1000);
    for (let i = 0; i < 50_000; i++) rl.hit(`ip-${i}`);
    expect(rl.size).toBeLessThanOrEqual(1000);
  });
});
