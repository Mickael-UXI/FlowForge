/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { createFlow, uniqueName } from './support';

const WIDTHS = [360, 768, 1440];
const PAGES = ['/', '/app', '/app/flows', '/app/library', '/app/runs', '/app/records', '/app/connections', '/app/team', '/app/settings', '/app/health'];

test('no page scrolls sideways at 360, 768 or 1440 pixels', async ({ page }) => {
  const flow = await createFlow(page, { name: uniqueName('Layout'), templateSlug: 'triagem-pedidos' });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`${page.url()} ${error.message}`));
  const wide: string[] = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of [...PAGES, `/app/flows/${flow.id}`]) {
      await page.goto(path);
      await expect(page.getByRole('status').filter({ hasText: /Carregando|Abrindo/ })).toHaveCount(0);
      const scroll = Number(await page.evaluate('document.documentElement.scrollWidth'));
      if (scroll > width) wide.push(`${path} em ${width}px mede ${scroll}px`);
    }
  }
  expect(wide).toEqual([]);
  expect(errors).toEqual([]);
});

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('no sign-in page scrolls sideways at phone width', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const wide: string[] = [];
    for (const path of ['/login', '/signup', '/forgot', '/reset-password?token=x']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      // The demonstration button only appears after the server answers.
      await page.waitForLoadState('networkidle');
      const scroll = Number(await page.evaluate('document.documentElement.scrollWidth'));
      if (scroll > 360) wide.push(`${path} mede ${scroll}px`);
    }
    expect(wide).toEqual([]);
  });
});

test('switching workspace takes the other workspace data off the screen (T18)', async ({ page }) => {
  const flow = await createFlow(page, { name: uniqueName('Privado') });
  const second = uniqueName('Outro');
  const created = await page.request.post('/v1/workspaces', {
    headers: { origin: process.env.WEB_URL || 'http://localhost:3000' },
    data: { name: second },
  });
  expect(created.ok()).toBe(true);

  await page.goto('/app/flows');
  await expect(page.getByRole('link', { name: flow.name })).toBeVisible();
  await page.getByLabel('Workspace').selectOption({ label: second });
  await expect(page.getByRole('link', { name: flow.name })).toHaveCount(0);
});

test('every editor action stays on screen at phone and tablet widths', async ({ page }) => {
  const flow = await createFlow(page, { name: uniqueName('Acoes'), templateSlug: 'triagem-pedidos' });
  for (const width of [360, 768]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`/app/flows/${flow.id}`);
    for (const name of ['Desfazer', 'Salvar agora', /^Problemas/, 'Testar', 'Publicar', 'Versões']) {
      await expect(page.getByRole('button', { name }), `${name} em ${width}px`).toBeInViewport({ ratio: 1 });
    }
    await expect(page.locator('.more > summary')).toBeInViewport({ ratio: 1 });
  }
});

test('the whole drawing stays visible while the run history is open', async ({ page }) => {
  const flow = await createFlow(page, { name: uniqueName('Historico'), templateSlug: 'triagem-pedidos' });
  await page.goto(`/app/flows/${flow.id}`);
  await page.getByRole('button', { name: 'Testar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Executar teste' }).click();
  await expect(page.locator('.run-panel').getByText('Concluída', { exact: true }).first()).toBeVisible({ timeout: 30_000 });

  const outside = () =>
    page.evaluate(() => {
      const canvas = document.querySelector('.editor-canvas')!.getBoundingClientRect();
      return [...document.querySelectorAll('.react-flow__node')].filter((node) => {
        const box = node.getBoundingClientRect();
        return box.top < canvas.top || box.bottom > canvas.bottom || box.left < canvas.left || box.right > canvas.right;
      }).length;
    });
  await expect.poll(outside).toBe(0);
});
