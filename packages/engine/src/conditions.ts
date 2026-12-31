import { isPlainObject, stableStringify, typeOfJson, type JsonType } from './json';
import { getPath } from './paths';
import type { JsonObject, Json, Operator } from './types';

export interface ConditionConfig {
  path: string;
  op: Operator;
  value?: unknown;
}

export type ConditionResult =
  | { ok: true; result: boolean; found: boolean; actual: unknown; actualType: JsonType }
  | { ok: false; error: { code: 'field_missing' | 'type_mismatch'; message: string }; actual: unknown; actualType: JsonType };

function strictEquals(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  return stableStringify(a) === stableStringify(b);
}

export function evaluateCondition(data: unknown, config: ConditionConfig): ConditionResult {
  const { found, value: actual } = getPath(data, config.path);
  const actualType = typeOfJson(actual);
  const ok = (result: boolean): ConditionResult => ({ ok: true, result, found, actual, actualType });
  const fail = (code: 'field_missing' | 'type_mismatch', message: string): ConditionResult => ({
    ok: false,
    error: { code, message },
    actual,
    actualType,
  });

  if (config.op === 'exists') return ok(found);
  if (!found) return fail('field_missing', `O campo "${config.path}" não existe na entrada.`);

  const expected = config.value;
  switch (config.op) {
    case 'eq':
      return ok(strictEquals(actual, expected));
    case 'neq':
      return ok(!strictEquals(actual, expected));
    case 'contains':
      if (typeof actual === 'string' && typeof expected === 'string') return ok(actual.includes(expected));
      if (Array.isArray(actual)) return ok(actual.some((item) => strictEquals(item, expected)));
      return fail('type_mismatch', `"Contém" precisa de texto ou lista; "${config.path}" é ${actualType}.`);
    default: {
      if (typeof actual !== 'number' || typeof expected !== 'number') {
        return fail(
          'type_mismatch',
          `A comparação numérica precisa de números. "${config.path}" é ${actualType} e o limite é ${typeOfJson(expected)}.`,
        );
      }
      if (config.op === 'gt') return ok(actual > expected);
      if (config.op === 'gte') return ok(actual >= expected);
      if (config.op === 'lt') return ok(actual < expected);
      return ok(actual <= expected);
    }
  }
}

export interface SwitchConfig {
  path: string;
  cases: { value: unknown; port: string }[];
}

export function selectCase(data: unknown, config: SwitchConfig) {
  const { found, value: actual } = getPath(data, config.path);
  const matched = found ? config.cases.find((item) => strictEquals(actual, item.value)) : undefined;
  return { port: matched?.port ?? 'default', found, actual, actualType: typeOfJson(actual) };
}

/** Replaces the data with the selected keys. Absent paths are omitted and reported. */
export function applyMap(data: unknown, fields: Record<string, string>): { output: JsonObject; missing: string[] } {
  const output: JsonObject = {};
  const missing: string[] = [];
  for (const [key, path] of Object.entries(fields)) {
    const { found, value } = getPath(data, path);
    if (found) output[key] = structuredClone(value) as Json;
    else missing.push(path);
  }
  return { output: isPlainObject(output) ? output : {}, missing };
}
