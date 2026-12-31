import { DomainError } from '@flowforge/runtime';

/** Keyset pagination: the time of the last item plus its id as a tiebreak. */
export function encodeCursor(at: Date, id: string): string {
  return Buffer.from(JSON.stringify([at.toISOString(), id])).toString('base64url');
}

export function decodeCursor(cursor: string | undefined): { at: Date; id: string } | null {
  if (!cursor) return null;
  try {
    const [at, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as [string, string];
    const date = new Date(at);
    if (typeof id !== 'string' || Number.isNaN(date.getTime())) throw new Error('cursor');
    return { at: date, id };
  } catch {
    throw new DomainError('invalid_cursor', 'Cursor de paginação inválido.');
  }
}
