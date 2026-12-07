-- ============================================================================
-- Chapter Notes System: Schema Extensions, Direct GitHub Metadata & Strict
-- Exam vs. Notes vs. Full Pass Entitlement Isolation
-- ============================================================================

-- 1. Extend exams, folders, chapters with dedicated notes pricing/access columns
ALTER TABLE public.exams
  ADD COLUMN IF NOT EXISTS notes_access_mode TEXT NOT NULL DEFAULT 'inherit',
  ADD COLUMN IF NOT EXISTS notes_price NUMERIC(10, 2) NOT NULL DEFAULT 0;

ALTER TABLE public.folders
  ADD COLUMN IF NOT EXISTS notes_access_mode TEXT NOT NULL DEFAULT 'inherit',
  ADD COLUMN IF NOT EXISTS notes_price NUMERIC(10, 2) NOT NULL DEFAULT 0;

ALTER TABLE public.chapters
  ADD COLUMN IF NOT EXISTS notes_access_mode TEXT NOT NULL DEFAULT 'inherit',
  ADD COLUMN IF NOT EXISTS notes_price NUMERIC(10, 2) NOT NULL DEFAULT 0;

-- 2. Extend chapter_resources with structured JSON / GitHub storage metadata
ALTER TABLE public.chapter_resources
  ADD COLUMN IF NOT EXISTS storage_provider TEXT NOT NULL DEFAULT 'url',
  ADD COLUMN IF NOT EXISTS github_path TEXT,
  ADD COLUMN IF NOT EXISTS raw_url TEXT,
  ADD COLUMN IF NOT EXISTS note_format TEXT NOT NULL DEFAULT 'pdf',
  ADD COLUMN IF NOT EXISTS block_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 3. Expand user_access & payment_orders item_type constraints to include dedicated Notes SKUs
DO $$
DECLARE
  c RECORD;
  v_column TEXT;
BEGIN
  FOR c IN
    SELECT conname, pg_get_constraintdef(oid) AS def
    FROM pg_constraint
    WHERE conrelid = 'public.user_access'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%item_type%'
  LOOP
    IF c.def NOT ILIKE '%chapter_notes%' OR c.def NOT ILIKE '%folder_notes%' OR c.def NOT ILIKE '%exam_notes%' THEN
      EXECUTE format('ALTER TABLE public.user_access DROP CONSTRAINT %I', c.conname);
      EXECUTE format(
        'ALTER TABLE public.user_access ADD CONSTRAINT %I CHECK (item_type IN (''exam'', ''folder'', ''chapter'', ''tool'', ''toolbox_combo'', ''full_pass'', ''exam_notes'', ''folder_notes'', ''chapter_notes'', ''notes'')) NOT VALID',
        c.conname
      );
      EXECUTE format('ALTER TABLE public.user_access VALIDATE CONSTRAINT %I', c.conname);
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.user_access'::regclass
      AND conname = 'user_access_item_type_check'
  ) THEN
    ALTER TABLE public.user_access
      ADD CONSTRAINT user_access_item_type_check
      CHECK (item_type IN ('exam', 'folder', 'chapter', 'tool', 'toolbox_combo', 'full_pass', 'exam_notes', 'folder_notes', 'chapter_notes', 'notes'));
  END IF;

  FOR c IN
    SELECT conname, pg_get_constraintdef(oid) AS def
    FROM pg_constraint
    WHERE conrelid = 'public.payment_orders'::regclass
      AND contype = 'c'
      AND (pg_get_constraintdef(oid) ILIKE '%item_type%' OR pg_get_constraintdef(oid) ILIKE '%order_type%')
  LOOP
    IF (c.def ILIKE '%folder%' AND c.def ILIKE '%chapter%' AND c.def ILIKE '%exam%')
       AND (c.def NOT ILIKE '%chapter_notes%' OR c.def NOT ILIKE '%folder_notes%' OR c.def NOT ILIKE '%exam_notes%') THEN
      v_column := CASE WHEN c.def ILIKE '%order_type%' THEN 'order_type' ELSE 'item_type' END;
      EXECUTE format('ALTER TABLE public.payment_orders DROP CONSTRAINT %I', c.conname);
      EXECUTE format(
        'ALTER TABLE public.payment_orders ADD CONSTRAINT %I CHECK (%I IN (''folder'', ''chapter'', ''exam'', ''tool'', ''toolbox_combo'', ''full_pass'', ''exam_notes'', ''folder_notes'', ''chapter_notes'', ''notes'')) NOT VALID',
        c.conname,
        v_column
      );
      EXECUTE format('ALTER TABLE public.payment_orders VALIDATE CONSTRAINT %I', c.conname);
    END IF;
  END LOOP;
END $$;

