// A phone-width reader: no page scrolls sideways, and the evidence sheet hands focus back when it closes.
// Uses the saved home-page examples (fake-backend/examples/live/) by outcome, never by task.
import { expect, test, type Page } from '@playwright/test';
import { liveExampleFiles } from '../fake-backend/live-examples.ts';

interface Saved { id: string; status: string; outcome?: string; report?: unknown }
const examples = liveExampleFiles() as Saved[];
const report = examples.find((e) => e.status === 'completed' && e.report && e.outcome !== 'no_evidence')!;
const failed = examples.find((e) => e.status === 'failed')!;

test.use({ viewport: { width: 390, height: 844 } });

/** How far the page is wider than the screen, in pixels; 0 when nothing sticks out. */
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const [name, path] of [['home', '/'], ['a report', `/t/${report.id}`], ['the failed example', `/t/${failed.id}`], ['/evals', '/evals']] as const) {
  test(`${name} does not scroll sideways on a phone`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator('h1')).toBeVisible();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
}

test('on a phone, closing the evidence sheet returns focus to the citation that opened it', async ({ page }) => {
  await page.goto(`/t/${report.id}`);
  const citation = page.locator('.report a.citation').nth(2);
  await citation.focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: /Close evidence/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(citation).toBeFocused();
});
