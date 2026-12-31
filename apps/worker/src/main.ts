/**
 * Executes runs from the queue and coordinates time: timers, outbox, schedule,
 * reconciliation and retention. Several instances can run side by side.
 */
import { listenForOutbox } from '@flowforge/db';
import {
  advanceRun,
  applyRetention,
  beat,
  coalesce,
  createRunQueue,
  createRunWorker,
  reconcile,
  relayOutbox,
  requireEnv,
  runtimeFromEnv,
  schedulerTick,
  tickTimers,
} from '@flowforge/runtime';

const INTERVALS = {
  // Fallback for queued work; the database normally announces it at once.
  dispatchMs: 250,
  scheduleMs: 5_000,
  reconcileMs: 15_000,
  heartbeatMs: 5_000,
  retentionMs: 60 * 60_000,
};

const { rt, close } = runtimeFromEnv('worker');
const redisUrl = requireEnv('REDIS_URL');
const queue = createRunQueue(redisUrl);
const worker = createRunWorker(redisUrl, (runId) => advanceRun(rt, runId));

const timers: NodeJS.Timeout[] = [];
const running = new Set<Promise<void>>();
let stopping = false;

/** Repeats a task without overlapping itself; a failure is logged and retried. */
function every(name: string, ms: number, task: () => Promise<unknown>) {
  const tick = () => {
    const current = task()
      .then(() => undefined)
      .catch((error: Error) => console.error(`${name}: ${error.message}`))
      .finally(() => {
        running.delete(current);
        if (!stopping) timers.push(setTimeout(tick, ms));
      });
    running.add(current);
  };
  tick();
}

const dispatch = coalesce(
  () => relayOutbox(rt, queue.publish),
  (error) => console.error(`despacho: ${error.message}`),
);
const stopListening = await listenForOutbox(requireEnv('DATABASE_URL'), () => {
  if (stopping) return;
  const current = dispatch.request().finally(() => running.delete(current));
  running.add(current);
});

every('despacho', INTERVALS.dispatchMs, async () => {
  await tickTimers(rt);
  await dispatch.request();
});
every('agendador', INTERVALS.scheduleMs, async () => {
  await schedulerTick(rt);
  await beat(rt, 'scheduler');
});
every('reconciliação', INTERVALS.reconcileMs, () => reconcile(rt));
every('sinal de vida', INTERVALS.heartbeatMs, async () => beat(rt, 'worker', { queue: await queue.counts() }));
every('retenção', INTERVALS.retentionMs, () => applyRetention(rt));

console.log(`Executor pronto (${rt.instanceId}).`);

async function shutdown() {
  if (stopping) return;
  stopping = true;
  timers.forEach(clearTimeout);
  await stopListening();
  await worker.close();
  await Promise.allSettled([...running]);
  await queue.close();
  await close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
