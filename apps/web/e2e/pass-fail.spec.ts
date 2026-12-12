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
  // The numbered Sources list sits folded under the evidence table, below the report.
  await page.locator('#sources > summary').click();
  await page.getByText('The numbered list, as written at the end of the report').click();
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
  await page.locator('#cost > summary').click();
  await expect(page.locator('[data-cost-kind="possibly_charged"]')).toBeVisible();
});

test('narrowing by time: the chosen years reach the API, the task page states them, and every search carries them', async ({ page }) => {
  const from = new Date().getFullYear() - 4;
  await page.goto('/');
  await page.getByLabel('Research question').fill(QUESTION);
  await page.getByRole('button', { name: 'Last 5 years' }).click();
  await expect(page.getByLabel('From year')).toHaveValue(String(from));
  const sent = page.waitForRequest((r) => r.url().endsWith('/api/tasks') && r.method() === 'POST');
  await page.getByRole('button', { name: 'Research this' }).click();
  expect((await sent).postDataJSON().options.dateRange).toEqual({ from: `${from}-01-01` });
  await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/);
  await expect(page.locator('[data-date-range]')).toHaveText(`Evidence from ${from} on`);
});

test('a reversed year range is refused in the form, before anything is sent', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Research question').fill(QUESTION);
  await page.getByLabel('From year').fill('2022');
  await page.getByLabel('To year').fill('2020');
  await page.getByRole('button', { name: 'Research this' }).click();
  await expect(page.locator('#submit-error')).toHaveText('The first year must not be after the last.');
  await expect(page).toHaveURL(/\/$/);
});

test('the home page shows finished examples in each honest state, the failed one labelled simulated', async ({ page }) => {
  await page.goto('/');
  const row = page.getByRole('region', { name: /See it first/ });
  await expect(row.locator('[data-example-state]')).toHaveCount(4);
  const states = await row.locator('[data-example-state]').evaluateAll((els) => els.map((e) => e.getAttribute('data-example-state')));
  expect(states).toEqual(['complete', 'partial', 'nothing', 'failed']);
  await expect(row.locator('[data-example-state="failed"]')).toContainText('Simulated fault');
  await expect(row.locator('[data-example-state="nothing"]')).not.toContainText('Simulated');
  await row.locator('[data-example-state="nothing"] a').click();
  await expect(page).toHaveURL(/\/t\/sample-nothing$/);
  // Item 22: nothing found is a completed result, shown neutrally, never as a failure.
  await expect(page.locator('[data-status="completed"][data-outcome="no_evidence"]')).toHaveText('Nothing found');
  await expect(page.locator('[data-nothing-found]')).toContainText('not that the answer is no');
  await expect(page.locator('[role="alert"]').filter({ hasText: /fail/i })).toHaveCount(0);
});

test('simulating "nothing found" ends in a completed, neutral result, not a failure', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Research question').fill(QUESTION);
  await page.getByText('For reviewers: simulate a fault').click();
  await page.getByLabel('Fault to simulate').selectOption('no_sources');
  await page.getByRole('button', { name: 'Research this' }).click();
  await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/);
  await expect(page.locator('[data-outcome="no_evidence"]')).toHaveText('Nothing found', { timeout: 15_000 });
  await expect(page.locator('[data-nothing-found]')).toContainText('This is a simulated result');
});
