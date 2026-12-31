import { typeOfJson, type JsonType } from './json';

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const SEGMENT = /^[^.\s]{1,64}$/;

export function isValidPath(path: string): boolean {
  if (!path || path.length > 200) return false;
  return path.split('.').every((segment) => SEGMENT.test(segment) && !FORBIDDEN.has(segment));
}

export interface PathResult {
  found: boolean;
  value: unknown;
}

/** Reads own properties only; it never evaluates code or follows prototypes. */
export function getPath(data: unknown, path: string): PathResult {
  if (!isValidPath(path)) return { found: false, value: undefined };
  let current: unknown = data;
  for (const segment of path.split('.')) {
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, segment)) {
      return { found: false, value: undefined };
    }
    if (Array.isArray(current) && !/^\d+$/.test(segment)) return { found: false, value: undefined };
    current = (current as Record<string, unknown>)[segment];
  }
  return { found: true, value: current };
}

export interface FieldInfo {
  path: string;
  type: JsonType;
  value: unknown;
  depth: number;
}

/** Flattens a sample into selectable fields for the data tree in the inspector. */
export function listFields(sample: unknown, maxDepth = 4, limit = 200): FieldInfo[] {
  const fields: FieldInfo[] = [];
  const walk = (value: unknown, prefix: string, depth: number) => {
    if (value === null || typeof value !== 'object' || depth >= maxDepth) return;
    for (const [key, child] of Object.entries(value)) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (fields.length >= limit || !isValidPath(path)) continue;
      fields.push({ path, type: typeOfJson(child), value: child, depth });
      walk(child, path, depth + 1);
    }
  };
  walk(sample, '', 0);
  return fields;
}
