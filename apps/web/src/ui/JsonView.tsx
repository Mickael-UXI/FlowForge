import { formatJson } from '@/lib/format';

/** Shows data as text; nothing inside it is ever rendered as markup. */
export function JsonView({ value, empty = 'Sem dados.', label }: { value: unknown; empty?: string; label?: string }) {
  if (value === null || value === undefined) return <p className="muted small">{empty}</p>;
  return (
    <pre className="json" tabIndex={0} aria-label={label ?? 'Dados em JSON'}>
      {formatJson(value)}
    </pre>
  );
}
