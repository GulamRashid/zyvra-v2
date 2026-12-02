import { test, expect } from '@playwright/test';

test.describe('Authentication UI flows and overlay safety', () => {
  test('switches between Sign In, Create Account, Referral, OTP, and Recovery cleanly', async ({ page }) => {
    await page.goto('/auth', { waitUntil: 'networkidle' });

    // Confirm PWA install banner stays hidden on /auth so it cannot obscure controls or legal links
    await expect(page.getByLabel('Install Zyvra')).toHaveCount(0);

    // Password visibility toggle
    const passwordInput = page.locator('input[placeholder*="password" i]').first();
    await expect(passwordInput).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'Show password', exact: true }).click();
    await expect(passwordInput).toHaveAttribute('type', 'text');
    await page.getByRole('button', { name: 'Hide password', exact: true }).click();
    await expect(passwordInput).toHaveAttribute('type', 'password');

    // Switch to Create Account tab & reveal optional referral code field
    await page.getByRole('tab', { name: /Create Account/i }).click();
    await expect(page.getByRole('button', { name: /Create Account & Get Code/i })).toBeVisible();

    await page.getByRole('button', { name: /Have a referral code/i }).click();
    const refInput = page.locator('input[placeholder="e.g. ZYVABC"]');
    await expect(refInput).toBeVisible();
    await page.getByRole('button', { name: /^Cancel$/i }).click();
    await expect(refInput).toHaveCount(0);

    // Switch back to Sign In, then OTP mode, then Password Recovery
    await page.getByRole('tab', { name: /Sign In/i }).click();
    await page.getByRole('button', { name: /Sign in with 1-time email OTP/i }).click();
    await expect(page.getByRole('button', { name: /Send 6-Digit OTP/i })).toBeVisible();

    await page.getByRole('button', { name: /Back to main sign in/i }).click();
    await page.getByRole('button', { name: /Forgot password/i }).click();
    await expect(page.getByRole('button', { name: /Send reset code/i })).toBeVisible();
  });

  test('legal links on /auth navigate cleanly to Terms and Privacy pages', async ({ page }) => {
    await page.goto('/auth', { waitUntil: 'networkidle' });

    await page.getByRole('link', { name: /Terms of Service/i }).click();
    await expect(page).toHaveURL(/\/terms/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/Terms/i);

    await page.getByRole('link', { name: /Privacy Policy/i }).click();
    await expect(page).toHaveURL(/\/privacy/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/Privacy Policy/i);
  });
});
