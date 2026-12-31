import { expect, test } from '@playwright/test';
import { createFlow, uniqueName } from './support';

test('the step list is only built while it is on screen', async ({ page }) => {
  const flow = await createFlow(page, { name: uniqueName('Lista'), templateSlug: 'triagem-pedidos' });
  await page.goto(`/app/flows/${flow.id}`);
  await expect(page.locator('.react-flow__node')).toHaveCount(6);
  // Hidden on wide screens: building it costs one option for every pair of blocks on every keystroke.
  await expect(page.locator('.editor-steps select')).toHaveCount(0);

  await page.setViewportSize({ width: 360, height: 780 });
  await page.getByRole('group', { name: 'Painel visível' }).getByRole('button', { name: 'Passos' }).click();
  await expect(page.locator('.editor-steps select').first()).toBeVisible();
});
