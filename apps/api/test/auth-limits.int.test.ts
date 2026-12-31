import { randomBytes } from 'node:crypto';
import { createVault } from '@flowforge/connectors';
import { connectDatabase, migrateDatabase } from '@flowforge/db';
import { createRuntime } from '@flowforge/runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { createAuth } from '../src/auth';
import type { ApiConfig } from '../src/config';
import { createMailer } from '../src/mail';

const ORIGIN = 'http://localhost:3000';
const config: ApiConfig = {
  webUrl: ORIGIN,
  port: 0,
  host: '127.0.0.1',
  authSecret: randomBytes(32).toString('base64'),
  demo: false,
  production: false,
  smtpUrl: undefined,
  smtpFrom: 'test@localhost',
  authRateLimit: true,
};

const handle = connectDatabase(process.env.TEST_DATABASE_URL || 'postgres://flowforge:flowforge@127.0.0.1:5432/flowforge_test');

beforeAll(async () => {
  await migrateDatabase(handle.db);
});
afterAll(async () => {
  await handle.close();
});

describe('login attempt limit', () => {
  it('holds when a client forges the address it comes from', async () => {
    const rt = createRuntime({
      db: handle.db,
      vault: createVault(randomBytes(32).toString('base64')),
      connectors: { demoServiceUrl: '', allowlist: [] },
      instanceId: 'auth-limit-test',
    });
    const sendMail = createMailer(handle.db, config);
    const app = await buildApp({ rt, config, sendMail, auth: createAuth(handle.db, config, sendMail), queueCounts: async () => null });
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers: { origin: ORIGIN, 'x-forwarded-for': `203.0.113.${attempt}` },
        payload: { email: 'ninguem@example.com', password: 'senha-errada-123' },
      });
      statuses.push(response.statusCode);
    }
    await app.close();
    expect(statuses[0]).toBe(401);
    expect(statuses.at(-1)).toBe(429);
  });
});
