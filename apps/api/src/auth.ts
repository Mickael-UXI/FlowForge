import { account, session, user, verification, type Database } from '@flowforge/db';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import type { ApiConfig } from './config';
import type { Mailer } from './mail';

const HOUR = 60 * 60;

/** Set by the HTTP layer on every authentication request. */
export const CLIENT_IP_HEADER = 'x-flowforge-client-ip';

export function createAuth(db: Database, config: ApiConfig, sendMail: Mailer) {
  return betterAuth({
    appName: 'FlowForge',
    baseURL: config.webUrl,
    basePath: '/api/auth',
    secret: config.authSecret,
    trustedOrigins: [config.webUrl],
    database: drizzleAdapter(db, { provider: 'pg', schema: { user, session, account, verification } }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: HOUR,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user: target, url }) => {
        await sendMail({
          to: target.email,
          subject: 'Redefinir sua senha do FlowForge',
          body: `Use o link abaixo em até 1 hora para criar uma nova senha:\n${url}\n\nSe você não pediu isso, ignore esta mensagem.`,
        });
      },
    },
    session: { expiresIn: 7 * 24 * HOUR, updateAge: 24 * HOUR },
    rateLimit: {
      enabled: config.authRateLimit,
      window: 60,
      max: 120,
      customRules: { '/sign-in/email': { window: 60, max: 10 }, '/request-password-reset': { window: 60, max: 5 } },
    },
    advanced: {
      cookiePrefix: 'flowforge',
      useSecureCookies: config.webUrl.startsWith('https://'),
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
