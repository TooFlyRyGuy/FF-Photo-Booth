/*
# Archive the guest's original camera photo on event_photos

1. Modified Tables
- `event_photos`: add two nullable columns
  - `original_storage_path` (text): path of the guest's original camera photo in the event-photos bucket.
  - `original_public_url` (text): public URL of the guest's original camera photo.

2. Why
- The app now archives three versions of every photo: the guest's original camera
  photo, the bare AI generation (no overlay, existing `storage_path`/`public_url`),
  and the overlaid version (existing `overlay_storage_path`/`overlay_public_url`).
- Both new columns are nullable so existing rows keep working unchanged; the
  storage-cleanup job reads them so all archived versions purge together.

3. Security
- RLS is already enabled on `event_photos`; no policy changes.
- Grants: add SELECT/UPDATE on the two new columns only, for `anon`,
  `authenticated`, and `service_role`, matching the existing table grants.
*/

ALTER TABLE public.event_photos
  ADD COLUMN IF NOT EXISTS original_storage_path text,
  ADD COLUMN IF NOT EXISTS original_public_url text;

GRANT SELECT (original_storage_path, original_public_url) ON public.event_photos TO anon, authenticated, service_role;
GRANT UPDATE (original_storage_path, original_public_url) ON public.event_photos TO anon, authenticated, service_role;
