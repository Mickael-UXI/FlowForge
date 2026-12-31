import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { connectorSettingsFromEnv, createVault } from '@flowforge/connectors';
import { connectDatabase } from '@flowforge/db';
import { createRuntime } from './context';

export function requireEnv(name: string, env: NodeJS.ProcessEnv = process.env): string {
  const value = env[name];
  if (!value) throw new Error(`Defina ${name} no arquivo .env (rode pnpm setup:local).`);
  return value;
}

/** Wires the services from the environment, for processes and scripts. */
export function runtimeFromEnv(component: string, env: NodeJS.ProcessEnv = process.env) {
  const { db, close } = connectDatabase(requireEnv('DATABASE_URL', env));
  const rt = createRuntime({
    db,
    vault: createVault(env.FLOWFORGE_SECRET_KEY),
    connectors: connectorSettingsFromEnv(env),
    instanceId: `${component}:${hostname()}:${process.pid}:${randomBytes(3).toString('hex')}`,
  });
  return { rt, close };
}
