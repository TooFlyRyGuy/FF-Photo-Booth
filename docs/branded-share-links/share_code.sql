-- Branded share links: one short code per saved photo.
-- Apply by hand in the Supabase SQL editor (or through Bolt). Safe to re-run. NOT a migration file.
-- The app works before this is applied: it simply keeps the old link until the column exists.

ALTER TABLE public.event_photos
  ADD COLUMN IF NOT EXISTS share_code text
  DEFAULT substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);

-- Existing rows get a code too (the default above is evaluated per row when the column is added).
UPDATE public.event_photos
   SET share_code = substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)
 WHERE share_code IS NULL;

ALTER TABLE public.event_photos
  ALTER COLUMN share_code SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS event_photos_share_code_key
  ON public.event_photos (share_code);

COMMENT ON COLUMN public.event_photos.share_code IS
  '10-char hex code for branded guest links (photos.funframephoto.com/<code>), resolved by the share-link edge function. Expires with retention_expires_at / purge_after.';
