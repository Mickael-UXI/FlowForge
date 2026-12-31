import { callConnector, createLimiter, type ConnectorSettings, type Vault } from '@flowforge/connectors';
import type { Database } from '@flowforge/db';

export interface Clock {
  now: () => Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** Dependencies of the application services. Injected so tests control time. */
export interface Runtime {
  db: Database;
  clock: Clock;
  vault: Vault;
  connectors: ConnectorSettings;
  instanceId: string;
  jitterRatio: number;
  /** Must exceed the longest HTTP timeout, so a live worker never loses a run. */
  leaseMs: number;
  call: typeof callConnector;
  limiter: ReturnType<typeof createLimiter>;
}

export interface RuntimeOptions {
  db: Database;
  vault: Vault;
  connectors: ConnectorSettings;
  instanceId: string;
  clock?: Clock;
  jitterRatio?: number;
  leaseMs?: number;
  call?: typeof callConnector;
}

export function createRuntime(options: RuntimeOptions): Runtime {
  return {
    clock: systemClock,
    jitterRatio: 0.2,
    leaseMs: 60_000,
    call: callConnector,
    limiter: createLimiter(),
    ...options,
  };
}
