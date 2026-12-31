// B03: validating and compiling a chain and a branched graph of comparable size. Run with tsx.
import { compileFlow, validateFlow } from '../../packages/engine/src/index';
import { branched, chain } from './documents.mjs';
import { save, summary } from './lib.mjs';

const WARMUP = 50;
const ROUNDS = 5;
const PER_ROUND = 200;

/** How many times edges are read while validating and compiling once. */
function edgeReads(document) {
  let reads = 0;
  const edges = new Proxy([...document.edges], {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1;
      return Reflect.get(target, key, receiver);
    },
  });
  const probe = { ...document, edges };
  validateFlow(probe);
  compileFlow(probe);
  return reads;
}

const cases = [chain(20), chain(100), branched(100)];
const results = cases.map((document) => {
  const once = () => {
    validateFlow(document);
    compileFlow(document);
  };
  for (let i = 0; i < WARMUP; i += 1) once();
  const rounds = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    const started = performance.now();
    for (let i = 0; i < PER_ROUND; i += 1) once();
    rounds.push((performance.now() - started) / PER_ROUND);
  }
  return {
    documento: document.name,
    blocos: document.nodes.length,
    ligacoes: document.edges.length,
    erros: validateFlow(document).errors.length,
    msPorChamada: summary(rounds),
    leiturasDeLigacoes: edgeReads(document),
  };
});
save('b03-motor', { condicoes: { aquecimento: WARMUP, rodadas: ROUNDS, chamadasPorRodada: PER_ROUND }, results });
