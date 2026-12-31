'use client';

import { useEffect, useState } from 'react';
import { trackPoints, roundedPath, type Point, type StationShape } from '@/lib/track';

const STEP_MS = 650;
const CORNER = 18;

type StationId = 'event' | 'choice' | 'review' | 'reviewed' | 'pending' | 'normal';
type TrackId = 'arrives' | 'yes' | 'no' | 'answered' | 'gaveUp';

interface Station {
  shape: StationShape;
  label: string;
  /** Position in the horizontal drawing and in the vertical one used on phones. */
  wide: Point;
  tall: Point;
}

const STATIONS: Record<StationId, Station> = {
  event: { shape: 'square', label: 'Pedido chega', wide: { x: 70, y: 180 }, tall: { x: 56, y: 36 } },
  choice: { shape: 'diamond', label: 'R$ 500 ou mais?', wide: { x: 290, y: 180 }, tall: { x: 56, y: 136 } },
  review: { shape: 'circle', label: 'Pedir revisão', wide: { x: 540, y: 80 }, tall: { x: 56, y: 280 } },
  reviewed: { shape: 'square', label: 'Em revisão', wide: { x: 860, y: 80 }, tall: { x: 56, y: 440 } },
  pending: { shape: 'square', label: 'Pendência', wide: { x: 860, y: 200 }, tall: { x: 210, y: 440 } },
  normal: { shape: 'square', label: 'Pedido normal', wide: { x: 860, y: 310 }, tall: { x: 260, y: 270 } },
};

const TRACKS: Record<TrackId, [StationId, StationId]> = {
  arrives: ['event', 'choice'],
  yes: ['choice', 'review'],
  no: ['choice', 'normal'],
  answered: ['review', 'reviewed'],
  gaveUp: ['review', 'pending'],
};

interface Order {
  id: string;
  button: string;
  path: TrackId[];
  /** One line per station reached, the first one included. */
  log: string[];
  result: string;
  tone: 'success' | 'warning';
}

const ORDERS: Order[] = [
  {
    id: 'pequeno',
    button: 'Pedido de R$ 320',
    path: ['arrives', 'no'],
    log: ['Chegou o pedido P-1041.', '32000 centavos é menor que 50000: segue por Não.', 'Guardado em pedidos normais.'],
    result: 'Concluída',
    tone: 'success',
  },
  {
    id: 'grande',
    button: 'Pedido de R$ 780',
    path: ['arrives', 'yes', 'answered'],
    log: [
      'Chegou o pedido P-1042.',
      '78000 centavos é pelo menos 50000: segue por Sim.',
      'A API respondeu 503 e, na segunda tentativa, 200.',
      'Guardado em revisão, uma única vez.',
    ],
    result: 'Concluída',
    tone: 'success',
  },
  {
    id: 'api-fora',
    button: 'R$ 780 com a API fora',
    path: ['arrives', 'yes', 'gaveUp'],
    log: [
      'Chegou o pedido P-1043.',
      '78000 centavos é pelo menos 50000: segue por Sim.',
      'A API respondeu 503 nas três tentativas: segue por Erro.',
      'Guardado como pendência, para alguém olhar.',
    ],
    result: 'Concluída com tratamento',
    tone: 'warning',
  },
];
const FIRST_SHOWN = ORDERS[1]!;

const flip = ({ x, y }: Point): Point => ({ x: y, y: x });

/** The vertical drawing is the horizontal geometry mirrored across the diagonal. */
function pathFor(track: TrackId, layout: 'wide' | 'tall'): string {
  const [from, to] = TRACKS[track];
  const a = STATIONS[from][layout];
  const b = STATIONS[to][layout];
  if (layout === 'wide') return roundedPath(trackPoints(a, b), CORNER);
  return roundedPath(trackPoints(flip(a), flip(b)).map(flip), CORNER);
}

