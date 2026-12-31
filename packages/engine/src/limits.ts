/** Operational limits shared by the editor, the API and the worker. */
export const LIMITS = {
  maxNodes: 100,
  maxEdges: 200,
  maxDataDepth: 12,
  maxWebhookBytes: 64 * 1024,
  maxDataBytes: 256 * 1024,
  maxResponseBytes: 256 * 1024,
  maxWaitSeconds: 7 * 24 * 60 * 60,
  maxAttempts: 5,
  maxRunDurationMs: 14 * 24 * 60 * 60 * 1000,
  maxRetryWaitMs: 5 * 60 * 1000,
  minHttpTimeoutMs: 500,
  maxHttpTimeoutMs: 30_000,
  defaultHttpTimeoutMs: 10_000,
  previewChars: 8_000,
} as const;
