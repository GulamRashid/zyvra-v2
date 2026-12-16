// Deterministic Supabase & Payment API mock helper for Playwright E2E tests.
// Intercepts **/auth/v1/**, **/rest/v1/**, **/api/**, and Razorpay checkout script
// so critical user journeys run reliably without external credentials or network access.

export const MOCK_USER = {
  id: 'user-e2e-1',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'student@zyvra.test',
  email_confirmed_at: '2026-01-01T00:00:00Z',
  phone: '',
  confirmed_at: '2026-01-01T00:00:00Z',
  last_sign_in_at: '2026-12-01T00:00:00Z',
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: { full_name: 'Aarav Sharma', role: 'student' },
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const MOCK_JWT_HEADER = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9';
const MOCK_JWT_PAYLOAD = Buffer.from(
  JSON.stringify({
    sub: 'user-e2e-1',
    email: 'student@zyvra.test',
    role: 'authenticated',
    aal: 'aal1',
    exp: Math.floor(Date.now() / 1000) + 3600,
  })
).toString('base64url');

export const MOCK_SESSION = {
  access_token: `${MOCK_JWT_HEADER}.${MOCK_JWT_PAYLOAD}.mock-signature-e2e`,
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  refresh_token: 'mock-refresh-token-e2e',
  user: MOCK_USER,
};

export const MOCK_QUESTIONS = [
  {
    id: 'q-e2e-1',
    question_text: 'Which Article of the Indian Constitution abolishes Untouchability?',
    question_text_hi: 'भारतीय संविधान का कौन सा अनुच्छेद अस्पृश्यता को समाप्त करता है?',
    option_a: 'Article 17',
    option_a_hi: 'अनुच्छेद 17',
    option_b: 'Article 14',
    option_b_hi: 'अनुच्छेद 14',
    option_c: 'Article 19',
    option_c_hi: 'अनुच्छेद 19',
    option_d: 'Article 21',
    option_d_hi: 'अनुच्छेद 21',
    correct_option: 'A',
    explanation: 'Article 17 abolishes untouchability and forbids its practice in any form.',
    explanation_hi: 'अनुच्छेद 17 अस्पृश्यता को समाप्त करता है और किसी भी रूप में इसके आचरण का निषेध करता है।',
    subject: 'Indian Polity',
    topic: 'Fundamental Rights',
    difficulty: 'medium',
    question_order: 1,
  },
  {
    id: 'q-e2e-2',
    question_text: 'Right to Education (Article 21A) was added by which Constitutional Amendment?',
    question_text_hi: 'शिक्षा का अधिकार (अनुच्छेद 21A) किस संविधान संशोधन द्वारा जोड़ा गया था?',
    option_a: '42nd Amendment',
    option_a_hi: '42वां संशोधन',
    option_b: '86th Amendment',
    option_b_hi: '86वां संशोधन',
    option_c: '44th Amendment',
    option_c_hi: '44वां संशोधन',
    option_d: '73rd Amendment',
    option_d_hi: '73वां संशोधन',
    correct_option: 'B',
    explanation: 'The 86th Constitutional Amendment Act, 2002 inserted Article 21A.',
    explanation_hi: '86वें संविधान संशोधन अधिनियम, 2002 द्वारा अनुच्छेद 21A जोड़ा गया।',
    subject: 'Indian Polity',
    topic: 'Fundamental Rights',
    difficulty: 'medium',
    question_order: 2,
  },
];

export async function installSupabaseMocks(page, options = {}) {
  const {
    chapterUnlocked = false,
    attemptCompleted = false,
    onCreatePaymentOrder = null,
    onVerifyPayment = null,
    onSubmitAttempt = null,
  } = options;

  let isUnlocked = chapterUnlocked;
  let isCompleted = attemptCompleted;
  let submittedAnswers = { 'q-e2e-1': 'A', 'q-e2e-2': 'B' };

  // Mock Auth endpoints
  await page.route('**/auth/v1/**', async (route) => {
    const request = route.request();
    const url = request.url();

    if (url.includes('/auth/v1/otp')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({}),
      });
    }

    if (url.includes('/auth/v1/verify') || url.includes('/auth/v1/token')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(MOCK_SESSION),
      });
    }

    if (url.includes('/auth/v1/user')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(MOCK_USER),
      });
    }

    if (url.includes('/auth/v1/logout')) {
      return route.fulfill({
        status: 204,
        contentType: 'application/json',
        body: '',
      });
    }

    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ totp: [], all: [], currentLevel: 'aal1', nextLevel: 'aal1' }),
    });
  });

  // Mock PostgREST RPC & Table endpoints
  await page.route('**/rest/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const isSingle = (request.headers()['accept'] || '').includes('pgrst.object+json');

    const json = (data, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(data),
      });

    // RPC calls
    if (pathname.includes('/rest/v1/rpc/')) {
      const rpcName = pathname.split('/rest/v1/rpc/')[1];

      if (rpcName === 'get_published_test_question_counts') {
        return json([{ test_id: 'test-e2e-1', question_count: 2 }]);
      }
      if (rpcName === 'check_content_access' || rpcName === 'check_user_access') {
        return json(isUnlocked);
      }
      if (rpcName === 'get_published_chapter_resources') {
        return json([]);
      }
      if (rpcName === 'start_test_attempt') {
        return json({
          attempt_id: 'attempt-e2e-1',
          attempt: {
            id: 'attempt-e2e-1',
            test_id: 'test-e2e-1',
            user_id: MOCK_USER.id,
            status: 'in_progress',
            remaining_seconds: 600,
          },
        });
      }
      if (rpcName === 'get_live_test_questions') {
        return json(MOCK_QUESTIONS);
      }
      if (rpcName === 'get_test_attempt_progress') {
        return json({
          attempt_id: 'attempt-e2e-1',
          remaining_seconds: 600,
          current_question_index: 0,
          state_json: {},
        });
      }
      if (rpcName === 'save_test_attempt_progress' || rpcName === 'submit_question_answer') {
        return json({ ok: true });
      }
      if (rpcName === 'submit_test_attempt') {
        isCompleted = true;
        let body = {};
        try {
          body = request.postDataJSON() || {};
        } catch { /* ignore */ }
        if (body?.p_answers && typeof body.p_answers === 'object') {
          submittedAnswers = { ...submittedAnswers, ...body.p_answers };
        }
        onSubmitAttempt?.(body);
        return json({
          attempt_id: 'attempt-e2e-1',
          status: 'completed',
          score: 2,
          max_score: 2,
          percentage: 100,
          correct_count: 2,
          wrong_count: 0,
          unattempted_count: 0,
        });
      }
      if (rpcName === 'get_test_attempt_result') {
        return json({
          attempt_id: 'attempt-e2e-1',
          test_id: 'test-e2e-1',
          chapter_id: 'chapter-e2e-1',
          test_title: 'Fundamental Rights Mock Test 1',
          status: 'completed',
          score: 2,
          total_marks: 2,
          max_score: 2,
          percentage: 100,
          total_questions: 2,
          attempted_count: 2,
          correct_count: 2,
          incorrect_count: 0,
          skipped_with_e_count: 0,
          time_spent_seconds: 42,
          completed_at: '2026-12-01T10:05:00Z',
          solutions: MOCK_QUESTIONS.map((q) => ({
            ...q,
            question_id: q.id,
            selected_option: submittedAnswers[q.id] || q.correct_option,
            is_correct: (submittedAnswers[q.id] || q.correct_option) === q.correct_option,
          })),
        });
      }
      if (rpcName === 'get_test_peer_benchmarks' || rpcName === 'get_practice_questions') {
        return json([]);
      }
      return json({});
    }

    // Table queries
    const table = pathname.split('/rest/v1/')[1];

    if (table === 'profiles') {
      const profileRow = {
        id: MOCK_USER.id,
        full_name: 'Aarav Sharma',
        email: MOCK_USER.email,
        role: 'student',
        account_status: 'active',
        current_streak: 3,
        preferred_language: 'en',
        onboarding_completed: true,
        referral_code: 'ZYVE2E',
      };
      return json(isSingle ? profileRow : [profileRow]);
    }

    if (table === 'coin_wallets') {
      const walletRow = { user_id: MOCK_USER.id, balance: 250 };
      return json(isSingle ? walletRow : [walletRow]);
    }

    if (table === 'user_access') {
      const rows = isUnlocked
        ? [{ item_type: 'chapter', item_id: 'chapter-e2e-1', is_active: true, status: 'active', expires_at: null }]
        : [];
      return json(rows);
    }

    if (table === 'exams') {
      const rows = [{ id: 'exam-e2e-1', title: 'BPSC CCE', slug: 'bpsc-cce', status: 'published', display_order: 1 }];
      return json(isSingle ? rows[0] : rows);
    }

    if (table === 'folders') {
      const rows = [
        {
          id: 'folder-e2e-1',
          exam_id: 'exam-e2e-1',
          parent_folder_id: null,
          title: 'Indian Polity',
          status: 'published',
          display_order: 1,
          allow_tests: true,
          allow_practice: true,
          allow_notes: true,
        },
      ];
      return json(isSingle ? rows[0] : rows);
    }

    if (table === 'chapters') {
      const rows = [
        {
          id: 'chapter-e2e-1',
          folder_id: 'folder-e2e-1',
          title: 'Fundamental Rights',
          status: 'published',
          display_order: 1,
          price: 199,
          access_mode: 'paid-own',
        },
      ];
      return json(isSingle ? rows[0] : rows);
    }

    if (table === 'tests') {
      const rows = [
        {
          id: 'test-e2e-1',
          chapter_id: 'chapter-e2e-1',
          title: 'Fundamental Rights Mock Test 1',
          slug: 'fundamental-rights-mock-1',
          pattern: 'standard',
          duration_minutes: 10,
          question_count: 2,
          is_free: true,
          status: 'published',
          solution_mode: 'after_submit',
          positive_marks: 1,
          negative_marks: 0.25,
          instructions: 'Read each question carefully.',
        },
      ];
      return json(isSingle ? rows[0] : rows);
    }

    if (table === 'test_attempts') {
      if (request.method() === 'POST') {
        return json(
          isSingle
            ? { id: 'attempt-e2e-1', test_id: 'test-e2e-1', user_id: MOCK_USER.id, status: 'in_progress' }
            : [{ id: 'attempt-e2e-1', test_id: 'test-e2e-1', user_id: MOCK_USER.id, status: 'in_progress' }],
          201
        );
      }
      if (isCompleted) {
        const row = {
          id: 'attempt-e2e-1',
          test_id: 'test-e2e-1',
          user_id: MOCK_USER.id,
          status: 'completed',
          score: 2,
          max_score: 2,
          percentage: 100,
          completed_at: '2026-12-01T10:05:00Z',
        };
        return json(isSingle ? row : [row]);
      }
      return json(isSingle ? null : []);
    }

    if (table === 'platform_settings') {
      const queryStr = url.search;
      if (queryStr.includes('coin_redemption_config')) {
        const row = { setting_key: 'coin_redemption_config', setting_value: { coins_per_rupee: 10, max_discount_percent: 20 } };
        return json(isSingle ? row : [row]);
      }
      if (queryStr.includes('global_pricing_enabled')) {
        const row = { setting_key: 'global_pricing_enabled', setting_value: { enabled: true } };
        return json(isSingle ? row : [row]);
      }
      if (queryStr.includes('coupon_codes')) {
        const row = {
          setting_key: 'coupon_codes',
          setting_value: [{ code: 'SAVE20', discount_type: 'percent', discount_value: 20, active: true, scope: 'global' }],
        };
        return json(isSingle ? row : [row]);
      }
      if (queryStr.includes('guest_demo_enabled')) {
        const row = { setting_key: 'guest_demo_enabled', setting_value: { enabled: true } };
        return json(isSingle ? row : [row]);
      }
      return json(isSingle ? null : []);
    }

    return json(isSingle ? null : []);
  });

  await page.route('**/api/practice-questions', async (route) => {
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ questions: [] }),
    });
  });

  // Mock Payment API endpoints
  await page.route('**/api/create-order', async (route) => {
    const body = route.request().postDataJSON?.() || {};
    onCreatePaymentOrder?.(body);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        order_id: 'order_e2e_1',
        razorpay_order_id: 'order_rzp_e2e_1',
        amount_paise: Math.round(Number(body?.amount || 159.2) * 100),
        currency: 'INR',
        keyId: 'rzp_test_e2e',
      }),
    });
  });

  await page.route('**/api/verify-payment', async (route) => {
    const body = route.request().postDataJSON?.() || {};
    isUnlocked = true;
    onVerifyPayment?.(body);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, verified: true }),
    });
  });

  // Mock Razorpay checkout script so CheckoutModal completes cleanly without external network
  await page.route('https://checkout.razorpay.com/**', async (route) => {
    return route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: `
        window.Razorpay = function(options) {
          return {
            on: function() {},
            open: function() {
              if (options && typeof options.handler === 'function') {
                setTimeout(function() {
                  options.handler({
                    razorpay_payment_id: 'pay_rzp_e2e_1',
                    razorpay_order_id: options.order_id || 'order_rzp_e2e_1',
                    razorpay_signature: 'sig_mock_e2e_1'
                  });
                }, 50);
              }
            }
          };
        };
      `,
    });
  });
}

export async function signInWithMockedPassword(page) {
  await page.goto('/auth', { waitUntil: 'networkidle' });
  await page.locator('input[type="email"]').fill(MOCK_USER.email);
  await page.locator('input[type="password"]').fill('TestPass@123');
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => !url.pathname.includes('/auth'), { timeout: 15000 });
}
