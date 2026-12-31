import { expect, test as setup } from '@playwright/test';
import { STATE } from './support';

setup('signs in with the demonstration account', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: /demonstração/i }).click();
  await page.getByRole('button', { name: /^Entrar/ }).click();
  await expect(page.getByRole('heading', { name: 'Painel' })).toBeVisible();
  await page.context().storageState({ path: STATE });
});
