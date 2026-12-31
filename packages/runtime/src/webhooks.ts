import { createHash } from 'node:crypto';
import { verifyWebhook } from '@flowforge/connectors';
import { createId, triggerBinding, triggerDelivery, workflow, workflowVersion } from '@flowforge/db';
import { checkInput, LIMITS, type JsonObject } from '@flowforge/engine';
import { and, eq } from 'drizzle-orm';
import type { Runtime } from './context';
import { insertRun } from './runs';
import { openWebhookSecret } from './workflows';

export interface WebhookResponse {
  status: 200 | 202 | 400 | 401 | 404 | 409 | 413;
  body: Record<string, unknown>;
}

const refuse = (status: WebhookResponse['status'], code: string, message: string): WebhookResponse => ({
  status,
  body: { code, message },
});

/** Verifies before accepting, and creates at most one run per event id. */
export async function receiveWebhook(
  rt: Runtime,
  request: { publicId: string; headers: Record<string, unknown>; rawBody: string },
): Promise<WebhookResponse> {
  const [binding] = await rt.db
    .select()
    .from(triggerBinding)
    .where(and(eq(triggerBinding.publicId, request.publicId), eq(triggerBinding.kind, 'webhook')));
  if (!binding) return refuse(404, 'not_found', 'Endereço de evento desconhecido.');
  if (Buffer.byteLength(request.rawBody) > LIMITS.maxWebhookBytes) {
    return refuse(413, 'too_large', `O corpo passa de ${LIMITS.maxWebhookBytes / 1024} KB.`);
  }
  const check = verifyWebhook({
    secret: openWebhookSecret(rt, binding),
    headers: request.headers,
    rawBody: request.rawBody,
    now: rt.clock.now(),
  });
  if (!check.ok) return refuse(401, `signature_${check.reason}`, 'Assinatura ausente, vencida ou inválida.');

  let payload: unknown;
  try {
    payload = JSON.parse(request.rawBody);
  } catch {
    return refuse(400, 'invalid_json', 'O corpo não é um JSON válido.');
  }
  const input = checkInput(payload, LIMITS.maxWebhookBytes);
  if (!input.ok) return refuse(400, 'invalid_input', input.reason);
  const bodyHash = createHash('sha256').update(request.rawBody).digest('hex');
  const delivery = and(
    eq(triggerDelivery.workspaceId, binding.workspaceId),
    eq(triggerDelivery.bindingId, binding.id),
    eq(triggerDelivery.eventId, check.eventId),
  );

  return rt.db.transaction(async (tx): Promise<WebhookResponse> => {
    const repeated = async (): Promise<WebhookResponse | null> => {
      const [existing] = await tx.select().from(triggerDelivery).where(delivery);
      if (!existing) return null;
      if (existing.bodyHash !== bodyHash) return refuse(409, 'event_conflict', 'Esse identificador de evento já foi usado com outro conteúdo.');
      return { status: 200, body: { duplicate: true, runId: existing.runId } };
    };
    const before = await repeated();
    if (before) return before;

    const [flow] = await tx.select().from(workflow).where(eq(workflow.id, binding.workflowId));
    if (!binding.active || !flow || flow.deletedAt || flow.status !== 'active' || !flow.activeVersionId) {
      return refuse(409, 'flow_inactive', 'O fluxo não está ativo; o evento não foi aceito.');
    }
    const inserted = await tx
      .insert(triggerDelivery)
      .values({ id: createId('dlv'), workspaceId: binding.workspaceId, bindingId: binding.id, eventId: check.eventId, bodyHash, receivedAt: rt.clock.now() })
      .onConflictDoNothing()
      .returning({ id: triggerDelivery.id });
    // A concurrent delivery of the same event won the race and has committed.
    if (!inserted.length) return (await repeated())!;

    const [version] = await tx.select().from(workflowVersion).where(eq(workflowVersion.id, flow.activeVersionId));
    const created = await insertRun(rt, tx, {
      workspaceId: binding.workspaceId,
      workflowId: flow.id,
      versionId: version!.id,
      versionNumber: version!.number,
      snapshot: version!.document,
      mode: 'live',
      triggerKind: 'webhook',
      input: payload as JsonObject,
      intentKey: `webhook:${binding.id}:${check.eventId}`,
    });
    await tx.update(triggerDelivery).set({ runId: created.runId }).where(eq(triggerDelivery.id, inserted[0]!.id));
    return { status: 202, body: { runId: created.runId, duplicate: false } };
  });
}
