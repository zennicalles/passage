// Task page features beyond the pass-or-fail list: the evidence panel, keys, the research trail, the evals page.
import { expect, test, type Page } from '@playwright/test';

/** The parts below the report are folded; a reader opens one by its summary line. */
async function openFold(page: Page, id: 'sources' | 'checks' | 'no-match' | 'cost' | 'research') {
  await page.locator(`#${id} > summary`).click();
}

async function completedTask(page: Page): Promise<string> {
  await page.goto('/');
  await page.getByLabel('Research question').fill('Does drug X reduce outcome Y in adults with condition Z? (evidence)');
  await page.getByRole('button', { name: 'Research this' }).click();
  await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/);
  await expect(page.locator('[data-status]').first()).toHaveAttribute('data-status', 'completed', { timeout: 30_000 });
  return page.url();
}

test('clicking a citation opens its passage, the passages around it, and its source', async ({ page }) => {
  await completedTask(page);
  const panel = page.getByRole('complementary', { name: 'Evidence' });
  await page.locator('.report a.citation[data-passage="P2"]').first().click();
  await expect(panel.getByRole('heading', { name: /Evidence P2/ })).toBeVisible();
  await expect(panel.locator('[data-passage-text="P2"]')).toBeVisible();
  await expect(panel.getByText('P1', { exact: true })).toBeVisible(); // the passage before
  await expect(panel.getByText('P3', { exact: true })).toBeVisible(); // and after
  await expect(panel.getByRole('region', { name: 'Source S1' })).toBeVisible();
  expect(new URL(page.url()).hash).toBe('#P2');
  expect(page.context().pages()).toHaveLength(1); // a plain click stays on the page
});

test('keys: j moves to a citation, Enter opens it, Esc closes and returns focus', async ({ page }) => {
  await completedTask(page);
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  await page.keyboard.press('j');
  const first = page.locator('.report a.citation').first();
  await expect(first).toBeFocused();
  await page.keyboard.press('j');
  await expect(page.locator('.report a.citation').nth(1)).toBeFocused();
  await page.keyboard.press('k');
  await expect(first).toBeFocused();
  await page.keyboard.press('Enter');
  const panel = page.getByRole('complementary', { name: 'Evidence' });
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(first).toBeFocused();
});

test('a link to /t/<id>#P6 opens that passage with its trial card', async ({ page }) => {
  const url = await completedTask(page);
  await page.goto(`${url}#P6`);
  const panel = page.getByRole('complementary', { name: 'Evidence' });
  await expect(panel.locator('[data-passage-text="P6"]')).toBeVisible();
  await expect(panel.locator('[data-kind="trial"]')).toBeVisible();
  await expect(panel.getByRole('link', { name: /ClinicalTrials.gov NCT\d{8}/ })).toHaveAttribute('href', /^https:\/\/clinicaltrials.gov\/study\/NCT\d{8}$/);
});

test('the research trail shows each kind of search result differently, and the follow-up round with its trigger', async ({ page }) => {
  await completedTask(page);
  await expect(page.getByLabel('Search funnel')).toContainText(/\d+ searches → \d+ results → \d+ sources kept → \d+ passages read → \d+ sources cited/);
  await openFold(page, 'research');
  const trail = page.getByRole('region', { name: 'Research trail' });
  for (const status of ['done', 'partial', 'empty', 'failed', 'skipped_budget']) {
    await expect(trail.locator(`[data-search-status="${status}"]`).first()).toBeVisible();
  }
  await expect(trail.getByText('Round 2: following studies the sources named')).toBeVisible();
  await expect(trail.getByText(/TRIAL-X/).first()).toBeVisible();
  await trail.getByRole('button', { name: 'P11' }).click();
  await expect(page.getByRole('complementary', { name: 'Evidence' }).locator('[data-passage-text="P11"]')).toBeVisible();
});

test('"what we looked for and didn\'t find" lists only empty, failed and skipped searches', async ({ page }) => {
  await completedTask(page);
  await openFold(page, 'no-match');
  const list = page.getByRole('region', { name: 'Searches that found nothing' });
  const statuses = await list.locator('[data-search-status]').evaluateAll((els) => els.map((e) => e.getAttribute('data-search-status')));
  expect(statuses.length).toBeGreaterThan(0);
  expect(new Set(statuses)).toEqual(new Set(['empty', 'failed', 'skipped_budget']));
});

