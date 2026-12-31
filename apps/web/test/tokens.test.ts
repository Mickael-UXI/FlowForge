import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');
/** A token is a light and dark pair, or one colour that serves both themes. */
const tokens = new Map(
  [...css.matchAll(/--([\w-]+):\s*(?:light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)|(#[0-9a-f]{6}));/gi)].map((match) => [
    match[1]!,
    match[4] ? [match[4], match[4]] : [match[2]!, match[3]!],
  ]),
);

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function ratio(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
}

const TEXT_PAIRS = [
  ...['bg', 'surface', 'surface-2'].flatMap((back) => [['text', back], ['muted', back], ['link', back]]),
  ['on-primary', 'primary'],
  ...['success', 'waiting', 'error', 'warning', 'inactive', 'running'].flatMap((state) => [
    [state, `${state}-bg`],
    [state, 'surface'],
  ]),
];
// Borders of controls and connection wires are not text: 3:1 is enough.
const SHAPE_PAIRS = [['outline', 'bg'], ['outline', 'surface'], ['wire', 'bg']];

describe.each([
  ['light', 0],
  ['dark', 1],
] as const)('%s theme contrast', (_name, theme) => {
  const value = (name: string) => {
    const found = tokens.get(name);
    if (!found) throw new Error(`token --${name} missing`);
    return found[theme]!;
  };
  it.each(TEXT_PAIRS)('%s on %s reads at 4.5:1', (front, back) => {
    expect(ratio(value(front!), value(back!))).toBeGreaterThanOrEqual(4.5);
  });
  it.each(SHAPE_PAIRS)('%s on %s reads at 3:1', (front, back) => {
    expect(ratio(value(front!), value(back!))).toBeGreaterThanOrEqual(3);
  });
});
