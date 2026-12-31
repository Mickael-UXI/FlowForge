import { isTrigger, outputPorts, STEP_STATUS_LABELS, type FlowDocument, type StepStatus } from '@flowforge/engine';

const WIDTH = 190;
const HEIGHT = 58;
const PAD = 16;
const LABEL_LENGTH = 24;

/** Read-only drawing of a flow, with the same ports and links as the editor. */
export function FlowPreview({ document, states }: { document: FlowDocument; states?: Map<string, StepStatus> }) {
  if (!document.nodes.length) return <p className="muted small">Fluxo vazio.</p>;
  const xs = document.nodes.map((node) => node.position.x);
  const ys = document.nodes.map((node) => node.position.y);
  const minX = Math.min(...xs) - PAD;
  const minY = Math.min(...ys) - PAD;
  const width = Math.max(...xs) - minX + WIDTH + PAD;
  const height = Math.max(...ys) - minY + HEIGHT + PAD;
  const byId = new Map(document.nodes.map((node) => [node.id, node]));
  const summary = document.nodes.map((node) => node.label).join(', ');

  return (
    <svg className="flow-preview" viewBox={`${minX} ${minY} ${width} ${height}`} role="img" aria-label={`Blocos: ${summary}`}>
      {document.edges.map((edge) => {
        const source = byId.get(edge.source);
        const target = byId.get(edge.target);
        if (!source || !target) return null;
        const ports = outputPorts(source);
        const index = Math.max(0, ports.findIndex((port) => port.id === edge.sourcePort));
        const x1 = source.position.x + WIDTH;
        const y1 = source.position.y + (HEIGHT * (index + 1)) / (ports.length + 1);
        const x2 = target.position.x;
        const y2 = target.position.y + HEIGHT / 2;
        const bend = Math.max(40, Math.abs(x2 - x1) / 2);
        return <path key={edge.id} className="wire" d={`M${x1} ${y1} C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`} />;
      })}
      {document.nodes.map((node) => {
        const status = states?.get(node.id);
        const kind = `box${isTrigger(node.type) && !states ? ' trigger' : ''}${status ? ` st-${status}` : ''}`;
        return (
          <g key={node.id} transform={`translate(${node.position.x} ${node.position.y})`}>
            <rect width={WIDTH} height={HEIGHT} rx={10} className={kind} />
            <text x={12} y={status ? 25 : HEIGHT / 2 + 5}>
              {node.label.length > LABEL_LENGTH ? `${node.label.slice(0, LABEL_LENGTH - 1)}…` : node.label}
            </text>
            {status ? (
              <text x={12} y={45} className="state-label">
                {STEP_STATUS_LABELS[status]}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
