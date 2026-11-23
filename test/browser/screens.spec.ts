// The new screens in every look: they render, have no serious accessibility violations, work in Arabic, and the
// chosen look is remembered. Roles are switched through the demo persona picker.
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function as(page: Page, user: string) {
  await page.goto('/');
  await expect(page.locator('#main h1')).toBeVisible();
  await page.evaluate(async (u) => { await fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: u }) }); }, user);
}
const serious = async (page: Page) => (await new AxeBuilder({ page }).analyze()).violations.filter((v) => ['serious', 'critical'].includes(v.impact || '')).map((v) => `${v.id}: ${v.nodes.length}`);

const SCREENS: [string, string, RegExp][] = [
  ['U-CC', 'close', /Month-end close/], ['U-PROC', 'orders', /Purchase orders/], ['U-CC', 'suppliers', /Suppliers & balances/],
  ['U-BM1', 'returns', /Returns to suppliers/], ['U-ADM', 'people', /People & access/], ['U-CC', 'service', /Service & operations/],
];
for (const theme of ['aurora', 'midnight', 'light', 'field']) {
  test(`new screens render with no serious accessibility violations · ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => { try { localStorage.setItem('kulfa_theme', t); } catch { /* ignore */ } }, theme);
    for (const [user, view, title] of SCREENS) {
      await as(page, user);
      await page.goto(`/#${view}`); await page.reload();
      await expect(page.locator('#main h1')).toHaveText(title);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      expect(await serious(page), `${theme} ${view}`).toEqual([]);
    }
  });
}

test('the look and the Hijri dates are remembered; screens work in Arabic', async ({ page }) => {
  await as(page, 'U-CC');
  await page.goto('/#close'); await page.reload();
  await page.locator('#theme').click();
  const theme = await page.locator('html').getAttribute('data-theme');
  await page.locator('#hijri').click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme!);
  await expect(page.locator('#hijri')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#lang').click();
  await expect(page.locator('#main h1')).toHaveText('الإقفال الشهري');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
});

test('navigation is grouped and shows only what the role may open', async ({ page }) => {
  await as(page, 'U-DRV'); await page.reload();
  await expect(page.locator('#nav')).not.toContainText('Month-end close');
  await expect(page.locator('#nav')).not.toContainText('People & access');
  await as(page, 'U-CC'); await page.reload();
  for (const g of ['Performance', 'Supply chain', 'Finance', 'Administration']) await expect(page.locator('#nav .sep', { hasText: g })).toHaveCount(1);
});
