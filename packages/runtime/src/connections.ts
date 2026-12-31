import { checkBaseUrl, DEMO_BASE_URL, type ConnectionInfo } from '@flowforge/connectors';
import { connection, createId, secretVersion, type ConnectionRef, type Executor } from '@flowforge/db';
import type { FlowDocument } from '@flowforge/engine';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { audit } from './audit';
import type { Runtime } from './context';
import { DomainError, notFound } from './errors';

type ConnectionRow = typeof connection.$inferSelect;

export interface ConnectionView {
  id: string;
  key: string;
  name: string;
  baseUrl: string;
  authType: 'none' | 'header' | 'bearer';
  headerName: string | null;
  publicHeaders: Record<string, string>;
  supportsIdempotency: boolean;
  status: 'ready' | 'pending' | 'revoked';
  isDemo: boolean;
  secretChangedAt: string | null;
  lastTestedAt: string | null;
}

export interface NewConnection {
  workspaceId: string;
  userId?: string;
  key: string;
  name: string;
  baseUrl: string;
  authType?: 'none' | 'header' | 'bearer';
  headerName?: string;
  secret?: string;
  publicHeaders?: Record<string, string>;
  supportsIdempotency?: boolean;
  isDemo?: boolean;
}

const secretContext = (workspaceId: string, connectionId: string) => `${workspaceId}:${connectionId}`;
const SENSITIVE_HEADER = /authorization|cookie|token|secret|api[-_]?key/i;

async function toView(db: Executor, row: ConnectionRow): Promise<ConnectionView> {
  const [secret] = row.currentSecretId
    ? await db.select({ createdAt: secretVersion.createdAt }).from(secretVersion).where(eq(secretVersion.id, row.currentSecretId))
    : [];
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    baseUrl: row.baseUrl,
    authType: row.authType,
    headerName: row.headerName,
    publicHeaders: row.publicHeaders,
    supportsIdempotency: row.supportsIdempotency,
    status: row.status,
    isDemo: row.isDemo,
    secretChangedAt: secret?.createdAt.toISOString() ?? null,
    lastTestedAt: row.lastTestedAt?.toISOString() ?? null,
  };
}

async function findRow(db: Executor, workspaceId: string, key: string): Promise<ConnectionRow | undefined> {
  const [row] = await db
    .select()
    .from(connection)
    .where(and(eq(connection.workspaceId, workspaceId), eq(connection.key, key)));
  return row;
}

async function storeSecret(rt: Runtime, db: Executor, workspaceId: string, connectionId: string, secret: string) {
  const id = createId('sec');
  const sealed = rt.vault.seal(secret, secretContext(workspaceId, connectionId));
  await db.insert(secretVersion).values({ id, workspaceId, connectionId, ...sealed, createdAt: rt.clock.now() });
  await db
    .update(connection)
    .set({ currentSecretId: id, status: 'ready', updatedAt: rt.clock.now() })
    .where(eq(connection.id, connectionId));
}

export async function createConnection(rt: Runtime, input: NewConnection): Promise<ConnectionView> {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(input.key)) {
    throw new DomainError('invalid_key', 'A chave usa letras minúsculas, números e hífen (até 40).');
  }
  if (!input.isDemo) {
    const check = checkBaseUrl(input.baseUrl, rt.connectors.allowlist);
    if (!check.ok) throw new DomainError('invalid_base_url', check.reason);
  }
  if (Object.keys(input.publicHeaders ?? {}).some((name) => SENSITIVE_HEADER.test(name))) {
    throw new DomainError('secret_in_public_header', 'Cabeçalhos públicos não podem carregar credenciais.');
  }
  if (await findRow(rt.db, input.workspaceId, input.key)) {
    throw new DomainError('duplicate_key', 'Já existe uma conexão com essa chave.', 409);
  }
  const id = createId('con');
  const authType = input.authType ?? 'none';
  await rt.db.transaction(async (tx) => {
    await tx.insert(connection).values({
      id,
      workspaceId: input.workspaceId,
      key: input.key,
      name: input.name,
      baseUrl: input.isDemo ? DEMO_BASE_URL : input.baseUrl,
      authType,
      headerName: authType === 'header' ? input.headerName || 'x-api-key' : null,
      publicHeaders: input.publicHeaders ?? {},
      supportsIdempotency: input.supportsIdempotency ?? false,
      status: authType === 'none' ? 'ready' : 'pending',
      isDemo: input.isDemo ?? false,
      createdAt: rt.clock.now(),
      updatedAt: rt.clock.now(),
    });
    if (authType !== 'none' && input.secret) await storeSecret(rt, tx, input.workspaceId, id, input.secret);
    await audit(tx, rt.clock.now(), {
      workspaceId: input.workspaceId,
      userId: input.userId ?? null,
      action: 'connection.created',
      targetType: 'connection',
      targetId: id,
      targetLabel: input.name,
    });
  });
  return toView(rt.db, (await findRow(rt.db, input.workspaceId, input.key))!);
}

