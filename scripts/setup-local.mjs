// Prepares a local environment: private .env, database schema and demo data.
// It never overwrites an existing .env.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = resolve(root, '.env');
const example = readFileSync(resolve(root, '.env.example'), 'utf8');
const GENERATED = ['FLOWFORGE_SECRET_KEY', 'BETTER_AUTH_SECRET'];
const CONNECT_TIMEOUT_MS = 2000;

if (existsSync(envPath)) {
  console.log('.env já existe e foi mantido como está.');
} else {
  let content = example;
  for (const name of GENERATED) {
    content = content.replace(new RegExp(`^${name}=$`, 'm'), `${name}=${randomBytes(32).toString('base64')}`);
  }
  writeFileSync(envPath, content, { mode: 0o600, flag: 'wx' });
  console.log('.env criado com segredos novos (arquivo local, fora do Git).');
}
process.loadEnvFile(envPath);

const missing = [...GENERATED, 'DATABASE_URL', 'REDIS_URL'].filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`Faltam valores no .env: ${missing.join(', ')}. Compare com .env.example.`);
  process.exit(1);
}

const reachable = (address, fallbackPort) =>
  new Promise((done) => {
    const url = new URL(address);
    const socket = connect({ host: url.hostname, port: Number(url.port || fallbackPort) });
    const finish = (ok) => {
      socket.destroy();
      done(ok);
    };
    socket.setTimeout(CONNECT_TIMEOUT_MS, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });

const services = [
  ['PostgreSQL', process.env.DATABASE_URL, 5432],
  ['Redis', process.env.REDIS_URL, 6379],
];
for (const [name, address, port] of services) {
  if (await reachable(address, port)) continue;
  console.error(`${name} não respondeu. Suba os serviços com "docker compose -f infra/docker-compose.yml up -d" e rode de novo.`);
  process.exit(1);
}

for (const script of ['db:migrate', 'db:seed']) {
  const result = spawnSync('pnpm', ['run', script], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) {
    console.error(`"pnpm ${script}" falhou. Confira DATABASE_URL e se o banco existe.`);
    process.exit(result.status ?? 1);
  }
}
console.log('\nPronto. Agora rode "pnpm dev" e abra http://localhost:3000.');
