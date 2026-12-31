/** Caps concurrent calls per workspace and calls per second per connection. */
export function createLimiter({ concurrency = 4, perSecond = 10, now = () => Date.now() } = {}) {
  const running = new Map<string, number>();
  const waiting = new Map<string, (() => void)[]>();
  const windows = new Map<string, number[]>();

  const acquire = async (workspaceId: string) => {
    if ((running.get(workspaceId) ?? 0) >= concurrency) {
      await new Promise<void>((resolve) => {
        const queue = waiting.get(workspaceId) ?? [];
        queue.push(resolve);
        waiting.set(workspaceId, queue);
      });
    } else {
      running.set(workspaceId, (running.get(workspaceId) ?? 0) + 1);
    }
  };

  const release = (workspaceId: string) => {
    const next = waiting.get(workspaceId)?.shift();
    // The slot is handed over directly, so the count does not change.
    if (next) return next();
    running.set(workspaceId, Math.max(0, (running.get(workspaceId) ?? 1) - 1));
  };

  const throttle = async (connectionId: string) => {
    for (;;) {
      const current = now();
      const recent = (windows.get(connectionId) ?? []).filter((time) => current - time < 1000);
      if (recent.length < perSecond) {
        recent.push(current);
        windows.set(connectionId, recent);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000 - (current - recent[0]!)));
    }
  };

  return {
    async run<T>(workspaceId: string, connectionId: string, task: () => Promise<T>): Promise<T> {
      await acquire(workspaceId);
      try {
        await throttle(connectionId);
        return await task();
      } finally {
        release(workspaceId);
      }
    },
  };
}
