-- Phase 5: Idempotent Curriculum Metadata & Sort Order Cleanup
-- Fixes corrupted PDF-scraped NCERT folder, chapter, and test titles,
-- and ensures multi-part books sort in Part I -> Part II -> Part III order.

BEGIN;

-- 1. Fix folder title typos & Roman numeral casing
UPDATE public.folders
SET title = REPLACE(title, 'India Constitution at Work', 'Indian Constitution at Work')
WHERE title ILIKE '%India Constitution at Work%';

UPDATE public.folders
SET title = REGEXP_REPLACE(title, 'Themes In Indian History', 'Themes in Indian History', 'gi')
WHERE title ILIKE '%Themes In Indian History%';

UPDATE public.folders
SET title = REGEXP_REPLACE(title, '(Part\s+|[-–—]\s*)Iii\b', '\1III', 'g')
WHERE title ~ '(Part\s+|[-–—]\s*)Iii\b';

UPDATE public.folders
SET title = REGEXP_REPLACE(title, '(Part\s+|[-–—]\s*)Ii\b', '\1II', 'g')
WHERE title ~ '(Part\s+|[-–—]\s*)Ii\b';

-- 2. Ensure Themes in Indian History Part I / II / III sort in proper order
UPDATE public.folders
SET display_order = 1
WHERE title ~* 'Themes in Indian History\s*([-–—]\s*I$|–?\s*Part\s+I$)';

UPDATE public.folders
SET display_order = 2
WHERE title ~* 'Themes in Indian History\s*([-–—]\s*II$|–?\s*Part\s+II$)';

UPDATE public.folders
SET display_order = 3
WHERE title ~* 'Themes in Indian History\s*([-–—]\s*III$|–?\s*Part\s+III$)';

-- 3. Fix Class 12 History (Themes in Indian History-I) corrupted chapter titles
UPDATE public.chapters
SET title = 'Ch 3: Kinship, Caste and Class'
WHERE title ILIKE 'Ch 3: In the previous chapter%';

UPDATE public.chapters c
SET title = 'Ch 2: Kings, Farmers and Towns'
FROM public.folders f
WHERE c.folder_id = f.id
  AND f.title ILIKE '%Themes in Indian History%'
  AND (c.display_order = 2 OR c.slug ILIKE '%ch-2%' OR c.slug ILIKE '%chapter-2%')
  AND c.title ~* '^(Ch\s*2:\s*)?Themes in Indian History$';

UPDATE public.chapters c
SET title = 'Ch 4: Thinkers, Beliefs and Buildings'
FROM public.folders f
WHERE c.folder_id = f.id
  AND f.title ILIKE '%Themes in Indian History%'
  AND (c.display_order = 4 OR c.slug ILIKE '%ch-4%' OR c.slug ILIKE '%chapter-4%')
  AND (c.title ~* '^(Ch\s*4:\s*)?Themes in Indian History$' OR c.title ~* '^Ch\s*4:\s*Fig\.\s*15\.2');

UPDATE public.chapters
SET title = 'Ch 4: Thinkers, Beliefs and Buildings'
WHERE title ~* '^Ch\s*4:\s*Fig\.\s*15\.2'
  AND subject NOT ILIKE '%science%';

UPDATE public.chapters
SET title = 'Ch 4: Carbon and Its Compounds'
WHERE title ~* '^Ch\s*4:\s*Fig\.\s*15\.2'
  AND subject ILIKE '%science%';

-- 4. Fix Class 11 Political Science (Indian Constitution at Work) corrupted/truncated chapter titles
UPDATE public.chapters
SET title = 'Ch 3: Election and Representation'
WHERE title ~* '^Ch\s*3:\s*Election And$';

UPDATE public.chapters c
SET title = 'Ch 2: Rights in the Indian Constitution'
FROM public.folders f
WHERE c.folder_id = f.id
  AND f.title ILIKE '%Indian Constitution at Work%'
  AND (c.display_order = 2 OR c.slug ILIKE '%ch-2%' OR c.slug ILIKE '%chapter-2%')
  AND c.title ~* '^(Ch\s*2:\s*)?Indian Constitution at Work$';

UPDATE public.chapters c
SET title = 'Ch 4: Executive'
FROM public.folders f
WHERE c.folder_id = f.id
  AND f.title ILIKE '%Indian Constitution at Work%'
  AND (c.display_order = 4 OR c.slug ILIKE '%ch-4%' OR c.slug ILIKE '%chapter-4%')
  AND c.title ~* '^(Ch\s*4:\s*)?Indian Constitution at Work$';

UPDATE public.chapters c
SET title = 'Ch 5: Legislature'
FROM public.folders f
WHERE c.folder_id = f.id
  AND f.title ILIKE '%Indian Constitution at Work%'
  AND (c.display_order = 5 OR c.slug ILIKE '%ch-5%' OR c.slug ILIKE '%chapter-5%')
  AND c.title ~* '^(Ch\s*5:\s*)?Indian Constitution at Work$';

-- 5. Sync corrupted test titles in public.tests
UPDATE public.tests
SET title = REGEXP_REPLACE(title, 'Ch\s*4:\s*Fig\.\s*15\.2', 'Ch 4: Thinkers, Beliefs and Buildings', 'gi')
WHERE title ~* 'Ch\s*4:\s*Fig\.\s*15\.2';

UPDATE public.tests
SET title = REGEXP_REPLACE(title, 'Ch\s*3:\s*In the previous chapter[^|—-]*', 'Ch 3: Kinship, Caste and Class', 'gi')
WHERE title ~* 'Ch\s*3:\s*In the previous chapter';

UPDATE public.tests
SET title = REGEXP_REPLACE(title, '(Part\s+|[-–—]\s*)Iii\b', '\1III', 'g')
WHERE title ~ '(Part\s+|[-–—]\s*)Iii\b';

UPDATE public.tests
SET title = REPLACE(title, 'India Constitution at Work', 'Indian Constitution at Work')
WHERE title ILIKE '%India Constitution at Work%';

UPDATE public.tests
SET title = REGEXP_REPLACE(title, 'Ch\s*3:\s*Election And$', 'Ch 3: Election and Representation', 'gi')
WHERE title ~* 'Ch\s*3:\s*Election And$';

COMMIT;
