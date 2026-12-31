'use client';

import '@xyflow/react/dist/style.css';
import { checkConnection, connect, type FlowDocument, type Issue, type NodeType, type Position as Point, type StepStatus, type StepView } from '@flowforge/engine';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  useReactFlow,
  type Connection,
  type Edge,
  type OnEdgesChange,
  type OnNodesChange,
} from '@xyflow/react';
import { Grid3x3, Map as MapIcon, WandSparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { FlowNodeView, type BlockNode } from './FlowNodeView';
import type { Selection } from './selection';
import { TrackConnectionLine, TrackEdge } from './TrackEdge';

export const DRAG_TYPE = 'application/flowforge-block';
const GRID: [number, number] = [20, 20];
const NODE_TYPES = { block: FlowNodeView };
const EDGE_TYPES = { track: TrackEdge };
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 2;
/** Fitting never enlarges blocks beyond their natural size. */
const MAX_FIT_ZOOM = 1;
const ARIA_LABELS = {
  'node.a11yDescription.default':
    'Pressione Enter ou espaço para selecionar o bloco. Use as setas para mover, Delete para remover e Esc para cancelar.',
  'node.a11yDescription.keyboardDisabled': 'Pressione Enter ou espaço para selecionar o bloco.',
  'edge.a11yDescription.default': 'Pressione Enter ou espaço para selecionar a ligação. Delete remove e Esc cancela.',
  'controls.ariaLabel': 'Controles do canvas',
  'controls.zoomIn.ariaLabel': 'Aproximar',
  'controls.zoomOut.ariaLabel': 'Afastar',
  'controls.fitView.ariaLabel': 'Ajustar tudo à tela',
  'controls.interactive.ariaLabel': 'Travar ou destravar o canvas',
  'minimap.ariaLabel': 'Minimapa',
};

export interface CanvasProps {
  document: FlowDocument;
  selection: Selection;
  onSelect: (selection: Selection) => void;
  change: (update: (document: FlowDocument) => FlowDocument, key?: string) => void;
  onRefused: (reason: string) => void;
  onDropBlock: (type: NodeType, position: Point) => void;
  onArrange: () => void;
  issues: Issue[];
  readOnly: boolean;
  /** Steps of the run being followed, if any. */
  path?: StepView[];
}

export function Canvas({ document, selection, onSelect, change, onRefused, onDropBlock, onArrange, issues, readOnly, path }: CanvasProps) {
  const flow = useReactFlow<BlockNode>();
  const [snap, setSnap] = useState(false);
  const [map, setMap] = useState(false);
  const [nodes, setNodes] = useState<BlockNode[]>([]);
  const dragging = useRef(false);
  const container = useRef<HTMLDivElement>(null);

  // The run history and the window take room from the canvas: keep the drawing in view.
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    let frame = 0;
    let size: string | null = null;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      const previous = size;
      size = `${Math.round(width)}x${Math.round(height)}`;
      if (previous === null || previous === size || !width || !height) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => void flow.fitView({ maxZoom: MAX_FIT_ZOOM }));
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [flow]);

  const statuses = useMemo(() => new Map<string, StepStatus>(path?.map((step) => [step.nodeId, step.status])), [path]);

  // Nodes keep their identity while nothing about them changes, so a live run
  // update does not redraw the whole graph.
  useEffect(() => {
    setNodes((current) => {
      const previous = new Map(current.map((node) => [node.id, node]));
      return document.nodes.map((block) => {
        const before = previous.get(block.id);
        const count = issues.filter((issue) => issue.nodeId === block.id && issue.severity === 'error').length;
        const status = statuses.get(block.id);
        const selected = selection.nodes.includes(block.id);
        if (
          before &&
          before.data.block === block &&
          before.data.issues === count &&
          before.data.status === status &&
          before.selected === selected
        ) {
          return before;
        }
        return {
          ...before,
          id: block.id,
          type: 'block' as const,
          position: block.position,
          selected,
          data: { block, issues: count, status },
          ariaLabel: `Bloco ${block.label}`,
        };
      });
    });
  }, [document.nodes, issues, statuses, selection.nodes]);

  const edges = useMemo<Edge[]>(
    () =>
      document.edges.map((edge) => {
        const followed = path?.some((step) => step.nodeId === edge.source && step.port === edge.sourcePort && step.status !== 'skipped');
        const state = followed ? 'is-followed' : path ? 'is-ignored' : '';
        return {
          id: edge.id,
          type: 'track',
          source: edge.source,
          sourceHandle: edge.sourcePort,
          target: edge.target,
          targetHandle: edge.targetPort,
          selected: selection.edges.includes(edge.id),
          className: `${state}${edge.sourcePort === 'error' ? ' is-error' : ''}`.trim() || undefined,
          animated: Boolean(followed),
        };
      }),
    [document.edges, selection.edges, path],
  );

  const onNodesChange: OnNodesChange<BlockNode> = (changes) => {
    setNodes((current) => changes.applyTo(current));

    const selects = changes.getByType('select');
    if (selects.length) {
      const next = new Set(selection.nodes);
      for (const item of selects) {
        if (item.selected) next.add(item.id);
        else next.delete(item.id);
      }
      onSelect({ nodes: [...next], edges: selects.some((item) => item.selected) && next.size === 1 ? [] : selection.edges });
    }

    const moves = changes.getByType('position');
    if (moves.some((item) => item.dragging)) dragging.current = true;
    const finished = moves.filter((item) => item.dragging === false && item.position);
    if (!finished.length) return;
    const positions = new Map(finished.map((item) => [item.id, item.position!]));
    // A drag is one undo step; consecutive arrow presses on the same blocks join.
    const key = dragging.current ? undefined : `move:${[...positions.keys()].sort().join()}`;
    dragging.current = false;
    change((current) => {
      let moved = false;
      const next = current.nodes.map((node) => {
        const position = positions.get(node.id);
        if (!position || (position.x === node.position.x && position.y === node.position.y)) return node;
        moved = true;
        return { ...node, position: { x: Math.round(position.x), y: Math.round(position.y) } };
      });
      return moved ? { ...current, nodes: next } : current;
    }, key);
  };

  const onEdgesChange: OnEdgesChange = (changes) => {
    const selects = changes.getByType('select');
    if (!selects.length) return;
    const next = new Set(selection.edges);
    for (const item of selects) {
      if (item.selected) next.add(item.id);
      else next.delete(item.id);
    }
    onSelect({ nodes: selects.some((item) => item.selected) && next.size === 1 ? [] : selection.nodes, edges: [...next] });
  };

  const check = ({ source, sourceHandle, target }: Connection | Edge) =>
    checkConnection(document, source, sourceHandle ?? 'out', target);

  const onDrop = (event: DragEvent) => {
    const type = event.dataTransfer.getData(DRAG_TYPE) as NodeType;
    if (!type || readOnly) return;
    event.preventDefault();
    onDropBlock(type, flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
  };

  return (
    <div
      ref={container}
      className="canvas"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={onDrop}
    >
      <ReactFlow<BlockNode>
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        connectionLineComponent={TrackConnectionLine}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={(connection) =>
          change((current) => connect(current, connection.source, connection.sourceHandle ?? 'out', connection.target))
        }
        onConnectEnd={(_, state) => {
          // Say why a drop on a block or port was refused.
          if (state.isValid === false && state.fromNode && state.toNode) {
            const result = check({
              source: state.fromNode.id,
              sourceHandle: state.fromHandle?.id ?? 'out',
              target: state.toNode.id,
              targetHandle: 'in',
            });
            onRefused(result.ok ? 'Solte a ligação na entrada de um bloco.' : result.reason);
          }
        }}
        isValidConnection={(connection) => check(connection).ok}
        nodesDraggable={!readOnly}
        nodesConnectable={!readOnly}
        deleteKeyCode={null}
        multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
        snapToGrid={snap}
        snapGrid={GRID}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        fitView
        fitViewOptions={{ maxZoom: MAX_FIT_ZOOM }}
        ariaLabelConfig={ARIA_LABELS}
      >
        <Background variant={BackgroundVariant.Dots} gap={GRID[0]} size={1.5} />
        <Controls showInteractive={false} fitViewOptions={{ maxZoom: MAX_FIT_ZOOM }} />
        {map ? <MiniMap pannable zoomable /> : null}
      </ReactFlow>
      <div className="canvas-tools">
        <button type="button" className="btn btn-icon" aria-pressed={snap} onClick={() => setSnap(!snap)} title="Alinhar à grade">
          <Grid3x3 size={18} aria-hidden="true" />
          <span className="sr-only">Alinhar à grade</span>
        </button>
        <button type="button" className="btn btn-icon" aria-pressed={map} onClick={() => setMap(!map)} title="Minimapa">
          <MapIcon size={18} aria-hidden="true" />
          <span className="sr-only">Mostrar minimapa</span>
        </button>
        <button
          type="button"
          className="btn btn-icon"
          disabled={readOnly || !document.nodes.length}
          onClick={() => {
            onArrange();
            requestAnimationFrame(() => void flow.fitView({ maxZoom: MAX_FIT_ZOOM }));
          }}
          title="Organizar automaticamente"
        >
          <WandSparkles size={18} aria-hidden="true" />
          <span className="sr-only">Organizar automaticamente</span>
        </button>
      </div>
    </div>
  );
}
