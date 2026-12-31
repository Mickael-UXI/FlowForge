import { requireEnv } from '@flowforge/runtime';

export interface ApiConfig {
  webUrl: string;
  port: number;
  host: string;
  authSecret: string;
  demo: boolean;
  production: boolean;
  smtpUrl: string | undefined;
  smtpFrom: string;
  authRateLimit: boolean;
  /** Addresses of reverse proxies whose X-Forwarded-For can be believed. */
  trustedProxies?: string | undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const production = env.NODE_ENV === 'production';
  return {
    webUrl: (env.WEB_URL || 'http://localhost:3000').replace(/\/$/, ''),
    port: Number(env.API_PORT || 4000),
    host: env.API_HOST || '127.0.0.1',
    authSecret: requireEnv('BETTER_AUTH_SECRET', env),
    demo: env.FLOWFORGE_DEMO === '1' && !production,
    production,
    smtpUrl: env.SMTP_URL || undefined,
    smtpFrom: env.SMTP_FROM || 'FlowForge <no-reply@localhost>',
    authRateLimit: env.FLOWFORGE_AUTH_RATE_LIMIT !== '0',
    trustedProxies: env.FLOWFORGE_TRUSTED_PROXIES || undefined,
  };
}
