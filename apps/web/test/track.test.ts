import { describe, expect, it } from 'vitest';
import { NODE_TYPES } from '@flowforge/engine';
import { roundedPath, stationShape, trackPoints, type Point } from '../src/lib/track';

/** Horizontal, vertical or 45 degrees: the only directions a track may run. */
const octilinear = (from: Point, to: Point) => {
  const dx = Math.abs(to.x - from.x);
  const dy = Math.abs(to.y - from.y);
  return dx === 0 || dy === 0 || Math.abs(dx - dy) < 1e-9;
};

const segments = (points: Point[]) => points.slice(1).map((point, index) => [points[index]!, point] as const);

const CASES: [string, Point, Point][] = [
  ['straight ahead', { x: 0, y: 100 }, { x: 300, y: 100 }],
  ['gentle climb', { x: 0, y: 200 }, { x: 300, y: 120 }],
  ['gentle descent', { x: 0, y: 100 }, { x: 300, y: 180 }],
  ['steep drop', { x: 0, y: 0 }, { x: 120, y: 400 }],
  ['target behind the source', { x: 400, y: 100 }, { x: 0, y: 300 }],
  ['target behind at the same height', { x: 400, y: 100 }, { x: 0, y: 100 }],
  ['target almost on top', { x: 100, y: 100 }, { x: 110, y: 110 }],
];

describe('track geometry', () => {
  it.each(CASES)('runs only in eight directions: %s', (_name, source, target) => {
    const points = trackPoints(source, target);
    expect(points[0]).toEqual(source);
    expect(points.at(-1)).toEqual(target);
    for (const [from, to] of segments(points)) {
      expect(octilinear(from, to), `${JSON.stringify(from)} → ${JSON.stringify(to)}`).toBe(true);
      expect(from).not.toEqual(to);
    }
  });

  it.each(CASES)('leaves the output to the right and reaches the input from the left: %s', (_name, source, target) => {
    const points = trackPoints(source, target);
    const [first] = segments(points);
    const last = segments(points).at(-1)!;
    for (const [from, to] of [first!, last]) {
      expect(to.y).toBe(from.y);
      expect(to.x).toBeGreaterThan(from.x);
    }
  });

  it('keeps one straight segment when both ports are level', () => {
    expect(trackPoints({ x: 0, y: 40 }, { x: 200, y: 40 })).toEqual([
      { x: 0, y: 40 },
      { x: 200, y: 40 },
    ]);
  });

  it('rounds corners without moving the ends', () => {
    const path = roundedPath(trackPoints({ x: 0, y: 0 }, { x: 300, y: 100 }), 12);
    expect(path.startsWith('M0 0 ')).toBe(true);
    expect(path.endsWith('L300 100')).toBe(true);
    expect(path).toContain('Q');
    expect(path).not.toContain('NaN');
  });

  it('gives every block type a station shape that says what it does', () => {
    for (const type of NODE_TYPES) {
      const expected = type.startsWith('trigger.') ? 'square' : type === 'flow.if' || type === 'flow.switch' ? 'diamond' : 'circle';
      expect(stationShape(type)).toBe(expected);
    }
  });
});
