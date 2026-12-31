import { createHash, randomBytes } from 'node:crypto';
import { auditEvent, createId, invitation, membership, user, workspace } from '@flowforge/db';
import { ROLES, type AuditView, type InvitationView, type Me, type Member, type WorkspaceMembership } from '@flowforge/engine';
import { audit, DomainError, notFound } from '@flowforge/runtime';
import { and, asc, desc, eq, isNull, lt, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Access, Services } from '../context';
import { decodeCursor, encodeCursor } from '../cursor';
import { createWorkspace } from '../workspaces';

const INVITE_DAYS = 7;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const roleSchema = z.enum(ROLES);
const grantsSchema = z.object({ role: roleSchema, canPublish: z.boolean().default(false), canUseCredentials: z.boolean().default(false) });

export function teamRoutes(app: FastifyInstance, services: Services, access: Access) {
  const { rt, config, sendMail } = services;
  const db = rt.db;
  const routes = app.withTypeProvider<ZodTypeProvider>();

  const memberships = async (userId: string): Promise<WorkspaceMembership[]> => {
    const rows = await db
      .select({ membership, workspace })
      .from(membership)
      .innerJoin(workspace, eq(workspace.id, membership.workspaceId))
      .where(eq(membership.userId, userId))
      .orderBy(asc(membership.createdAt), asc(workspace.id));
    return rows.map((row) => ({
      id: row.workspace.id,
      name: row.workspace.name,
      role: row.membership.role,
      canPublish: row.membership.canPublish,
      canUseCredentials: row.membership.canUseCredentials,
      timezone: row.workspace.timezone,
      maskedKeys: row.workspace.settings.maskedKeys,
      retentionDays: row.workspace.settings.retentionDays,
      demoDismissed: row.workspace.settings.demoDismissed ?? false,
    }));
  };

  routes.get('/v1/me', async (request) => {
    const who = await access.actor(request);
    let spaces = await memberships(who.userId);
    if (!spaces.length) {
      await createWorkspace(services, who.userId, `Workspace de ${who.name.split(' ')[0]}`.slice(0, 60));
      spaces = await memberships(who.userId);
    }
    const response: Me = { user: { id: who.userId, name: who.name, email: who.email }, workspaces: spaces, demo: config.demo };
    return response;
  });

  routes.post('/v1/workspaces', { schema: { body: z.object({ name: z.string().trim().min(1).max(60) }) } }, async (request, reply) => {
    const who = await access.actor(request);
    const id = await createWorkspace(services, who.userId, request.body.name);
    return reply.status(201).send({ id });
  });

  routes.patch(
    '/v1/workspace',
    {
      schema: {
        body: z.object({
          name: z.string().trim().min(1).max(60).optional(),
          timezone: z.string().max(60).optional(),
          maskedKeys: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
          retentionDays: z.number().int().min(1).max(365).optional(),
          demoDismissed: z.boolean().optional(),
        }),
      },
    },
    async (request) => {
      const { demoDismissed, ...rest } = request.body;
      // Dismissing the guided demo is personal; everything else is administration.
      const onlyDismiss = Object.values(rest).every((value) => value === undefined);
      const member = await access.member(request, onlyDismiss ? 'view' : 'manage_workspace');
      const [current] = await db.select().from(workspace).where(eq(workspace.id, member.workspaceId));
      const settings = {
        ...current!.settings,
        ...(rest.maskedKeys ? { maskedKeys: rest.maskedKeys } : {}),
        ...(rest.retentionDays ? { retentionDays: rest.retentionDays } : {}),
        ...(demoDismissed === undefined ? {} : { demoDismissed }),
      };
      await db
        .update(workspace)
        .set({ settings, ...(rest.name ? { name: rest.name } : {}), ...(rest.timezone ? { timezone: rest.timezone } : {}) })
        .where(eq(workspace.id, member.workspaceId));
      if (!onlyDismiss) {
        await audit(db, rt.clock.now(), { ...member, action: 'workspace.updated', targetType: 'workspace', targetId: member.workspaceId });
      }
      return { ok: true };
    },
  );

  routes.get('/v1/members', async (request) => {
    const member = await access.member(request);
    const rows = await db
      .select({ membership, name: user.name, email: user.email })
      .from(membership)
      .innerJoin(user, eq(user.id, membership.userId))
      .where(eq(membership.workspaceId, member.workspaceId))
      .orderBy(asc(user.name));
    const items: Member[] = rows.map((row) => ({
      userId: row.membership.userId,
      name: row.name,
      email: row.email,
      role: row.membership.role,
      canPublish: row.membership.canPublish,
      canUseCredentials: row.membership.canUseCredentials,
    }));
    return { items };
  });

  const userParams = z.object({ userId: z.string() });

  const ensureAnotherOwner = async (workspaceId: string, userId: string) => {
    const owners = await db
      .select({ userId: membership.userId })
      .from(membership)
      .where(and(eq(membership.workspaceId, workspaceId), eq(membership.role, 'owner')));
    if (owners.length === 1 && owners[0]!.userId === userId) {
      throw new DomainError('last_owner', 'O workspace precisa de ao menos um proprietário.', 409);
    }
  };

  routes.patch('/v1/members/:userId', { schema: { params: userParams, body: grantsSchema } }, async (request) => {
    const member = await access.member(request, 'manage_team');
    const { userId } = request.params;
    if (request.body.role !== 'owner') await ensureAnotherOwner(member.workspaceId, userId);
    const updated = await db
      .update(membership)
      .set(request.body)
      .where(and(eq(membership.workspaceId, member.workspaceId), eq(membership.userId, userId)))
      .returning({ userId: membership.userId });
    if (!updated.length) throw notFound('Pessoa');
    await audit(db, rt.clock.now(), { ...member, action: 'member.updated', targetType: 'member', targetId: userId, targetLabel: request.body.role });
    return { ok: true };
  });

  routes.delete('/v1/members/:userId', { schema: { params: userParams } }, async (request, reply) => {
    const member = await access.member(request, 'manage_team');
    const { userId } = request.params;
    await ensureAnotherOwner(member.workspaceId, userId);
    await db.delete(membership).where(and(eq(membership.workspaceId, member.workspaceId), eq(membership.userId, userId)));
    await audit(db, rt.clock.now(), { ...member, action: 'member.removed', targetType: 'member', targetId: userId });
    return reply.status(204).send();
  });

  routes.get('/v1/invitations', async (request) => {
    const member = await access.member(request, 'manage_team');
    const rows = await db
      .select()
      .from(invitation)
      .where(eq(invitation.workspaceId, member.workspaceId))
      .orderBy(desc(invitation.createdAt))
      .limit(50);
    const now = rt.clock.now();
    const items: InvitationView[] = rows.map((row) => ({
      id: row.id,
      email: row.email,
      role: row.role,
      expiresAt: row.expiresAt.toISOString(),
      status: row.acceptedAt ? 'accepted' : row.revokedAt ? 'revoked' : row.expiresAt < now ? 'expired' : 'pending',
    }));
    return { items };
  });

  routes.post('/v1/invitations', { schema: { body: grantsSchema.extend({ email: z.email().max(200) }) } }, async (request, reply) => {
    const member = await access.member(request, 'manage_team');
    const token = randomBytes(32).toString('base64url');
    const id = createId('inv');
    const email = request.body.email.toLowerCase();
    await db.insert(invitation).values({
      ...request.body,
      id,
      email,
      workspaceId: member.workspaceId,
      tokenHash: hashToken(token),
      expiresAt: new Date(rt.clock.now().getTime() + INVITE_DAYS * 86_400_000),
      createdAt: rt.clock.now(),
    });
    const link = `${config.webUrl}/invite?token=${token}`;
    await sendMail({
      to: email,
      subject: `${member.name} convidou você para o FlowForge`,
      body: `Entre ou crie sua conta com este e-mail e aceite o convite em até ${INVITE_DAYS} dias:\n${link}`,
    });
    await audit(db, rt.clock.now(), { ...member, action: 'member.invited', targetType: 'member', targetId: id, targetLabel: request.body.role });
    // Without SMTP (local demo) the person who invited can hand over the link.
    return reply.status(201).send({ id, ...(config.demo && !config.smtpUrl ? { localLink: link } : {}) });
  });

  routes.delete('/v1/invitations/:id', { schema: { params: z.object({ id: z.string() }) } }, async (request, reply) => {
    const member = await access.member(request, 'manage_team');
    await db
      .update(invitation)
      .set({ revokedAt: rt.clock.now() })
      .where(and(eq(invitation.id, request.params.id), eq(invitation.workspaceId, member.workspaceId), isNull(invitation.acceptedAt)));
    return reply.status(204).send();
  });

  routes.post('/v1/invitations/accept', { schema: { body: z.object({ token: z.string().min(20).max(100) }) } }, async (request) => {
    const who = await access.actor(request);
    const invalid = () => new DomainError('invalid_invitation', 'Convite inválido, vencido ou enviado para outro e-mail.', 400);
    return db.transaction(async (tx) => {
      const [found] = await tx.select().from(invitation).where(eq(invitation.tokenHash, hashToken(request.body.token))).for('update');
      if (!found || found.revokedAt || found.acceptedAt || found.expiresAt < rt.clock.now() || found.email !== who.email.toLowerCase()) {
        throw invalid();
      }
      await tx
        .insert(membership)
        .values({ workspaceId: found.workspaceId, userId: who.userId, role: found.role, canPublish: found.canPublish, canUseCredentials: found.canUseCredentials })
        .onConflictDoNothing();
      await tx.update(invitation).set({ acceptedAt: rt.clock.now() }).where(eq(invitation.id, found.id));
      await audit(tx, rt.clock.now(), { workspaceId: found.workspaceId, userId: who.userId, action: 'member.joined', targetType: 'member', targetId: who.userId });
      return { workspaceId: found.workspaceId };
    });
  });

  routes.get(
    '/v1/audit',
    { schema: { querystring: z.object({ cursor: z.string().optional(), limit: z.coerce.number().int().min(1).max(100).default(30), workspace: z.string().optional() }) } },
    async (request) => {
      const member = await access.member(request);
      if (member.grants.role !== 'owner') access.require(member, 'manage_workspace');
      const { limit } = request.query;
      const cursor = decodeCursor(request.query.cursor);
      const rows = await db
        .select()
        .from(auditEvent)
        .where(
          and(
            eq(auditEvent.workspaceId, member.workspaceId),
            cursor ? or(lt(auditEvent.createdAt, cursor.at), and(eq(auditEvent.createdAt, cursor.at), lt(auditEvent.id, cursor.id))) : undefined,
          ),
        )
        .orderBy(desc(auditEvent.createdAt), desc(auditEvent.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const items: AuditView[] = page.map((row) => ({
        id: row.id,
        actorName: row.actorName,
        action: row.action,
        targetType: row.targetType,
        targetId: row.targetId,
        targetLabel: row.targetLabel,
        version: row.version,
        result: row.result,
        createdAt: row.createdAt.toISOString(),
      }));
      return { items, nextCursor: rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null };
    },
  );
}
