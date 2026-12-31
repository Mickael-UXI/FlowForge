'use client';

import { isTrigger, outputPorts, STEP_STATUS_LABELS, type FlowNode, type StepStatus } from '@flowforge/engine';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { CircleAlert } from 'lucide-react';
import { memo } from 'react';
import { BLOCK_ICONS, blockName, blockSummary } from './blocks';

export type BlockData = {
  block: FlowNode;
  issues: number;
  status?: StepStatus;
};
export type BlockNode = Node<BlockData, 'block'>;

/** One block: name, what it does, and every output with its label. */
export const FlowNodeView = memo(function FlowNodeView({ data, selected }: NodeProps<BlockNode>) {
  const { block, issues, status } = data;
  const Icon = BLOCK_ICONS[block.type];
  const ports = outputPorts(block);
  return (
    <div className={`fblock${isTrigger(block.type) ? ' is-trigger' : ''}${selected ? ' is-selected' : ''}${status ? ` st-${status}` : ''}`}>
      {isTrigger(block.type) ? null : <Handle type="target" position={Position.Left} id="in" aria-label={`Entrada de ${block.label}`} />}
      <div className="fblock-head">
        <span className="fblock-icon">
          <Icon size={18} aria-hidden="true" />
        </span>
        <span className="fblock-title">
          <strong>{block.label}</strong>
          <small>{blockName(block.type)}</small>
        </span>
        {issues ? (
          <span className="fblock-issues" title={`${issues} problema(s) neste bloco`}>
            <CircleAlert size={16} aria-hidden="true" />
            {issues}
            <span className="sr-only"> problema(s)</span>
          </span>
        ) : null}
      </div>
      <p className="fblock-summary">{blockSummary(block)}</p>
      {status ? <p className="fblock-state">{STEP_STATUS_LABELS[status]}</p> : null}
      <ul className="fblock-ports">
        {ports.map((port) => (
          <li key={port.id} className={port.id === 'error' ? 'is-error' : undefined}>
            <span>{port.label}</span>
            <Handle type="source" position={Position.Right} id={port.id} aria-label={`Saída ${port.label} de ${block.label}`} />
          </li>
        ))}
      </ul>
    </div>
  );
});
