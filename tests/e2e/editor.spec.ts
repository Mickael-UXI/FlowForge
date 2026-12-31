import { expect, test } from '@playwright/test';
import { createFlow, dragBetween, origin, savedDraft, savedRuns, uniqueName } from './support';

test('dragging, connecting, moving, undo, redo and reopening keep one copy of everything (T02)', async ({ page }) => {
  const flow = await createFlow(page, { name: uniqueName('T02') });
  await page.goto(`/app/flows/${flow.id}`);

  const pane = page.locator('.react-flow__pane');
  await page.getByRole('button', { name: 'Iniciar manualmente', exact: true }).dragTo(pane, { targetPosition: { x: 40, y: 220 } });
  await page.getByRole('button', { name: 'Guardar registro', exact: true }).dragTo(pane, { targetPosition: { x: 340, y: 220 } });
  await expect(page.locator('.react-flow__node')).toHaveCount(2);

  await dragBetween(page, page.getByLabel('Saída Seguir de Iniciar manualmente'), page.getByLabel('Entrada de Guardar registro'));
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);

  const record = async () => (await savedDraft(page, flow.id)).document.nodes.find((node) => node.type === 'action.record');
  await expect.poll(record).toBeDefined();
  await expect.poll(async () => (await savedDraft(page, flow.id)).document.edges.length).toBe(1);
  const before = (await record())!.position;

  const head = page.locator('.react-flow__node').filter({ hasText: 'Guardar registro' }).locator('.fblock-head');
  const box = (await head.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 140, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await record())!.position.y).toBeGreaterThan(before.y + 80);
  const moved = (await record())!.position;

  // One drag is one step back.
  await page.getByRole('button', { name: 'Desfazer' }).click();
  await expect.poll(async () => (await record())!.position).toEqual(before);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(async () => (await record())!.position).toEqual(moved);

  await page.reload();
  await expect(page.locator('.react-flow__node')).toHaveCount(2);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  const draft = await savedDraft(page, flow.id);
  expect(draft.document.nodes).toHaveLength(2);
  expect(draft.document.edges).toHaveLength(1);
  expect((await record())!.position).toEqual(moved);
});