interface KeyScope {
  workspaceId: string;
  userId: string;
  key: string;
}

export async function rotateSecret(rt: Runtime, input: KeyScope & { secret: string }): Promise<ConnectionView> {
  const row = await findRow(rt.db, input.workspaceId, input.key);
  if (!row) throw notFound('Conexão');
  if (row.authType === 'none') throw new DomainError('no_auth', 'Esta conexão não usa credencial.');
  await rt.db.transaction(async (tx) => {
    await storeSecret(rt, tx, input.workspaceId, row.id, input.secret);
    await audit(tx, rt.clock.now(), { ...input, action: 'connection.secret_rotated', targetType: 'connection', targetId: row.id, targetLabel: row.name });
  });
  return toView(rt.db, (await findRow(rt.db, input.workspaceId, input.key))!);
}

export async function revokeConnection(rt: Runtime, input: KeyScope): Promise<ConnectionView> {
  const row = await findRow(rt.db, input.workspaceId, input.key);
  if (!row) throw notFound('Conexão');
  await rt.db.transaction(async (tx) => {
    const now = rt.clock.now();
    await tx
      .update(secretVersion)
      .set({ revokedAt: now })
      .where(and(eq(secretVersion.connectionId, row.id), isNull(secretVersion.revokedAt)));
    await tx.update(connection).set({ status: 'revoked', currentSecretId: null, updatedAt: now }).where(eq(connection.id, row.id));
    await audit(tx, now, { ...input, action: 'connection.revoked', targetType: 'connection', targetId: row.id, targetLabel: row.name });
  });
  return toView(rt.db, (await findRow(rt.db, input.workspaceId, input.key))!);
}

export async function listConnections(rt: Runtime, workspaceId: string): Promise<ConnectionView[]> {
  const rows = await rt.db.select().from(connection).where(eq(connection.workspaceId, workspaceId)).orderBy(asc(connection.name));
  return Promise.all(rows.map((row) => toView(rt.db, row)));
}

export function connectionKeys(document: FlowDocument): string[] {
  const keys = document.nodes
    .filter((node) => node.type === 'action.http' && typeof node.config.connectionKey === 'string')
    .map((node) => node.config.connectionKey as string);
  return [...new Set(keys)];
}

/** Fixes which connection and credential version an execution will use. */
export async function captureConnectionRefs(db: Executor, workspaceId: string, document: FlowDocument) {
  const refs: Record<string, ConnectionRef> = {};
  for (const key of connectionKeys(document)) {
    const row = await findRow(db, workspaceId, key);
    if (row) refs[key] = { connectionId: row.id, secretId: row.currentSecretId };
  }
  return refs;
}

export type ResolvedConnection =
  | { ok: true; connectionId: string; connection: ConnectionInfo; secret: string | null }
  | { ok: false; message: string };

export async function resolveConnection(
  rt: Runtime,
  workspaceId: string,
  ref: ConnectionRef | undefined,
  key: string,
): Promise<ResolvedConnection> {
  const fail = (message: string): ResolvedConnection => ({ ok: false, message });
  if (!ref) return fail(`A conexão "${key}" não existe neste workspace.`);
  const [row] = await rt.db
    .select()
    .from(connection)
    .where(and(eq(connection.id, ref.connectionId), eq(connection.workspaceId, workspaceId)));
  if (!row) return fail(`A conexão "${key}" foi removida.`);
  if (row.status === 'revoked') return fail(`A credencial da conexão "${row.name}" foi revogada.`);
  let secret: string | null = null;
  if (row.authType !== 'none') {
    const [version] = ref.secretId ? await rt.db.select().from(secretVersion).where(eq(secretVersion.id, ref.secretId)) : [];
    if (!version) return fail(`A conexão "${row.name}" está com a configuração pendente: falta a credencial.`);
    if (version.revokedAt) return fail(`A credencial da conexão "${row.name}" foi revogada.`);
    secret = rt.vault.open(version, secretContext(workspaceId, row.id));
  }
  return { ok: true, connectionId: row.id, connection: row, secret };
}
