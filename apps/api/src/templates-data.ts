import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { template, type Database } from '@flowforge/db';
import { documentSchema } from '@flowforge/engine';

interface CatalogEntry {
  slug: string;
  description: string;
  expected: string;
  requirements: string[];
  sample: Record<string, unknown>;
}

export const kitFolder = () =>
  process.env.FLOWFORGE_KIT || resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../exemplos');

/** Loads the template library from the exportable documents in `exemplos/`. */
export async function syncTemplates(db: Database, folder = kitFolder()): Promise<number> {
  const catalog = JSON.parse(readFileSync(resolve(folder, 'catalogo.json'), 'utf8')) as { modelos: CatalogEntry[] };
  for (const [position, entry] of catalog.modelos.entries()) {
    const document = documentSchema.parse(JSON.parse(readFileSync(resolve(folder, `modelos/${entry.slug}.json`), 'utf8')));
    const values = {
      slug: entry.slug,
      name: document.name,
      description: entry.description,
      category: document.category,
      document,
      sampleInput: entry.sample,
      expected: entry.expected,
      requirements: entry.requirements,
      position,
    };
    await db.insert(template).values(values).onConflictDoUpdate({ target: template.slug, set: values });
  }
  return catalog.modelos.length;
}
