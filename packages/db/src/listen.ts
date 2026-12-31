import pg from 'pg';

/** Notified by a trigger on outbox_entry (migration 0001). */
const CHANNEL = 'flowforge_outbox';
const RECONNECT_MS = 1_000;

/**
 * Calls `onSignal` each time a transaction that queued work commits. A lost
 * connection is opened again. The caller keeps polling as the fallback, so a
 * signal missed in between only costs the usual delay.
 */
export async function listenForOutbox(url: string, onSignal: () => void): Promise<() => Promise<void>> {
  let client: pg.Client | undefined;
  let retry: NodeJS.Timeout | undefined;
  let stopped = false;

  const connect = async () => {
    const next = new pg.Client({ connectionString: url, application_name: 'flowforge-wakeup' });
    const lost = () => {
      if (client !== next) return;
      client = undefined;
      next.end().catch(() => undefined);
      schedule();
    };
    next.on('error', lost);
    next.on('end', lost);
    next.on('notification', onSignal);
    try {
      await next.connect();
      await next.query(`listen ${CHANNEL}`);
    } catch (error) {
      next.end().catch(() => undefined);
      throw error;
    }
    if (stopped) await next.end();
    else client = next;
  };

  const attempt = () =>
    connect().catch((error: Error) => {
      console.error('postgres listen:', error.message);
      schedule();
    });

  function schedule() {
    if (stopped || retry) return;
    retry = setTimeout(() => {
      retry = undefined;
      void attempt();
    }, RECONNECT_MS);
  }

  await attempt();
  return async () => {
    stopped = true;
    clearTimeout(retry);
    const current = client;
    client = undefined;
    await current?.end();
  };
}
