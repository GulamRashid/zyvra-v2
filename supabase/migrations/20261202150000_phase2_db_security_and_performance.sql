-- Phase 2 Database Security & Performance Hardening
-- 1. Fix mutable search_path on 4 public functions
-- 2. Revoke unintended anon/public EXECUTE grants on triggers and auth-only SECURITY DEFINER RPCs
-- 3. Add covering indexes on 13 unindexed foreign keys
-- 4. Close RLS data leaks (subscriptions public SELECT, coin_ledger legacy policy bypassing shortfall filter, future daily_challenges, profiles update without WITH CHECK)
-- 5. Consolidate duplicate permissive RLS policies & wrap auth.uid() / is_admin_user() with (select ...) for initplan caching

-- ============================================================================
-- 1. FIX MUTABLE SEARCH_PATH ON PUBLIC FUNCTIONS
-- ============================================================================
ALTER FUNCTION public.is_admin_user() SET search_path = pg_catalog, public;

CREATE OR REPLACE FUNCTION public.is_admin_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = (SELECT auth.uid())
      AND role IN ('admin', 'super_admin')
  );
$$;

ALTER FUNCTION public.admin_grant_user_access(uuid, text, uuid, integer)
  SET search_path = pg_catalog, extensions, public;

ALTER FUNCTION public.admin_grant_user_access(uuid, text, text, text)
  SET search_path = pg_catalog, extensions, public;

ALTER FUNCTION public.handle_new_user()
  SET search_path = pg_catalog, public;

ALTER FUNCTION public.set_content_updated_at()
  SET search_path = pg_catalog, public;

ALTER FUNCTION public.sync_folder_parent_id()
  SET search_path = pg_catalog, public;

-- ============================================================================
-- 2. HARDEN FUNCTION EXECUTE PRIVILEGES (TRIGGERS & AUTH-ONLY SECURITY DEFINER RPCS)
-- ============================================================================
-- Trigger & event functions do not need direct API RPC execution grants
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_profile_privilege_escalation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;

-- Auth-only RPCs should not be callable by anon
REVOKE EXECUTE ON FUNCTION public.claim_referral_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_referral_code(text) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.ensure_user_referral_code(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_user_referral_code(uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.start_test_attempt(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_test_attempt(uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.submit_daily_challenge(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_daily_challenge(uuid, text) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.submit_question_answer(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_question_answer(uuid, uuid, text) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.submit_test_attempt(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_test_attempt(uuid, jsonb) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.get_live_test_questions(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_live_test_questions(uuid, uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.get_single_question_feedback(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_single_question_feedback(uuid, uuid, text) TO authenticated, service_role;

-- ============================================================================
-- 3. ADD COVERING INDEXES ON UNINDEXED FOREIGN KEYS
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_id ON public.audit_logs (actor_id);
CREATE INDEX IF NOT EXISTS idx_coin_ledger_created_by ON public.coin_ledger (created_by);
CREATE INDEX IF NOT EXISTS idx_coin_ledger_user_id ON public.coin_ledger (user_id);
CREATE INDEX IF NOT EXISTS idx_daily_challenges_question_id ON public.daily_challenges (question_id);
CREATE INDEX IF NOT EXISTS idx_folders_parent_id ON public.folders (parent_id);
CREATE INDEX IF NOT EXISTS idx_platform_settings_updated_by ON public.platform_settings (updated_by);
CREATE INDEX IF NOT EXISTS idx_student_bookmarks_chapter_id ON public.student_bookmarks (chapter_id);
CREATE INDEX IF NOT EXISTS idx_student_bookmarks_resource_id ON public.student_bookmarks (resource_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_user_id ON public.subscriptions (user_id);
CREATE INDEX IF NOT EXISTS idx_support_messages_sender_id ON public.support_messages (sender_id);
CREATE INDEX IF NOT EXISTS idx_test_attempts_test_id ON public.test_attempts (test_id);
CREATE INDEX IF NOT EXISTS idx_test_responses_question_id ON public.test_responses (question_id);
CREATE INDEX IF NOT EXISTS idx_user_access_granted_by ON public.user_access (granted_by);

-- ============================================================================
-- 4. CONSOLIDATE & HARDEN RLS POLICIES (INITPLAN + SECURITY + ZERO OVERLAP)
-- ============================================================================

-- 4.1 public.subscriptions (close public USING(true) leak)
DROP POLICY IF EXISTS "Public read subscriptions" ON public.subscriptions;
DROP POLICY IF EXISTS "Users and admins read subscriptions" ON public.subscriptions;
CREATE POLICY "Users and admins read subscriptions"
  ON public.subscriptions FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()));

-- 4.2 public.profiles
DROP POLICY IF EXISTS "Admins can read profiles" ON public.profiles;
DROP POLICY IF EXISTS "Users can read own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can view own profile or admins view all" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own basic profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own safe profile" ON public.profiles;

CREATE POLICY "Profiles select policy"
  ON public.profiles FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()));

CREATE POLICY "Profiles update policy"
  ON public.profiles FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()))
  WITH CHECK (id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()));

-- 4.3 public.coin_wallets
DROP POLICY IF EXISTS "Admins can read all coin wallets" ON public.coin_wallets;
DROP POLICY IF EXISTS "Users can read own coin wallet" ON public.coin_wallets;
DROP POLICY IF EXISTS "Users view own wallet or admins view all" ON public.coin_wallets;
CREATE POLICY "Users and admins read coin wallets"
  ON public.coin_wallets FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()));

-- 4.4 public.coin_ledger (drop legacy policy bypassing reconciliation_shortfall guard)
DROP POLICY IF EXISTS "Admins can read all coin ledger" ON public.coin_ledger;
DROP POLICY IF EXISTS "Users can read own coin ledger" ON public.coin_ledger;
DROP POLICY IF EXISTS "Users view own coin ledger or admins view all" ON public.coin_ledger;
CREATE POLICY "Users and admins read coin ledger"
  ON public.coin_ledger FOR SELECT TO authenticated
  USING (
    (SELECT public.is_admin_user())
    OR (user_id = (SELECT auth.uid()) AND COALESCE(source, '') <> 'reconciliation_shortfall')
  );

-- 4.5 public.coin_transactions
DROP POLICY IF EXISTS "Admins can read all coin transactions" ON public.coin_transactions;
DROP POLICY IF EXISTS "Users can read own coin transactions" ON public.coin_transactions;
CREATE POLICY "Users and admins read coin transactions"
  ON public.coin_transactions FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()));