test('a publishing problem leads to the exact block and field, and the draft stays (T03)', async ({ page }) => {
  const flow = await createFlow(page, { name: uniqueName('T03') });
  await page.goto(`/app/flows/${flow.id}`);
  await page.getByRole('button', { name: 'Iniciar manualmente', exact: true }).click();
  await page.getByRole('button', { name: 'Guardar registro', exact: true }).click();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await page.locator('.editor-inspector [data-field="list"]').fill('');

  await page.getByRole('button', { name: 'Problemas (1)' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Impedem a publicação' })).toBeVisible();
  await dialog.locator('.issues').first().getByRole('button').click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.editor-inspector [data-field="list"]')).toBeFocused();

  await page.getByRole('button', { name: 'Publicar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Publicar versão' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  const draft = await savedDraft(page, flow.id);
  expect(draft.document.nodes).toHaveLength(2);
});

test('a second tab cannot silently overwrite the first (T20)', async ({ page }) => {
  const flow = await createFlow(page, { name: uniqueName('T20') });
  const other = await page.context().newPage();
  await page.goto(`/app/flows/${flow.id}`);
  await other.goto(`/app/flows/${flow.id}`);
  await expect(other.getByLabel('Nome do fluxo')).toHaveValue(flow.name);

  await page.getByLabel('Nome do fluxo').fill(`${flow.name} primeira`);
  await expect.poll(async () => (await savedDraft(page, flow.id)).document.name).toBe(`${flow.name} primeira`);

  await other.getByLabel('Nome do fluxo').fill(`${flow.name} segunda`);
  const dialog = other.getByRole('dialog', { name: 'Este fluxo foi alterado em outro lugar' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Guardar o meu como uma cópia' }).click();

  await other.waitForURL((url) => !url.pathname.endsWith(flow.id));
  await expect(other.getByLabel('Nome do fluxo')).toHaveValue(`${flow.name} segunda (minha cópia)`);
  expect((await savedDraft(page, flow.id)).document.name).toBe(`${flow.name} primeira`);
});

test('from template to a published version, recovering from a temporary failure', async ({ page }) => {
  await page.goto('/app/library');
  await page
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name: 'Triagem de pedidos' }) })
    .getByRole('button', { name: 'Usar modelo' })
    .click();
  await page.waitForURL('**/app/flows/wf_*');
  await expect(page.locator('.react-flow__node')).toHaveCount(6);
  await expect(page.getByText('Rascunho', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Testar' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Comportamento da API de demonstração').selectOption('demonstracao');
  await dialog.getByRole('button', { name: 'Executar teste' }).click();

  const history = page.locator('.run-panel');
  await expect(history.getByText('Concluída', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await expect(history.getByText(/503/).first()).toBeVisible();

  await page.getByRole('button', { name: 'Publicar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Publicar/ }).click();
  await expect(page.getByRole('dialog', { name: 'Versão v1 publicada' })).toBeVisible();
});

test('the search shortcut is ready for the very next key and replaces the previous term', async ({ page }) => {
  // A slow device: the next frame is late, the next key press is not.
  await page.addInitScript(() => {
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) => window.setTimeout(() => frame(callback), 300);
  });
  const flow = await createFlow(page, { name: uniqueName('Atalho') });
  await page.goto(`/app/flows/${flow.id}`);
  const search = page.getByRole('searchbox', { name: /Buscar bloco/ });
  await search.fill('iniciar');
  await search.blur();

  await page.keyboard.press('/');
  await page.keyboard.type('guardar');

  await expect(search).toHaveValue('guardar');
});

test('a double click while the answer is slow starts one run, and a later click starts another (R01)', async ({ page }) => {
  const flow = await createFlow(page, { name: uniqueName('R01'), templateSlug: 'suporte' });
  await page.goto(`/app/flows/${flow.id}`);
  await page.route(`**/v1/workflows/${flow.id}/runs`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    await route.continue();
  });
  const runs = async () => (await savedRuns(page, flow.id)).length;
  const open = () => page.getByRole('button', { name: 'Testar' }).click();
  const confirm = () => page.getByRole('dialog').getByRole('button', { name: /Executar teste|Iniciando/ });

  await open();
  await confirm().dblclick();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(await runs()).toBe(1);

  await open();
  await confirm().click();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(await runs()).toBe(2);
});

test('a block dragged after zooming and panning is saved where it was dropped (R02)', async ({ page }) => {
  const flow = await createFlow(page, { name: uniqueName('R02'), templateSlug: 'triagem-pedidos' });
  await page.goto(`/app/flows/${flow.id}`);
  await expect(page.locator('.react-flow__node')).toHaveCount(6);
  const positions = async () =>
    Object.fromEntries((await savedDraft(page, flow.id)).document.nodes.map((node) => [node.label, node.position]));
  const before = await positions();
  const viewport = page.locator('.react-flow__viewport');
  const transform = () => viewport.evaluate((element) => getComputedStyle(element).transform);
  const fitted = await transform();

  await page.getByRole('button', { name: 'Aproximar' }).click();
  await expect.poll(transform).not.toBe(fitted);
  const pane = (await page.locator('.react-flow__pane').boundingBox())!;
  // Pans by dragging empty canvas near a corner.
  await page.mouse.move(pane.x + 12, pane.y + 12);
  await page.mouse.down();
  await page.mouse.move(pane.x + 92, pane.y + 52, { steps: 8 });
  await page.mouse.up();

  const label = 'Receber evento';
  const head = page.locator('.react-flow__node').filter({ hasText: label }).first().locator('.fblock-head');
  const box = (await head.boundingBox())!;
  const zoom = await viewport.evaluate((element) => new DOMMatrixReadOnly(getComputedStyle(element).transform).a);
  const [dx, dy] = [60, 90];
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  // Small steps, as a real pointer sends: the movement before a drag is recognised is not applied.
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 60 });
  await page.mouse.up();

  await expect.poll(async () => (await positions())[label]).not.toEqual(before[label]);
  const after = await positions();
  // Screen distance divided by the zoom, within the few pixels spent recognising a drag.
  expect(Math.abs(after[label]!.x - before[label]!.x - dx / zoom)).toBeLessThan(6);
  expect(Math.abs(after[label]!.y - before[label]!.y - dy / zoom)).toBeLessThan(6);
  for (const name of Object.keys(before).filter((item) => item !== label)) expect(after[name]).toEqual(before[name]);

  await page.reload();
  await expect(page.locator('.react-flow__node')).toHaveCount(6);
  expect(await positions()).toEqual(after);
});

test('several requests to save during a slow one never conflict with each other', async ({ page }) => {
  const flow = await createFlow(page, { name: uniqueName('Salvar') });
  await page.goto(`/app/flows/${flow.id}`);
  const sent: number[] = [];
  await page.route(`**/v1/workflows/${flow.id}/draft`, async (route) => {
    sent.push((route.request().postDataJSON() as { baseRevision: number }).baseRevision);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route.continue();
  });

  const name = page.getByLabel('Nome do fluxo');
  await name.fill(`${flow.name} um`);
  await expect.poll(() => sent.length).toBe(1);
  await name.fill(`${flow.name} dois`);
  // Both arrive while the first save is still on its way.
  await page.getByRole('button', { name: 'Salvar agora' }).click();
  await page.getByRole('button', { name: 'Salvar agora' }).click();

  await expect.poll(async () => (await savedDraft(page, flow.id)).document.name).toBe(`${flow.name} dois`);
  await page.waitForTimeout(2_500);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(new Set(sent).size, `revisões enviadas: ${sent.join(', ')}`).toBe(sent.length);
});

test('leaving the editor right after a change still saves it', async ({ page }) => {
  const flow = await createFlow(page, { name: uniqueName('Sair') });
  await page.goto(`/app/flows/${flow.id}`);
  await page.getByLabel('Nome do fluxo').fill(`${flow.name} alterado`);
  // Sooner than the autosave delay, by a link inside the application.
  await page.getByRole('link', { name: 'Fluxos', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/app/flows');
  await expect.poll(async () => (await savedDraft(page, flow.id)).document.name, { timeout: 5_000 }).toBe(`${flow.name} alterado`);
});

test('switching workspace right after a change saves it in the workspace it belongs to', async ({ page }) => {
  const flow = await createFlow(page, { name: uniqueName('Trocar') });
  const second = uniqueName('Outra equipe');
  const created = await page.request.post('/v1/workspaces', { headers: { origin: origin() }, data: { name: second } });
  expect(created.ok()).toBe(true);
  await page.goto(`/app/flows/${flow.id}`);
  await page.getByLabel('Nome do fluxo').fill(`${flow.name} alterado`);
  await page.getByLabel('Workspace').selectOption({ label: second });
  await expect.poll(async () => (await savedDraft(page, flow.id)).document.name, { timeout: 5_000 }).toBe(`${flow.name} alterado`);
});

test('the editor history says when the data of a run was removed by retention', async ({ page }) => {
  const flow = await createFlow(page, { name: uniqueName('Retencao'), templateSlug: 'suporte' });
  // Retention runs after 30 days at the soonest; the answer is altered on its way instead.
  await page.route(/\/v1\/runs\/run_[^/?]+$/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), payloadRemoved: true } });
  });
  await page.goto(`/app/flows/${flow.id}`);
  await page.getByRole('button', { name: 'Testar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Executar teste' }).click();
  await expect(page.locator('.run-detail')).toContainText('removidos pela política de retenção');
});
