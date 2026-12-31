import { expect, test } from '@playwright/test';
import { createFlow, savedDraft, tabTo, uniqueName } from './support';

test.use({ viewport: { width: 360, height: 780 }, hasTouch: true });

test('a small screen and only the keyboard are enough to create, connect and test (T23)', async ({ page }) => {
  const flow = await createFlow(page, { name: uniqueName('T23') });
  await page.goto(`/app/flows/${flow.id}`);
  const tab = (name: string) => page.getByRole('group', { name: 'Painel visível' }).getByRole('button', { name });
  await expect(tab('Passos')).toHaveAttribute('aria-pressed', 'true');

  const addBlock = async (search: string) => {
    await tabTo(page, tab('Blocos'));
    await page.keyboard.press('Enter');
    await page.keyboard.press('/');
    await page.keyboard.press('Control+a');
    await page.keyboard.type(search);
    await page.keyboard.press('Enter');
  };
  await addBlock('iniciar');
  await addBlock('guardar');

  // The second block is inserted after the first and already connected.
  await expect.poll(async () => (await savedDraft(page, flow.id)).document.edges.length).toBe(1);

  // The same connection can be undone and redone from the list, without dragging.
  await tabTo(page, tab('Passos'));
  await page.keyboard.press('Enter');
  const port = page.locator('.editor-steps [data-field="port:out"]').first();
  await tabTo(page, port);
  await port.selectOption('');
  await expect.poll(async () => (await savedDraft(page, flow.id)).document.edges.length).toBe(0);
  await port.selectOption({ label: 'Guardar registro' });
  await expect.poll(async () => (await savedDraft(page, flow.id)).document.edges.length).toBe(1);

  const configure = page.locator('.editor-steps').getByRole('button', { name: 'Configurar Guardar registro' });
  await tabTo(page, configure);
  await page.keyboard.press('Enter');
  const list = page.locator('.editor-inspector [data-field="list"]');
  await tabTo(page, list);
  await page.keyboard.press('Control+a');
  await page.keyboard.type('testes-teclado');

  await tabTo(page, page.getByRole('button', { name: 'Testar' }));
  await page.keyboard.press('Enter');
  await tabTo(page, page.getByRole('dialog').getByRole('button', { name: 'Executar teste' }));
  await page.keyboard.press('Enter');
  await expect(page.locator('.run-panel').getByText('Concluída', { exact: true }).first()).toBeVisible({ timeout: 30_000 });

  expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(360);
});
