/**
 * HTML / Open Graph preview helpers for branded guest share links.
 * Image bytes stay on ?raw=1 / ?dl=1; browsers and crawlers get this page.
 */

export const BRANDED_SHARE_ORIGIN = 'https://photo.funframephoto.com';

const PREVIEW_CRAWLER_PATTERN =
  /facebookexternalhit|facebot|twitterbot|slackbot|whatsapp|linkedinbot|discordbot|applebot|imessage|telegrambot|embedly|pinterest|redditbot|skypeuripreview|vkshare|snapchat|googlebot|bingbot/i;

export const escapeHtml = (value: string | null | undefined): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const isPreviewCrawler = (userAgent: string | null | undefined): boolean =>
  PREVIEW_CRAWLER_PATTERN.test(userAgent || '');

export const wantsShareHtmlPreview = (input: {
  searchParams: URLSearchParams;
  accept?: string | null;
  userAgent?: string | null;
}): boolean => {
  if (input.searchParams.get('dl') === '1' || input.searchParams.get('raw') === '1') return false;
  const accept = input.accept || '';
  if (accept.toLowerCase().includes('text/html')) return true;
  return isPreviewCrawler(input.userAgent);
};

export const paddedPhotoSeq = (photoSeq: number | string | null | undefined): string | null => {
  if (typeof photoSeq === 'number' && Number.isFinite(photoSeq) && photoSeq > 0) {
    return String(Math.floor(photoSeq)).padStart(3, '0');
  }
  if (typeof photoSeq === 'string' && /^\d+$/.test(photoSeq.trim())) {
    const n = parseInt(photoSeq, 10);
    if (n > 0) return String(n).padStart(3, '0');
  }
  return null;
};

export const shareOgTitle = (
  eventName: string | null | undefined,
  photoSeq: number | string | null | undefined
): string => {
  const name = (eventName || '').trim() || 'Fun Frame Photo';
  const seq = paddedPhotoSeq(photoSeq);
  return seq ? `${name} – Photo ${seq}` : `${name} Photo`;
};

export type SharePreviewPageInput = {
  code: string;
  eventName: string | null | undefined;
  photoSeq: number | string | null | undefined;
  filename: string;
};

export const renderSharePreviewHtml = (input: SharePreviewPageInput): string => {
  const code = escapeHtml(input.code);
  const eventName = escapeHtml((input.eventName || '').trim() || 'Fun Frame Photo');
  const title = escapeHtml(shareOgTitle(input.eventName, input.photoSeq));
  const filename = escapeHtml(input.filename);
  const pageUrl = `${BRANDED_SHARE_ORIGIN}/${code}`;
  const imageUrl = `${BRANDED_SHARE_ORIGIN}/${code}?raw=1`;
  const downloadUrl = `/${code}?dl=1`;
  const rawPath = `/${code}?raw=1`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="robots" content="noindex, nofollow">
  <meta property="og:title" content="${title}">
  <meta property="og:site_name" content="Fun Frame Photo">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${pageUrl}">
  <meta property="og:image" content="${imageUrl}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${title}">
  <meta name="twitter:image" content="${imageUrl}">
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #0b0b0f;
      color: #f5f5f7;
      display: flex;
      flex-direction: column;
    }
    main {
      width: min(720px, 100%);
      margin: 0 auto;
      padding: 24px 16px 32px;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    h1 {
      margin: 0;
      font-size: 1.25rem;
      font-weight: 650;
      letter-spacing: 0.01em;
      text-align: center;
    }
    .photo {
      width: 100%;
      border-radius: 16px;
      overflow: hidden;
      background: #16161d;
      box-shadow: 0 12px 40px rgba(0,0,0,0.35);
    }
    .photo img {
      display: block;
      width: 100%;
      height: auto;
    }
    .actions {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .download, .share {
      display: block;
      width: 100%;
      border: 0;
      border-radius: 999px;
      padding: 14px 18px;
      font-size: 1rem;
      font-weight: 650;
      text-align: center;
      text-decoration: none;
      cursor: pointer;
    }
    .download { background: #f5c451; color: #1a1404; }
    .share { background: #23232c; color: #f5f5f7; }
    footer {
      padding: 8px 16px 24px;
      text-align: center;
      color: #9a9aa3;
      font-size: 0.85rem;
    }
  </style>
</head>
<body>
  <main>
    <h1>${eventName}</h1>
    <div class="photo">
      <img src="${rawPath}" alt="${title}">
    </div>
    <div class="actions">
      <a class="download" href="${downloadUrl}" download="${filename}">Download / Save Photo</a>
      <button class="share" type="button" id="share-btn">Share / Copy Link</button>
    </div>
  </main>
  <footer>Powered by Fun Frame Photo</footer>
  <script>
    (function () {
      var btn = document.getElementById('share-btn');
      var url = ${JSON.stringify(`${BRANDED_SHARE_ORIGIN}/${input.code}`).replace(/</g, '\\u003c')};
      var title = ${JSON.stringify(shareOgTitle(input.eventName, input.photoSeq)).replace(/</g, '\\u003c')};
      if (!btn) return;
      btn.addEventListener('click', function () {
        if (navigator.share) {
          navigator.share({ title: title, url: url }).catch(function () {});
          return;
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(function () {
            btn.textContent = 'Link copied';
          }).catch(function () {});
        }
      });
    })();
  </script>
</body>
</html>`;
};