function Mark({ station, at, lit }: { station: Station; at: Point; lit: boolean }) {
  const className = `demo-station shape-${station.shape}${lit ? ' is-lit' : ''}`;
  if (station.shape === 'circle') return <circle className={className} cx={at.x} cy={at.y} r={17} />;
  const side = station.shape === 'square' ? 32 : 28;
  return (
    <rect
      className={className}
      x={at.x - side / 2}
      y={at.y - side / 2}
      width={side}
      height={side}
      rx={5}
      transform={station.shape === 'diamond' ? `rotate(45 ${at.x} ${at.y})` : undefined}
    />
  );
}

function Drawing({ layout, lit, reached, label }: { layout: 'wide' | 'tall'; lit: Set<TrackId>; reached: Set<StationId>; label: string }) {
  const wide = layout === 'wide';
  const tracks = Object.keys(TRACKS) as TrackId[];
  const choice = STATIONS.choice[layout];
  return (
    <svg className={`demo-map demo-${layout}`} viewBox={wide ? '0 0 960 356' : '0 0 340 486'} role="img" aria-label={label}>
      {tracks.map((track) => (
        <path key={track} className="demo-rail" d={pathFor(track, layout)} />
      ))}
      {tracks
        .filter((track) => lit.has(track))
        .map((track) => (
          <g key={track}>
            <path className="demo-casing" d={pathFor(track, layout)} pathLength={1} />
            <path className="demo-lit" d={pathFor(track, layout)} pathLength={1} />
          </g>
        ))}
      {(Object.keys(STATIONS) as StationId[]).map((id) => {
        const station = STATIONS[id];
        const at = station[layout];
        const beside = !wide && at.x < 100;
        const above = wide && id === 'choice';
        return (
          <g key={id}>
            <Mark station={station} at={at} lit={reached.has(id)} />
            <text
              x={beside ? at.x + 30 : at.x}
              y={beside ? at.y + 5 : above ? at.y - 34 : at.y + 42}
              textAnchor={beside ? 'start' : 'middle'}
            >
              {station.label}
            </text>
          </g>
        );
      })}
      <text className="demo-way" x={wide ? choice.x + 108 : choice.x - 14} y={wide ? choice.y - 70 : choice.y + 80} textAnchor="end">
        Sim
      </text>
      <text className="demo-way" x={wide ? choice.x + 62 : choice.x + 60} y={wide ? choice.y + 56 : choice.y + 44}>
        Não
      </text>
    </svg>
  );
}

/** A working picture of the triage flow: send an order and watch which way it goes. */
export function RouteDemo() {
  const [order, setOrder] = useState(FIRST_SHOWN);
  // Shown finished until someone sends an order, so the picture is complete without scripts.
  const [step, setStep] = useState(FIRST_SHOWN.path.length);
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!round || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStep(order.path.length);
      return;
    }
    setStep(0);
    const timer = setInterval(() => {
      setStep((current) => {
        if (current >= order.path.length - 1) clearInterval(timer);
        return Math.min(order.path.length, current + 1);
      });
    }, STEP_MS);
    return () => clearInterval(timer);
  }, [order, round]);

  const lit = new Set(order.path.slice(0, step));
  const reached = new Set<StationId>(['event', ...order.path.slice(0, step).map((track) => TRACKS[track][1])]);
  const finished = step >= order.path.length;
  const label = `Fluxo Triagem de pedidos. Caminho de ${order.button}: ${order.path
    .map((track) => STATIONS[TRACKS[track][1]].label)
    .join(', ')}.`;

  return (
    <figure className="demo">
      <div className="demo-orders" role="group" aria-label="Enviar um pedido de exemplo">
        {ORDERS.map((item) => (
          <button
            key={item.id}
            type="button"
            className="btn"
            aria-pressed={item.id === order.id}
            onClick={() => {
              setOrder(item);
              setRound((value) => value + 1);
            }}
          >
            {item.button}
          </button>
        ))}
      </div>
      <Drawing layout="wide" lit={lit} reached={reached} label={label} />
      <Drawing layout="tall" lit={lit} reached={reached} label={label} />
      <div className="demo-report" aria-live="polite">
        <ol>
          {order.log.slice(0, step + 1).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
        {finished ? <span className={`badge tone-${order.tone}`}>{order.result}</span> : null}
      </div>
      <figcaption className="small muted">Exemplo que roda no seu navegador. Nada é enviado.</figcaption>
    </figure>
  );
}
