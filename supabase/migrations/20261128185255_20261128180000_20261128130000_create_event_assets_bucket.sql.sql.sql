/*
# Create event-assets storage bucket with RLS policies

1. New Storage Bucket
- `event-assets` — public bucket for event-related image assets (logos, overlays, etc.)
- file_size_limit: 10 MB (10,485,760 bytes)
- allowed_mime_types: PNG, JPEG, WebP, GIF, AVIF
- Inserted idempotently (ON CONFLICT DO NOTHING)

2. Storage Policies (on storage.objects, scoped to bucket_id = 'event-assets')
- "Public can read event assets" — SELECT for anon + authenticated (public read)
- "Authenticated can upload event assets" — INSERT for authenticated
- "Authenticated can update event assets" — UPDATE for authenticated
- "Admin or owner can delete event assets" — DELETE for authenticated
  where public.is_current_user_admin() OR owner_id = auth.uid()::text

3. No existing buckets, tables, columns, policies, functions, or edge functions are modified.
*/
SET statement_timeout = 0;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('event-assets', 'event-assets', true, 10485760, '{image/png,image/jpeg,image/webp,image/gif,image/avif}')
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Public can read event assets" ON storage.objects;
CREATE POLICY "Public can read event assets"
ON storage.objects FOR SELECT
TO anon, authenticated
USING (bucket_id = 'event-assets');

DROP POLICY IF EXISTS "Authenticated can upload event assets" ON storage.objects;
CREATE POLICY "Authenticated can upload event assets"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (bucket_id = 'event-assets');

DROP POLICY IF EXISTS "Authenticated can update event assets" ON storage.objects;
CREATE POLICY "Authenticated can update event assets"
ON storage.objects FOR UPDATE
TO authenticated
USING (bucket_id = 'event-assets')
WITH CHECK (bucket_id = 'event-assets');

DROP POLICY IF EXISTS "Admin or owner can delete event assets" ON storage.objects;
CREATE POLICY "Admin or owner can delete event assets"
ON storage.objects FOR DELETE
TO authenticated
USING (bucket_id = 'event-assets' AND (public.is_current_user_admin() OR owner_id = auth.uid()::text));

RESET statement_timeout;
