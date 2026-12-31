import { Queue, Worker } from 'bullmq';

export const QUEUE_NAME = 'flowforge-runs';
const PUBLISH_TIMEOUT_MS = 5_000;

export function createRunQueue(redisUrl: string, name = QUEUE_NAME) {
  const queue = new Queue(name, {
    connection: { url: redisUrl, maxRetriesPerRequest: 1 },
    defaultJobOptions: { removeOnComplete: 500, removeOnFail: 500, attempts: 3, backoff: { type: 'exponential', delay: 1000 } },
  });
  queue.on('error', (error) => console.error('fila:', error.message));
  return {
    async publish(jobId: string, runId: string): Promise<void> {
      let timeout: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          queue.add('advance', { runId }, { jobId }),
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

export function createRunWorker(redisUrl: string, handle: (runId: string) => Promise<unknown>, concurrency = 5, name = QUEUE_NAME) {
  const worker = new Worker<{ runId: string }>(name, async (job) => void (await handle(job.data.runId)), {
    connection: { url: redisUrl, maxRetriesPerRequest: null },
    concurrency,
  });
  worker.on('error', (error) => console.error('worker:', error.message));
  worker.on('failed', (job, error) => console.error(`execução ${job?.data.runId}: ${error.message}`));
  return { close: () => worker.close() };
}
