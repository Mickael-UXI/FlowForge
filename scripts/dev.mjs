// Runs every service of the local environment and stops them together.
// `--production` runs the built output instead of the development servers.
import concurrently from 'concurrently';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = resolve(root, '.env');
if (!existsSync(envPath)) {
  console.error('Falta o arquivo .env. Rode "pnpm setup:local" primeiro.');
  process.exit(1);
}
process.loadEnvFile(envPath);

const production = process.argv.includes('--production');
const demo = !production && process.env.FLOWFORGE_DEMO === '1';
const service = (name) => (production ? `node apps/${name}/dist/main.js` : `tsx watch --env-file=.env apps/${name}/src/main.ts`);
const env = production ? { NODE_ENV: 'production' } : {};

const commands = [
  ...(demo ? [{ name: 'demo', command: service('demo'), prefixColor: 'magenta' }] : []),
  { name: 'api', command: service('api'), prefixColor: 'cyan' },
  { name: 'worker', command: service('worker'), prefixColor: 'yellow' },
  { name: 'web', command: `pnpm --filter @flowforge/web ${production ? 'start' : 'dev'}`, prefixColor: 'green' },
].map((command) => ({ ...command, env }));

const { result } = concurrently(commands, { cwd: root, prefix: 'name', killOthersOn: ['failure', 'success'] });
result.then(
  () => process.exit(0),
  () => process.exit(1),
);
