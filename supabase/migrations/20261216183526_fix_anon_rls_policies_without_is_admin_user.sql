-- Split public SELECT policies into separate anon (no is_admin_user()) and authenticated (includes is_admin_user())
-- so unauthenticated / Guest Mode queries never hit 42501 permission denied for function is_admin_user.

-- 1. public.platform_settings
DROP POLICY IF EXISTS "Platform settings select policy" ON public.platform_settings;
CREATE POLICY "Platform settings anon select policy"
  ON public.platform_settings
  FOR SELECT
  TO anon
  USING (
    COALESCE(key, setting_key) = ANY (ARRAY[
      'guest_demo_enabled', 'general', 'coins_config', 'payment_config',
      'coin_redemption_config', 'global_pricing_enabled', 'toolbox_pricing',
      'coupon_codes', 'referral_program_config', 'referral_enabled',
      'referrer_reward_coins', 'referred_reward_coins', 'test_coin_reward_slabs',
      'full_pass_config', 'study_toolbox_config', 'ai_tutor_config'
    ])
  );
CREATE POLICY "Platform settings authenticated select policy"
  ON public.platform_settings
  FOR SELECT
  TO authenticated
  USING (
    COALESCE(key, setting_key) = ANY (ARRAY[
      'guest_demo_enabled', 'general', 'coins_config', 'payment_config',
      'coin_redemption_config', 'global_pricing_enabled', 'toolbox_pricing',
      'coupon_codes', 'referral_program_config', 'referral_enabled',
      'referrer_reward_coins', 'referred_reward_coins', 'test_coin_reward_slabs',
      'full_pass_config', 'study_toolbox_config', 'ai_tutor_config'
    ])
    OR (
      (SELECT auth.uid()) IS NOT NULL
      AND (
        COALESCE(key, setting_key) = ('support_chat:' || ((SELECT auth.uid()))::text)
        OR (SELECT public.is_admin_user())
      )
    )
  );

-- 2. public.exams
DROP POLICY IF EXISTS "Exams select policy" ON public.exams;
CREATE POLICY "Exams anon select policy"
  ON public.exams
  FOR SELECT
  TO anon
  USING (status = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon']));
CREATE POLICY "Exams authenticated select policy"
  ON public.exams
  FOR SELECT
  TO authenticated
  USING (
    status = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
    OR (SELECT public.is_admin_user())
  );

-- 3. public.folders
DROP POLICY IF EXISTS "Folders select policy" ON public.folders;
CREATE POLICY "Folders anon select policy"
  ON public.folders
  FOR SELECT
  TO anon
  USING (
    status = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
    AND EXISTS (
      SELECT 1 FROM public.exams e
      WHERE e.id = folders.exam_id
        AND e.status = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
    )
  );
CREATE POLICY "Folders authenticated select policy"
  ON public.folders
  FOR SELECT
  TO authenticated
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

-- 4. public.chapters
DROP POLICY IF EXISTS "Chapters select policy" ON public.chapters;
CREATE POLICY "Chapters anon select policy"
  ON public.chapters
  FOR SELECT
  TO anon
  USING (
    status = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
    AND EXISTS (
      SELECT 1
      FROM public.folders f
      JOIN public.exams e ON e.id = f.exam_id
      WHERE f.id = chapters.folder_id
        AND f.status = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
        AND e.status = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
    )
  );
CREATE POLICY "Chapters authenticated select policy"
  ON public.chapters
  FOR SELECT
  TO authenticated
  USING (
    (
      status = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
      AND EXISTS (
        SELECT 1
        FROM public.folders f
        JOIN public.exams e ON e.id = f.exam_id
        WHERE f.id = chapters.folder_id
          AND f.status = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
          AND e.status = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
      )
    )
    OR (SELECT public.is_admin_user())
  );

-- 5. public.tests
DROP POLICY IF EXISTS "Tests select policy" ON public.tests;
CREATE POLICY "Tests anon select policy"
  ON public.tests
  FOR SELECT
  TO anon
  USING (status = ANY (ARRAY['published', 'live', 'available']));
CREATE POLICY "Tests authenticated select policy"
  ON public.tests
  FOR SELECT
  TO authenticated
  USING (
    status = ANY (ARRAY['published', 'live', 'available'])
    OR (SELECT public.is_admin_user())
  );

-- 6. public.chapter_resources
DROP POLICY IF EXISTS "Chapter resources select policy" ON public.chapter_resources;
CREATE POLICY "Chapter resources anon select policy"
  ON public.chapter_resources
  FOR SELECT
  TO anon
  USING (
    lower(COALESCE(status, '')) = ANY (ARRAY['published', 'active', 'live', 'available'])
    AND EXISTS (
      SELECT 1 FROM public.chapters c
      WHERE c.id = chapter_resources.chapter_id
        AND lower(COALESCE(c.status, '')) = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
    )
    AND COALESCE(is_free_preview, false) = true
  );
CREATE POLICY "Chapter resources authenticated select policy"
  ON public.chapter_resources
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_admin_user())
    OR (
      lower(COALESCE(status, '')) = ANY (ARRAY['published', 'active', 'live', 'available'])
      AND EXISTS (
        SELECT 1 FROM public.chapters c
        WHERE c.id = chapter_resources.chapter_id
          AND lower(COALESCE(c.status, '')) = ANY (ARRAY['published', 'active', 'live', 'available', 'coming-soon', 'coming_soon'])
      )
      AND (
        COALESCE(is_free_preview, false) = true
        OR (
          (SELECT auth.uid()) IS NOT NULL
          AND public.user_has_chapter_notes_access((SELECT auth.uid()), chapter_id)
        )
      )
    )
  );

-- 7. public.promotional_banners
DROP POLICY IF EXISTS "Promotional banners select policy" ON public.promotional_banners;
CREATE POLICY "Promotional banners anon select policy"
  ON public.promotional_banners
  FOR SELECT
  TO anon
  USING (is_active = true);
CREATE POLICY "Promotional banners authenticated select policy"
  ON public.promotional_banners
  FOR SELECT
  TO authenticated
  USING (
    is_active = true
    OR (SELECT public.is_admin_user())
  );
