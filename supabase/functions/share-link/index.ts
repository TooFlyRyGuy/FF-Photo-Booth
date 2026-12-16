import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from 'npm:@supabase/supabase-js@2';

// Public resolver for branded guest share links (private sharing mode).
// GET /functions/v1/share-link/<code>   (guests reach it as https://photos.funframephoto.com/<code>
// through the proxy in docs/branded-share-links). Add ?dl=1 to force a download.
// Looks the code up in event_photos.share_code and streams the image from the event-photos bucket, so
// the Supabase storage address is never shown. Expired photos (retention / purge date) return 404.

const CODE_PATTERN = /^[a-f0-9]{10}$/;
const BUCKET = 'event-photos';
const HOME_URL = 'https://funframephoto.com';

const plain = (status: number, body: string, extra: Record<string, string> = {}) =>
  new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });

Deno.serve(async (req: Request) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return plain(405, 'Method not allowed', { Allow: 'GET, HEAD' });
  }

  const url = new URL(req.url);
  const lastSegment = url.pathname.split('/').filter(Boolean).pop() || '';
  const code = (url.searchParams.get('c') || (lastSegment === 'share-link' ? '' : lastSegment)).toLowerCase();

  if (!code) return Response.redirect(HOME_URL, 302);
  if (!CODE_PATTERN.test(code)) return plain(404, 'Photo not found');

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) return plain(500, 'Not configured');
  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const { data: photo, error } = await supabase
    .from('event_photos')
    .select('storage_path, overlay_storage_path, retention_expires_at, purge_after')
    .eq('share_code', code)
    .maybeSingle();

  if (error) {
    console.error('share-link lookup failed:', error.message);
    return plain(500, 'Could not load photo');
  }
  if (!photo) return plain(404, 'Photo not found');

  const now = Date.now();
  const expired = [photo.retention_expires_at, photo.purge_after]
    .some((d: string | null) => !!d && new Date(d).getTime() <= now);
  if (expired) return plain(410, 'This photo link has expired');

  // Guests always get the overlaid version when there is one.
  const path = photo.overlay_storage_path || photo.storage_path;
  if (!path) return plain(404, 'Photo not found');

  const { data: file, error: dlError } = await supabase.storage.from(BUCKET).download(path);
  if (dlError || !file) {
    console.error('share-link download failed:', dlError?.message);
    return plain(404, 'Photo not found');
  }

  const ext = (path.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  const disposition = url.searchParams.get('dl') === '1' ? 'attachment' : 'inline';
  const headers: Record<string, string> = {
    'Content-Type': file.type && file.type.startsWith('image/') ? file.type : `image/${ext === 'jpg' ? 'jpeg' : ext}`,
    'Content-Disposition': `${disposition}; filename="fun-frame-photo-${code}.${ext}"`,
    'Cache-Control': 'public, max-age=300',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
    'Content-Length': String(file.size),
  };

  return new Response(req.method === 'HEAD' ? null : file.stream(), { status: 200, headers });
});
