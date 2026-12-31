// Checks services already running: the site answers, the API is healthy and a real
// run is executed by the worker. Used after `pnpm build && pnpm start`.
import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');

const WEB = process.env.WEB_URL || 'http://localhost:3000';
const EMAIL = process.env.DEMO_USER_EMAIL || 'demo@flowforge.local';
const PASSWORD = process.env.DEMO_USER_PASSWORD || 'flowforge-local-demo';
const START_TIMEOUT_MS = 90_000;
const RUN_TIMEOUT_MS = 30_000;
const POLL_MS = 500;
const FINISHED = ['succeeded', 'completed_with_handling', 'failed', 'cancelled'];

let cookie = '';
let workspace = '';

const pause = () => new Promise((resolve) => setTimeout(resolve, POLL_MS));

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

async function call(path, body) {
  const response = await fetch(`${WEB}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      origin: WEB,
      cookie,
      'x-workspace-id': workspace,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const set = response.headers.getSetCookie();
  if (set.length) cookie = set.map((item) => item.split(';')[0]).join('; ');
  const data = await response.json().catch(() => null);
  if (!response.ok) fail(`${path} respondeu ${response.status}`);
  return data;
}

async function waitUntilHealthy() {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const [site, health] = await Promise.all([fetch(WEB), fetch(`${WEB}/v1/health`)]);
      if (site.ok && health.ok) return;
    } catch {
      // Still starting.
    }
    await pause();
  }
  fail(`Os serviços não responderam em ${START_TIMEOUT_MS / 1000} s.`);
}

await waitUntilHealthy();
console.log('✓ site e API respondendo');

await call('/api/auth/sign-in/email', { email: EMAIL, password: PASSWORD });
workspace = (await call('/v1/me')).workspaces[0].id;

const document = {
  format: 'flowforge',
  schemaVersion: 1,
  id: 'smoke',
  name: 'Verificação do ambiente',
  summary: '',
  category: 'Outros',
  locale: 'pt-BR',
  nodes: [
    { id: 'inicio', type: 'trigger.manual', label: 'Iniciar', position: { x: 0, y: 0 }, config: { sample: {} } },
    { id: 'guardar', type: 'action.record', label: 'Guardar', position: { x: 300, y: 0 }, config: { list: 'verificacao' } },
  ],
  edges: [{ id: 'ligacao', source: 'inicio', sourcePort: 'out', target: 'guardar', targetPort: 'in' }],
};
const flow = await call('/v1/workflows', { document });
const { runId } = await call(`/v1/workflows/${flow.id}/runs`, {
  target: 'draft',
  input: { verificacao: true },
  intentKey: `smoke-${Date.now()}`,
});

const deadline = Date.now() + RUN_TIMEOUT_MS;
while (Date.now() < deadline) {
  const run = await call(`/v1/runs/${runId}`);
  if (FINISHED.includes(run.status)) {
    if (run.status !== 'succeeded' || run.records.length !== 1) fail(`A execução terminou como ${run.status}.`);
    console.log('✓ o worker executou um fluxo e gravou um registro');
    process.exit(0);
  }
  await pause();
}
fail('O worker não concluiu a execução a tempo.');
