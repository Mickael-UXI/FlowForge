// Bundles one service entry point; workspace sources are inlined, npm packages stay external.
import { readFile, rm } from 'node:fs/promises';
import { builtinModules } from 'node:module';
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

const result = await build({
  metafile: true,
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

/**
 * pnpm only links what a service declares, so an external import that is missing
 * from its manifest would build and then fail to start.
 */
const imported = Object.values(result.metafile.outputs)
  .flatMap((output) => output.imports)
  .filter((item) => item.external && !item.path.startsWith('node:') && !builtinModules.includes(item.path))
  .map((item) => item.path.split('/').slice(0, item.path.startsWith('@') ? 2 : 1).join('/'));
const undeclared = [...new Set(imported)].filter((name) => !manifest.dependencies?.[name]).sort();
if (undeclared.length) {
  await rm(outfile, { force: true });
  console.error(`Declare em "dependencies" de ${manifest.name}: ${undeclared.join(', ')}`);
  process.exit(1);
}
