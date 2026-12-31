import { createHmac, timingSafeEqual } from 'node:crypto';

export const WEBHOOK_HEADERS = {
  eventId: 'x-flowforge-event-id',
  timestamp: 'x-flowforge-timestamp',
  signature: 'x-flowforge-signature',
} as const;

export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

export function signWebhook(secret: string, timestamp: string, eventId: string, rawBody: string): string {
  return `v1=${createHmac('sha256', secret).update(`${timestamp}.${eventId}.${rawBody}`).digest('hex')}`;
}

export type SignatureCheck = { ok: true; eventId: string } | { ok: false; reason: 'missing' | 'expired' | 'invalid' };

export function verifyWebhook(input: {
  secret: string;
  headers: Record<string, unknown>;
  rawBody: string;
  now: Date;
}): SignatureCheck {
  const header = (name: string) => {
    const value = input.headers[name];
    return typeof value === 'string' ? value : '';
  };
  const eventId = header(WEBHOOK_HEADERS.eventId);
  const timestamp = header(WEBHOOK_HEADERS.timestamp);
  const signature = header(WEBHOOK_HEADERS.signature);
  if (!/^[A-Za-z0-9._:-]{1,120}$/.test(eventId) || !/^\d{1,12}$/.test(timestamp) || !signature) {
    return { ok: false, reason: 'missing' };
  }
  const age = Math.abs(input.now.getTime() / 1000 - Number(timestamp));
  if (age > WEBHOOK_TOLERANCE_SECONDS) return { ok: false, reason: 'expired' };
  const expected = Buffer.from(signWebhook(input.secret, timestamp, eventId, input.rawBody));
  const received = Buffer.from(signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return { ok: false, reason: 'invalid' };
  return { ok: true, eventId };
}
