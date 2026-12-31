/**
 * Guided demonstration against the running environment (`pnpm dev`). It uses
 * only the public API: copies the triage template, publishes it, sends signed
 * events and tests, waits for each run and checks what was actually done. Any
 * difference from the expected result ends the command with an error.
 */
import type { FlowDetail, Me, Page, PublishResponse, RecordView, RunDetail } from '../packages/engine/src/index';

const API = (process.env.API_URL || 'http://127.0.0.1:4000').replace(/\/$/, '');
const WEB = (process.env.WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
const DEADLINE_MS = 60_000;
const POLL_MS = 250;
const FINISHED = new Set(['succeeded', 'completed_with_handling', 'failed', 'cancelled', 'awaiting_confirmation']);

let cookie = '';
let workspaceId = '';

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      origin: WEB,
      cookie,
      ...(workspaceId ? { 'x-workspace-id': workspaceId } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const set = response.headers.getSetCookie();
  if (set.length) cookie = set.map((item) => item.split(';')[0]).join('; ');
  const data = (await response.json().catch(() => null)) as T & { message?: string };
  if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status} ${data?.message ?? ''}`);
  return data;
}

function check(condition: boolean, description: string) {
  if (!condition) throw new Error(`Resultado diferente do esperado: ${description}`);
  console.log(`  ok  ${description}`);
}

async function waitFor(runId: string): Promise<RunDetail> {
  const until = Date.now() + DEADLINE_MS;
  for (;;) {
    const run = await call<RunDetail>('GET', `/v1/runs/${runId}`);
    if (FINISHED.has(run.status)) return run;
    if (Date.now() > until) throw new Error(`A execução ${runId} ficou em "${run.status}". O worker está rodando?`);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

const attempts = (run: RunDetail) => run.steps.find((step) => step.nodeType === 'action.http')?.attempts ?? [];
const lists = (run: RunDetail) => run.records.map((record) => record.list).join(',');

async function main() {
  const health = await call<{ demo: boolean }>('GET', '/v1/health').catch(() => {
    throw new Error(`A API não respondeu em ${API}. Rode "pnpm dev" em outro terminal.`);
  });
  if (!health.demo) throw new Error('A demonstração exige FLOWFORGE_DEMO=1.');

  await call('POST', '/api/auth/sign-in/email', {
    email: process.env.DEMO_USER_EMAIL || 'demo@flowforge.local',
    password: process.env.DEMO_USER_PASSWORD || 'flowforge-local-demo',
  });
  const me = await call<Me>('GET', '/v1/me');
  const space = me.workspaces[0];
  if (!space) throw new Error('A conta de demonstração não tem workspace. Rode "pnpm db:seed".');
  workspaceId = space.id;

  console.log('1. Cópia do modelo "Triagem de pedidos" e publicação');
  const created = await call<FlowDetail>('POST', '/v1/workflows', { templateSlug: 'triagem-pedidos' });
  const name = `Triagem de pedidos (demo ${new Date().toISOString().slice(0, 19)})`;
  const flow = await call<FlowDetail>('PATCH', `/v1/workflows/${created.id}`, { name });
  check(flow.status === 'draft', 'a cópia nasce inativa');
  const published = await call<PublishResponse>('POST', `/v1/workflows/${flow.id}/publish`, {});
  check(published.number === 1 && Boolean(published.webhook), 'v1 publicada com webhook assinado');

  const emit = (payload: object, eventId?: string) =>
    call<{ runId: string; duplicate?: boolean; eventId: string }>('POST', `/v1/workflows/${flow.id}/emit-test-event`, {
      payload,
      ...(eventId ? { eventId } : {}),
    });
  const order = { pedidoId: 'P-1042', totalCentavos: 50000, canal: 'loja' };

  console.log('2. Pedido de R$ 500,00: a API falha uma vez e responde na segunda');
  const first = await emit(order);
  const review = await waitFor(first.runId);
  check(review.status === 'succeeded', 'execução concluída');
  check(attempts(review).map((item) => item.httpStatus).join(',') === '503,200', 'duas tentativas: 503 e 200');
  check(lists(review) === 'revisao', 'um único registro em "revisao"');
  console.log(`      ${WEB}/app/runs/${review.id}`);

  console.log('3. O mesmo evento entregue de novo');
  const again = await emit(order, first.eventId);
  check(again.duplicate === true && again.runId === first.runId, 'devolve a execução original, sem criar outra');

  console.log('4. Pedido de R$ 499,99');
  const normal = await waitFor((await emit({ ...order, pedidoId: 'P-1043', totalCentavos: 49999 })).runId);
  check(lists(normal) === 'normal' && attempts(normal).length === 0, 'segue como "normal", sem chamar a API');

  const testRun = async (demoScenario: string) => {
    const { runId } = await call<{ runId: string }>('POST', `/v1/workflows/${flow.id}/runs`, {
      target: 'draft',
      input: order,
      demoScenario,
      intentKey: `demo-${demoScenario}-${Date.now()}`,
    });
    return waitFor(runId);
  };
  console.log('5. Teste com a API sempre fora do ar e com dados recusados');
  const down = await testRun('indisponivel');
  check(attempts(down).length === 3 && down.status === 'completed_with_handling', 'três tentativas e "Concluída com tratamento"');
  check(lists(down) === 'pendencias', 'registro em "pendencias"');
  const refused = await testRun('rejeita');
  check(attempts(refused).length === 1 && lists(refused) === 'pendencias', 'HTTP 422 não é repetido e vai para "pendencias"');

  const stored = await call<Page<RecordView>>('GET', '/v1/records?limit=100');
  const mine = stored.items.filter((record) => record.workflowId === flow.id && record.mode === 'live');
  check(mine.length === 2, 'os eventos publicados deixaram exatamente dois registros');

  console.log(`\nDemonstração concluída.\n  Editor:    ${WEB}/app/flows/${flow.id}\n  Execuções: ${WEB}/app/runs?workflowId=${flow.id}`);
  console.log(`  Entre com ${process.env.DEMO_USER_EMAIL || 'demo@flowforge.local'} e a senha do seu .env.`);
}

main().catch((error: Error) => {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
});
