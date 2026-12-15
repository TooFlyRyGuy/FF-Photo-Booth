/*
# Add a one-year hard purge deadline to event_photos

1. Modified Tables
- `event_photos`: add
  - `purge_after` (timestamptz, nullable): the hard deadline after which the photo
    record and every archived version (original, bare generation, overlaid) must be
    deleted from the event-photos bucket, regardless of the event's own retention
    setting.

2. Why
- Requirement: all photo storage must be deleted after one year. The existing
  `retention_expires_at` handles shorter, event-chosen retention windows; rows with
  NULL retention never expired. The storage-cleanup job now also selects rows where
  `purge_after < now()`, so nothing survives beyond a year.
- New rows get `purge_after = now() + 1 year` from the app when they are created.
- A partial index on `purge_after` keeps the cleanup query fast.

3. Security
- RLS unchanged. Grants on the new column for `anon`, `authenticated`,
  `service_role` (SELECT and INSERT/UPDATE as used by the app), matching existing
  table grants.
*/

ALTER TABLE public.event_photos
  ADD COLUMN IF NOT EXISTS purge_after timestamptz;

CREATE INDEX IF NOT EXISTS event_photos_purge_after_idx
  ON public.event_photos (purge_after)
  WHERE purge_after IS NOT NULL;

GRANT SELECT (purge_after) ON public.event_photos TO anon, authenticated, service_role;
GRANT INSERT (purge_after) ON public.event_photos TO anon, authenticated, service_role;
GRANT UPDATE (purge_after) ON public.event_photos TO anon, authenticated, service_role;
