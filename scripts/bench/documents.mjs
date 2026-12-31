// Deterministic synthetic flows used by the benchmarks.

const node = (id, type, config, index, label = id) => ({
  id,
  type,
  label,
  position: { x: (index % 8) * 280, y: Math.floor(index / 8) * 200 },
  config,
});
const edge = (source, port, target) => ({ id: `${source}-${port}-${target}`, source, sourcePort: port, target, targetPort: 'in' });
const wrap = (name, nodes, edges) => ({
  format: 'flowforge',
  schemaVersion: 1,
  id: name,
  name,
  summary: '',
  category: 'Ensaio',
  locale: 'pt-BR',
  nodes,
  edges,
});

/** Trigger, `size - 2` field selections and one record. */
export function chain(size) {
  const nodes = [node('inicio', 'trigger.manual', { sample: { valor: 1 } }, 0)];
  for (let i = 1; i < size - 1; i += 1) nodes.push(node(`campo${i}`, 'data.map', { fields: { valor: 'valor' } }, i));
  nodes.push(node('guardar', 'action.record', { list: 'ensaio' }, size - 1));
  return wrap(`cadeia-${size}`, nodes, nodes.slice(1).map((item, i) => edge(nodes[i].id, 'out', item.id)));
}

/** A binary tree of conditions whose leaves are records, with at most `size` blocks. */
export function branched(size) {
  const nodes = [node('inicio', 'trigger.manual', { sample: { valor: 1 } }, 0)];
  const edges = [];
  const open = [['inicio', 'out']];
  const add = (type, config, [source, port]) => {
    const id = `${type === 'flow.if' ? 'se' : 'fim'}${nodes.length}`;
    nodes.push(node(id, type, config, nodes.length));
    edges.push(edge(source, port, id));
    return id;
  };
  while (nodes.length + open.length + 1 < size) {
    const id = add('flow.if', { path: 'valor', op: 'gte', value: nodes.length }, open.shift());
    open.push([id, 'true'], [id, 'false']);
  }
  for (const port of open) add('action.record', { list: 'ensaio' }, port);
  return wrap(`ramificado-${nodes.length}`, nodes, edges);
}
