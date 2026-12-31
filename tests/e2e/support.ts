import { expect, type Locator, type Page } from '@playwright/test';

/** Session saved by the setup project: the suite signs in once. */
export const STATE = '.local/e2e-auth.json';

export const origin = () => process.env.WEB_URL || 'http://localhost:3000';

interface Draft {
  revision: number;
  document: {
    name: string;
    nodes: { id: string; type: string; label: string; position: { x: number; y: number } }[];
    edges: { source: string; sourcePort: string; target: string }[];
  };
}

/** The first workspace of the signed-in account, the one the interface opens. */
async function headers(page: Page) {
  const response = await page.request.get('/v1/me');
  expect(response.ok()).toBe(true);
  const me = (await response.json()) as { workspaces: { id: string }[] };
  return { origin: origin(), 'x-workspace-id': me.workspaces[0]!.id };
}

/** A new flow owned by the test, created through the API. */
export async function createFlow(page: Page, body: { name?: string; templateSlug?: string; document?: unknown }) {
  const response = await page.request.post('/v1/workflows', { headers: await headers(page), data: body });
  expect(response.status()).toBe(201);
  return (await response.json()) as { id: string; name: string };
}

/** The draft as the server has it. */
export async function savedDraft(page: Page, id: string): Promise<Draft> {
  const response = await page.request.get(`/v1/workflows/${id}`, { headers: await headers(page) });
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { draft: Draft }).draft;
}

/** Every run the server has for one flow. */
export async function savedRuns(page: Page, workflowId: string): Promise<{ id: string }[]> {
  const response = await page.request.get(`/v1/runs?workflowId=${workflowId}`, { headers: await headers(page) });
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { items: { id: string }[] }).items;
}

export const uniqueName = (prefix: string) => `${prefix} ${Date.now().toString(36)}`;

/** Moves focus with Tab only, which proves the control is reachable without a pointer. */
export async function tabTo(page: Page, target: Locator, limit = 200) {
  await expect(target).toBeVisible();
  for (let presses = 0; presses < limit; presses += 1) {
    if (await target.evaluate((element) => element === element.ownerDocument.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab não chegou a ${target}`);
}

/** Drags one element's centre onto another's, the way a person draws a connection. */
export async function dragBetween(page: Page, from: Locator, to: Locator) {
  const [a, b] = [await from.boundingBox(), await to.boundingBox()];
  if (!a || !b) throw new Error('Elemento sem posição na tela');
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.mouse.up();
}
