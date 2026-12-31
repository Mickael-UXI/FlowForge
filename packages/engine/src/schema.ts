import { z } from 'zod';
import { LIMITS } from './limits';
import { isValidPath } from './paths';
import { isValidTimezone, parseCron } from './schedule';
import { HTTP_METHODS, NODE_TYPES, OPERATORS, type FlowDocument, type NodeType } from './types';

export const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const id = z.string().regex(ID_PATTERN, 'Identificador inválido');

export const nodeSchema = z.object({
  id,
  type: z.enum(NODE_TYPES),
  label: z.string().max(80),
  position: z.object({ x: z.number(), y: z.number() }),
  config: z.record(z.string(), z.unknown()),
});

export const edgeSchema = z.object({
  id: z.string().min(1).max(220),
  source: id,
  sourcePort: z.string().min(1).max(64),
  target: id,
  targetPort: z.string().min(1).max(64),
});

/** Structural schema: a draft may be incomplete but must have this shape. */
export const documentSchema: z.ZodType<FlowDocument> = z.object({
  format: z.literal('flowforge'),
  schemaVersion: z.literal(1),
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(120),
  summary: z.string().max(500).default(''),
  category: z.string().max(40).default('Geral'),
  locale: z.string().max(10).default('pt-BR'),
  nodes: z.array(nodeSchema).max(LIMITS.maxNodes),
  edges: z.array(edgeSchema).max(LIMITS.maxEdges),
});

const dataPath = z.string().refine(isValidPath, 'Informe um campo, como estoque.disponiveis');
const outputKey = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/, 'Use letras, números e _ (sem espaços)');
const pathMap = z.record(outputKey, dataPath);
const sample = z.record(z.string(), z.unknown()).optional();
const AUTH_HEADER = /authorization|cookie|token|secret|api[-_]?key|^host$|^content-length$/i;

const relativePath = z
  .string()
  .min(1, 'Informe o caminho')
  .max(500)
  .refine(
    (path) => path.startsWith('/') && !path.startsWith('//') && !/[\s?#\\]|:\/\/|(^|\/)\.\.(\/|$)/.test(path),
    'Use um caminho relativo iniciado por /, sem domínio, "?" ou ".."',
  );

const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const CONFIG_SCHEMAS = {
  'trigger.manual': z.object({ sample }),
  'trigger.webhook': z.object({
    event: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/, 'Informe o nome do evento, como pedido.criado'),
    sample,
  }),
  'trigger.schedule': z.object({
    cron: z.string().superRefine((value, context) => {
      try {
        parseCron(value);
      } catch (error) {
        context.addIssue({ code: 'custom', message: (error as Error).message });
      }
    }),
    timezone: z.string().refine(isValidTimezone, 'Escolha um fuso IANA, como America/Sao_Paulo'),
    missed: z.enum(['skip', 'run_last']),
    overlap: z.enum(['skip', 'allow']),
    sample,
  }),
  'action.http': z.object({
    connectionKey: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'Escolha uma conexão'),
    method: z.enum(HTTP_METHODS),
    path: relativePath,
    query: pathMap.optional(),
    headers: z
      .record(z.string().regex(/^[A-Za-z0-9-]{1,64}$/), z.string().max(500).regex(/^[^\r\n]*$/))
      .optional()
      .refine(
        (headers) => !headers || Object.keys(headers).every((name) => !AUTH_HEADER.test(name)),
        'Autenticação fica na conexão, nunca nos cabeçalhos do bloco',
      ),
    body: pathMap.optional(),
    as: outputKey,
    timeoutMs: z.number().int().min(LIMITS.minHttpTimeoutMs).max(LIMITS.maxHttpTimeoutMs).optional(),
    maxAttempts: z.number().int().min(1).max(LIMITS.maxAttempts).optional(),
    baseDelayMs: z.number().int().min(100).max(60_000).optional(),
  }),
  'data.map': z.object({
    fields: pathMap.refine((fields) => Object.keys(fields).length > 0, 'Adicione ao menos um campo'),
  }),
  'flow.if': z
    .object({ path: dataPath, op: z.enum(OPERATORS), value: z.unknown().optional() })
    .superRefine((config, context) => {
      if (config.op === 'exists') return;
      const issue = (message: string) => context.addIssue({ code: 'custom', path: ['value'], message });
      if (config.value === undefined) issue('Informe o valor de comparação');
      else if (['gt', 'gte', 'lt', 'lte'].includes(config.op) && typeof config.value !== 'number') {
        issue('Esta comparação precisa de um número');
      }
    }),
  'flow.switch': z.object({
    path: dataPath,
    cases: z
      .array(z.object({ value: scalar, port: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'Nome de saída inválido') }))
      .min(1, 'Adicione ao menos um caso')
      .max(12)
      .superRefine((cases, context) => {
        const ports = new Set(['default', 'error']);
        const values = new Set<string>();
        cases.forEach((item, index) => {
          if (ports.has(item.port)) context.addIssue({ code: 'custom', path: [index, 'port'], message: 'Saída repetida ou reservada' });
          const key = JSON.stringify(item.value);
          if (values.has(key)) context.addIssue({ code: 'custom', path: [index, 'value'], message: 'Valor repetido' });
          ports.add(item.port);
          values.add(key);
        });
      }),
  }),
  'flow.wait': z.object({
    seconds: z.number().int('Use segundos inteiros').min(1, 'Use um valor maior que zero').max(LIMITS.maxWaitSeconds),
  }),
  'action.record': z.object({
    list: z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}$/, 'Use letras minúsculas, números e hífen'),
  }),
} satisfies Record<NodeType, z.ZodType>;

export type NodeConfig<T extends NodeType> = z.infer<(typeof CONFIG_SCHEMAS)[T]>;

const locale = z.locales.pt().localeError;

export function checkConfig(type: NodeType, config: unknown): { field: string; message: string }[] {
  const result = CONFIG_SCHEMAS[type].safeParse(config, {
    error: (issue) => (issue.input === undefined ? 'Preencha este campo' : locale(issue)),
  });
  if (result.success) return [];
  return result.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message }));
}
