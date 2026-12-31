'use client';

import { autoLayout, type FlowDocument, type FlowNode, type Issue } from '@flowforge/engine';
import { ChevronRight, CircleAlert } from 'lucide-react';
import { BLOCK_ICONS, blockName, blockSummary } from './blocks';
import { PortLinks } from './ConfigForm';

/** Blocks in reading order: left to right, then top to bottom. */
export function orderedBlocks(document: FlowDocument): FlowNode[] {
  const laid = autoLayout(document).nodes;
  const place = new Map(laid.map((node) => [node.id, node.position]));
  return [...document.nodes].sort((a, b) => {
    const first = place.get(a.id)!;
    const second = place.get(b.id)!;
    return first.x - second.x || first.y - second.y;
  });
}

interface Props {
  document: FlowDocument;
  selected: string | undefined;
  onSelect: (id: string) => void;
  onEdit: (id: string) => void;
  change: (update: (document: FlowDocument) => FlowDocument, key?: string) => void;
  issues: Issue[];
  disabled: boolean;
}

/** The flow as an ordered list: an alternative to the canvas for keyboard and touch. */
export function StepList({ document, selected, onSelect, onEdit, change, issues, disabled }: Props) {
  if (!document.nodes.length) return <p className="panel-body muted">Comece adicionando um gatilho em "Blocos".</p>;
  return (
    <ol className="panel-body steplist">
      {orderedBlocks(document).map((node, index) => {
        const Icon = BLOCK_ICONS[node.type];
        const problems = issues.filter((issue) => issue.nodeId === node.id && issue.severity === 'error').length;
        return (
          <li key={node.id} className={`card stack${selected === node.id ? ' is-selected' : ''}`}>
            <button type="button" className="steplist-head" aria-pressed={selected === node.id} onClick={() => onSelect(node.id)}>
              <span className="number">{index + 1}</span>
              <Icon size={18} aria-hidden="true" />
              <span className="grow">
                <strong>{node.label}</strong>
                <small>
                  {blockName(node.type)}: {blockSummary(node)}
                </small>
              </span>
              {problems ? (
                <span className="error-text small">
                  <CircleAlert size={14} aria-hidden="true" /> {problems} problema(s)
                </span>
              ) : null}
            </button>
            <PortLinks document={document} node={node} change={change} disabled={disabled} />
            <button type="button" className="btn" onClick={() => onEdit(node.id)}>
              Configurar {node.label}
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ol>
  );
}
