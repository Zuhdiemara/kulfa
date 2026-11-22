import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#main h1')).toBeVisible();
});

test('core shell has no serious accessibility violations', async ({ page }) => {
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations.filter((v) => ['serious', 'critical'].includes(v.impact || ''))).toEqual([]);
});

test('Arabic changes language and direction', async ({ page }) => {
  await page.locator('#lang').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('#nav')).toContainText('صندوق مهامي');
});

test('variance lineage is keyboard accessible', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile', 'desktop table interaction');
  await page.goto('/#variance/B1');
  const row = page.locator('tr[data-line]').first();
  await expect(row).toHaveAttribute('tabindex', '0');
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#drawer')).toBeVisible();
  await expect(page.locator('.drawer-card')).toHaveAttribute('aria-modal', 'true');
});

test('mobile navigation exposes every permitted screen without a horizontal tab strip', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'mobile navigation');
  await expect(page.locator('#nav')).toBeHidden();
  await expect(page.locator('#mobile-nav')).toBeVisible();
  await page.locator('#mobile-nav').selectOption('invoices');
  await expect(page).toHaveURL(/#invoices$/);
  await expect(page.locator('#main h1')).toContainText(/Invoices|الفواتير/);
});
