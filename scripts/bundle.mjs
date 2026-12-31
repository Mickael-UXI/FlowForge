// Bundles one service entry point; workspace sources are inlined, npm packages stay external.
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const [entry, outfile] = process.argv.slice(2);
const manifest = JSON.parse(await readFile('package.json', 'utf8'));
const external = new Set();

/** Internal packages live in either workspace folder. */
async function manifestOf(name) {
  const folder = name.split('/')[1];
  for (const root of ['../../packages', '../../apps']) {
    try {
      return JSON.parse(await readFile(`${root}/${folder}/package.json`, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  throw new Error(`Pacote do workspace não encontrado: ${name}`);
}

async function collect(dependencies) {
  for (const name of Object.keys(dependencies ?? {})) {
    if (!name.startsWith('@flowforge/')) {
      external.add(name);
      continue;
    }
    await collect((await manifestOf(name)).dependencies);
  }
}
await collect(manifest.dependencies);

await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  external: [...external].flatMap((name) => [name, `${name}/*`]),
  logLevel: 'info',
});