-- 4.6 public.referrals
DROP POLICY IF EXISTS "Admins can view all referrals" ON public.referrals;
DROP POLICY IF EXISTS "Users can view their own referrals" ON public.referrals;
CREATE POLICY "Users and admins read referrals"
  ON public.referrals FOR SELECT TO authenticated
  USING (
    referrer_id = (SELECT auth.uid())
    OR referred_id = (SELECT auth.uid())
    OR (SELECT public.is_admin_user())
  );

-- 4.7 public.student_toolbox_data
DROP POLICY IF EXISTS "Students insert their own toolbox data" ON public.student_toolbox_data;
DROP POLICY IF EXISTS "Students read their own toolbox data" ON public.student_toolbox_data;
DROP POLICY IF EXISTS "Students update their own toolbox data" ON public.student_toolbox_data;
CREATE POLICY "Students read own toolbox data"
  ON public.student_toolbox_data FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);
CREATE POLICY "Students insert own toolbox data"
  ON public.student_toolbox_data FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE POLICY "Students update own toolbox data"
  ON public.student_toolbox_data FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

-- 4.8 public.student_bookmarks
DROP POLICY IF EXISTS "Admins manage all bookmarks" ON public.student_bookmarks;
DROP POLICY IF EXISTS "Students manage own bookmarks" ON public.student_bookmarks;
CREATE POLICY "Bookmarks select policy"
  ON public.student_bookmarks FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()));
CREATE POLICY "Bookmarks insert policy"
  ON public.student_bookmarks FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()));
CREATE POLICY "Bookmarks update policy"
  ON public.student_bookmarks FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()))
  WITH CHECK (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()));
CREATE POLICY "Bookmarks delete policy"
  ON public.student_bookmarks FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()));

-- 4.9 public.payment_orders
DROP POLICY IF EXISTS "Admins manage payment orders" ON public.payment_orders;
DROP POLICY IF EXISTS "Users read own payment orders" ON public.payment_orders;
CREATE POLICY "Users and admins read payment orders"
  ON public.payment_orders FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()));
CREATE POLICY "Admins insert payment orders"
  ON public.payment_orders FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins update payment orders"
  ON public.payment_orders FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin_user()))
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins delete payment orders"
  ON public.payment_orders FOR DELETE TO authenticated
  USING ((SELECT public.is_admin_user()));

-- 4.10 public.user_access
DROP POLICY IF EXISTS "Admins manage user_access" ON public.user_access;
DROP POLICY IF EXISTS "Users read own user_access" ON public.user_access;
CREATE POLICY "Users and admins read user_access"
  ON public.user_access FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()));
