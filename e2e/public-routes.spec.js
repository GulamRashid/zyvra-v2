import { test, expect } from '@playwright/test';

const PUBLIC_ROUTES = ['/', '/auth', '/privacy', '/terms', '/refunds'];

test.describe('Public routes layout, accessibility, and runtime integrity', () => {
  for (const route of PUBLIC_ROUTES) {
    test(`renders ${route} cleanly without errors, overflow, or sub-44px targets`, async ({ page }) => {
      const consoleErrors = [];
      const pageErrors = [];

      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      page.on('pageerror', (err) => {
        pageErrors.push(String(err));
      });

      await page.goto(route, { waitUntil: 'networkidle' });

      const metrics = await page.evaluate(() => {
        const doc = document.documentElement;
        const overflowX = doc.scrollWidth > window.innerWidth;
        const h1Count = document.querySelectorAll('h1').length;
        const brokenImages = Array.from(document.querySelectorAll('img')).filter(
          (img) => !img.hasAttribute('alt') || (img.complete && img.naturalWidth === 0)
        ).length;

        const interactive = Array.from(
          document.querySelectorAll('a, button, input, select, textarea, [role="button"], [role="tab"]')
        );
        const smallTargets = [];
        for (const el of interactive) {
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          if (rect.width < 44 || rect.height < 44) {
            smallTargets.push({
              tag: el.tagName,
              label: (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || '').trim(),
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            });
          }
        }

        return { overflowX, h1Count, brokenImages, smallTargets };
      });

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(metrics.overflowX).toBe(false);
      expect(metrics.h1Count).toBe(1);
      expect(metrics.brokenImages).toBe(0);
      expect(metrics.smallTargets).toEqual([]);
    });
  }

  test('auth root route theme and bilingual toggles update UI without layout breakage', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });

    await expect(page.getByRole('heading', { level: 1 })).toContainText(/ZYVRA/i);
    await expect(page.getByText(/Focused mock tests/i)).toBeVisible();

    const langBtn = page.getByRole('button', { name: /Switch language to Hindi/i }).first();
    await langBtn.click();
    await expect(page.getByText(/प्रतियोगी परीक्षाओं के लिए मॉक टेस्ट/i)).toBeVisible();

    const themeBtn = page.locator('button[aria-label*="Switch to"]:visible').first();
    await themeBtn.click();

    const overflowAfterToggle = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(overflowAfterToggle).toBe(false);
  });
});
