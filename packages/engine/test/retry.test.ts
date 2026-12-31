import { describe, expect, it } from 'vitest';
import { classifyOutcome, nextDelayMs, parseRetryAfter } from '../src';

const post = { method: 'POST' as const, idempotencySupported: false };

describe('classifyOutcome', () => {
  it('retries explicit refusals and unsent requests', () => {
    expect(classifyOutcome({ ...post, transport: 'response', status: 503 })).toBe('retryable');
    expect(classifyOutcome({ ...post, transport: 'response', status: 429 })).toBe('retryable');
    expect(classifyOutcome({ ...post, transport: 'not_sent' })).toBe('retryable');
  });

  it('treats 422 as definitive', () => {
    expect(classifyOutcome({ ...post, transport: 'response', status: 422 })).toBe('permanent');
  });

  it('refuses to repeat a write whose effect is unknown', () => {
    expect(classifyOutcome({ ...post, transport: 'lost' })).toBe('uncertain');
    expect(classifyOutcome({ ...post, transport: 'response', status: 502 })).toBe('uncertain');
    expect(classifyOutcome({ ...post, transport: 'response', status: 500 })).toBe('uncertain');
  });

  it('repeats when the method or the provider guarantees idempotency', () => {
    expect(classifyOutcome({ method: 'POST', idempotencySupported: true, transport: 'lost' })).toBe('retryable');
    expect(classifyOutcome({ method: 'GET', idempotencySupported: false, transport: 'response', status: 502 })).toBe('retryable');
    expect(classifyOutcome({ method: 'GET', idempotencySupported: false, transport: 'response', status: 500 })).toBe('permanent');
  });

  it('accepts 2xx', () => {
    expect(classifyOutcome({ ...post, transport: 'response', status: 201 })).toBe('success');
  });
});

describe('nextDelayMs', () => {
  it('doubles from the base without jitter: 1 s then 2 s', () => {
    expect(nextDelayMs({ attempt: 1, baseDelayMs: 1000, jitterRatio: 0 })).toBe(1000);
    expect(nextDelayMs({ attempt: 2, baseDelayMs: 1000, jitterRatio: 0 })).toBe(2000);
  });

  it('honours a longer provider wait', () => {
    expect(nextDelayMs({ attempt: 1, baseDelayMs: 1000, jitterRatio: 0, retryAfterMs: 5000 })).toBe(5000);
  });

  it('adds bounded jitter', () => {
    expect(nextDelayMs({ attempt: 1, baseDelayMs: 1000, jitterRatio: 0.2, random: () => 1 })).toBe(1200);
  });
});

describe('parseRetryAfter', () => {
  const now = new Date('2026-12-31T12:00:00Z');
  it('reads seconds and HTTP dates and ignores noise', () => {
    expect(parseRetryAfter('3', now)).toBe(3000);
    expect(parseRetryAfter('Thu, 31 Dec 2026 12:00:10 GMT', now)).toBe(10000);
    expect(parseRetryAfter('soon', now)).toBeUndefined();
    expect(parseRetryAfter(undefined, now)).toBeUndefined();
  });
});
