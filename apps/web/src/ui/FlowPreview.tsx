import { isTrigger, outputPorts, STEP_STATUS_LABELS, type FlowDocument, type FlowNode, type StepStatus } from '@flowforge/engine';
import { stationShape, trackPath, type Point } from '@/lib/track';

/** Size a block takes on the editor canvas; stations sit at its middle. */
const WIDTH = 240;
const HEIGHT = 80;
const PAD = 40;
const RADIUS = 14;
const LABEL_LENGTH = 24;

const center = (node: FlowNode): Point => ({ x: node.position.x + WIDTH / 2, y: node.position.y + HEIGHT / 2 });

function Stop({ node, status }: { node: FlowNode; status?: StepStatus }) {
  const { x, y } = center(node);
  const shape = isTrigger(node.type) ? 'square' : stationShape(node.type);
  const className = `stop shape-${shape}${status ? ` st-${status}` : ''}`;
  if (shape === 'circle') return <circle className={className} cx={x} cy={y} r={RADIUS} />;
  const side = shape === 'square' ? RADIUS * 2 : RADIUS * 1.65;
  return (
    <rect
      className={className}
      x={x - side / 2}
      y={y - side / 2}
      width={side}
      height={side}
      rx={4}
      transform={shape === 'diamond' ? `rotate(45 ${x} ${y})` : undefined}
    />
  );
}

/** Read-only drawing of a flow as a line map, with the same stations and links as the editor. */
export function FlowPreview({ document, states }: { document: FlowDocument; states?: Map<string, StepStatus> }) {
  if (!document.nodes.length) return <p className="muted small">Fluxo vazio.</p>;
  const xs = document.nodes.map((node) => node.position.x);
  const ys = document.nodes.map((node) => node.position.y);
  const minX = Math.min(...xs) - PAD / 2;
  const minY = Math.min(...ys) - PAD / 4;
  const width = Math.max(...xs) - minX + WIDTH + PAD / 2;
  const height = Math.max(...ys) - minY + HEIGHT + PAD;
  const byId = new Map(document.nodes.map((node) => [node.id, node]));
  const summary = document.nodes.map((node) => node.label).join(', ');

  return (
    <svg className="flow-preview" viewBox={`${minX} ${minY} ${width} ${height}`} role="img" aria-label={`Blocos: ${summary}`}>
      {document.edges.map((edge) => {
        const source = byId.get(edge.source);
        const target = byId.get(edge.target);
        if (!source || !target) return null;
        const from = center(source);
        const to = center(target);
        const error = edge.sourcePort === 'error' && outputPorts(source).some((port) => port.id === 'error');
        return (
          <path
            key={edge.id}
            className={`wire${error ? ' is-error' : ''}`}
            d={trackPath({ x: from.x + RADIUS, y: from.y }, { x: to.x - RADIUS, y: to.y }, 18)}
          />
        );
      })}
      {document.nodes.map((node) => {
        const status = states?.get(node.id);
        const { x, y } = center(node);
        return (
          <g key={node.id}>
            <Stop node={node} status={status} />
            <text x={x} y={y + 37} textAnchor="middle">
              {node.label.length > LABEL_LENGTH ? `${node.label.slice(0, LABEL_LENGTH - 1)}…` : node.label}
            </text>
            {status ? (
              <text x={x} y={y + 57} textAnchor="middle" className="state-label">
                {STEP_STATUS_LABELS[status]}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