CREATE POLICY "Admins insert user_access"
  ON public.user_access FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins update user_access"
  ON public.user_access FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin_user()))
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins delete user_access"
  ON public.user_access FOR DELETE TO authenticated
  USING ((SELECT public.is_admin_user()));

-- 4.11 public.platform_settings
DROP POLICY IF EXISTS "Only admins can update platform settings" ON public.platform_settings;
DROP POLICY IF EXISTS "Anyone can read safe platform settings" ON public.platform_settings;
DROP POLICY IF EXISTS "Public read safe settings" ON public.platform_settings;
DROP POLICY IF EXISTS "Users read own support chat or admin all" ON public.platform_settings;

CREATE POLICY "Platform settings select policy"
  ON public.platform_settings FOR SELECT
  USING (
    COALESCE(key, setting_key) = ANY (ARRAY[
      'guest_demo_enabled',
      'general',
      'coins_config',
      'payment_config',
      'coin_redemption_config',
      'global_pricing_enabled',
      'toolbox_pricing',
      'coupon_codes',
      'referral_program_config',
      'referral_enabled',
      'referrer_reward_coins',
      'referred_reward_coins',
      'test_coin_reward_slabs',
      'full_pass_config',
      'study_toolbox_config',
      'ai_tutor_config'
    ])
    OR (
      (SELECT auth.uid()) IS NOT NULL
      AND (
        COALESCE(key, setting_key) = ('support_chat:' || ((SELECT auth.uid()))::text)
        OR (SELECT public.is_admin_user())
      )
    )
  );

CREATE POLICY "Admins insert platform settings"
  ON public.platform_settings FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins update platform settings"
  ON public.platform_settings FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin_user()))
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins delete platform settings"
  ON public.platform_settings FOR DELETE TO authenticated
  USING ((SELECT public.is_admin_user()));

-- 4.12 public.exams
DROP POLICY IF EXISTS "Admins full access to exams" ON public.exams;
DROP POLICY IF EXISTS "Admins manage exams" ON public.exams;
DROP POLICY IF EXISTS "Public can view published exams" ON public.exams;
DROP POLICY IF EXISTS "Published exams are readable" ON public.exams;

CREATE POLICY "Exams select policy"
  ON public.exams FOR SELECT
  USING (
    status = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
    OR (SELECT public.is_admin_user())
  );
CREATE POLICY "Admins insert exams"
  ON public.exams FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins update exams"
  ON public.exams FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin_user()))
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins delete exams"
  ON public.exams FOR DELETE TO authenticated
  USING ((SELECT public.is_admin_user()));

-- 4.13 public.folders
DROP POLICY IF EXISTS "Admins full access to folders" ON public.folders;
DROP POLICY IF EXISTS "Admins manage folders" ON public.folders;
DROP POLICY IF EXISTS "Public can view published folders" ON public.folders;
DROP POLICY IF EXISTS "Published folders are readable" ON public.folders;

CREATE POLICY "Folders select policy"
  ON public.folders FOR SELECT
  USING (
    (
      status = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
      AND EXISTS (
        SELECT 1 FROM public.exams e
        WHERE e.id = folders.exam_id
          AND e.status = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
      )
    )
    OR (SELECT public.is_admin_user())
  );
CREATE POLICY "Admins insert folders"
  ON public.folders FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins update folders"
  ON public.folders FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin_user()))
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins delete folders"
  ON public.folders FOR DELETE TO authenticated
  USING ((SELECT public.is_admin_user()));

-- 4.14 public.chapters
DROP POLICY IF EXISTS "Admins full access to chapters" ON public.chapters;
DROP POLICY IF EXISTS "Admins manage chapters" ON public.chapters;
DROP POLICY IF EXISTS "Public can view published chapters" ON public.chapters;
DROP POLICY IF EXISTS "Published chapters are readable" ON public.chapters;

CREATE POLICY "Chapters select policy"
  ON public.chapters FOR SELECT
  USING (
    (
      status = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
      AND EXISTS (
        SELECT 1 FROM public.folders f
        JOIN public.exams e ON e.id = f.exam_id
        WHERE f.id = chapters.folder_id
          AND f.status = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
          AND e.status = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
      )
    )
    OR (SELECT public.is_admin_user())
  );
CREATE POLICY "Admins insert chapters"
  ON public.chapters FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins update chapters"
  ON public.chapters FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin_user()))
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins delete chapters"
  ON public.chapters FOR DELETE TO authenticated
  USING ((SELECT public.is_admin_user()));

