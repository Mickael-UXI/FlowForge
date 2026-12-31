import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createVault } from '../src';

const key = () => randomBytes(32).toString('base64');

describe('secret vault', () => {
  it('round trips a secret without storing it in clear text', () => {
    const vault = createVault(key());
    const sealed = vault.seal('token-sintetico-123', 'ws_a:con_1');
    expect(sealed.ciphertext).not.toContain('token-sintetico-123');
    expect(vault.open(sealed, 'ws_a:con_1')).toBe('token-sintetico-123');
  });

  it('binds the ciphertext to its workspace and connection', () => {
    const vault = createVault(key());
    const sealed = vault.seal('abc', 'ws_a:con_1');
    expect(() => vault.open(sealed, 'ws_b:con_1')).toThrow();
  });

  it('refuses a ciphertext sealed with another key', () => {
    const sealed = createVault(key()).seal('abc', 'ctx');
    expect(() => createVault(key()).open(sealed, 'ctx')).toThrow();
  });

  it('requires a 32 byte key', () => {
    expect(() => createVault('curta')).toThrow(/FLOWFORGE_SECRET_KEY/);
  });
});
