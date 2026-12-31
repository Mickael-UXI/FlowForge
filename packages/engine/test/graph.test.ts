import { describe, expect, it } from 'vitest';
import { compileFlow, validateFlow } from '../src';
import { doc, edge, node, thresholdFlow } from './fixtures';

const codes = (document: ReturnType<typeof thresholdFlow>) => validateFlow(document).errors.map((issue) => issue.code);

describe('validateFlow', () => {
  it('accepts a complete conditional flow', () => {
    expect(validateFlow(thresholdFlow()).errors).toEqual([]);
  });

  it('requires exactly one trigger', () => {
    const none = doc([node('a', 'action.record', { list: 'x' })], []);
    expect(codes(none)).toContain('trigger_missing');
    const two = thresholdFlow();
    two.nodes.push(node('other', 'trigger.manual'));
    expect(codes(two)).toContain('trigger_multiple');
  });

  it('rejects cycles and self references', () => {
    const cyclic = thresholdFlow();
    cyclic.edges.push(edge('review', 'out', 'check'));
    expect(codes(cyclic)).toContain('cycle');
    const selfish = thresholdFlow();
    selfish.edges.push(edge('review', 'out', 'review'));
    expect(codes(selfish)).toContain('self_loop');
  });

  it('rejects orphan blocks, unknown ports and two edges on one port', () => {
    const orphan = thresholdFlow();
    orphan.nodes.push(node('lonely', 'action.record', { list: 'x' }));
    expect(validateFlow(orphan).errors).toContainEqual(expect.objectContaining({ code: 'unreachable', nodeId: 'lonely' }));

    const port = thresholdFlow();
    port.edges[1] = edge('check', 'maybe', 'review');
    expect(codes(port)).toContain('edge_bad_port');

    const double = thresholdFlow();
    double.edges.push(edge('check', 'true', 'normal'));
    expect(codes(double)).toContain('port_multiple_edges');
  });

  it('requires every decision output to end in an action', () => {
    const open = thresholdFlow();
    open.edges = open.edges.filter((item) => item.sourcePort !== 'false');
    open.nodes = open.nodes.filter((item) => item.id !== 'normal');
    expect(validateFlow(open).errors).toContainEqual(
      expect.objectContaining({ code: 'dead_end', nodeId: 'check', port: 'false' }),
    );
  });

  it('points to the exact field of a broken configuration', () => {
    const broken = thresholdFlow();
    broken.nodes[1]!.config = { path: '', op: 'gte' };
    const fields = validateFlow(broken)
      .errors.filter((issue) => issue.code === 'config_invalid')
      .map((issue) => `${issue.nodeId}.${issue.field}`);
    expect(fields).toContain('check.path');
    expect(fields).toContain('check.value');
  });

  it('accepts convergence of exclusive branches', () => {
    const converge = doc(
      [
        node('start', 'trigger.manual'),
        node('check', 'flow.if', { path: 'a', op: 'exists' }),
        node('keep', 'action.record', { list: 'x' }),
      ],
      [edge('start', 'out', 'check'), edge('check', 'true', 'keep'), edge('check', 'false', 'keep')],
    );
    expect(validateFlow(converge).errors).toEqual([]);
  });

  it('rejects absolute URLs and protocol relative paths in HTTP blocks', () => {
    for (const path of ['https://evil.test/x', '//evil.test/x', 'revisoes']) {
      const flow = doc(
        [node('start', 'trigger.manual'), node('call', 'action.http', { connectionKey: 'demo', method: 'GET', path, as: 'r' })],
        [edge('start', 'out', 'call')],
      );
      expect(validateFlow(flow).errors).toContainEqual(expect.objectContaining({ code: 'config_invalid', field: 'path' }));
    }
  });
});

describe('compileFlow', () => {
  it('is deterministic and ignores visual positions', () => {
    const moved = thresholdFlow();
    moved.nodes.reverse();
    moved.nodes.forEach((item, index) => (item.position = { x: index * 7, y: -index }));
    expect(compileFlow(moved).order).toEqual(compileFlow(thresholdFlow()).order);
    expect(compileFlow(moved).checksum).toBe(compileFlow(thresholdFlow()).checksum);
  });

  it('changes checksum when behaviour changes', () => {
    expect(compileFlow(thresholdFlow(75000)).checksum).not.toBe(compileFlow(thresholdFlow()).checksum);
  });
});
