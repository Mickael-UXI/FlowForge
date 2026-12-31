// Conferência rápida do kit: interpreta os modelos em memória, com respostas
// definidas em cenarios.json e relógio virtual. Não substitui o executor real
// (testado em packages/runtime). Uso: cd exemplos && node conferir.mjs
import { readFileSync } from 'node:fs';
import process from 'node:process';

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const { cenarios } = read('cenarios.json');

const get = (data, path) => {
  let current = data;
  for (const key of path.split('.')) {
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, key)) return undefined;
    current = current[key];
  }
  return current;
};

const compare = {
  eq: (a, b) => a === b,
  neq: (a, b) => a !== b,
  gt: (a, b) => a > b,
  gte: (a, b) => a >= b,
  lt: (a, b) => a < b,
  lte: (a, b) => a <= b,
  contains: (a, b) => a.includes(b),
};

function condition(data, { path, op, value }) {
  const actual = get(data, path);
  if (op === 'exists') return actual === undefined ? 'false' : 'true';
  if (actual === undefined) return 'error';
  if (['gt', 'gte', 'lt', 'lte'].includes(op) && typeof actual !== 'number') return 'error';
  return compare[op](actual, value) ? 'true' : 'false';
}

const RETRYABLE = new Set([429, 502, 503, 504]);

function simulate(model, scenario) {
  const next = (id, port) => model.edges.find((edge) => edge.source === id && edge.sourcePort === port)?.target;
  const byId = new Map(model.nodes.map((node) => [node.id, node]));
  const state = { data: structuredClone(scenario.input), clockMs: 0, httpCalls: 0, handled: false, records: [] };
  let node = model.nodes.find((item) => item.type.startsWith('trigger.'));
  let failed = false;

  while (node) {
    const { type, config } = node;
    let port = 'out';
    if (type === 'flow.if') port = condition(state.data, config);
    else if (type === 'flow.switch') {
      const actual = get(state.data, config.path);
      port = config.cases.find((item) => item.value === actual)?.port ?? 'default';
    } else if (type === 'data.map') {
      state.data = Object.fromEntries(
        Object.entries(config.fields)
          .map(([key, path]) => [key, get(state.data, path)])
          .filter(([, value]) => value !== undefined),
      );
    } else if (type === 'flow.wait') state.clockMs += config.seconds * 1000;
    else if (type === 'action.record') state.records.push({ list: config.list, value: structuredClone(state.data) });
    else if (type === 'action.http') {
      const attempts = config.maxAttempts ?? 3;
      for (let attempt = 1; ; attempt += 1) {
        const response = scenario.responses[Math.min(state.httpCalls, scenario.responses.length - 1)];
        state.httpCalls += 1;
        const { status, body = null, delayMs = 0 } = response;
        state.clockMs += delayMs;
        if (status >= 200 && status < 300) {
          state.data = { ...state.data, [config.as]: body, [`${config.as}Meta`]: { status, duracaoMs: delayMs } };
          break;
        }
        if (!RETRYABLE.has(status) || attempt >= attempts) {
          state.data = { ...state.data, erro: { bloco: node.label, status } };
          port = 'error';
          break;
        }
        state.clockMs += 1000 * 2 ** (attempt - 1);
      }
    }
    if (port === 'error') state.handled = true;
    const target = next(node.id, port);
    if (!target && port === 'error') failed = true;
    node = target ? byId.get(target) : undefined;
  }
  state.status = failed ? 'failed' : state.handled ? 'completed_with_handling' : 'succeeded';
  return state;
}

let failures = 0;
for (const scenario of cenarios) {
  const result = simulate(read(`modelos/${scenario.model}.json`), scenario);
  const { expect } = scenario;
  const problems = [];
  const record = result.records.at(-1);
  if (result.records.length !== 1) problems.push(`esperava 1 registro, houve ${result.records.length}`);
  if (record?.list !== expect.list) problems.push(`lista ${record?.list}, esperada ${expect.list}`);
  if (result.status !== expect.status) problems.push(`situação ${result.status}, esperada ${expect.status}`);
  if (result.httpCalls !== expect.httpCalls) problems.push(`${result.httpCalls} chamadas, esperadas ${expect.httpCalls}`);
  const waited = Math.round(result.clockMs / 1000);
  const scripted = Math.round(scenario.responses.reduce((sum, item) => sum + (item.delayMs ?? 0), 0) / 1000);
  if (waited - scripted !== expect.waitSeconds) problems.push(`espera de ${waited - scripted} s, esperada ${expect.waitSeconds} s`);
  for (const [path, value] of Object.entries(expect.fields)) {
    if (get(record?.value ?? {}, path) !== value) problems.push(`campo ${path} diferente de ${JSON.stringify(value)}`);
  }
  if (problems.length) failures += 1;
  console.log(`${problems.length ? 'FALHOU' : 'ok    '} ${scenario.id}${problems.length ? ` — ${problems.join('; ')}` : ''}`);
}
console.log(`\n${cenarios.length - failures}/${cenarios.length} cenários conferidos (simulação em memória).`);
process.exitCode = failures ? 1 : 0;