-- 4. Helper: Strict Folder Notes Access (completely separate from Exam/Test purchases unless mode = 'included')
CREATE OR REPLACE FUNCTION public.user_has_folder_notes_access(
  p_user_id UUID,
  p_folder_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_folder RECORD;
  v_exam RECORD;
  v_has_entitlement BOOLEAN := false;
  v_content_amount NUMERIC := 0;
  v_effective_notes_mode TEXT := 'inherit';
  v_effective_notes_price NUMERIC := 0;
  v_pass_cfg JSONB;
  v_pass_includes_notes BOOLEAN := false;
  v_pass_all BOOLEAN := true;
  v_exam_included_in_pass BOOLEAN := false;
  v_is_admin BOOLEAN := false;
BEGIN
  IF p_folder_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT id, exam_id, COALESCE(parent_folder_id, parent_id) AS parent_folder_id, pricing_mode, price, notes_access_mode, notes_price
  INTO v_folder
  FROM public.folders
  WHERE id = p_folder_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_folder.exam_id IS NOT NULL THEN
    SELECT id, access_mode, price, notes_access_mode, notes_price
    INTO v_exam
    FROM public.exams
    WHERE id = v_folder.exam_id;
  END IF;

  IF p_user_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = p_user_id AND lower(coalesce(role, '')) IN ('admin', 'super_admin')
    ) INTO v_is_admin;
    IF v_is_admin THEN
      RETURN true;
    END IF;

    -- Direct exam_notes entitlement
    IF v_folder.exam_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1 FROM public.user_access ua
        WHERE ua.user_id = p_user_id
          AND ua.item_type IN ('exam_notes', 'notes')
          AND ua.item_id::text = v_folder.exam_id::text
          AND (ua.is_active IS NULL OR ua.is_active = true)
          AND (ua.status IS NULL OR ua.status IN ('active', 'granted', 'lifetime'))
          AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
      ) INTO v_has_entitlement;
      IF v_has_entitlement THEN RETURN true; END IF;
    END IF;

    -- Direct or ancestor folder_notes entitlement
    WITH RECURSIVE folder_chain AS (
      SELECT id, COALESCE(parent_folder_id, parent_id) AS parent_folder_id, 1 AS depth
      FROM public.folders
      WHERE id = p_folder_id
      UNION ALL
      SELECT f.id, COALESCE(f.parent_folder_id, f.parent_id) AS parent_folder_id, fc.depth + 1
      FROM public.folders f
      JOIN folder_chain fc ON f.id = fc.parent_folder_id
    )
    SELECT EXISTS (
      SELECT 1
      FROM public.user_access ua
      JOIN folder_chain fc ON ua.item_id::text = fc.id::text
      WHERE ua.user_id = p_user_id
        AND ua.item_type IN ('folder_notes', 'notes')
        AND (ua.is_active IS NULL OR ua.is_active = true)
        AND (ua.status IS NULL OR ua.status IN ('active', 'granted', 'lifetime'))
        AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
    ) INTO v_has_entitlement;
    IF v_has_entitlement THEN RETURN true; END IF;

    -- Full Pass check: ONLY grants Notes when admin enables include_notes_in_full_pass = true
    SELECT EXISTS (
      SELECT 1 FROM public.user_access ua
      WHERE ua.user_id = p_user_id
        AND ua.item_type = 'full_pass'
        AND ua.item_id = 'global'
        AND (ua.is_active IS NULL OR ua.is_active = true)
        AND (ua.status IS NULL OR ua.status IN ('active', 'granted', 'lifetime'))
        AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
    ) INTO v_has_entitlement;

    IF v_has_entitlement THEN
      SELECT coalesce(setting_value, value) INTO v_pass_cfg
      FROM public.platform_settings
      WHERE setting_key = 'full_pass_config' OR key = 'full_pass_config'
      LIMIT 1;
      v_pass_includes_notes := coalesce((v_pass_cfg->>'include_notes_in_full_pass')::boolean, false);
      IF v_pass_includes_notes THEN
        v_pass_all := coalesce((v_pass_cfg->>'include_all')::boolean, true);
        IF v_pass_all OR v_folder.exam_id IS NULL THEN
          RETURN true;
        END IF;
        SELECT EXISTS (
          SELECT 1
          FROM jsonb_array_elements_text(coalesce(v_pass_cfg->'included_exam_ids', '[]'::jsonb)) AS eid
          WHERE eid = v_folder.exam_id::text
        ) INTO v_exam_included_in_pass;
        IF v_exam_included_in_pass THEN
          RETURN true;
        END IF;
      END IF;
    END IF;
  END IF;

  -- Resolve nearest explicit notes_access_mode & notes_price in folder chain -> exam
  WITH RECURSIVE notes_chain AS (
    SELECT
      id,
      COALESCE(parent_folder_id, parent_id) AS parent_folder_id,
      lower(coalesce(notes_access_mode, 'inherit')) AS notes_access_mode,
      coalesce(notes_price, 0) AS notes_price,
      1 AS depth
    FROM public.folders
    WHERE id = p_folder_id
    UNION ALL
    SELECT
      f.id,
      COALESCE(f.parent_folder_id, f.parent_id) AS parent_folder_id,
      lower(coalesce(f.notes_access_mode, 'inherit')) AS notes_access_mode,
      coalesce(f.notes_price, 0) AS notes_price,
      nc.depth + 1
    FROM public.folders f
    JOIN notes_chain nc ON f.id = nc.parent_folder_id
  )
  SELECT notes_access_mode, notes_price
  INTO v_effective_notes_mode, v_effective_notes_price
  FROM notes_chain
  WHERE notes_access_mode <> 'inherit' OR notes_price > 0
  ORDER BY depth ASC
  LIMIT 1;

  IF v_effective_notes_mode IS NULL THEN
    v_effective_notes_mode := lower(coalesce(v_exam.notes_access_mode, 'inherit'));
    v_effective_notes_price := coalesce(v_exam.notes_price, 0);
  ELSIF v_effective_notes_mode = 'inherit' THEN
    v_effective_notes_mode := lower(coalesce(v_exam.notes_access_mode, 'inherit'));
  END IF;

  IF v_effective_notes_mode = 'free' AND coalesce(v_effective_notes_price, 0) <= 0 THEN
    RETURN true;
  END IF;

  IF v_effective_notes_mode IN ('paid', 'paid_own', 'paid-own') OR coalesce(v_effective_notes_price, 0) > 0 THEN
    RETURN false;
  END IF;

  IF v_effective_notes_mode = 'included' THEN
    RETURN public.user_has_folder_access(p_user_id, p_folder_id);
  END IF;

  -- Inherit mode: only free when exam + entire folder pricing chain are free
  IF lower(coalesce(v_exam.access_mode, 'free')) IN ('paid', 'paid_own', 'paid-own') AND coalesce(v_exam.price, 0) > 0 THEN
    RETURN false;
  END IF;

  WITH RECURSIVE folder_pricing_chain AS (
    SELECT
      id,
      COALESCE(parent_folder_id, parent_id) AS parent_folder_id,
      pricing_mode,
      price,
      1 AS depth
    FROM public.folders
    WHERE id = p_folder_id
    UNION ALL
    SELECT
      f.id,
      COALESCE(f.parent_folder_id, f.parent_id) AS parent_folder_id,
      f.pricing_mode,
      f.price,
      fpc.depth + 1
    FROM public.folders f
    JOIN folder_pricing_chain fpc ON f.id = fpc.parent_folder_id
    WHERE lower(coalesce(fpc.pricing_mode, 'free')) IN ('inherit', 'inherit-parent', 'inherit_parent')
  )
  SELECT CASE
    WHEN lower(coalesce(pricing_mode, 'free')) IN ('paid', 'paid_own', 'paid-own') THEN coalesce(price, 0)
    ELSE 0
  END INTO v_content_amount
  FROM folder_pricing_chain
  WHERE lower(coalesce(pricing_mode, 'free')) IN ('free', 'paid_own', 'paid-own', 'paid')
  ORDER BY depth ASC
  LIMIT 1;

  RETURN coalesce(v_content_amount, 0) <= 0;
