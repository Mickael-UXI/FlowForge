import { describe, expect, it } from 'vitest';
import { coalesce } from '../src/coalesce';

/** A task that finishes only when the test says so. */
function gated() {
  const release: (() => void)[] = [];
  let started = 0;
  return {
    task: () =>
      new Promise<void>((resolve) => {
        started += 1;
        release.push(resolve);
      }),
    finish: async () => {
      release.shift()!();
      await new Promise((resolve) => setImmediate(resolve));
    },
    get started() {
      return started;
    },
  };
}

describe('coalesce', () => {
  it('never runs twice at once and turns a burst of requests into one more run', async () => {
    const gate = gated();
    const runner = coalesce(gate.task, () => undefined);
    void runner.request();
    void runner.request();
    void runner.request();
    expect(gate.started).toBe(1);
    await gate.finish();
    expect(gate.started).toBe(2);
    await gate.finish();
    expect(gate.started).toBe(2);
  });

  it('reports a failure and accepts the next request', async () => {
    const failures: string[] = [];
    let calls = 0;
    const runner = coalesce(
      async () => {
        calls += 1;
        if (calls === 1) throw new Error('fila fora do ar');
      },
      (error) => failures.push(error.message),
    );
    await runner.request();
    await runner.request();
    expect([calls, failures]).toEqual([2, ['fila fora do ar']]);
  });
});
