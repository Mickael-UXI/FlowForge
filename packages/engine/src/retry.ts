import { LIMITS } from './limits';
import type { HttpMethod } from './types';

export const DEFAULT_RETRY = {
  maxAttempts: 3,
  baseDelayMs: 1000,
  maxTotalWaitMs: LIMITS.maxRetryWaitMs,
  /** Applied outside deterministic tests. */
  jitterRatio: 0.2,
} as const;

export type Transport = 'response' | 'not_sent' | 'lost';
export type Verdict = 'success' | 'retryable' | 'permanent' | 'uncertain';

export interface OutcomeInput {
  method: HttpMethod;
  /** The provider honours an idempotency key or can be asked about one. */
  idempotencySupported: boolean;
  transport: Transport;
  status?: number;
}

const SAFE_METHODS = new Set<HttpMethod>(['GET', 'PUT', 'DELETE']);

export const isRepeatable = (method: HttpMethod, idempotencySupported: boolean): boolean =>
  idempotencySupported || SAFE_METHODS.has(method);

/**
 * Decides what one attempt means. A write whose result cannot be known is never
 * repeated automatically: it waits for a person to check.
 */
export function classifyOutcome({ method, idempotencySupported, transport, status = 0 }: OutcomeInput): Verdict {
  const repeatable = isRepeatable(method, idempotencySupported);
  if (transport === 'not_sent') return 'retryable';
  if (transport === 'lost') return repeatable ? 'retryable' : 'uncertain';
  if (status >= 200 && status < 300) return 'success';
  // Explicit refusals: the provider says it did not process the request.
  if (status === 429 || status === 503) return 'retryable';
  if (status === 502 || status === 504) return repeatable ? 'retryable' : 'uncertain';
  if (status >= 500) return repeatable ? 'permanent' : 'uncertain';
  return 'permanent';
}

export function nextDelayMs(input: {
  /** 1-based number of the attempt that just failed. */
  attempt: number;
  baseDelayMs: number;
  jitterRatio?: number;
  retryAfterMs?: number;
  random?: () => number;
}): number {
  const { attempt, baseDelayMs, jitterRatio = DEFAULT_RETRY.jitterRatio, retryAfterMs = 0, random = Math.random } = input;
  const exponential = baseDelayMs * 2 ** (attempt - 1);
  const jitter = Math.round(exponential * jitterRatio * random());
  return Math.max(exponential + jitter, retryAfterMs);
}

export function parseRetryAfter(value: string | undefined, now: Date): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  if (!/^[A-Za-z]{3},/.test(trimmed)) return undefined;
  const at = Date.parse(trimmed);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now.getTime());
}
