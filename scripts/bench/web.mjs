// B01, B02 and B07 in a real browser against running built services.
/* global window, document, MutationObserver, requestIdleCallback */
import { createRequire } from 'node:module';
import { expectOk, pause, save, signIn, summary, WEB } from './lib.mjs';
import { branched, chain } from './documents.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('@playwright/test');

const OPEN_ROUNDS = 5;
const DRAG_STEPS = 40;
const DRAGS = 3;
const TYPED = 'Bloco renomeado no ensaio';
const CYCLES = 20;
const VIEWPORT = { width: 1440, height: 900 };

const api = await signIn(WEB);
const create = async (document, name) => (await expectOk(api.call('/v1/workflows', { body: { document: { ...document, name } } }), `criar ${name}`)).id;

const browser = await chromium.launch();

/** One sign-in for every page: the product allows only a few attempts a minute. */
async function signedInState() {
  const context = await browser.newContext();
  const response = await context.request.post(`${WEB}/api/auth/sign-in/email`, {
    headers: { origin: WEB },
    data: { email: process.env.DEMO_USER_EMAIL || 'demo@flowforge.local', password: process.env.DEMO_USER_PASSWORD || 'flowforge-local-demo' },
  });
  if (!response.ok()) throw new Error(`Login falhou: ${response.status()}`);
  const state = await context.storageState();
  await context.close();
  return state;
}
const storageState = await signedInState();

async function openPage() {
  const context = await browser.newContext({ viewport: VIEWPORT, storageState });
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  await session.send('Performance.enable');
  return { context, page, session };
}

async function metrics(session) {
  await session.send('HeapProfiler.collectGarbage');
  const { metrics: list } = await session.send('Performance.getMetrics');
  const value = Object.fromEntries(list.map((item) => [item.name, item.value]));
  return {
    heapMb: Math.round((value.JSHeapUsedSize / 1024 / 1024) * 10) / 10,
    domNodes: value.Nodes,
    listeners: value.JSEventListeners,
    layouts: value.LayoutCount,
    styleRecalcs: value.RecalcStyleCount,
    scriptMs: Math.round(value.ScriptDuration * 1000),
  };
}

/** Time from a pointer or key event to the frame that follows it. */
const RECORD_FRAMES = `
  window.__frames = [];
  for (const type of ['pointermove', 'keydown']) {
    addEventListener(type, () => {
      const started = performance.now();
      requestAnimationFrame(() => setTimeout(() => window.__frames.push(performance.now() - started)));
    }, { capture: true, passive: true });
  }
`;

async function openEditor(page, id, blocks) {
  const started = Date.now();
  await page.goto(`${WEB}/app/flows/${id}`);
  await page.waitForFunction((count) => document.querySelectorAll('.react-flow__node').length === count, blocks, { timeout: 60_000 });
  await page.evaluate(() => new Promise((resolve) => requestIdleCallback(() => resolve(true))));
  return Date.now() - started;
}

// B01: open the editor with 20 and 100 blocks; 250 is above the product limit.
const opening = [];
for (const [document, label] of [[chain(20), 'cadeia-20'], [chain(100), 'cadeia-100'], [branched(100), 'ramificado-100']]) {
  const id = await create(document, `B01 ${label} ${Date.now()}`);
  const times = [];
  let after;
  let cold;
  for (let round = 0; round < OPEN_ROUNDS; round += 1) {
    const { context, page, session } = await openPage();
    const first = await openEditor(page, id, document.nodes.length);
    if (round === 0) cold = first;
    times.push(await openEditor(page, id, document.nodes.length));
    after = await metrics(session);
    await context.close();
  }
  opening.push({ documento: label, blocos: document.nodes.length, primeiraAberturaMs: cold, reaberturaMs: summary(times), memoria: after });
}
const oversized = await api.call('/v1/workflows', { body: { document: { ...chain(250), name: `B01 250 ${Date.now()}` } } });
save('b01-editor', { rodadas: OPEN_ROUNDS, documentos: opening, duzentosECinquentaBlocos: { status: oversized.status, codigo: oversized.data?.code } });

