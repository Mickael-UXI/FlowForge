import { validateFlow, type FlowDocument, type Issue } from '@flowforge/engine';

/** What the server answered, and the drawing it was asked about. */
export interface ServerReport {
  document: FlowDocument;
  issues: Issue[];
}

const identity = (issue: Issue) => `${issue.code}|${issue.nodeId}|${issue.field}|${issue.port}`;

/**
 * Local checks always describe the drawing on screen. The server adds what only
 * it knows, but only while its answer is about that same drawing.
 */
export function mergeIssues(document: FlowDocument, report: ServerReport | null): Issue[] {
  const local = validateFlow(document);
  const found = [...local.errors, ...local.warnings];
  if (report?.document !== document) return found;
  const seen = new Set(found.map(identity));
  return [...found, ...report.issues.filter((issue) => !seen.has(identity(issue)))];
}
