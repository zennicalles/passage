// The brief's pass-or-fail list for the web app, line by line, against the fake backend.
import { expect, test, type Page } from '@playwright/test';

const QUESTION = 'Does drug X reduce outcome Y in adults with condition Z?';

async function submit(page: Page, question = QUESTION, simulate?: string) {
  await page.goto('/');
  await page.getByLabel('Research question').fill(question);
  if (simulate) {
    await page.getByText('For reviewers: simulate a fault').click();
    await page.getByLabel('Fault to simulate').selectOption(simulate);
  }
  await page.getByRole('button', { name: 'Research this' }).click();
  await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/);
}

test('1. a user can submit a question and see the task appear', async ({ page }) => {
  await submit(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(QUESTION);
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Your tasks' }).getByText(QUESTION)).toBeVisible();
});

test('2. task status updates without a manual refresh', async ({ page }) => {
  let loads = 0;
  page.on('load', () => { loads += 1; });
  await submit(page);
  const loadsAfterSubmit = loads;
  await expect(page.locator('[data-status]').first()).toHaveAttribute('data-status', /queued|running/);
  await expect(page.locator('[data-status]').first()).toHaveAttribute('data-status', 'completed', { timeout: 30_000 });
  expect(loads).toBe(loadsAfterSubmit); // no page load happened while the status changed
});

test('3. the completed report renders as Markdown with citations as working links', async ({ page }) => {
  await submit(page);
  await expect(page.locator('[data-status]').first()).toHaveAttribute('data-status', 'completed', { timeout: 30_000 });
  const report = page.locator('.report');
  await expect(report.locator('h2').first()).toBeVisible();
  await expect(report.locator('table')).toBeVisible();
  const citations = report.locator('a.citation');
  expect(await citations.count()).toBeGreaterThan(0);
  for (const href of await citations.evaluateAll((as) => as.map((a) => a.getAttribute('href')))) {
    expect(href).toMatch(/^https?:\/\//);
  }
  await expect(report.getByRole('heading', { name: 'Sources' })).toBeVisible();
});

test('3b. citations are working links with scripts switched off', async ({ browser, page }) => {
  await submit(page);
  await expect(page.locator('[data-status]').first()).toHaveAttribute('data-status', 'completed', { timeout: 30_000 });
  const url = page.url();
  const noScript = await browser.newContext({ javaScriptEnabled: false });
  const plain = await noScript.newPage();
  await plain.goto(url);
  const hrefs = await plain.locator('.report a.citation').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  expect(hrefs.length).toBeGreaterThan(0);
  for (const href of hrefs) expect(href).toMatch(/^https?:\/\//);
  await noScript.close();
});

test('4. a failed task is visibly failed with a useful message', async ({ page }) => {
  await submit(page, QUESTION, 'timeout');
  const alert = page.getByRole('alert', { name: 'Task failed' });
  await expect(alert).toBeVisible({ timeout: 30_000 });
  await expect(alert).toContainText('Failed: Time limit reached');
  await expect(alert).toContainText('Simulated: The task ran out of time');
  await expect(page.locator('.report')).toHaveCount(0);
});

test('our server route passes ETags through, so an unchanged task costs a 304', async ({ page, request }) => {
  await submit(page);
  const id = page.url().split('/t/')[1];
  await expect(page.locator('[data-status]').first()).toHaveAttribute('data-status', 'completed', { timeout: 30_000 });
  const first = await request.get(`/api/tasks/${id}`);
  expect(first.status()).toBe(200);
  expect(first.headers()['cache-control']).toBe('no-store');
  const etag = first.headers()['etag'];
  expect(etag).toBeTruthy();
  const again = await request.get(`/api/tasks/${id}`, { headers: { 'if-none-match': etag } });
  expect(again.status()).toBe(304);
});

test('a simulated worker crash recovers: the report arrives, says it was a test, and counts the lost call at its most', async ({ page }) => {
  await submit(page, QUESTION, 'worker_crash');
  await expect(page.locator('[data-status]').first()).toHaveAttribute('data-status', 'completed', { timeout: 30_000 });
  await expect(page.getByRole('note', { name: 'Recovered from a crash' })).toBeVisible();
  await page.getByText(/What it cost, line by line/).click();
  await expect(page.locator('[data-cost-kind="possibly_charged"]')).toBeVisible();
});
