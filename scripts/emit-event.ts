/**
 * Stands in for an external system: signs a JSON body the way the webhook
 * expects and posts it.
 *
 * Usage: pnpm emit <webhook-url> <secret> [payload.json] [event-id]
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { signWebhook } from '../packages/connectors/src/index';

const SAMPLE = '{"pedidoId":"P-1042","totalCentavos":50000,"canal":"loja"}';

async function main() {
  const [url, secret, file, givenId] = process.argv.slice(2);
  if (!url || !secret) throw new Error('Uso: pnpm emit <endereço-do-webhook> <segredo> [corpo.json] [id-do-evento]');
  const body = file ? await readFile(file, 'utf8') : SAMPLE;
  const eventId = givenId ?? `evt-${randomUUID()}`;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-flowforge-event-id': eventId,
      'x-flowforge-timestamp': timestamp,
      'x-flowforge-signature': signWebhook(secret, timestamp, eventId, body),
    },
    body,
  });
  console.log(`Evento ${eventId}: HTTP ${response.status} ${await response.text()}`);
  if (!response.ok) process.exitCode = 1;
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
