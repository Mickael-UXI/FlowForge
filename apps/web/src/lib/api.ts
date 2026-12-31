import type { ApiError } from '@flowforge/engine';

export class ApiFailure extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    public readonly correlationId?: string,
  ) {
    super(message);
  }
}

let workspaceId = '';
let onAccessLost: (status: number) => void = () => {};

export function setWorkspace(id: string): void {
  workspaceId = id;
}
export const currentWorkspace = () => workspaceId;

/** Called when the session ends or access to the workspace is removed. */
export function setAccessLostHandler(handler: (status: number) => void): void {
  onAccessLost = handler;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** For work that belongs to one workspace even if another has been selected meanwhile. */
  workspace?: string;
}

/** A proxy or crash page is not JSON; the status still says what happened. */
function parseJson(text: string): unknown {
  try {
    return text ? (JSON.parse(text) as unknown) : null;
  } catch {
    return null;
  }
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const workspace = options.workspace ?? workspaceId;
  if (workspace) headers['x-workspace-id'] = workspace;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? 'GET',
      headers,
      signal: options.signal,
      cache: 'no-store',
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    throw new ApiFailure(0, 'network', 'Sem conexão com o servidor. Verifique se os serviços estão rodando.');
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  const data = parseJson(text);
  if (!response.ok) {
    const problem = (data ?? {}) as Partial<ApiError>;
    const code = problem.code ?? 'http_error';
    const lost = response.status === 401 || (response.status === 403 && code === 'forbidden');
    if (lost && path.startsWith('/v1/')) onAccessLost(response.status);
    const fallback = response.status >= 500 ? 'O servidor não respondeu como esperado.' : 'A requisição foi recusada.';
    throw new ApiFailure(response.status, code, problem.message ?? fallback, problem.details, problem.correlationId);
  }
  return data as T;
}

const AUTH_MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'E-mail ou senha incorretos.',
  USER_ALREADY_EXISTS: 'Já existe uma conta com esse e-mail.',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'Já existe uma conta com esse e-mail.',
  PASSWORD_TOO_SHORT: 'A senha precisa de pelo menos 10 caracteres.',
  PASSWORD_TOO_LONG: 'A senha pode ter no máximo 128 caracteres.',
  INVALID_EMAIL: 'Informe um e-mail válido.',
  INVALID_TOKEN: 'Este link não vale mais. Peça um novo.',
};

export async function authCall(path: string, body: Record<string, unknown>): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`/api/auth${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiFailure(0, 'network', 'Sem conexão com o servidor. Verifique se os serviços estão rodando.');
  }
  if (response.ok) return;
  const problem = (await response.json().catch(() => ({}))) as { code?: string };
  const code = problem.code ?? 'auth_error';
  const message =
    response.status === 429
      ? 'Muitas tentativas. Aguarde um minuto.'
      : (AUTH_MESSAGES[code] ?? 'Não foi possível concluir. Confira os dados e tente de novo.');
  throw new ApiFailure(response.status, code, message);
}
