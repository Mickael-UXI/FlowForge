import { describe, expect, it } from 'vitest';
import { buildTargetUrl, checkBaseUrl, isPublicAddress } from '../src';

describe('egress policy', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    'fd00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '64:ff9b::7f00:1',
    '224.0.0.1',
  ])('blocks the non public address %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(['93.184.216.34', '8.8.8.8', '2606:2800:220:1:248:1893:25c8:1946'])('allows %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it('accepts only HTTPS bases without credentials', () => {
    expect(checkBaseUrl('https://api.exemplo.com/v1').ok).toBe(true);
    expect(checkBaseUrl('http://api.exemplo.com').ok).toBe(false);
    expect(checkBaseUrl('https://user:senha@api.exemplo.com').ok).toBe(false);
    expect(checkBaseUrl('https://127.0.0.1').ok).toBe(false);
    expect(checkBaseUrl('https://[::1]').ok).toBe(false);
    expect(checkBaseUrl('https://localhost').ok).toBe(false);
    expect(checkBaseUrl('https://interno.local').ok).toBe(false);
    expect(checkBaseUrl('https://2130706433').ok).toBe(false);
    expect(checkBaseUrl('https://api.exemplo.com?x=1').ok).toBe(false);
  });

  it('honours an optional host allowlist', () => {
    expect(checkBaseUrl('https://api.exemplo.com', ['api.exemplo.com']).ok).toBe(true);
    expect(checkBaseUrl('https://outro.com', ['api.exemplo.com']).ok).toBe(false);
  });

  it('keeps the path under the approved origin and base path', () => {
    const url = buildTargetUrl('https://api.exemplo.com/v1/', '/pedidos', { pagina: '2', q: 'a b&c' });
    expect(url.toString()).toBe('https://api.exemplo.com/v1/pedidos?pagina=2&q=a+b%26c');
    for (const path of ['//evil.com/x', 'https://evil.com', '/../admin', '/%2e%2e/admin', '/a\\..\\b']) {
      expect(() => buildTargetUrl('https://api.exemplo.com/v1', path, {})).toThrow();
    }
  });
});
