import { applyMap, evaluateCondition, selectCase } from './conditions';
import { LIMITS } from './limits';
import { getPath } from './paths';
import { CONFIG_SCHEMAS, checkConfig, type NodeConfig } from './schema';
import { DEFAULT_RETRY } from './retry';
import type { ErrorClass, FlowNode, HttpMethod, Json, JsonObject, NodeType } from './types';

export interface HttpRequestSpec {
  connectionKey: string;
  method: HttpMethod;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body?: JsonObject;
  as: string;
  timeoutMs: number;
  maxAttempts: number;
  baseDelayMs: number;
}

type Detail = Record<string, unknown>;

export type StepOutcome =
  | { kind: 'route'; port: string; data: JsonObject; detail: Detail }
  | { kind: 'wait'; seconds: number; data: JsonObject; detail: Detail }
  | { kind: 'record'; list: string; value: JsonObject; data: JsonObject; detail: Detail }
  | { kind: 'http'; request: HttpRequestSpec; data: JsonObject; detail: Detail }
  | { kind: 'fail'; errorClass: ErrorClass; message: string; detail: Detail };

const parse = <T extends NodeType>(type: T, config: unknown) => CONFIG_SCHEMAS[type].parse(config) as NodeConfig<T>;

function buildRequest(config: NodeConfig<'action.http'>, data: JsonObject) {
  const query: Record<string, string> = {};
  const missing: string[] = [];
  for (const [key, path] of Object.entries(config.query ?? {})) {
    const { found, value } = getPath(data, path);
    if (!found) missing.push(path);
    else query[key] = typeof value === 'string' ? value : JSON.stringify(value);
  }
  let body: JsonObject | undefined;
  if (config.body && config.method !== 'GET' && config.method !== 'DELETE') {
    const mapped = applyMap(data, config.body);
    body = mapped.output;
    missing.push(...mapped.missing);
  }
  const request: HttpRequestSpec = {
    connectionKey: config.connectionKey,
    method: config.method,
    path: config.path,
    query,
    headers: config.headers ?? {},
    ...(body ? { body } : {}),
    as: config.as,
    timeoutMs: config.timeoutMs ?? LIMITS.defaultHttpTimeoutMs,
    maxAttempts: config.maxAttempts ?? DEFAULT_RETRY.maxAttempts,
    baseDelayMs: config.baseDelayMs ?? DEFAULT_RETRY.baseDelayMs,
  };
  return { request, missing };
}

/** Pure decision for one block. The worker performs the side effects it asks for. */
export function evaluateNode(node: FlowNode, data: JsonObject): StepOutcome {
  const problems = checkConfig(node.type, node.config);
  if (problems.length) {
    return { kind: 'fail', errorClass: 'configuration', message: `Configuração inválida: ${problems[0]!.message}.`, detail: { problems } };
  }
  switch (node.type) {
    case 'trigger.manual':
    case 'trigger.webhook':
    case 'trigger.schedule':
      return { kind: 'route', port: 'out', data, detail: {} };
    case 'flow.if': {
      const config = parse(node.type, node.config);
      const result = evaluateCondition(data, config);
      const detail: Detail = {
        path: config.path,
        op: config.op,
        expected: config.value,
        actual: result.actual,
        actualType: result.actualType,
      };
      if (!result.ok) return { kind: 'fail', errorClass: 'invalid_input', message: result.error.message, detail };
      return { kind: 'route', port: result.result ? 'true' : 'false', data, detail: { ...detail, result: result.result } };
    }
    case 'flow.switch': {
      const config = parse(node.type, node.config);
      const { port, actual, actualType, found } = selectCase(data, config);
      return { kind: 'route', port, data, detail: { path: config.path, actual, actualType, found, cases: config.cases } };
    }
    case 'data.map': {
      const { output, missing } = applyMap(data, parse(node.type, node.config).fields);
      return { kind: 'route', port: 'out', data: output, detail: { missing } };
    }
    case 'flow.wait': {
      const { seconds } = parse(node.type, node.config);
      return { kind: 'wait', seconds, data, detail: { seconds } };
    }
    case 'action.record': {
      const { list } = parse(node.type, node.config);
      return { kind: 'record', list, value: data, data, detail: { list } };
    }
    case 'action.http': {
      const { request, missing } = buildRequest(parse(node.type, node.config), data);
      return { kind: 'http', request, data, detail: { method: request.method, path: request.path, missing } };
    }
  }
}

export interface HttpMeta {
  status: number;
  duracaoMs: number;
}

/**
 * A successful response is stored under `as`, keeping the previous fields.
 * Its status and duration go to `<as>Meta`, so a condition can use them.
 */
export function applyHttpSuccess(data: JsonObject, as: string, body: unknown, meta?: HttpMeta): JsonObject {
  return {
    ...data,
    [as]: (body === undefined ? null : body) as Json,
    ...(meta ? { [`${as}Meta`]: { status: meta.status, duracaoMs: meta.duracaoMs } } : {}),
  };
}
