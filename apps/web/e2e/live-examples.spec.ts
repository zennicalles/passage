// The live site's home-page examples, saved as the API returned them (fake-backend/examples/live/), shown on this
// page against the fake. The tests read structure only: the outcomes, the sections, that every citation opens its
// passage and that every flag gives its reason. They never read a report's words or name a task, so a refreshed set
// of examples needs no change here.
import { expect, test } from '@playwright/test';
import { liveExampleFiles } from '../fake-backend/live-examples.ts';
import { sourceNumbers, splitSources } from '../lib/evidence-table.ts';

interface Saved {
  id: string;
  status: string;
  outcome?: string;
  simulated?: boolean;
  report?: { markdown: string; numbersNotFound: unknown[] };
}
const examples = liveExampleFiles() as Saved[];
const reports = examples.filter((e) => e.status === 'completed' && e.report && e.outcome !== 'no_evidence');
const nothing = examples.filter((e) => e.outcome === 'no_evidence');
const failed = examples.filter((e) => e.status === 'failed');

test('the saved examples cover a report, nothing found and a simulated failure', () => {
  expect(reports.length).toBeGreaterThan(0);
  expect(nothing.length).toBeGreaterThan(0);
  expect(failed.length).toBeGreaterThan(0);
  expect(failed.every((e) => e.simulated)).toBe(true);
});

test('the home page shows them in order, reports first, the failure labelled simulated', async ({ page }) => {
  await page.goto('/');
  const row = page.getByRole('region', { name: /Examples: one for each way/ });
  await expect(row.locator('[data-example-state]')).toHaveCount(examples.length);
  const states = await row.locator('[data-example-state]').evaluateAll((els) => els.map((e) => e.getAttribute('data-example-state')));
  expect(states).toEqual([...reports.map(() => 'complete'), ...nothing.map(() => 'nothing'), ...failed.map(() => 'failed')]);
  for (const card of await row.locator('[data-example-state="failed"]').all()) await expect(card).toContainText('Simulated fault');
  await expect(row.locator('[data-example-state="nothing"]').first()).not.toContainText('Simulated');
});

test('a nothing-found example opens from the home page as a completed, neutral result', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('region', { name: /Examples: one for each way/ }).locator('[data-example-state="nothing"] a').first().click();
  await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/);
  // Nothing found is a completed result, shown neutrally, never as a failure.
  await expect(page.locator('[data-status="completed"][data-outcome="no_evidence"]')).toHaveText('Nothing found');
  await expect(page.locator('[data-nothing-found]')).toContainText('not that the answer is no');
  await expect(page.locator('[role="alert"]').filter({ hasText: /fail/i })).toHaveCount(0);
});

test('a failed example shows the failure panel, labelled simulated', async ({ page }) => {
  for (const e of failed) {
    await page.goto(`/t/${e.id}`);
    await expect(page.locator('[data-status]').first()).toHaveAttribute('data-status', 'failed');
    const panel = page.getByRole('alert', { name: 'Task failed' });
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Simulated');
  }
});

reports.forEach((e, i) => {
  test(`report example ${i + 1}: its sections are there, every citation opens its passage, every flag says why`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto(`/t/${e.id}`);
    await expect(page.locator('[data-status]').first()).toHaveAttribute('data-status', 'completed');
    await expect(page.locator('.report h2').first()).toBeVisible();
    for (const fold of ['sources', 'checks', 'research']) await expect(page.locator(`#${fold} > summary`)).toBeVisible();

    // The page shows a chip for each passage the report's text cites (the Sources list is folded away from the text).
    const body = e.report!.markdown.split(/^##\s+Sources\s*$/m)[0] ?? '';
    const cited = [...new Set([...body.matchAll(/\[(P\d+)\]\(/g)].map((m) => m[1]!))].sort();
    const chips = await page.locator('.report a.citation').evaluateAll((els) => [...new Set(els.map((c) => (c as HTMLElement).dataset.passage ?? ''))]);
    expect(chips.sort()).toEqual(cited);

    const panel = page.getByRole('complementary', { name: 'Evidence' });
    for (const id of cited) {
      await page.locator(`.report a.citation[data-passage="${id}"]`).first().click();
      await expect(panel.getByRole('heading', { name: new RegExp(`Evidence ${id}\\b`) })).toBeVisible();
      await expect(panel.locator(`[data-passage-text="${id}"]`)).toBeVisible();
    }

    await page.locator('#checks > summary').click();
    const flags = page.locator('#checks [data-number-flag]');
    await expect(flags).toHaveCount(e.report!.numbersNotFound.length);
    for (const flag of await flags.all()) await expect(flag).toContainText(/ is not in the /);
  });
});

for (const [i, task] of reports.entries()) {
  test(`report example ${i + 1}: the key names a source with several passages, and the panel names each passage's source`, async ({ page }) => {
    const numbers = sourceNumbers(splitSources(task.report!.markdown).sources);
    await page.goto(`/t/${task.id}`);
    const key = page.locator('[data-citation-key]');
    if (!numbers.example) {
      await expect(key).toHaveCount(0);
      return;
    }
    await expect(key).toContainText(`are all source ${numbers.example.n}.`);
    const id = numbers.example.ids[0]!;
    await page.locator(`.report a.citation[data-passage="${id}"]`).first().click();
    await expect(page.getByRole('complementary', { name: 'Evidence' }).getByRole('heading', { level: 2 })).toContainText(`source ${numbers.example.n} of ${numbers.total}`);
  });
}
