// B04, B05, B06 and B08 against running built services. Times come from the test database,
// so measuring does not add requests of its own to the rate limits.
import { createHmac, randomUUID } from 'node:crypto';
import { API, database, expectOk, pause, save, signIn, summary } from './lib.mjs';

const ROUNDS = Number(process.env.BENCH_ROUNDS || 3);
const PER_ROUND = Number(process.env.BENCH_PER_ROUND || 100);
const BURST = 40;
const HISTORY_SIZES = [1_000, 10_000];
const HISTORY_REQUESTS = 100;
const WAIT_SECONDS = 2;
const WAIT_RUNS = 40;
const IDLE_MS = 30_000;
// The API allows 240 webhook deliveries and 1200 requests a minute; a full window resets it.
const RATE_WINDOW_MS = 61_000;
const FINISHED = new Set(['succeeded', 'completed_with_handling', 'failed', 'cancelled']);

const db = database();
const client = await signIn();
const only = process.argv.slice(2);
const wanted = (id) => only.length === 0 || only.includes(id);

const recordFlow = (name) => ({
  format: 'flowforge', schemaVersion: 1, id: 'bench', name, summary: '', category: 'Ensaio', locale: 'pt-BR',
  nodes: [
    { id: 'evento', type: 'trigger.webhook', label: 'Evento', position: { x: 0, y: 0 }, config: { event: 'ensaio' } },
    { id: 'guardar', type: 'action.record', label: 'Guardar', position: { x: 300, y: 0 }, config: { list: 'ensaio' } },
  ],
  edges: [{ id: 'a', source: 'evento', sourcePort: 'out', target: 'guardar', targetPort: 'in' }],
});

async function publishHook(name) {
  const flow = await expectOk(client.call('/v1/workflows', { body: { document: recordFlow(name) } }), 'criar fluxo');
  const published = await expectOk(client.call(`/v1/workflows/${flow.id}/publish`, { body: {} }), 'publicar');
  return { flowId: flow.id, path: new URL(published.webhook.url).pathname, secret: published.webhook.secret };
}