test('the code checks flag a number that is not in its cited passage', async ({ page }) => {
  await completedTask(page);
  const checks = page.getByRole('region', { name: 'Code checks' });
  await expect(checks.getByText(/not found in the cited passage/)).toBeVisible();
  await expect(checks.locator('.font-mono', { hasText: '3.8%' })).toBeVisible();
});

test('the evals page renders from the site file, with no placeholder left on it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'How we know it works' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'How we know it works' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Does it find the studies that matter?' })).toBeVisible();
  await expect(page.locator('main')).not.toContainText(/not measured yet|not done yet|Provisional|after the report shape/);
});

test('a report that stopped early says so in the badge and above the report', async ({ page }) => {
  await page.goto('/t/sample-partial');
  await expect(page.locator('[data-status]').first()).toHaveText('Completed, stopped early');
  const note = page.getByRole('note', { name: 'Stopped early' });
  await expect(note).toContainText('This report stopped early and is incomplete.');
  const noteTop = (await note.boundingBox())!.y;
  const firstHeadingTop = (await page.locator('.report h2').first().boundingBox())!.y;
  expect(noteTop).toBeLessThan(firstHeadingTop);
});

test('the evidence table lists what the real example cites, and a row opens that source beside the report', async ({ page }) => {
  await page.goto('/t/sample-pcsk9');
  await openFold(page, 'sources');
  const table = page.getByRole('region', { name: 'What this report rests on' });
  await expect(table.getByRole('row')).toHaveCount(7); // header + 6: each trial once, its NEJM page listed under it
  await table.getByRole('button', { name: 'ODYSSEY Outcomes' }).click();
  const panel = page.getByRole('complementary', { name: 'Evidence' });
  await expect(panel.getByRole('region', { name: 'Source S21' })).toBeVisible();
  await expect(table.locator('tr[data-source="S21"]')).toHaveAttribute('aria-current', 'true');
});

test('a completed trial with no results posted is flagged in the table and on its card', async ({ page }) => {
  await completedTask(page);
  await openFold(page, 'sources');
  const table = page.getByRole('region', { name: 'What this report rests on' });
  await expect(table.locator('tr[data-source="S9"] [data-results="none"]')).toContainText('None posted');
  await table.getByRole('button', { name: 'DOSE-X' }).click();
  const panel = page.getByRole('complementary', { name: 'Evidence' });
  await expect(panel.locator('[data-results="none"]')).toBeVisible();
  await expect(panel.getByText(/Valyu’s copy of the registry and may lag/)).toBeVisible();
});

test('a trial cited only through its journal page still gets its row, and the page opens from under it', async ({ page }) => {
  await page.goto('/t/sample-pcsk9');
  await openFold(page, 'sources');
  const table = page.getByRole('region', { name: 'What this report rests on' });
  const fourier = table.locator('tr[data-source="S20"]');
  await expect(fourier).toContainText('FOURIER');
  await expect(fourier).toContainText('Phase 3');
  await expect(table).not.toContainText('New England Journal of Medicine');
  await fourier.getByRole('button', { name: /Evolocumab and Clinical Outcomes/ }).click();
  await expect(page.getByRole('complementary', { name: 'Evidence' }).getByRole('region', { name: 'Source S22' })).toBeVisible();
});

test('a citation inside a report table opens its passage like any other', async ({ page }) => {
  await completedTask(page);
  const panel = page.getByRole('complementary', { name: 'Evidence' });
  await page.locator('.report td a.citation[data-passage="P1"]').click();
  await expect(panel.getByRole('heading', { name: /Evidence P1/ })).toBeVisible();
});

test('a finished task shows the tier, the newest evidence and the studies it set out to find', async ({ page }) => {
  await completedTask(page);
  await expect(page.locator('[data-newest-evidence]')).toHaveText('Newest evidence Jan 2025');
  await openFold(page, 'sources');
  const table = page.getByRole('region', { name: 'What this report rests on' });
  await expect(table.locator('tr[data-source="S3"]')).toContainText('Registry record');
  await openFold(page, 'research');
  const studies = page.getByRole('group', { name: 'Studies it set out to find' });
  await expect(studies.locator('[data-named-study]')).toHaveCount(4);
  await expect(studies.locator('[data-named-study="not_found"]')).toContainText('LONG-X');
  await studies.getByRole('button', { name: 'P11' }).click();
  await expect(page.getByRole('complementary', { name: 'Evidence' }).getByRole('heading', { name: /Evidence P11/ })).toBeVisible();
});
