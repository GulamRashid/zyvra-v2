import { test, expect } from '@playwright/test';
import {
  installSupabaseMocks,
  MOCK_USER,
  signInWithMockedPassword,
} from './helpers/mockSupabase.js';

test.describe('Critical Student Journeys (Mocked API / Deterministic)', () => {
  test('Email OTP login: sends 6-digit OTP, verifies code, and redirects to student home', async ({ page }) => {
    await installSupabaseMocks(page);

    await page.goto('/auth', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Use Email OTP/i }).click();

    await page.locator('input[type="email"]').fill(MOCK_USER.email);
    await page.getByRole('button', { name: /Send 6-Digit OTP/i }).click();

    // OTP verification step renders 6 single-character inputs
    const otpInputs = page.locator('input[inputmode="numeric"]');
    await expect(otpInputs).toHaveCount(6, { timeout: 10000 });
    const digits = ['1', '2', '3', '4', '5', '6'];
    for (let i = 0; i < 6; i++) {
      await otpInputs.nth(i).fill(digits[i]);
    }

    await page.waitForURL((url) => !url.pathname.includes('/auth'), { timeout: 15000 });
    await expect(page).not.toHaveURL(/\/auth/);
  });

  test('ChapterDetail & CheckoutModal: displays locked chapter, applies coupon, and completes mocked checkout', async ({ page }) => {
    let createdOrderPayload = null;
    let verifiedPaymentPayload = null;

    await installSupabaseMocks(page, {
      chapterUnlocked: false,
      onCreatePaymentOrder: (body) => { createdOrderPayload = body; },
      onVerifyPayment: (body) => { verifiedPaymentPayload = body; },
    });

    await signInWithMockedPassword(page);
    await page.goto('/chapter/chapter-e2e-1', { waitUntil: 'networkidle' });

    await expect(page.getByRole('heading', { name: /Fundamental Rights/i })).toBeVisible({ timeout: 15000 });

    const buyBtn = page.getByRole('button', { name: /Buy Chapter/i });
    await expect(buyBtn).toBeVisible({ timeout: 10000 });
    await buyBtn.click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 10000 });
    await expect(dialog).toContainText('Fundamental Rights');

    // Apply coupon SAVE20
    const couponInput = dialog.locator('input[placeholder*="coupon" i], input[placeholder*="कूपन" i]').first();
    await couponInput.fill('SAVE20');
    await dialog.getByRole('button', { name: /Apply|लागू/i }).click();
    await expect(dialog).toContainText('SAVE20 APPLIED');

    // Trigger Razorpay checkout (mocked script auto-resolves handler)
    const payBtn = dialog.getByRole('button', { name: /Continue to payment/i });
    await payBtn.click();

    await expect(dialog).toContainText(/Ready to begin|Access unlocked|अनलॉक/i, { timeout: 15000 });
    expect(createdOrderPayload).toBeTruthy();
    expect(createdOrderPayload.itemId).toBe('chapter-e2e-1');
    expect(verifiedPaymentPayload).toBeTruthy();
    expect(verifiedPaymentPayload.razorpay_payment_id).toBe('pay_rzp_e2e_1');
  });

  test('LiveQuiz -> QuizResult: answers questions, submits test, and renders score & solutions', async ({ page }) => {
    let submittedPayload = null;

    await installSupabaseMocks(page, {
      chapterUnlocked: true,
      attemptCompleted: false,
      onSubmitAttempt: (body) => { submittedPayload = body; },
    });

    await signInWithMockedPassword(page);
    await page.goto('/quiz/test-e2e-1', { waitUntil: 'networkidle' });

    // Unified Testbook Instructions Screen (compact 1-step start screen for mini-tests)
    const startBtn = page.getByRole('button', { name: /Start Test|टेस्ट शुरू करें/i });
    await expect(startBtn).toBeVisible({ timeout: 15000 });
    await startBtn.click();

    // Question 1 loads
    await expect(page.getByText(/abolishes Untouchability/i)).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: /Article 17/i }).click();

    // Move to Question 2 ("Save & Next" when answered)
    await page.getByRole('button', { name: /Save & Next|Next|आगे/i }).first().click();
    await expect(page.getByText(/Right to Education/i)).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: /86th Amendment/i }).click();

    // Open Submit Confirmation modal and confirm
    await page.getByRole('button', { name: /Submit Test|टेस्ट सबमिट करें/i }).first().click();
    await expect(page.getByText(/Submit Test Confirmation/i)).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: /Confirm & Submit/i }).click();

    // Redirects to QuizResult
    await page.waitForURL(/\/quiz\/result\/attempt-e2e-1/, { timeout: 15000 });
    expect(submittedPayload).toBeTruthy();

    await expect(page.getByText(/Fundamental Rights Mock Test 1/i)).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/100%|2\s*\/\s*2/).first()).toBeVisible({ timeout: 10000 });
    // Verify Question text is visible on Review or Solutions tab
    const solutionsTabBtn = page.getByRole('button', { name: /Solutions/i }).first();
    if (await solutionsTabBtn.isVisible().catch(() => false)) {
      await solutionsTabBtn.click();
    }
    await expect(page.getByText(/abolishes Untouchability/i)).toBeVisible({ timeout: 10000 });
  });
});
