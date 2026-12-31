import { expect, test } from '@playwright/test';
import { createFlow, dragBetween, savedDraft, uniqueName } from './support';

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
