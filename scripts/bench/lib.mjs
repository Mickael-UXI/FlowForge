// Shared by the benchmarks: signed-in client, test database, synthetic flows and summaries.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

if (existsSync('.env')) process.loadEnvFile('.env');

export const WEB = process.env.WEB_URL || 'http://localhost:3000';
export const API = process.env.API_URL || 'http://127.0.0.1:4000';
const EMAIL = process.env.DEMO_USER_EMAIL || 'demo@flowforge.local';
const PASSWORD = process.env.DEMO_USER_PASSWORD || 'flowforge-local-demo';

/** Refuses anything that does not look like a disposable local benchmark database. */
export function database() {
  const url = new URL(process.env.DATABASE_URL);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !url.pathname.endsWith('_bench')) {
    throw new Error('Os ensaios só rodam em um banco local terminado em _bench.');
  }
  const pg = createRequire(new URL('../../apps/api/package.json', import.meta.url))('pg');
  const pool = new pg.Pool({ connectionString: url.toString(), max: 4 });
  return {
    query: async (text, values) => (await pool.query(text, values)).rows,
    end: () => pool.end(),
  };
}

export async function signIn(base = API) {
  let cookie = '';
  let workspace = '';
  async function call(path, { method, body, headers = {} } = {}) {
    const response = await fetch(`${base}${path}`, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: {
        origin: WEB,
        cookie,
        'x-workspace-id': workspace,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const set = response.headers.getSetCookie();
    if (set.length) cookie = set.map((item) => item.split(';')[0]).join('; ');
    const text = await response.text();
    return { status: response.status, bytes: text.length, data: text ? JSON.parse(text) : null };
  }
  const login = await call('/api/auth/sign-in/email', { body: { email: EMAIL, password: PASSWORD } });
  if (login.status !== 200) throw new Error(`Login falhou: ${login.status}`);
  const me = (await call('/v1/me')).data;
  workspace = me.workspaces[0].id;
  return { call, workspaces: me.workspaces, use: (id) => (workspace = id) };
}

export async function expectOk(promise, what) {
  const result = await promise;
  if (result.status >= 300) throw new Error(`${what}: HTTP ${result.status} ${JSON.stringify(result.data)}`);
  return result.data;
}

export function summary(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (ratio) => sorted[Math.min(sorted.length - 1, Math.ceil(ratio * sorted.length) - 1)];
  const round = (value) => Math.round(value * 100) / 100;
  return { n: sorted.length, median: round(at(0.5)), p95: round(at(0.95)), min: round(sorted[0]), max: round(sorted.at(-1)) };
}

export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function save(name, data) {
  mkdirSync('.local/bench', { recursive: true });
  const file = `.local/bench/${name}-${process.env.BENCH_LABEL || 'atual'}.json`;
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  console.log(JSON.stringify(data, null, 2));
}
