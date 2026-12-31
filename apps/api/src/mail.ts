import { createId, mailMessage, type Database } from '@flowforge/db';
import nodemailer from 'nodemailer';
import type { ApiConfig } from './config';

export interface Mail {
  to: string;
  subject: string;
  body: string;
}

/** Sends through SMTP when configured; otherwise keeps a local mailbox. */
export function createMailer(db: Database, config: ApiConfig) {
  const transport = config.smtpUrl ? nodemailer.createTransport(config.smtpUrl) : null;
  return async (mail: Mail) => {
    if (transport) {
      await transport.sendMail({ from: config.smtpFrom, to: mail.to, subject: mail.subject, text: mail.body });
      return;
    }
    await db.insert(mailMessage).values({ id: createId('eml'), recipient: mail.to, subject: mail.subject, body: mail.body });
    // Local development only: the message (and its link) goes to the console.
    if (config.demo) console.log(`[caixa local] para ${mail.to}: ${mail.subject}\n${mail.body}`);
  };
}

export type Mailer = ReturnType<typeof createMailer>;
