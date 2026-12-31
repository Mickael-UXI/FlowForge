/**
 * Geometry of the FlowForge "tracks": the lines that join blocks in the editor,
 * in previews and on the public page. Like a rail or transit diagram, a track
 * runs only horizontally, vertically or at 45 degrees, always leaving a block to
 * the right and reaching the next one from the left.
 */
import type { NodeType } from '@flowforge/engine';

export interface Point {
  x: number;
  y: number;
}

/** Straight run kept next to a port before a track may turn. */
const STUB = 20;
/** How far below both ports a track loops when it has to go back and they are level. */
const LOOP_CLEARANCE = 64;

export type StationShape = 'square' | 'diamond' | 'circle';

/** Square where a flow starts, diamond where it chooses a way, circle for every other stop. */
export function stationShape(type: NodeType): StationShape {
  if (type.startsWith('trigger.')) return 'square';
  return type === 'flow.if' || type === 'flow.switch' ? 'diamond' : 'circle';
}

export function trackPoints(source: Point, target: Point): Point[] {
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const rise = Math.abs(dy);
  const direction = Math.sign(dy);

  if (dx >= 2 * STUB) {
    if (dy === 0) return [source, target];
    // Room for one diagonal in the middle of two level runs.
    if (dx - rise >= 2 * STUB) {
      const start = source.x + (dx - rise) / 2;
      return [source, { x: start, y: source.y }, { x: start + rise, y: target.y }, target];
    }
    // Too steep: 45 degrees out, straight up or down, 45 degrees back in.
    const half = (dx - 2 * STUB) / 2;
    const out = { x: source.x + STUB, y: source.y };
    const back = { x: target.x - STUB, y: target.y };
    const points =
      half > 0
        ? [source, out, { x: out.x + half, y: source.y + direction * half }, { x: out.x + half, y: target.y - direction * half }, back, target]
        : [source, out, back, target];
    return withoutRepeats(points);
  }

  // The target is behind or on top of the source: go around.
  const middle = rise >= 2 * LOOP_CLEARANCE ? source.y + dy / 2 : Math.max(source.y, target.y) + LOOP_CLEARANCE;
  return withoutRepeats([
    source,
    { x: source.x + STUB, y: source.y },
    { x: source.x + STUB, y: middle },
    { x: target.x - STUB, y: middle },
    { x: target.x - STUB, y: target.y },
    target,
  ]);
}

function withoutRepeats(points: Point[]): Point[] {
  return points.filter((point, index) => index === 0 || point.x !== points[index - 1]!.x || point.y !== points[index - 1]!.y);
}

const round = (value: number) => Math.round(value * 100) / 100;

/** SVG path through the points with each corner softened. The ends do not move. */
export function roundedPath(points: Point[], radius: number): string {
  const [first, ...rest] = points;
  if (!first) return '';
  let path = `M${round(first.x)} ${round(first.y)}`;
  rest.forEach((corner, index) => {
    const next = rest[index + 1];
    if (!next) {
      path += ` L${round(corner.x)} ${round(corner.y)}`;
      return;
    }
    const previous = points[index]!;
    // Never cut more than half of a segment, so two corners cannot overlap.
    const toward = (end: Point) => {
      const length = Math.hypot(end.x - corner.x, end.y - corner.y);
      const cut = Math.min(radius, length / 2) / (length || 1);
      return `${round(corner.x + (end.x - corner.x) * cut)} ${round(corner.y + (end.y - corner.y) * cut)}`;
    };
    path += ` L${toward(previous)} Q${round(corner.x)} ${round(corner.y)} ${toward(next)}`;
  });
  return path;
}

export const trackPath = (source: Point, target: Point, radius = 14) => roundedPath(trackPoints(source, target), radius);
