export const ROLES = ['owner', 'editor', 'operator', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Proprietário',
  editor: 'Editor',
  operator: 'Operador',
  viewer: 'Leitor',
};

export interface Grants {
  role: Role;
  /** Explicit permission to use stored credentials in real calls. */
  canUseCredentials: boolean;
  /** Explicit permission to publish to production. */
  canPublish: boolean;
}

export type Capability =
  | 'view'
  | 'edit'
  | 'test'
  | 'publish'
  | 'operate'
  | 'use_credentials'
  | 'manage_connections'
  | 'manage_team'
  | 'manage_workspace';

export function can(grants: Grants, capability: Capability): boolean {
  const { role } = grants;
  if (role === 'owner') return true;
  switch (capability) {
    case 'view':
      return true;
    case 'edit':
    case 'test':
      return role === 'editor';
    case 'operate':
      return role === 'operator';
    case 'publish':
      return role !== 'viewer' && grants.canPublish;
    case 'use_credentials':
      return role !== 'viewer' && grants.canUseCredentials;
    case 'manage_connections':
    case 'manage_team':
    case 'manage_workspace':
      return false;
  }
}
