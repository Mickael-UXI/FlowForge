import { LIMITS } from './limits';
import type { JsonObject } from './types';

export type JsonType = 'null' | 'boolean' | 'number' | 'string' | 'array' | 'object' | 'missing';

export function typeOfJson(value: unknown): JsonType {
  if (value === undefined) return 'missing';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  const type = typeof value;
  return type === 'boolean' || type === 'number' || type === 'string' ? type : 'object';
}

export function isPlainObject(value: unknown): value is JsonObject {
  return typeOfJson(value) === 'object';
}

export function jsonDepth(value: unknown): number {
  if (value === null || typeof value !== 'object') return 0;
  let deepest = 0;
  for (const child of Object.values(value)) deepest = Math.max(deepest, jsonDepth(child));
  return deepest + 1;
}

/** JSON with sorted keys, so equal documents always serialise the same way. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value)
    .filter(([, child]) => child !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${stableStringify(child)}`).join(',')}}`;
}

/** FNV-1a, used only to detect changes (not a security primitive). */
export function fingerprint(value: unknown): string {
  const text = stableStringify(value);
  let low = 0x811c9dc5;
  let high = 0xcbf29ce4;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    low = Math.imul(low ^ code, 0x01000193) >>> 0;
    high = Math.imul(high ^ (code + index), 0x01000193) >>> 0;
  }
  return high.toString(16).padStart(8, '0') + low.toString(16).padStart(8, '0');
}

export function byteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value) ?? '').length;
}

export function checkInput(value: unknown, maxBytes: number = LIMITS.maxDataBytes): { ok: true } | { ok: false; reason: string } {
  if (!isPlainObject(value)) return { ok: false, reason: 'A entrada precisa ser um objeto JSON, como {"campo": 1}.' };
  if (jsonDepth(value) > LIMITS.maxDataDepth) {
    return { ok: false, reason: `A entrada passa de ${LIMITS.maxDataDepth} níveis de profundidade.` };
  }
  if (byteLength(value) > maxBytes) return { ok: false, reason: `A entrada passa de ${Math.round(maxBytes / 1024)} KB.` };
  return { ok: true };
}

export const DEFAULT_SENSITIVE_KEYS = [
  'senha',
  'password',
  'token',
  'authorization',
  'secret',
  'apikey',
  'api_key',
  'api-key',
  'cpf',
  'cnpj',
  'cartao',
  'card',
  'cvv',
];

export const MASK = '[mascarado]';

export function maskSensitive<T>(value: T, extraKeys: readonly string[] = []): T {
  const keys = new Set([...DEFAULT_SENSITIVE_KEYS, ...extraKeys].map((key) => key.toLowerCase()));
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (node === null || typeof node !== 'object') return node;
    return Object.fromEntries(
      Object.entries(node).map(([key, child]) => [key, keys.has(key.toLowerCase()) ? MASK : walk(child)]),
    );
  };
  return walk(value) as T;
}

export function previewJson(value: unknown, maxChars: number = LIMITS.previewChars): string {
  const text = JSON.stringify(value, null, 2) ?? '';
  return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
}
