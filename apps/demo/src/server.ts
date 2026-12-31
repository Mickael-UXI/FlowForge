/**
 * Local demonstration API. It stands in for an external system: deterministic
 * answers per scenario and execution, idempotent writes and visible effect
 * counts. It exists only for development, tests and the guided demo.
 */
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export interface ScriptedResponse {
  status: number;
  body?: unknown;
  delayMs?: number;
  headers?: Record<string, string>;
  /** Commit the write and then drop the connection, so the answer is lost. */
  drop?: boolean;
}

export type Scripts = Record<string, ScriptedResponse[]>;

const ROUTES: Record<string, (effect: number) => unknown> = {
  'POST /revisoes': (effect) => ({ id: `rev-${effect}`, situacao: 'aberta' }),
  'GET /estoque': () => ({ disponiveis: 3 }),
  'GET /status': () => ({ status: 'ok' }),
  'GET /metricas': () => ({ semana: '2026-W52', totalPedidos: 128, ticketMedioCentavos: 4590 }),
  'POST /boas-vindas': (effect) => ({ id: `rascunho-${effect}`, situacao: 'rascunho' }),
};

/** Named behaviours offered in the editor's test panel. */
export const DEMO_SCENARIOS: { id: string; label: string; responses: ScriptedResponse[] }[] = [
  { id: 'demonstracao', label: '503 na primeira chamada, depois responde', responses: [{ status: 503 }, { status: 200 }] },
  { id: 'estavel', label: 'Responde de primeira', responses: [{ status: 200 }] },
  { id: 'indisponivel', label: 'Sempre indisponível (503)', responses: [{ status: 503 }] },
  { id: 'rejeita', label: 'Recusa os dados (422)', responses: [{ status: 422, body: { erro: 'dados inválidos' } }] },
  { id: 'limite', label: 'Limite de chamadas (429), depois responde', responses: [{ status: 429, headers: { 'retry-after': '2' } }, { status: 200 }] },
  { id: 'resposta-perdida', label: 'Grava, mas a resposta se perde', responses: [{ status: 200, drop: true }, { status: 200 }] },
  { id: 'lento', label: 'Demora 1,2 s para responder', responses: [{ status: 200, delayMs: 1200 }] },
];

export function loadKitScripts(file: string): Scripts {
  try {
    const kit = JSON.parse(readFileSync(file, 'utf8')) as { cenarios: { id: string; responses?: ScriptedResponse[] }[] };
    return Object.fromEntries(
      kit.cenarios.filter((item) => item.responses?.length).map((item) => [item.id, item.responses!]),
    );
  } catch {
    return {};
  }
}

export interface DemoServer {
  server: Server;
  reset: () => void;
  /** Calls received and writes committed, for tests and for the demo script. */
  snapshot: (runKey?: string) => { calls: number; effects: number };
}

interface Effect {
  runKey: string;
  route: string;
  response: unknown;
}

export function createDemoServer(extra: Scripts = {}): DemoServer {
  const scripts: Scripts = { ...extra, ...Object.fromEntries(DEMO_SCENARIOS.map((item) => [item.id, item.responses])) };
  const calls = new Map<string, number>();
  const effects = new Map<string, Effect>();
  let effectCounter = 0;

  const send = (response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
    response.end(JSON.stringify(body));
  };

  const snapshot = (runKey?: string) => {
    let total = 0;
    for (const [key, count] of calls) if (!runKey || key.startsWith(`${runKey}|`)) total += count;
    const committed = [...effects.values()].filter((effect) => !runKey || effect.runKey === runKey);
    return { calls: total, effects: committed.length };
  };

  const header = (request: IncomingMessage, name: string, fallback: string) => {
    const value = request.headers[name];
    return typeof value === 'string' && value ? value.slice(0, 200) : fallback;
  };

  const handle = (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? '/', 'http://demo.local');
    const route = `${request.method} ${url.pathname}`;
    if (route === 'GET /health') return send(response, 200, { ok: true });
    if (route === 'GET /contadores') return send(response, 200, snapshot(url.searchParams.get('run') ?? undefined));
    if (request.method === 'GET' && url.pathname.startsWith('/efeitos/')) {
      const effect = effects.get(decodeURIComponent(url.pathname.slice('/efeitos/'.length)));
      return send(response, 200, effect ? { found: true, response: effect.response } : { found: false });
    }
    const makeBody = ROUTES[route];
    if (!makeBody) return send(response, 404, { erro: 'rota desconhecida' });

    // Without a chosen scenario, the review route shows the guided demo
    // (one temporary failure) and every other route answers normally.
    const scenario = header(request, 'x-demo-scenario', route === 'POST /revisoes' ? 'demonstracao' : 'estavel');
    const runKey = header(request, 'x-demo-run', 'sem-execucao');
    const idempotencyKey = header(request, 'idempotency-key', '');
    const counter = `${runKey}|${route}`;
    const index = calls.get(counter) ?? 0;
    calls.set(counter, index + 1);

    // A confirmed write is replayed, never applied twice.
    const previous = idempotencyKey ? effects.get(idempotencyKey) : undefined;
    if (previous) return send(response, 200, previous.response, { 'idempotent-replay': 'true' });

    // Each route of an execution walks the scenario; the last step repeats.
    const script = scripts[scenario] ?? scripts.estavel!;
    const step = script[Math.min(index, script.length - 1)]!;

    const answer = () => {
      const ok = step.status >= 200 && step.status < 300;
      const body = step.body ?? (ok ? makeBody(effectCounter + 1) : { erro: 'indisponível' });
      if (ok && request.method === 'POST') {
        effectCounter += 1;
        effects.set(idempotencyKey || `sem-chave-${effectCounter}`, { runKey, route, response: body });
      }
      if (step.drop) return void request.socket.destroy();
      send(response, step.status, body, step.headers);
    };
    if (step.delayMs) setTimeout(answer, step.delayMs);
    else answer();
  };

  const server = createServer((request, response) => {
    request.resume();
    request.on('end', () => handle(request, response));
  });

  return {
    server,
    snapshot,
    reset: () => {
      calls.clear();
      effects.clear();
      effectCounter = 0;
    },
  };
}
