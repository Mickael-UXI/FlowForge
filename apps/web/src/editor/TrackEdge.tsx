import { BaseEdge, type ConnectionLineComponentProps, type EdgeProps } from '@xyflow/react';
import { memo } from 'react';
import { trackPath } from '@/lib/track';

/** A link drawn as a track: a casing underneath and the line itself on top. */
export const TrackEdge = memo(function TrackEdge({ id, sourceX, sourceY, targetX, targetY, interactionWidth }: EdgeProps) {
  const path = trackPath({ x: sourceX, y: sourceY }, { x: targetX, y: targetY });
  return (
    <>
      <path className="track-casing" d={path} />
      <BaseEdge id={id} path={path} interactionWidth={interactionWidth} />
    </>
  );
});

/** The track being pulled from a port, before it reaches another block. */
export function TrackConnectionLine({ fromX, fromY, toX, toY }: ConnectionLineComponentProps) {
  return <path className="track-pending" d={trackPath({ x: fromX, y: fromY }, { x: toX, y: toY })} />;
}