-- 4.15 public.chapter_resources
DROP POLICY IF EXISTS "Admins manage chapter resources" ON public.chapter_resources;
DROP POLICY IF EXISTS "Admins manage resources" ON public.chapter_resources;
DROP POLICY IF EXISTS "Public read published resources" ON public.chapter_resources;
DROP POLICY IF EXISTS "Published chapter resources are readable" ON public.chapter_resources;

CREATE POLICY "Chapter resources select policy"
  ON public.chapter_resources FOR SELECT
  USING (
    (
      status = ANY (ARRAY['published', 'active', 'live', 'available'])
      AND EXISTS (
        SELECT 1 FROM public.chapters c
        WHERE c.id = chapter_resources.chapter_id
          AND c.status = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
      )
    )
    OR (SELECT public.is_admin_user())
  );
CREATE POLICY "Admins insert chapter resources"
  ON public.chapter_resources FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins update chapter resources"
  ON public.chapter_resources FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin_user()))
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins delete chapter resources"
  ON public.chapter_resources FOR DELETE TO authenticated
  USING ((SELECT public.is_admin_user()));

-- 4.16 public.tests
DROP POLICY IF EXISTS "Admins manage tests" ON public.tests;
DROP POLICY IF EXISTS "Published tests are readable" ON public.tests;

CREATE POLICY "Tests select policy"
  ON public.tests FOR SELECT
  USING (
    status = ANY (ARRAY['published', 'live', 'available'])
    OR (SELECT public.is_admin_user())
  );
CREATE POLICY "Admins insert tests"
  ON public.tests FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins update tests"
  ON public.tests FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin_user()))
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins delete tests"
  ON public.tests FOR DELETE TO authenticated
  USING ((SELECT public.is_admin_user()));

-- 4.17 public.questions & public.test_questions (admin only)
DROP POLICY IF EXISTS "Admins manage questions" ON public.questions;
DROP POLICY IF EXISTS "Admins read questions" ON public.questions;
CREATE POLICY "Admins select questions"
  ON public.questions FOR SELECT TO authenticated
  USING ((SELECT public.is_admin_user()));
CREATE POLICY "Admins insert questions"
  ON public.questions FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins update questions"
  ON public.questions FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin_user()))
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins delete questions"
  ON public.questions FOR DELETE TO authenticated
  USING ((SELECT public.is_admin_user()));

DROP POLICY IF EXISTS "Admins manage test questions" ON public.test_questions;
DROP POLICY IF EXISTS "Admins read test questions" ON public.test_questions;
CREATE POLICY "Admins select test questions"
  ON public.test_questions FOR SELECT TO authenticated
  USING ((SELECT public.is_admin_user()));
CREATE POLICY "Admins insert test questions"
  ON public.test_questions FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins update test questions"
  ON public.test_questions FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin_user()))
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins delete test questions"
  ON public.test_questions FOR DELETE TO authenticated
  USING ((SELECT public.is_admin_user()));

-- 4.18 public.test_attempts & public.test_responses
DROP POLICY IF EXISTS "Admins manage test attempts" ON public.test_attempts;
DROP POLICY IF EXISTS "Students can view their own attempts" ON public.test_attempts;
CREATE POLICY "Students and admins select test attempts"
  ON public.test_attempts FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()));
CREATE POLICY "Admins insert test attempts"
  ON public.test_attempts FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins update test attempts"
  ON public.test_attempts FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin_user()))
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins delete test attempts"
  ON public.test_attempts FOR DELETE TO authenticated
  USING ((SELECT public.is_admin_user()));

DROP POLICY IF EXISTS "Admins manage test responses" ON public.test_responses;
DROP POLICY IF EXISTS "Students view own test responses" ON public.test_responses;
CREATE POLICY "Students and admins select test responses"
  ON public.test_responses FOR SELECT TO authenticated
  USING (
    (SELECT public.is_admin_user())
    OR EXISTS (
      SELECT 1 FROM public.test_attempts a
      WHERE a.id = test_responses.attempt_id
        AND a.user_id = (SELECT auth.uid())
    )
  );
CREATE POLICY "Admins insert test responses"
  ON public.test_responses FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins update test responses"
  ON public.test_responses FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin_user()))
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins delete test responses"
  ON public.test_responses FOR DELETE TO authenticated
  USING ((SELECT public.is_admin_user()));

