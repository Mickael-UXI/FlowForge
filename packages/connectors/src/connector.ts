import type { HttpRequestSpec } from '@flowforge/engine';
import { LIMITS } from '@flowforge/engine';
import { buildTargetUrl, checkBaseUrl, publicOnlyLookup } from './egress';
import { sendHttp, type HttpResult } from './http';

/** Logical host of the bundled demo service; it is not a network exception. */
export const DEMO_BASE_URL = 'https://demo.local';

export interface ConnectorSettings {
  /** Set only in development or test with FLOWFORGE_DEMO=1. */
  demoServiceUrl: string | undefined;
  allowlist: string[];
}

export function connectorSettingsFromEnv(env: NodeJS.ProcessEnv = process.env): ConnectorSettings {
  const demo = env.FLOWFORGE_DEMO === '1' && env.NODE_ENV !== 'production';
  return {
    demoServiceUrl: demo ? env.DEMO_SERVICE_URL || 'http://127.0.0.1:4100' : undefined,
    allowlist: (env.FLOWFORGE_EGRESS_ALLOWLIST ?? '')
      .split(',')
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
  };
}

export interface ConnectionInfo {
  baseUrl: string;
  authType: 'none' | 'header' | 'bearer';
  headerName: string | null;
  publicHeaders: Record<string, string>;
  supportsIdempotency: boolean;
  isDemo: boolean;
}

export interface ConnectorCall {
  connection: ConnectionInfo;
  secret: string | null;
  request: Pick<HttpRequestSpec, 'method' | 'path' | 'query' | 'headers' | 'body' | 'timeoutMs'>;
  /** Stable per logical effect: the same for every attempt. */
  idempotencyKey: string;
  demo?: { scenario: string; runKey: string };
  signal?: AbortSignal;
}

export class ConnectorConfigError extends Error {}

function targetUrl(base: string, request: ConnectorCall['request']) {
  try {
    return buildTargetUrl(base, request.path, request.query);
  } catch (error) {
    throw new ConnectorConfigError((error as Error).message);
  }
}

function target(connection: ConnectionInfo, settings: ConnectorSettings) {
  if (connection.isDemo) {
    if (!settings.demoServiceUrl) {
      throw new ConnectorConfigError('A conexão de demonstração só funciona no ambiente local com FLOWFORGE_DEMO=1.');
    }
    return { base: settings.demoServiceUrl, lookup: undefined };
  }
  const check = checkBaseUrl(connection.baseUrl, settings.allowlist);
  if (!check.ok) throw new ConnectorConfigError(check.reason);
  return { base: check.url.toString(), lookup: publicOnlyLookup };
}

const RESERVED_HEADERS = /^(authorization|cookie|host|content-length|content-type|idempotency-key)$/i;

export function buildHeaders(call: ConnectorCall): Record<string, string> {
  const { connection, secret, request } = call;
  const headers: Record<string, string> = { 'user-agent': 'FlowForge/0.1', accept: 'application/json' };
  for (const [name, value] of Object.entries({ ...connection.publicHeaders, ...request.headers })) {
    if (!RESERVED_HEADERS.test(name)) headers[name.toLowerCase()] = value;
  }
  if (connection.authType !== 'none') {
    if (!secret) throw new ConnectorConfigError('A credencial desta conexão está ausente ou foi revogada.');
    if (connection.authType === 'bearer') headers.authorization = `Bearer ${secret}`;
    else headers[(connection.headerName || 'x-api-key').toLowerCase()] = secret;
  }
  if (request.body) headers['content-type'] = 'application/json';
  if (connection.supportsIdempotency && request.method !== 'GET') headers['idempotency-key'] = call.idempotencyKey;
  if (connection.isDemo && call.demo) {
    headers['x-demo-scenario'] = call.demo.scenario;
    headers['x-demo-run'] = call.demo.runKey;
  }
  return headers;
}

export async function callConnector(call: ConnectorCall, settings: ConnectorSettings): Promise<HttpResult> {
  const { base, lookup } = target(call.connection, settings);
  const { request } = call;
  return sendHttp({
    url: targetUrl(base, request),
    method: request.method,
    headers: buildHeaders(call),
    ...(request.body ? { body: JSON.stringify(request.body) } : {}),
    timeoutMs: request.timeoutMs,
    maxResponseBytes: LIMITS.maxResponseBytes,
    ...(lookup ? { lookup } : {}),
    ...(call.signal ? { signal: call.signal } : {}),
  });
}

/**
 * Asks a provider whether an effect with this key already happened. Only the
 * demo service offers it; `undefined` means "cannot be known".
 */
export async function lookupEffect(
  call: ConnectorCall,
  settings: ConnectorSettings,
): Promise<{ found: boolean; response?: unknown } | undefined> {
  if (!call.connection.isDemo || !settings.demoServiceUrl) return undefined;
  const result = await sendHttp({
    url: new URL(`/efeitos/${encodeURIComponent(call.idempotencyKey)}`, settings.demoServiceUrl),
    method: 'GET',
    headers: buildHeaders({ ...call, request: { ...call.request, method: 'GET', body: undefined } }),
    timeoutMs: call.request.timeoutMs,
    maxResponseBytes: LIMITS.maxResponseBytes,
  });
  if (result.transport !== 'response' || result.status !== 200) return undefined;
  const body = result.body as { found?: unknown; response?: unknown } | null;
  if (typeof body?.found !== 'boolean') return undefined;
  return { found: body.found, response: body.response };
}

/** Request shown in the editor before a test, with the credential hidden. */
export function previewRequest(call: ConnectorCall, settings: ConnectorSettings) {
  const base = call.connection.isDemo ? DEMO_BASE_URL : call.connection.baseUrl;
  if (!call.connection.isDemo) target(call.connection, settings);
  const headers = buildHeaders({ ...call, secret: call.connection.authType === 'none' ? null : '••••••' });
  return {
    method: call.request.method,
    url: buildTargetUrl(base, call.request.path, call.request.query).toString(),
    headers,
    body: call.request.body ?? null,
  };
}