async function deliver(hook, eventId = randomUUID()) {
  const body = JSON.stringify({ pedido: eventId });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `v1=${createHmac('sha256', hook.secret).update(`${timestamp}.${eventId}.${body}`).digest('hex')}`;
  const started = performance.now();
  const response = await fetch(`${API}${hook.path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-flowforge-event-id': eventId,
      'x-flowforge-timestamp': timestamp,
      'x-flowforge-signature': signature,
    },
    body,
  });
  const data = await response.json();
  return { status: response.status, ms: performance.now() - started, runId: data.runId };
}

async function finished(ids, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const rows = await db.query(
      `select r.id, r.status, r.queued_at, r.started_at, r.finished_at, min(o.created_at) as effect_at
         from run r left join output_record o on o.run_id = r.id where r.id = any($1) group by r.id`,
      [ids],
    );
    if (rows.length === ids.length && rows.every((row) => FINISHED.has(row.status))) return rows;
    await pause(20);
  }
  throw new Error('As execuções não terminaram a tempo.');
}

if (wanted('b04')) {
  const hook = await publishHook(`B04 ${Date.now()}`);
  await finished([(await deliver(hook)).runId]);
  const rounds = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    const accept = [];
    const queue = [];
    const effect = [];
    let errors = 0;
    for (let i = 0; i < PER_ROUND; i += 1) {
      const sent = await deliver(hook);
      if (sent.status !== 202) {
        errors += 1;
        continue;
      }
      const [row] = await finished([sent.runId]);
      accept.push(sent.ms);
      queue.push(row.started_at - row.queued_at);
      effect.push(row.effect_at - row.queued_at);
    }
    rounds.push({ aceiteMs: summary(accept), filaMs: summary(queue), ateOEfeitoMs: summary(effect), erros: errors });
    if (round < ROUNDS - 1) await pause(RATE_WINDOW_MS);
  }
  // A redelivery must return the same run and add nothing.
  const eventId = randomUUID();
  const first = await deliver(hook, eventId);
  const again = await deliver(hook, eventId);
  await finished([first.runId]);
  const rows = await db.query('select count(*)::int as n from output_record where run_id = $1', [first.runId]);
  save('b04-webhook', { rodadas: rounds, reentrega: { mesmaExecucao: first.runId === again.runId, registros: rows[0].n } });
  await pause(RATE_WINDOW_MS);
}

if (wanted('b05')) {
  const second = client.workspaces[1]?.id ?? (await expectOk(client.call('/v1/workspaces', { body: { name: 'Ensaio B' } }), 'workspace')).id;
  const hooks = [await publishHook(`B05 A ${Date.now()}`)];
  client.use(second);
  hooks.push(await publishHook(`B05 B ${Date.now()}`));
  client.use(client.workspaces[0].id);
  const rounds = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    const started = performance.now();
    const sent = await Promise.all(hooks.flatMap((hook, team) => Array.from({ length: BURST }, async () => ({ team, ...(await deliver(hook)) }))));
    const accepted = sent.filter((item) => item.status === 202);
    const rows = await finished(accepted.map((item) => item.runId));
    const elapsed = (performance.now() - started) / 1000;
    const byId = new Map(rows.map((row) => [row.id, row]));
    rounds.push({
      concluidasPorSegundo: Math.round((accepted.length / elapsed) * 10) / 10,
      erros: sent.length - accepted.length + rows.filter((row) => row.status !== 'succeeded').length,
      filaMsPorEquipe: hooks.map((_, team) =>
        summary(accepted.filter((item) => item.team === team).map((item) => byId.get(item.runId).started_at - byId.get(item.runId).queued_at))),
    });
    await pause(21_000);
  }
  save('b05-duas-equipes', { rajadaPorEquipe: BURST, rodadas: rounds });
  await pause(RATE_WINDOW_MS);
}

if (wanted('b06')) {
  const workspaceId = client.workspaces[0].id;
  const [base] = await db.query(
    `select workflow_id, version_id, version_number, snapshot from run where workspace_id = $1 and version_id is not null limit 1`,
    [workspaceId],
  );
  const results = [];
  for (const size of HISTORY_SIZES) {
    const [{ n }] = await db.query('select count(*)::int as n from run where workspace_id = $1', [workspaceId]);
    if (size > n) {
      // Ties on purpose: ten runs share each instant, so paging has to break them.
      await db.query(
        `insert into run (id, workspace_id, workflow_id, version_id, version_number, snapshot, mode, trigger_kind, status,
                          input, queued_at, started_at, finished_at, queue_ms, deadline_at, connection_refs, effect_scope)
         select 'run_bench_' || lpad(i::text, 6, '0'), $1, $2, $3, $4, $5, 'live', 'manual', 'succeeded', '{}',
                date_trunc('second', now()) - ((i / 10) || ' seconds')::interval, now(), now(), 1, now() + interval '14 days',
                '{}', 'run_bench_' || lpad(i::text, 6, '0')
           from generate_series($6::int, $7::int) as i`,
        [workspaceId, base.workflow_id, base.version_id, base.version_number, JSON.stringify(base.snapshot), n + 1, size],
      );
      await db.query('analyze run');
    }
    const measure = async (path) => {
      const rounds = [];
      let bytes = 0;
      for (let round = 0; round < ROUNDS; round += 1) {
        const times = [];
        for (let i = 0; i < HISTORY_REQUESTS; i += 1) {
          const started = performance.now();
          const result = await client.call(path);
          times.push(performance.now() - started);
          bytes = result.bytes;
          if (result.status !== 200) throw new Error(`${path}: ${result.status}`);
        }
        rounds.push(summary(times));
      }
      return { rodadasMs: rounds, bytes };
    };
    const commits = async () => Number((await db.query('select xact_commit from pg_stat_database where datname = current_database()'))[0].xact_commit);
    await pause(RATE_WINDOW_MS);
    const before = await commits();
    for (let i = 0; i < 20; i += 1) await expectOk(client.call('/v1/runs?limit=50'), 'lista');
    await pause(1_500);
    const statements = (await commits()) - before;
    const firstPage = await measure('/v1/runs?limit=50');
    const filtered = await measure('/v1/runs?limit=50&status=succeeded');
    const seen = new Set();
    let cursor = null;
    let returned = 0;
    let pages = 0;
    do {
      const page = await expectOk(client.call(`/v1/runs?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`), 'página');
      for (const item of page.items) seen.add(item.id);
      returned += page.items.length;
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor && pages < 200);
    const [{ n: total }] = await db.query('select count(*)::int as n from run where workspace_id = $1', [workspaceId]);
    results.push({
      execucoes: total,
      primeiraPagina: firstPage,
      filtrada: filtered,
      transacoesPorPedido: Math.round((statements / 20) * 10) / 10,
      paginacao: { paginas: pages, devolvidas: returned, distintas: seen.size, completa: seen.size === total && returned === total },
    });
  }
  save('b06-historico', { rodadas: ROUNDS, pedidosPorRodada: HISTORY_REQUESTS, results });
}

if (wanted('b08')) {
  const flow = await expectOk(client.call('/v1/workflows', { body: { document: {
    ...recordFlow(`B08 ${Date.now()}`),
    nodes: [
      { id: 'inicio', type: 'trigger.manual', label: 'Iniciar', position: { x: 0, y: 0 }, config: { sample: {} } },
      { id: 'esperar', type: 'flow.wait', label: 'Aguardar', position: { x: 300, y: 0 }, config: { seconds: WAIT_SECONDS } },
      { id: 'guardar', type: 'action.record', label: 'Guardar', position: { x: 600, y: 0 }, config: { list: 'ensaio' } },
    ],
    edges: [
      { id: 'a', source: 'inicio', sourcePort: 'out', target: 'esperar', targetPort: 'in' },
      { id: 'b', source: 'esperar', sourcePort: 'out', target: 'guardar', targetPort: 'in' },
    ],
  } } }), 'criar fluxo');
  const ids = [];
  for (let i = 0; i < WAIT_RUNS; i += 1) {
    ids.push((await expectOk(client.call(`/v1/workflows/${flow.id}/runs`, { body: { target: 'draft', intentKey: randomUUID() } }), 'executar')).runId);
    await pause(130);
  }
  const rows = await finished(ids);
  const waits = await db.query(`select run_id, started_at from step_run where run_id = any($1) and node_id = 'esperar'`, [ids]);
  const due = new Map(waits.map((row) => [row.run_id, row.started_at.getTime() + WAIT_SECONDS * 1000]));
  const lateness = rows.map((row) => row.effect_at.getTime() - due.get(row.id));
  const commits = async () => Number((await db.query('select xact_commit from pg_stat_database where datname = current_database()'))[0].xact_commit);
  await pause(2_000);
  const before = await commits();
  await pause(IDLE_MS);
  const idle = (await commits()) - before;
  save('b08-esperas', {
    esperaSegundos: WAIT_SECONDS,
    execucoes: WAIT_RUNS,
    atrasoAposOVencimentoMs: summary(lateness),
    encurtadas: lateness.filter((ms) => ms < 0).length,
    transacoesPorSegundoEmRepouso: Math.round((idle / (IDLE_MS / 1000)) * 10) / 10,
  });
}

await db.end();