-- 4.19 public.daily_challenges & public.daily_challenge_attempts
DROP POLICY IF EXISTS "Admins have full access to daily challenges" ON public.daily_challenges;
DROP POLICY IF EXISTS "Authenticated can view daily challenges" ON public.daily_challenges;
CREATE POLICY "Daily challenges select policy"
  ON public.daily_challenges FOR SELECT TO authenticated
  USING (target_date <= CURRENT_DATE OR (SELECT public.is_admin_user()));
CREATE POLICY "Admins insert daily challenges"
  ON public.daily_challenges FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins update daily challenges"
  ON public.daily_challenges FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin_user()))
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins delete daily challenges"
  ON public.daily_challenges FOR DELETE TO authenticated
  USING ((SELECT public.is_admin_user()));

DROP POLICY IF EXISTS "Users can view own daily challenge attempts" ON public.daily_challenge_attempts;
CREATE POLICY "Users and admins read daily challenge attempts"
  ON public.daily_challenge_attempts FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()));

-- 4.20 public.promotional_banners
DROP POLICY IF EXISTS "Admins have full access to banners" ON public.promotional_banners;
DROP POLICY IF EXISTS "Public and authenticated can view active banners" ON public.promotional_banners;
CREATE POLICY "Promotional banners select policy"
  ON public.promotional_banners FOR SELECT
  USING (is_active = true OR (SELECT public.is_admin_user()));
CREATE POLICY "Admins insert promotional banners"
  ON public.promotional_banners FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins update promotional banners"
  ON public.promotional_banners FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin_user()))
  WITH CHECK ((SELECT public.is_admin_user()));
CREATE POLICY "Admins delete promotional banners"
  ON public.promotional_banners FOR DELETE TO authenticated
  USING ((SELECT public.is_admin_user()));

-- 4.21 public.support_threads & public.support_messages
DROP POLICY IF EXISTS "Users and admins can view support threads" ON public.support_threads;
DROP POLICY IF EXISTS "Users and admins can insert support threads" ON public.support_threads;
DROP POLICY IF EXISTS "Users and admins can update support threads" ON public.support_threads;
CREATE POLICY "Users and admins view support threads"
  ON public.support_threads FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()));
CREATE POLICY "Users and admins insert support threads"
  ON public.support_threads FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()));
CREATE POLICY "Users and admins update support threads"
  ON public.support_threads FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()))
  WITH CHECK (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_user()));

DROP POLICY IF EXISTS "Users and admins can view support messages" ON public.support_messages;
DROP POLICY IF EXISTS "Users and admins can insert support messages" ON public.support_messages;
DROP POLICY IF EXISTS "Admins can update support messages" ON public.support_messages;
CREATE POLICY "Users and admins view support messages"
  ON public.support_messages FOR SELECT TO authenticated
  USING (
    (SELECT public.is_admin_user())
    OR EXISTS (
      SELECT 1 FROM public.support_threads st
      WHERE st.id = support_messages.thread_id
        AND st.user_id = (SELECT auth.uid())
    )
  );
CREATE POLICY "Users and admins insert support messages"
  ON public.support_messages FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.is_admin_user())
    OR (
      sender_role = 'user'
      AND EXISTS (
        SELECT 1 FROM public.support_threads st
        WHERE st.id = support_messages.thread_id
          AND st.user_id = (SELECT auth.uid())
      )
    )
  );
CREATE POLICY "Admins update support messages"
  ON public.support_messages FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin_user()))
  WITH CHECK ((SELECT public.is_admin_user()));

-- 4.22 public.admin_audit_logs
DROP POLICY IF EXISTS "Admins can read audit logs" ON public.admin_audit_logs;
DROP POLICY IF EXISTS "Admins can insert audit logs" ON public.admin_audit_logs;
CREATE POLICY "Admins can read audit logs"
  ON public.admin_audit_logs FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (SELECT auth.uid())
        AND p.role = ANY (ARRAY['admin', 'super_admin', 'editor', 'support_agent'])
    )
  );
CREATE POLICY "Admins can insert audit logs"
  ON public.admin_audit_logs FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (SELECT auth.uid())
        AND p.role = ANY (ARRAY['admin', 'super_admin', 'editor', 'support_agent'])
    )
  );

-- 4.23 public.audit_logs
DROP POLICY IF EXISTS "Only admins can view and insert audit logs" ON public.audit_logs;
CREATE POLICY "Admins read audit_logs"
  ON public.audit_logs FOR SELECT TO authenticated
  USING ((SELECT public.is_admin_user()));
CREATE POLICY "Admins insert audit_logs"
  ON public.audit_logs FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin_user()));
