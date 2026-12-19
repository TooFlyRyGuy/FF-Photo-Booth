import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from 'npm:@supabase/supabase-js@2';
import { buildPrettyPhotoFilename } from './prettyPhotoFilename.ts';
import { renderSharePreviewHtml, wantsShareHtmlPreview } from './preview.ts';

// Public resolver for branded guest share links (public and private sharing).
// GET /functions/v1/share-link/<code>   (guests reach it as https://photo.funframephoto.com/<code>
// through the proxy in docs/branded-share-links).
// Browsers and link-preview crawlers get an HTML/OG page. ?raw=1 streams the image inline.
// ?dl=1 forces a download. Looks the code up in event_photos.share_code and streams the image
// from the event-photos bucket, so the Supabase storage address is never shown.
// Expired photos (retention / purge date) return 404/410.

const CODE_PATTERN = /^[a-f0-9]{10}$/;
const BUCKET = 'event-photos';
const HOME_URL = 'https://funframephoto.com';
const PHOTO_SELECT_WITH_SEQ =
  'storage_path, overlay_storage_path, retention_expires_at, purge_after, share_code, photo_seq, event_id, events(name)';
const PHOTO_SELECT_WITHOUT_SEQ =
  'storage_path, overlay_storage_path, retention_expires_at, purge_after, share_code, event_id, events(name)';

const plain = (status: number, body: string, extra: Record<string, string> = {}) =>
  new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });

type EventNameJoin = { name?: string | null } | { name?: string | null }[] | null;

type SharePhotoRow = {
  storage_path: string | null;
  overlay_storage_path: string | null;
  retention_expires_at: string | null;
  purge_after: string | null;
  share_code?: string | null;
  photo_seq?: number | null;
  event_id?: string | null;
  events?: EventNameJoin;
};

const eventNameFromJoin = (events: EventNameJoin | undefined): string | null => {
  if (!events) return null;
  if (Array.isArray(events)) return events[0]?.name || null;
  return events.name || null;
};

const missingPhotoSeqColumn = (message: string | undefined): boolean =>
  !!message && /photo_seq/i.test(message);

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

  let photo: SharePhotoRow | null = null;
  {
    const first = await supabase
      .from('event_photos')
      .select(PHOTO_SELECT_WITH_SEQ)
      .eq('share_code', code)
      .maybeSingle();

    if (first.error && missingPhotoSeqColumn(first.error.message)) {
      const fallback = await supabase
        .from('event_photos')
        .select(PHOTO_SELECT_WITHOUT_SEQ)
        .eq('share_code', code)
        .maybeSingle();
      if (fallback.error) {
        console.error('share-link lookup failed:', fallback.error.message);
        return plain(500, 'Could not load photo');
      }
      photo = fallback.data as SharePhotoRow | null;
    } else if (first.error) {
      console.error('share-link lookup failed:', first.error.message);
      return plain(500, 'Could not load photo');
    } else {
      photo = first.data as SharePhotoRow | null;
    }
  }

  if (!photo) return plain(404, 'Photo not found');

  const now = Date.now();
  const expired = [photo.retention_expires_at, photo.purge_after]
    .some((d: string | null) => !!d && new Date(d).getTime() <= now);
  if (expired) return plain(410, 'This photo link has expired');

  // Guests always get the overlaid version when there is one.
  const path = photo.overlay_storage_path || photo.storage_path;
  if (!path) return plain(404, 'Photo not found');

  let eventName = eventNameFromJoin(photo.events);
  if (!eventName && photo.event_id) {
    const { data: eventRow } = await supabase
      .from('events')
      .select('name')
      .eq('id', photo.event_id)
      .maybeSingle();
    eventName = (eventRow as { name?: string | null } | null)?.name || null;
  }

  const ext = (path.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  const seqOrCode = photo.photo_seq ?? photo.share_code ?? code;
  const filename = buildPrettyPhotoFilename(eventName, seqOrCode, ext);

  const htmlPreview = wantsShareHtmlPreview({
    searchParams: url.searchParams,
    accept: req.headers.get('accept'),
    userAgent: req.headers.get('user-agent'),
  });

  if (htmlPreview) {
    const html = renderSharePreviewHtml({
      code,
      eventName,
      photoSeq: photo.photo_seq ?? null,
      filename,
    });
    return new Response(req.method === 'HEAD' ? null : html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  }

  const { data: file, error: dlError } = await supabase.storage.from(BUCKET).download(path);
  if (dlError || !file) {
    console.error('share-link download failed:', dlError?.message);
    return plain(404, 'Photo not found');
  }

  const disposition = url.searchParams.get('dl') === '1' ? 'attachment' : 'inline';
  const headers: Record<string, string> = {
    'Content-Type': file.type && file.type.startsWith('image/') ? file.type : `image/${ext === 'jpg' ? 'jpeg' : ext}`,
    'Content-Disposition': `${disposition}; filename="${filename}"`,
    'Cache-Control': 'public, max-age=300',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
    'Content-Length': String(file.size),
  };

  return new Response(req.method === 'HEAD' ? null : file.stream(), { status: 200, headers });
});
