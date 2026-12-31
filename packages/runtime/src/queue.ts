import { DelayedError, Queue, Worker, type Job } from 'bullmq';

export const QUEUE_NAME = 'flowforge-runs';
const PUBLISH_TIMEOUT_MS = 5_000;
/** Longest a held-back job waits if the process that would recall it is gone. */
const DEFER_MS = 5_000;

interface RunJob {
  runId: string;
  workspaceId: string;
}

export function createRunQueue(redisUrl: string, name = QUEUE_NAME) {
  const queue = new Queue(name, {
    connection: { url: redisUrl, maxRetriesPerRequest: 1 },
    defaultJobOptions: { removeOnComplete: 500, removeOnFail: 500, attempts: 3, backoff: { type: 'exponential', delay: 1000 } },
  });
  queue.on('error', (error) => console.error('fila:', error.message));
  return {
    async publish(jobId: string, runId: string, workspaceId: string): Promise<void> {
      let timeout: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          queue.add('advance', { runId, workspaceId } satisfies RunJob, { jobId }),
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error('A fila não respondeu.')), PUBLISH_TIMEOUT_MS);
          }),
        ]);
      } finally {
        clearTimeout(timeout);
      }
    },
    counts: () => queue.getJobCounts('waiting', 'active', 'failed'),
    close: () => queue.close(),
  };
}

/**
 * One workspace may use every slot but one, so slow integrations of one team
 * never stop the others. A job over that limit leaves its slot at once and is
 * recalled when one of the workspace's own jobs ends.
 */
export function createRunWorker(redisUrl: string, handle: (runId: string) => Promise<unknown>, concurrency = 5, name = QUEUE_NAME) {
  const perWorkspace = Math.max(1, concurrency - 1);
  const active = new Map<string, number>();
  const held = new Map<string, Job<RunJob>[]>();
  const running = (workspaceId: string) => active.get(workspaceId) ?? 0;

  const recall = async (workspaceId: string) => {
    const next = running(workspaceId) < perWorkspace ? held.get(workspaceId)?.shift() : undefined;
    if (!held.get(workspaceId)?.length) held.delete(workspaceId);
    // Failing only means the job already left the delayed set on its own.
    await next?.promote().catch(() => undefined);
  };

  const worker = new Worker<RunJob>(
    name,
    async (job, token) => {
      const { runId, workspaceId } = job.data;
      if (running(workspaceId) >= perWorkspace) {
        await job.moveToDelayed(Date.now() + DEFER_MS, token);
        held.set(workspaceId, [...(held.get(workspaceId) ?? []), job]);
        // A slot may have opened while the job was being moved.
        await recall(workspaceId);
        throw new DelayedError();
      }
      active.set(workspaceId, running(workspaceId) + 1);
      try {
        await handle(runId);
      } finally {
        if (running(workspaceId) <= 1) active.delete(workspaceId);
        else active.set(workspaceId, running(workspaceId) - 1);
        await recall(workspaceId);
      }
    },
    { connection: { url: redisUrl, maxRetriesPerRequest: null }, concurrency },
  );
  worker.on('error', (error) => console.error('worker:', error.message));
  worker.on('failed', (job, error) => console.error(`execução ${job?.data.runId}: ${error.message}`));
  return { close: () => worker.close() };
}