END;
$function$;

-- 5. Helper: Strict Chapter Notes Access
CREATE OR REPLACE FUNCTION public.user_has_chapter_notes_access(
  p_user_id UUID,
  p_chapter_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_chapter RECORD;
  v_mode TEXT;
  v_price NUMERIC := 0;
  v_has_direct BOOLEAN := false;
  v_is_admin BOOLEAN := false;
  v_content_is_paid BOOLEAN := false;
  v_exam_id UUID := NULL;
  v_pass_cfg JSONB;
  v_pass_includes_notes BOOLEAN := false;
  v_pass_all BOOLEAN := true;
BEGIN
  IF p_chapter_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT id, folder_id, access_mode, price, notes_access_mode, notes_price
  INTO v_chapter
  FROM public.chapters
  WHERE id = p_chapter_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_chapter.folder_id IS NOT NULL THEN
    SELECT exam_id INTO v_exam_id FROM public.folders WHERE id = v_chapter.folder_id;
  END IF;

  IF p_user_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = p_user_id AND lower(coalesce(role, '')) IN ('admin', 'super_admin')
    ) INTO v_is_admin;
    IF v_is_admin THEN
      RETURN true;
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM public.user_access ua
      WHERE ua.user_id = p_user_id
        AND ua.item_type IN ('chapter_notes', 'notes')
        AND ua.item_id::text = p_chapter_id::text
        AND (ua.is_active IS NULL OR ua.is_active = true)
        AND (ua.status IS NULL OR ua.status IN ('active', 'granted', 'lifetime'))
        AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
    ) INTO v_has_direct;
    IF v_has_direct THEN
      RETURN true;
    END IF;
  END IF;

  v_mode := lower(coalesce(v_chapter.notes_access_mode, 'inherit'));
  v_price := coalesce(v_chapter.notes_price, 0);

  IF v_mode = 'free' AND v_price <= 0 THEN
    RETURN true;
  END IF;

  IF v_mode IN ('paid', 'paid_own', 'paid-own') OR v_price > 0 THEN
    IF v_chapter.folder_id IS NOT NULL THEN
      -- Check parent folder_notes, exam_notes, or Full Pass (with include_notes_in_full_pass = true), never free fallback
      IF p_user_id IS NOT NULL THEN
        IF v_exam_id IS NOT NULL THEN
          SELECT EXISTS (
            SELECT 1 FROM public.user_access ua
            WHERE ua.user_id = p_user_id
              AND ua.item_type IN ('exam_notes', 'notes')
              AND ua.item_id::text = v_exam_id::text
              AND (ua.is_active IS NULL OR ua.is_active = true)
              AND (ua.status IS NULL OR ua.status IN ('active', 'granted', 'lifetime'))
              AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
          ) INTO v_has_direct;
          IF v_has_direct THEN RETURN true; END IF;
        END IF;

        WITH RECURSIVE folder_chain AS (
          SELECT id, COALESCE(parent_folder_id, parent_id) AS parent_folder_id
          FROM public.folders WHERE id = v_chapter.folder_id
          UNION ALL
          SELECT f.id, COALESCE(f.parent_folder_id, f.parent_id)
          FROM public.folders f JOIN folder_chain fc ON f.id = fc.parent_folder_id
        )
        SELECT EXISTS (
          SELECT 1 FROM public.user_access ua
          JOIN folder_chain fc ON ua.item_id::text = fc.id::text
          WHERE ua.user_id = p_user_id
            AND ua.item_type IN ('folder_notes', 'notes')
            AND (ua.is_active IS NULL OR ua.is_active = true)
            AND (ua.status IS NULL OR ua.status IN ('active', 'granted', 'lifetime'))
            AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
        ) INTO v_has_direct;
        IF v_has_direct THEN RETURN true; END IF;

        SELECT EXISTS (
          SELECT 1 FROM public.user_access ua
          WHERE ua.user_id = p_user_id
            AND ua.item_type = 'full_pass'
            AND ua.item_id = 'global'
            AND (ua.is_active IS NULL OR ua.is_active = true)
            AND (ua.status IS NULL OR ua.status IN ('active', 'granted', 'lifetime'))
            AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
        ) INTO v_has_direct;
        IF v_has_direct THEN
          SELECT coalesce(setting_value, value) INTO v_pass_cfg
          FROM public.platform_settings
          WHERE setting_key = 'full_pass_config' OR key = 'full_pass_config'
          LIMIT 1;
          v_pass_includes_notes := coalesce((v_pass_cfg->>'include_notes_in_full_pass')::boolean, false);
          IF v_pass_includes_notes THEN
            v_pass_all := coalesce((v_pass_cfg->>'include_all')::boolean, true);
            IF v_pass_all OR v_exam_id IS NULL THEN RETURN true; END IF;
            SELECT EXISTS (
              SELECT 1 FROM jsonb_array_elements_text(coalesce(v_pass_cfg->'included_exam_ids', '[]'::jsonb)) AS eid
              WHERE eid = v_exam_id::text
            ) INTO v_has_direct;
            IF v_has_direct THEN RETURN true; END IF;
          END IF;
        END IF;
      END IF;
    END IF;
    RETURN false;
  END IF;

  IF v_mode = 'included' THEN
    RETURN public.user_has_chapter_access(p_user_id, p_chapter_id);
  END IF;

  -- Chapter notes_access_mode = 'inherit':
  -- If chapter itself has its own paid test price, Exam/Chapter test buyers do NOT auto-get Notes!
  v_content_is_paid := lower(coalesce(v_chapter.access_mode, 'inherit')) IN ('paid', 'paid_own', 'paid-own') AND coalesce(v_chapter.price, 0) > 0;
  IF v_content_is_paid THEN
    IF p_user_id IS NOT NULL THEN
      -- Re-check folder_notes, exam_notes, and Full Pass (with include_notes_in_full_pass = true) only
      IF v_exam_id IS NOT NULL THEN
        SELECT EXISTS (
          SELECT 1 FROM public.user_access ua
          WHERE ua.user_id = p_user_id
            AND ua.item_type IN ('exam_notes', 'notes')
            AND ua.item_id::text = v_exam_id::text
            AND (ua.is_active IS NULL OR ua.is_active = true)
            AND (ua.status IS NULL OR ua.status IN ('active', 'granted', 'lifetime'))
            AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
        ) INTO v_has_direct;
        IF v_has_direct THEN RETURN true; END IF;
      END IF;

      IF v_chapter.folder_id IS NOT NULL THEN
        WITH RECURSIVE folder_chain AS (
          SELECT id, COALESCE(parent_folder_id, parent_id) AS parent_folder_id
          FROM public.folders WHERE id = v_chapter.folder_id
          UNION ALL
          SELECT f.id, COALESCE(f.parent_folder_id, f.parent_id)
          FROM public.folders f JOIN folder_chain fc ON f.id = fc.parent_folder_id
        )
        SELECT EXISTS (
          SELECT 1 FROM public.user_access ua
          JOIN folder_chain fc ON ua.item_id::text = fc.id::text
          WHERE ua.user_id = p_user_id
            AND ua.item_type IN ('folder_notes', 'notes')
            AND (ua.is_active IS NULL OR ua.is_active = true)
            AND (ua.status IS NULL OR ua.status IN ('active', 'granted', 'lifetime'))
            AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
        ) INTO v_has_direct;
        IF v_has_direct THEN RETURN true; END IF;
      END IF;

      SELECT EXISTS (
        SELECT 1 FROM public.user_access ua
        WHERE ua.user_id = p_user_id
          AND ua.item_type = 'full_pass'
          AND ua.item_id = 'global'
          AND (ua.is_active IS NULL OR ua.is_active = true)
          AND (ua.status IS NULL OR ua.status IN ('active', 'granted', 'lifetime'))
          AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
      ) INTO v_has_direct;
      IF v_has_direct THEN
        SELECT coalesce(setting_value, value) INTO v_pass_cfg
        FROM public.platform_settings
        WHERE setting_key = 'full_pass_config' OR key = 'full_pass_config'
        LIMIT 1;
        v_pass_includes_notes := coalesce((v_pass_cfg->>'include_notes_in_full_pass')::boolean, false);
        IF v_pass_includes_notes THEN
          v_pass_all := coalesce((v_pass_cfg->>'include_all')::boolean, true);
          IF v_pass_all OR v_exam_id IS NULL THEN RETURN true; END IF;
          SELECT EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(coalesce(v_pass_cfg->'included_exam_ids', '[]'::jsonb)) AS eid
            WHERE eid = v_exam_id::text
          ) INTO v_has_direct;
          IF v_has_direct THEN RETURN true; END IF;
        END IF;
      END IF;
    END IF;
    RETURN false;
  END IF;

  IF v_chapter.folder_id IS NOT NULL THEN
    RETURN public.user_has_folder_notes_access(p_user_id, v_chapter.folder_id);
  END IF;

  RETURN true;
