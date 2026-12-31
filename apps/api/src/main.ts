import { createRunQueue, requireEnv, runtimeFromEnv } from '@flowforge/runtime';
import { buildApp } from './app';
import { createAuth } from './auth';
import { loadConfig } from './config';
import { createMailer } from './mail';

async function main() {
  const config = loadConfig();
  const { rt, close } = runtimeFromEnv('api');
  const queue = createRunQueue(requireEnv('REDIS_URL'));
  const sendMail = createMailer(rt.db, config);
  const app = await buildApp(
    {
      rt,
      config,
      sendMail,
      auth: createAuth(rt.db, config, sendMail),
      queueCounts: async () => {
        const counts = await queue.counts().catch(() => null);
        return counts ? { waiting: counts.waiting ?? 0, active: counts.active ?? 0, failed: counts.failed ?? 0 } : null;
      },
    },
    { logger: true },
  );

  const shutdown = async () => {
    await app.close();
    await queue.close();
    await close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ port: config.port, host: config.host });
}

main().catch((error: Error) => {
  console.error(`A API não iniciou: ${error.message}`);
  process.exit(1);
});
