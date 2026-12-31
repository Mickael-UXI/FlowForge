import { membership, workspace } from '@flowforge/db';
import { can, type Capability, type Grants } from '@flowforge/engine';
import { DomainError, type Runtime } from '@flowforge/runtime';
import { fromNodeHeaders } from 'better-auth/node';
import { and, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { Auth } from './auth';
import type { ApiConfig } from './config';
import type { Mailer } from './mail';

export interface Actor {
  userId: string;
  name: string;
  email: string;
}

export interface MemberContext extends Actor {
  workspaceId: string;
  grants: Grants;
}

export interface Services {
  rt: Runtime;
  auth: Auth;
  config: ApiConfig;
  sendMail: Mailer;
  queueCounts: () => Promise<{ waiting: number; active: number; failed: number } | null>;
}

export function createAccess(services: Services) {
  const actor = async (request: FastifyRequest): Promise<Actor> => {
    const found = await services.auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!found) throw new DomainError('unauthenticated', 'Entre na sua conta para continuar.', 401);
    return { userId: found.user.id, name: found.user.name, email: found.user.email };
  };

  const membershipOf = async (userId: string, workspaceId: string) => {
    const [row] = await services.rt.db
      .select({ membership, workspace })
      .from(membership)
      .innerJoin(workspace, eq(workspace.id, membership.workspaceId))
      .where(and(eq(membership.userId, userId), eq(membership.workspaceId, workspaceId)));
    return row;
  };

  /** Every workspace route goes through here: session, membership, permission. */
  const member = async (request: FastifyRequest, capability: Capability = 'view'): Promise<MemberContext> => {
    const who = await actor(request);
    const query = request.query as { workspace?: unknown } | undefined;
    const header = request.headers['x-workspace-id'];
    const workspaceId = typeof header === 'string' ? header : typeof query?.workspace === 'string' ? query.workspace : '';
    const row = workspaceId ? await membershipOf(who.userId, workspaceId) : undefined;
    if (!row) throw new DomainError('forbidden', 'Você não tem acesso a este workspace.', 403);
    const context: MemberContext = {
      ...who,
      workspaceId,
      grants: { role: row.membership.role, canPublish: row.membership.canPublish, canUseCredentials: row.membership.canUseCredentials },
    };
    require(context, capability);
    return context;
  };

  const require = (context: MemberContext, capability: Capability) => {
    if (!can(context.grants, capability)) {
      throw new DomainError('forbidden', 'Seu papel neste workspace não permite essa ação.', 403, { capability });
    }
  };

  return { actor, member, membershipOf, require };
}

export type Access = ReturnType<typeof createAccess>;