END;
$function$;

-- 6. Harden check_user_access so *_notes SKUs NEVER unlock tests/folders/chapters,
--    and Exam/Folder/Chapter purchases do NOT unlock *_notes unless explicitly included.
CREATE OR REPLACE FUNCTION public.check_user_access(
  p_user_id UUID,
  p_item_type TEXT,
  p_item_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_clean_type TEXT := lower(pg_catalog.btrim(coalesce(p_item_type, '')));
  v_item_uuid UUID := NULL;
  v_has_access BOOLEAN := false;
  v_test RECORD;
  v_exam RECORD;
  v_full_pass_config JSONB;
  v_full_pass_active BOOLEAN := false;
  v_include_all BOOLEAN := true;
  v_include_notes BOOLEAN := false;
  v_exam_id_for_check UUID := NULL;
  v_is_admin BOOLEAN := false;
BEGIN
  IF v_clean_type = 'course' THEN
    v_clean_type := 'folder';
  END IF;

  IF p_user_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = p_user_id AND lower(coalesce(role, '')) IN ('admin', 'super_admin')
    ) INTO v_is_admin;
    IF v_is_admin THEN
      RETURN true;
    END IF;
  END IF;

  BEGIN
    IF p_item_id IS NOT NULL AND p_item_id <> 'global' AND p_item_id <> 'all-tools' THEN
      v_item_uuid := p_item_id::UUID;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_item_uuid := NULL;
  END;

  -- STRICT NOTES BRANCH: exam_notes, folder_notes, chapter_notes, notes
  IF v_clean_type IN ('chapter_notes', 'folder_notes', 'exam_notes', 'notes') THEN
    IF v_clean_type = 'chapter_notes' AND v_item_uuid IS NOT NULL THEN
      RETURN public.user_has_chapter_notes_access(p_user_id, v_item_uuid);
    ELSIF v_clean_type = 'folder_notes' AND v_item_uuid IS NOT NULL THEN
      RETURN public.user_has_folder_notes_access(p_user_id, v_item_uuid);
    ELSIF v_clean_type = 'exam_notes' AND v_item_uuid IS NOT NULL THEN
      SELECT id, access_mode, price, notes_access_mode, notes_price
      INTO v_exam
      FROM public.exams
      WHERE id = v_item_uuid;
      IF NOT FOUND THEN
        RETURN false;
      END IF;

      IF p_user_id IS NOT NULL THEN
        SELECT EXISTS (
          SELECT 1 FROM public.user_access ua
          WHERE ua.user_id = p_user_id
            AND ua.item_type IN ('exam_notes', 'notes')
            AND ua.item_id::text = v_item_uuid::text
            AND (ua.is_active IS NULL OR ua.is_active = true)
            AND (ua.status IS NULL OR ua.status IN ('active', 'granted', 'lifetime'))
            AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
        ) INTO v_has_access;
        IF v_has_access THEN RETURN true; END IF;

        -- Full Pass grants exam notes ONLY when include_notes_in_full_pass is enabled
        SELECT EXISTS (
          SELECT 1 FROM public.user_access ua
          WHERE ua.user_id = p_user_id
            AND ua.item_type = 'full_pass'
            AND ua.item_id = 'global'
            AND (ua.is_active IS NULL OR ua.is_active = true)
            AND (ua.status IS NULL OR ua.status IN ('active', 'granted', 'lifetime'))
            AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
        ) INTO v_has_access;
        IF v_has_access THEN
          SELECT coalesce(setting_value, value) INTO v_full_pass_config
          FROM public.platform_settings
          WHERE setting_key = 'full_pass_config' OR key = 'full_pass_config'
          LIMIT 1;
          v_include_notes := coalesce((v_full_pass_config->>'include_notes_in_full_pass')::boolean, false);
          IF v_include_notes THEN
            v_include_all := coalesce((v_full_pass_config->>'include_all')::boolean, true);
            IF v_include_all THEN RETURN true; END IF;
            SELECT EXISTS (
              SELECT 1 FROM jsonb_array_elements_text(coalesce(v_full_pass_config->'included_exam_ids', '[]'::jsonb)) AS eid
              WHERE eid = v_item_uuid::text
            ) INTO v_has_access;
            IF v_has_access THEN RETURN true; END IF;
          END IF;
        END IF;
      END IF;

      IF lower(coalesce(v_exam.notes_access_mode, 'inherit')) = 'free' AND coalesce(v_exam.notes_price, 0) <= 0 THEN
        RETURN true;
      END IF;
      IF lower(coalesce(v_exam.notes_access_mode, 'inherit')) = 'included' THEN
        RETURN public.check_user_access(p_user_id, 'exam', p_item_id);
      END IF;
      IF lower(coalesce(v_exam.notes_access_mode, 'inherit')) IN ('paid', 'paid_own', 'paid-own') OR coalesce(v_exam.notes_price, 0) > 0 THEN
        RETURN false;
      END IF;
      RETURN NOT (lower(coalesce(v_exam.access_mode, 'free')) IN ('paid', 'paid_own', 'paid-own') AND coalesce(v_exam.price, 0) > 0);
    END IF;
    RETURN false;
  END IF;

  -- STRICT TESTS/EXAMS/FOLDERS/CHAPTERS/TOOLS BRANCH:
  -- NOTE: *_notes user_access rows NEVER match here!
  IF p_user_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.user_access ua
      WHERE ua.user_id = p_user_id
        AND ua.item_type = 'full_pass'
        AND ua.item_id = 'global'
        AND (ua.is_active IS NULL OR ua.is_active = true)
        AND (ua.status IS NULL OR ua.status IN ('active', 'granted', 'lifetime'))
        AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
    ) INTO v_full_pass_active;

    IF v_full_pass_active THEN
      SELECT coalesce(setting_value, value) INTO v_full_pass_config
      FROM public.platform_settings
      WHERE setting_key = 'full_pass_config' OR key = 'full_pass_config'
      LIMIT 1;

      v_include_all := coalesce((v_full_pass_config->>'include_all')::boolean, true);

      IF v_clean_type = 'full_pass' THEN
        RETURN true;
      END IF;

      IF v_clean_type IN ('exam', 'folder', 'chapter', 'test') THEN
        IF v_include_all THEN
          RETURN true;
        END IF;

        IF v_clean_type = 'exam' THEN
          v_exam_id_for_check := v_item_uuid;
        ELSIF v_clean_type = 'folder' AND v_item_uuid IS NOT NULL THEN
          SELECT exam_id INTO v_exam_id_for_check FROM public.folders WHERE id = v_item_uuid;
        ELSIF v_clean_type = 'chapter' AND v_item_uuid IS NOT NULL THEN
          SELECT f.exam_id INTO v_exam_id_for_check
          FROM public.chapters c
          JOIN public.folders f ON f.id = c.folder_id
          WHERE c.id = v_item_uuid;
        ELSIF v_clean_type = 'test' AND v_item_uuid IS NOT NULL THEN
          SELECT COALESCE(t.exam_id, f.exam_id, cf.exam_id) INTO v_exam_id_for_check
          FROM public.tests t
          LEFT JOIN public.folders f ON f.id = t.folder_id
          LEFT JOIN public.chapters c ON c.id = t.chapter_id
          LEFT JOIN public.folders cf ON cf.id = c.folder_id
          WHERE t.id = v_item_uuid;
        END IF;

        IF v_exam_id_for_check IS NOT NULL THEN
          SELECT EXISTS (
            SELECT 1
            FROM jsonb_array_elements_text(coalesce(v_full_pass_config->'included_exam_ids', '[]'::jsonb)) AS eid
            WHERE eid = v_exam_id_for_check::text
          ) INTO v_has_access;
          IF v_has_access THEN RETURN true; END IF;
        END IF;
      END IF;

      IF v_clean_type = 'tool' THEN
        IF coalesce(jsonb_array_length(v_full_pass_config->'included_tool_ids'), 0) = 0 THEN
          RETURN true;
        END IF;
        SELECT EXISTS (
          SELECT 1
          FROM jsonb_array_elements_text(v_full_pass_config->'included_tool_ids') AS tid
          WHERE tid = p_item_id
        ) INTO v_has_access;
        IF v_has_access THEN RETURN true; END IF;
      END IF;
    END IF;
  END IF;

  IF p_user_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.user_access ua
      WHERE ua.user_id = p_user_id
        AND ua.item_type = v_clean_type
        AND ua.item_id::text = coalesce(p_item_id, '')
        AND (ua.is_active IS NULL OR ua.is_active = true)
        AND (ua.status IS NULL OR ua.status IN ('active', 'granted', 'lifetime'))
        AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
    ) INTO v_has_access;

    IF v_has_access THEN
      RETURN true;
    END IF;

    IF v_clean_type = 'tool' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.user_access ua
        WHERE ua.user_id = p_user_id
          AND ua.item_type = 'toolbox_combo'
          AND ua.item_id = 'all-tools'
          AND (ua.is_active IS NULL OR ua.is_active = true)
          AND (ua.status IS NULL OR ua.status IN ('active', 'granted', 'lifetime'))
          AND (ua.expires_at IS NULL OR ua.expires_at > pg_catalog.now())
      ) INTO v_has_access;
      IF v_has_access THEN RETURN true; END IF;
    END IF;
  END IF;

  IF v_clean_type = 'chapter' AND v_item_uuid IS NOT NULL THEN
    RETURN public.user_has_chapter_access(p_user_id, v_item_uuid);
  ELSIF v_clean_type = 'folder' AND v_item_uuid IS NOT NULL THEN
    RETURN public.user_has_folder_access(p_user_id, v_item_uuid);
  ELSIF v_clean_type = 'exam' AND v_item_uuid IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.exams e
      WHERE e.id = v_item_uuid
        AND (
          lower(coalesce(e.access_mode, 'free')) = 'free'
          OR coalesce(e.price, 0) <= 0
        )
    ) INTO v_has_access;
    RETURN v_has_access;
  ELSIF v_clean_type = 'test' AND v_item_uuid IS NOT NULL THEN
    SELECT t.id, t.is_free, t.chapter_id, t.folder_id, t.exam_id
    INTO v_test
    FROM public.tests t
    WHERE t.id = v_item_uuid;
    IF NOT FOUND THEN RETURN false; END IF;
    IF v_test.is_free IS TRUE THEN RETURN true; END IF;
    IF v_test.chapter_id IS NOT NULL THEN RETURN public.user_has_chapter_access(p_user_id, v_test.chapter_id); END IF;
    IF v_test.folder_id IS NOT NULL THEN RETURN public.user_has_folder_access(p_user_id, v_test.folder_id); END IF;
    IF v_test.exam_id IS NOT NULL THEN
      RETURN public.check_user_access(p_user_id, 'exam', v_test.exam_id::text);
    END IF;
  END IF;

  RETURN false;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.user_has_folder_notes_access(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.user_has_folder_notes_access(uuid, uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.user_has_chapter_notes_access(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.user_has_chapter_notes_access(uuid, uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.check_user_access(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_user_access(uuid, text, text) TO authenticated, service_role;

-- 7. RPC for authorized resource retrieval (returns storage/raw_url/file_url only if notes access is verified)
CREATE OR REPLACE FUNCTION public.get_authorized_chapter_resource_url(
  p_resource_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id UUID := auth.uid();
  v_res RECORD;
  v_allowed BOOLEAN := false;
BEGIN
  IF p_resource_id IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'Resource ID is required.');
  END IF;

  SELECT
    r.id, r.chapter_id, r.title, r.resource_type, r.note_format, r.storage_provider,
    r.file_url, r.raw_url, r.github_path, r.metadata, r.is_free_preview, r.is_downloadable, r.status
  INTO v_res
  FROM public.chapter_resources r
  WHERE r.id = p_resource_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'Resource not found.');
  END IF;

  IF coalesce(v_res.is_free_preview, false) = true THEN
    v_allowed := true;
  ELSIF v_user_id IS NOT NULL THEN
    v_allowed := public.user_has_chapter_notes_access(v_user_id, v_res.chapter_id);
  END IF;

  IF NOT v_allowed THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'Purchase Notes or an eligible pass to access this note.');
  END IF;

  RETURN jsonb_build_object(
    'allowed', true,
    'id', v_res.id,
    'chapter_id', v_res.chapter_id,
    'title', v_res.title,
    'resource_type', v_res.resource_type,
    'note_format', v_res.note_format,
    'storage_provider', v_res.storage_provider,
    'file_url', v_res.file_url,
    'raw_url', v_res.raw_url,
    'github_path', v_res.github_path,
    'metadata', coalesce(v_res.metadata, '{}'::jsonb),
    'is_free_preview', coalesce(v_res.is_free_preview, false),
    'is_downloadable', coalesce(v_res.is_downloadable, false)
  );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_authorized_chapter_resource_url(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_authorized_chapter_resource_url(uuid) TO anon, authenticated, service_role;

-- 8. Update create_checkout_order to support separate Notes SKUs:
--    chapter_notes, folder_notes, exam_notes (with hierarchical notes_price lookup)
CREATE OR REPLACE FUNCTION public.create_checkout_order(
  p_item_type text,
  p_item_id text,
  p_coins_to_redeem integer DEFAULT 0,
  p_coupon_code text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id UUID := auth.uid();
  v_clean_type TEXT := lower(pg_catalog.btrim(p_item_type));
  v_clean_coupon TEXT := upper(nullif(pg_catalog.btrim(p_coupon_code), ''));
  v_base_price NUMERIC(10, 2) := 0;
  v_item_title TEXT := '';
  v_coins_per_rupee NUMERIC := 10;
  v_max_discount_pct NUMERIC := 20;
  v_wallet_balance INTEGER := 0;
  v_reserved_coins INTEGER := 0;
  v_max_coins INTEGER := 0;
  v_coins_used INTEGER := 0;
  v_discount NUMERIC(10, 2) := 0;
  v_coupon_discount NUMERIC(10, 2) := 0;
  v_applied_coupon TEXT := NULL;
  v_total_discount NUMERIC(10, 2) := 0;
  v_payable NUMERIC(10, 2) := 0;
  v_amount_paise BIGINT := 0;
  v_order_id UUID;
  v_conf JSONB;
  v_coupons_raw JSONB;
  v_coupon_elem JSONB;
  v_coupon_scope TEXT;
  v_coupon_type TEXT;
  v_coupon_val NUMERIC;
  v_ch RECORD;
  v_fol RECORD;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF v_clean_type NOT IN ('folder', 'chapter', 'exam', 'tool', 'toolbox_combo', 'full_pass', 'exam_notes', 'folder_notes', 'chapter_notes') THEN
    RAISE EXCEPTION 'Invalid item_type: %', p_item_type;
  END IF;
  IF coalesce(p_coins_to_redeem, 0) < 0 THEN
    RAISE EXCEPTION 'Coin redemption cannot be negative';
  END IF;

  IF v_clean_type IN ('full_pass', 'tool', 'toolbox_combo') THEN
    IF v_clean_type = 'full_pass' AND p_item_id <> 'global' THEN RAISE EXCEPTION 'Invalid Full Pass item'; END IF;
    IF v_clean_type = 'toolbox_combo' AND p_item_id <> 'all-tools' THEN RAISE EXCEPTION 'Invalid Toolbox bundle item'; END IF;
    IF v_clean_type = 'tool' AND p_item_id !~ '^[a-z0-9][a-z0-9-]{0,79}$' THEN RAISE EXCEPTION 'Invalid Toolbox item'; END IF;
    IF v_clean_type = 'full_pass' THEN
      SELECT coalesce(((coalesce(setting_value, value)->>'price')::numeric), 0), 'Zyvra Full Pass' INTO v_base_price, v_item_title
      FROM public.platform_settings WHERE setting_key = 'full_pass_config' OR key = 'full_pass_config' LIMIT 1;
    ELSIF v_clean_type = 'toolbox_combo' THEN
      SELECT coalesce(((coalesce(setting_value, value)->'combo'->>'price')::numeric), 0), 'Toolbox: All Tools' INTO v_base_price, v_item_title
      FROM public.platform_settings WHERE setting_key = 'toolbox_pricing' OR key = 'toolbox_pricing' LIMIT 1;
    ELSE
      SELECT coalesce(((coalesce(setting_value, value)->'tools'->p_item_id->>'price')::numeric), 0), 'Toolbox: ' || p_item_id INTO v_base_price, v_item_title
      FROM public.platform_settings WHERE setting_key = 'toolbox_pricing' OR key = 'toolbox_pricing' LIMIT 1;
    END IF;
    IF v_base_price <= 0 THEN RAISE EXCEPTION 'This item is not currently available for purchase'; END IF;
  ELSIF v_clean_type = 'folder' THEN
    SELECT coalesce(price, effective_price, base_price, 0), coalesce(title, '')
    INTO v_base_price, v_item_title
    FROM public.folders
    WHERE id = p_item_id::UUID;
  ELSIF v_clean_type = 'chapter' THEN
    SELECT coalesce(price, custom_price, 0), coalesce(title, '')
    INTO v_base_price, v_item_title
    FROM public.chapters
    WHERE id = p_item_id::UUID;
  ELSIF v_clean_type = 'exam' THEN
    SELECT coalesce(price, pass_price, 0), coalesce(title, '')
    INTO v_base_price, v_item_title
    FROM public.exams
    WHERE id = p_item_id::UUID;
  ELSIF v_clean_type = 'exam_notes' THEN
    SELECT coalesce(notes_price, 0), coalesce(title, '') || ' — Exam Notes'
    INTO v_base_price, v_item_title
    FROM public.exams
    WHERE id = p_item_id::UUID;
  ELSIF v_clean_type = 'folder_notes' THEN
    SELECT id, exam_id, title, coalesce(notes_price, 0) AS notes_price
    INTO v_fol
    FROM public.folders
    WHERE id = p_item_id::UUID;
    v_item_title := coalesce(v_fol.title, '') || ' — Folder Notes';
    v_base_price := coalesce(v_fol.notes_price, 0);
    IF v_base_price <= 0 AND v_fol.id IS NOT NULL THEN
      WITH RECURSIVE anc AS (
        SELECT id, COALESCE(parent_folder_id, parent_id) AS parent_folder_id, coalesce(notes_price, 0) AS np, 1 AS d
        FROM public.folders WHERE id = v_fol.id
        UNION ALL
        SELECT f.id, COALESCE(f.parent_folder_id, f.parent_id), coalesce(f.notes_price, 0), anc.d + 1
        FROM public.folders f JOIN anc ON f.id = anc.parent_folder_id
      )
      SELECT np INTO v_base_price FROM anc WHERE np > 0 ORDER BY d ASC LIMIT 1;
      IF coalesce(v_base_price, 0) <= 0 AND v_fol.exam_id IS NOT NULL THEN
        SELECT coalesce(notes_price, 0) INTO v_base_price FROM public.exams WHERE id = v_fol.exam_id;
      END IF;
    END IF;
  ELSIF v_clean_type = 'chapter_notes' THEN
    SELECT id, folder_id, title, coalesce(notes_price, 0) AS notes_price
    INTO v_ch
    FROM public.chapters
    WHERE id = p_item_id::UUID;
    v_item_title := coalesce(v_ch.title, '') || ' — Chapter Notes';
    v_base_price := coalesce(v_ch.notes_price, 0);
    IF v_base_price <= 0 AND v_ch.folder_id IS NOT NULL THEN
      WITH RECURSIVE anc AS (
        SELECT id, exam_id, COALESCE(parent_folder_id, parent_id) AS parent_folder_id, coalesce(notes_price, 0) AS np, 1 AS d
        FROM public.folders WHERE id = v_ch.folder_id
        UNION ALL
        SELECT f.id, f.exam_id, COALESCE(f.parent_folder_id, f.parent_id), coalesce(f.notes_price, 0), anc.d + 1
        FROM public.folders f JOIN anc ON f.id = anc.parent_folder_id
      )
      SELECT np INTO v_base_price FROM anc WHERE np > 0 ORDER BY d ASC LIMIT 1;
      IF coalesce(v_base_price, 0) <= 0 THEN
        SELECT coalesce(e.notes_price, 0) INTO v_base_price
        FROM public.folders f JOIN public.exams e ON e.id = f.exam_id
        WHERE f.id = v_ch.folder_id;
      END IF;
    END IF;
  END IF;

  IF coalesce(v_base_price, 0) <= 0 THEN
    RAISE EXCEPTION 'Item has no price or is free';
  END IF;

  SELECT coalesce(setting_value, value)
  INTO v_conf
  FROM public.platform_settings
  WHERE setting_key = 'coin_redemption_config'
     OR key = 'coin_redemption_config'
  LIMIT 1;

  IF v_conf IS NOT NULL THEN
    v_coins_per_rupee := coalesce((v_conf->>'coins_per_rupee')::NUMERIC, 10);
    v_max_discount_pct := coalesce((v_conf->>'max_discount_percent')::NUMERIC, 20);
  END IF;

  INSERT INTO public.coin_wallets (user_id, balance, updated_at)
  VALUES (v_user_id, 0, pg_catalog.now())
  ON CONFLICT (user_id) DO NOTHING;

  SELECT coalesce(balance, 0)::INTEGER
  INTO v_wallet_balance
  FROM public.coin_wallets
  WHERE user_id = v_user_id
  FOR UPDATE;

  UPDATE public.payment_orders
  SET status = 'expired',
      updated_at = pg_catalog.now()
  WHERE user_id = v_user_id
    AND status = 'created'
    AND razorpay_order_id IS NULL
    AND gateway_order_id IS NULL
    AND created_at < (pg_catalog.now() - INTERVAL '30 minutes');

  SELECT coalesce(sum(greatest(coins_redeemed, 0)), 0)::INTEGER
  INTO v_reserved_coins
  FROM public.payment_orders
  WHERE user_id = v_user_id
    AND status IN ('created', 'pending')
    AND (
      created_at >= (pg_catalog.now() - INTERVAL '30 minutes')
      OR razorpay_order_id IS NOT NULL
      OR gateway_order_id IS NOT NULL
    )
    AND coins_redeemed > 0;

  v_wallet_balance := greatest(v_wallet_balance - v_reserved_coins, 0);
  v_max_coins := least(
    v_wallet_balance,
    floor(v_base_price * (v_max_discount_pct / 100.0) * v_coins_per_rupee)::INTEGER
  );

  IF p_coins_to_redeem > 0 AND v_max_coins > 0 THEN
    v_coins_used := least(p_coins_to_redeem, v_max_coins);
    v_discount := round((v_coins_used::NUMERIC / v_coins_per_rupee), 2);
    v_discount := least(v_base_price, v_discount);
  END IF;

  IF v_clean_coupon IS NOT NULL THEN
    SELECT coalesce(setting_value, value)
    INTO v_coupons_raw
    FROM public.platform_settings
    WHERE setting_key = 'coupon_codes'
       OR key = 'coupon_codes'
    LIMIT 1;

    IF jsonb_typeof(v_coupons_raw) = 'string' THEN
      BEGIN
        v_coupons_raw := (v_coupons_raw #>> '{}')::jsonb;
      EXCEPTION WHEN OTHERS THEN
        v_coupons_raw := '[]'::jsonb;
      END;
    END IF;

    IF jsonb_typeof(v_coupons_raw) = 'array' THEN
      SELECT elem INTO v_coupon_elem
      FROM jsonb_array_elements(v_coupons_raw) AS elem
      WHERE upper(pg_catalog.btrim(coalesce(elem->>'code', ''))) = v_clean_coupon
        AND coalesce((elem->>'active')::boolean, true) = true
      LIMIT 1;

      IF v_coupon_elem IS NOT NULL THEN
        v_coupon_scope := lower(coalesce(v_coupon_elem->>'scope', 'global'));
        IF v_coupon_scope = 'global'
           OR (v_coupon_scope = 'folder' AND (nullif(v_coupon_elem->>'target_folder_id', '') IS NULL OR v_coupon_elem->>'target_folder_id' = p_item_id))
           OR (v_coupon_scope = 'exam' AND (nullif(v_coupon_elem->>'target_exam_id', '') IS NULL OR v_coupon_elem->>'target_exam_id' = p_item_id)) THEN
          v_coupon_type := lower(coalesce(v_coupon_elem->>'discount_type', 'fixed'));
          v_coupon_val := greatest(coalesce((v_coupon_elem->>'discount_value')::NUMERIC, 0), 0);
          IF v_coupon_type IN ('percent', 'percentage') THEN
            v_coupon_discount := round((v_base_price * least(100, v_coupon_val)) / 100.0, 2);
          ELSE
            v_coupon_discount := least(v_base_price, v_coupon_val);
          END IF;
          IF v_coupon_discount > 0 THEN
            v_applied_coupon := v_coupon_elem->>'code';
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  v_payable := greatest(0, v_base_price - v_discount - v_coupon_discount);
  IF v_applied_coupon IS NOT NULL AND v_payable < 1 THEN
    v_payable := 1.00;
  END IF;
  v_total_discount := greatest(0, v_base_price - v_payable);
  v_amount_paise := round(v_payable * 100)::BIGINT;

  INSERT INTO public.payment_orders (
    user_id, order_type, item_type, item_id, item_title, tier,
    base_amount, coins_redeemed,
    coupon_code, coupon_discount,
    discount_amount, final_amount, amount, amount_paise, status, currency
  )
  VALUES (
    v_user_id, v_clean_type, v_clean_type, p_item_id, v_item_title, v_clean_type,
    v_base_price, v_coins_used,
    v_applied_coupon, v_coupon_discount,
    v_total_discount, v_payable, v_payable, v_amount_paise, 'created', 'INR'
  )
  RETURNING id INTO v_order_id;

  RETURN jsonb_build_object(
    'order', jsonb_build_object(
      'id', v_order_id,
      'order_id', v_order_id,
      'item_type', v_clean_type,
      'item_id', p_item_id,
      'item_title', v_item_title,
      'base_amount', v_base_price,
      'coins_redeemed', v_coins_used,
      'coupon_code', v_applied_coupon,
      'coupon_discount', v_coupon_discount,
      'discount_amount', v_total_discount,
      'final_amount', v_payable,
      'amount', v_payable,
      'amount_paise', v_amount_paise,
      'currency', 'INR'
    )
  );
END;
$function$;
