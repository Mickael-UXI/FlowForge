// Bundles one service entry point; workspace sources are inlined, npm packages stay external.
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const [entry, outfile] = process.argv.slice(2);
const manifest = JSON.parse(await readFile('package.json', 'utf8'));
const external = new Set();

async function collect(dependencies) {
  for (const name of Object.keys(dependencies ?? {})) {
    if (!name.startsWith('@flowforge/')) {
      external.add(name);
      continue;
    }
    const nested = JSON.parse(await readFile(`../../packages/${name.split('/')[1]}/package.json`, 'utf8'));
    await collect(nested.dependencies);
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