// B02: drag one block, rename it, undo.
const interaction = [];
for (const [document, label] of [[branched(100), 'ramificado-100'], [chain(20), 'cadeia-20']]) {
  const id = await create(document, `B02 ${label} ${Date.now()}`);
  const { context, page } = await openPage();
  await page.addInitScript(RECORD_FRAMES);
  await openEditor(page, id, document.nodes.length);
  let saves = 0;
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().includes(`/v1/workflows/${id}/draft`)) saves += 1;
  });
  const drags = [];
  const redrawn = [];
  for (let round = 0; round < DRAGS; round += 1) {
    const node = page.locator('.react-flow__node').first();
    const box = await node.locator('.fblock-head').boundingBox();
    await page.evaluate(() => {
      window.__frames = [];
      window.__touched = new Set();
      window.__observer = new MutationObserver((list) => {
        for (const item of list) {
          const element = (item.target.nodeType === 1 ? item.target : item.target.parentElement)?.closest('.react-flow__node');
          if (element) window.__touched.add(element.dataset.id);
        }
      });
      window.__observer.observe(document.querySelector('.react-flow__nodes'), { subtree: true, attributes: true, childList: true, characterData: true });
    });
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    for (let step = 1; step <= DRAG_STEPS; step += 1) {
      await page.mouse.move(box.x + box.width / 2 + step * 3, box.y + box.height / 2 + step * 2);
    }
    await page.mouse.up();
    await page.waitForTimeout(200);
    drags.push(...(await page.evaluate(() => window.__frames)));
    redrawn.push(await page.evaluate(() => (window.__observer.disconnect(), window.__touched.size)));
  }
  await page.waitForTimeout(2_500);
  const savesAfterDrags = saves;

  await page.locator('.react-flow__node').first().locator('.fblock-head').click();
  const field = page.locator('.editor-inspector [data-field="label"]');
  await field.fill('');
  await page.waitForTimeout(2_500);
  const before = saves;
  await page.evaluate(() => (window.__frames = []));
  await field.pressSequentially(TYPED, { delay: 40 });
  await page.waitForTimeout(2_500);
  const typing = await page.evaluate(() => window.__frames);
  const savesWhileTyping = saves - before;

  const undoStarted = Date.now();
  await page.getByRole('button', { name: 'Desfazer' }).click();
  await page.waitForFunction((value) => document.querySelector('.editor-inspector [data-field="label"]')?.value !== value, TYPED);
  const undoMs = Date.now() - undoStarted;
  interaction.push({
    documento: label,
    arrasteMsPorQuadro: summary(drags),
    blocosRedesenhadosPorArraste: redrawn,
    gravacoesPorArraste: savesAfterDrags / DRAGS,
    digitacaoMsPorTecla: summary(typing),
    gravacoesAoDigitar: { teclas: TYPED.length, gravacoes: savesWhileTyping },
    desfazerMs: undoMs,
  });
  await context.close();
}
save('b02-interacao', { passosPorArraste: DRAG_STEPS, arrastes: DRAGS, documentos: interaction });

// B07: follow a run, toggle the history and the inspector many times, reconnect.
{
  const id = await create(chain(20), `B07 ${Date.now()}`);
  const { context, page, session } = await openPage();
  const streams = new Set();
  let opened = 0;
  page.on('request', (request) => {
    if (!/\/v1\/runs\/[^/]+\/stream/.test(request.url())) return;
    opened += 1;
    streams.add(request);
  });
  for (const event of ['requestfinished', 'requestfailed']) page.on(event, (request) => streams.delete(request));
  await openEditor(page, id, 20);

  const lag = [];
  for (let i = 0; i < 5; i += 1) {
    await page.getByRole('button', { name: 'Testar' }).click();
    const started = Date.now();
    await page.getByRole('dialog').getByRole('button', { name: 'Executar teste' }).click();
    await page.locator('.run-panel .run-bar').getByText('Concluída', { exact: true }).waitFor({ timeout: 30_000 });
    lag.push(Date.now() - started);
    await page.waitForTimeout(300);
  }

  const toggle = async () => {
    const history = page.locator('.run-bar button[aria-expanded]');
    await history.click();
    await history.click();
    await page.locator('.react-flow__node').nth(1).locator('.fblock-head').click();
    await page.locator('.react-flow__pane').click({ position: { x: 5, y: 300 } });
  };
  await toggle();
  await page.waitForTimeout(1_000);
  const before = await metrics(session);
  for (let i = 0; i < CYCLES; i += 1) await toggle();
  await page.waitForTimeout(3_000);
  const after = await metrics(session);

  await context.setOffline(true);
  await pause(1_000);
  await context.setOffline(false);
  await page.waitForTimeout(4_000);
  const reconnected = { conexoesAbertas: streams.size, conexoesCriadas: opened };
  await page.goto(`${WEB}/app/runs`);
  await page.waitForTimeout(1_000);
  save('b07-acompanhamento', {
    cliqueAteConcluidaMs: summary(lag),
    ciclos: CYCLES,
    antes: before,
    depois: after,
    reconexao: reconnected,
    conexoesAbertasDepoisDeSair: streams.size,
  });
  await context.close();
}

await browser.close();
