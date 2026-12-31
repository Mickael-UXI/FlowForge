import type { NodeType } from '@flowforge/engine';
import { BLOCK_ICONS } from '@/editor/blocks';
import { stationShape } from '@/lib/track';

/** The mark of a block type: its shape says what it does, the icon says which one. */
export function Station({ type }: { type: NodeType }) {
  const Icon = BLOCK_ICONS[type];
  return (
    <span className={`station station-${stationShape(type)}`}>
      <Icon size={17} aria-hidden="true" />
    </span>
  );
}
