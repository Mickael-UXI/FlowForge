/**
 * Idempotent setup: loads the template library and, only in the local demo,
 * creates the development account. It never changes copies made by people.
 */
import { membership, user } from '@flowforge/db';
import { runtimeFromEnv } from '@flowforge/runtime';
import { eq } from 'drizzle-orm';
import { createAuth } from './auth';
import { loadConfig } from './config';
import { createMailer } from './mail';
import { syncTemplates } from './templates-data';
import { createWorkspace, ensureDemoConnection } from './workspaces';

async function main() {
  const config = loadConfig();
  const { rt, close } = runtimeFromEnv('seed');
  try {
    const total = await syncTemplates(rt.db);
    console.log(`Biblioteca: ${total} modelos.`);
    if (!config.demo) return console.log('Conta de demonstração não criada (FLOWFORGE_DEMO desligado).');

    const email = (process.env.DEMO_USER_EMAIL || 'demo@flowforge.local').toLowerCase();
    const password = process.env.DEMO_USER_PASSWORD || 'flowforge-local-demo';
    const sendMail = createMailer(rt.db, config);
    const auth = createAuth(rt.db, config, sendMail);
    let [account] = await rt.db.select({ id: user.id }).from(user).where(eq(user.email, email));
    if (!account) {
      const created = await auth.api.signUpEmail({ body: { email, password, name: 'Pessoa de demonstração' } });
      account = { id: created.user.id };
    }
    const services = { rt, config, sendMail, auth, queueCounts: async () => null };
    const [existing] = await rt.db.select().from(membership).where(eq(membership.userId, account.id));
    if (!existing) await createWorkspace(services, account.id, 'Demonstração');
    else if (existing.role === 'owner') await ensureDemoConnection(services, existing.workspaceId, account.id);
    console.log(`Conta local: ${email} (senha definida em DEMO_USER_PASSWORD).`);
  } finally {
    await close();
  }
}

main().catch((error: Error) => {
  console.error(`Falha ao preparar os dados: ${error.message}`);
  process.exit(1);
});
