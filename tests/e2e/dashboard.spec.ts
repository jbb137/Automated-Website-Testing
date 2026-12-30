import { expect, test } from '@playwright/test';

test.describe('SiteLens QA Dashboard E2E', () => {
  test('executes healthy and faulty demo scans, validates Website URL mode, and persists history', async ({
    page,
  }) => {
    const dashboardConsoleErrors: string[] = [];
    const dashboardPageErrors: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        dashboardConsoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      dashboardPageErrors.push(err.message);
    });

    await page.goto('/');

    // Wait for live environment health indicators
    await expect(page.getByText('Online', { exact: true })).toBeVisible();
    await expect(page.getByText('Ready', { exact: true })).toBeVisible();
    await expect(page.getByText('Ready to run your first scan')).toBeVisible();

    // 1. Run Healthy Storefront Demo
    await page.getByRole('radio', { name: /Healthy Storefront Demo/i }).click();
    await page.getByRole('button', { name: /Run Scan/i }).click();

    await expect(page.getByRole('status').getByText('Passed', { exact: true })).toBeVisible();
    await expect(page.getByText('Northwind Books — Healthy Demo')).toBeVisible();
    await expect(page.getByText('No issues detected in the executed checks').first()).toBeVisible();

    const healthyImg = page.getByAltText(/Captured viewport screenshot of Northwind Books/i);
    await expect(healthyImg).toBeVisible();
    const healthyWidth = await healthyImg.evaluate((el) => (el as HTMLImageElement).naturalWidth);
    expect(healthyWidth).toBe(1280);

    // 2. Run Faulty Diagnostics Demo
    await page.getByRole('radio', { name: /Faulty Diagnostics Demo/i }).click();
    await page.getByRole('button', { name: /Run Scan/i }).click();

    await expect(page.getByRole('status').getByText('Issues Found', { exact: true })).toBeVisible();
    await expect(page.getByText('Findings & Observations (3)')).toBeVisible();
    await expect(page.getByText('Browser console error logged')).toBeVisible();
    await expect(page.getByText('Uncaught JavaScript exception: TypeError')).toBeVisible();
    await expect(page.getByText('HTTP 404 error on image resource')).toBeVisible();

    // Expand HTTP 404 finding and verify evidence JSON renders
    await page.getByRole('button', { name: /HTTP 404 error on image resource/i }).click();
    await expect(page.getByText('"httpStatus": 404')).toBeVisible();

    // Filter findings by Detected Issues
    await page.getByRole('tab', { name: /Detected Issues/i }).click();
    await expect(page.getByText('Browser console error logged')).toBeVisible();
    await expect(page.getByText('HTTP 404 error on image resource')).toBeVisible();
    await page.getByRole('tab', { name: /^All/i }).click();

    // Verify faulty screenshot loaded and lightbox opens/closes with Escape
    const faultyImg = page.getByAltText(/Captured viewport screenshot of Harborline Apparel/i);
    await expect(faultyImg).toBeVisible();
    const faultyWidth = await faultyImg.evaluate((el) => (el as HTMLImageElement).naturalWidth);
    expect(faultyWidth).toBe(1280);

    await page.getByRole('button', { name: /Expand/i }).click();
    await expect(page.getByRole('dialog', { name: /Expanded screenshot evidence/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /Expanded screenshot evidence/i })).toBeHidden();

    // 3. Verify Website URL mode blocks unsafe localhost targets and requires checkbox
    await page.getByRole('tab', { name: /Website URL/i }).click();
    await expect(page.getByText('Single-Page Website Scan')).toBeVisible();
    const urlInput = page.getByLabel(/Website URL/i);
    await urlInput.fill('http://127.0.0.1:4174/healthy');
    await expect(
      page.getByText(/Private, loopback, link-local, and reserved IP addresses are blocked/i),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /Run Scan/i })).toBeDisabled();

    // Switching back to Demo Fixtures restores demo cards without leaking external state
    await page.getByRole('tab', { name: /Demo Fixtures/i }).click();
    await expect(page.getByText('Healthy Storefront Demo')).toBeVisible();

    // 4. Execute a full multi-page controlled fixture crawl in Site Crawl mode
    await page.getByRole('tab', { name: /Site Crawl/i }).click();
    await expect(page.getByText('Website-Wide Scan')).toBeVisible();
    await page.getByLabel(/Scan Preset/i).selectOption('standard');
    await page.getByRole('button', { name: /Run Scan/i }).click();

    await expect(page.getByText('Completed to Depth Limit')).toBeVisible({ timeout: 30_000 });
    await expect(
      page.getByRole('tab', { name: /Broken Links & Inventory \(3 broken\)/i }),
    ).toBeVisible();

    // Open individual crawled page modal and verify screenshot loaded
    await page
      .getByRole('button', { name: /Inspect Page/i })
      .first()
      .click();
    await expect(
      page.getByRole('dialog', { name: /Individual crawled page inspection/i }),
    ).toBeVisible();
    await page.getByRole('button', { name: /Close page inspection/i }).click();

    // Inspect Broken Links grouped tab
    await page.getByRole('tab', { name: /Broken Links & Inventory/i }).click();
    await expect(page.getByText(/\/multipage\/missing-404/)).toBeVisible();

    // Inspect Aggregated Findings grouped tab (Phase 2C)
    await page.getByRole('tab', { name: /Aggregated Findings/i }).click();
    await expect(page.getByRole('heading', { name: /Grouped Findings/i })).toBeVisible();
    await page
      .getByRole('button', { name: /Broken internal link|HTTP 404/i })
      .first()
      .click();
    await expect(page.getByText(/Suggested Investigation/i)).toBeVisible();

    // 5. Check Run History and reload persistence (Demo + Site Crawl · Demo badges)
    await page.getByRole('button', { name: /Run History/i }).click();
    await expect(page.getByRole('heading', { name: 'Run History' })).toBeVisible();
    await expect(
      page.getByRole('cell', { name: /Healthy Storefront Demo/i }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole('cell', { name: /Faulty Diagnostics Demo/i }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole('cell', { name: /Multi-Page Diagnostics Site/i }).first(),
    ).toBeVisible();
    await expect(page.getByText('Site Crawl · Demo', { exact: true }).first()).toBeVisible();

    await page.reload();
    await page.getByRole('button', { name: /Run History/i }).click();
    await expect(
      page.getByRole('cell', { name: /Multi-Page Diagnostics Site/i }).first(),
    ).toBeVisible();

    expect(dashboardConsoleErrors).toEqual([]);
    expect(dashboardPageErrors).toEqual([]);
  });
});
