import { describe, expect, it } from 'vitest';
import { createSigner } from '../server/tokens';

describe('tokens firmados', () => {
  it('firma y verifica un payload', () => {
    const s = createSigner('secreto');
    const tok = s.sign('ticket', { d: 'facil', s: 42 }, 60_000);
    expect(s.verify('ticket', tok)).toMatchObject({ d: 'facil', s: 42 });
  });

  it('rechaza un token manipulado', () => {
    const s = createSigner('secreto');
    const tok = s.sign('ticket', { d: 'facil', s: 42 }, 60_000);
    const [body, mac] = tok.split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), s: 7 })).toString('base64url');
    expect(s.verify('ticket', `${forged}.${mac}`)).toBeNull();
  });

  it('rechaza un token firmado con otro secreto', () => {
    const tok = createSigner('otro').sign('ticket', { s: 1 }, 60_000);
    expect(createSigner('secreto').verify('ticket', tok)).toBeNull();
  });

  it('rechaza un token de otro tipo (un ticket no sirve como sesión)', () => {
    const s = createSigner('secreto');
    expect(s.verify('session', s.sign('ticket', { s: 1 }, 60_000))).toBeNull();
  });

  it('rechaza un token caducado', () => {
    let now = 1_000;
    const s = createSigner('secreto', () => now);
    const tok = s.sign('ticket', { s: 1 }, 500);
    now = 1_600;
    expect(s.verify('ticket', tok)).toBeNull();
  });

  it.each(['', 'basura', 'a.b.c', '.', 42, null])('rechaza entradas mal formadas (%j)', (tok) => {
    expect(createSigner('secreto').verify('ticket', tok)).toBeNull();
  });
});
