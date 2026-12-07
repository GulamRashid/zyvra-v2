-- ============================================================================
-- Allow structured_json / json_notes / book_notes in chapter_resources.resource_type
-- ============================================================================

ALTER TABLE public.chapter_resources
  DROP CONSTRAINT IF EXISTS chapter_resources_resource_type_allowed,
  DROP CONSTRAINT IF EXISTS chapter_resources_resource_type_check;

ALTER TABLE public.chapter_resources
  ADD CONSTRAINT chapter_resources_resource_type_check
  CHECK (
    resource_type IN (
      'pdf',
      'formula_sheet',
      'revision_sheet',
      'notes',
      'structured_json',
      'json_notes',
      'book_notes',
      'PDF',
      'Formula Sheet',
      'Revision Sheet',
      'Notes',
      'doc',
      'document',
      'video',
      'link'
    )
  );
