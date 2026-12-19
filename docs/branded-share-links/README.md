# Branded share links

Guests get `https://photo.funframephoto.com/<10-char code>` instead of the raw Supabase storage URL.
This applies to every event, public and private sharing. (Fun picked `photo` without an s on Dec 15, 2026.)

## How it works
1. The kiosk saves the photo (`event_photos` row). The database gives the row a `share_code`.
2. The kiosk reads that code and uses `https://photo.funframephoto.com/<code>` as the share URL
   (SMS, email, WhatsApp, QR, "Share last photo" all use that one URL). If the code can't be read, it falls back to the old link.
   Background SmugMug gallery uploads keep running, but they do not replace a branded guest link.
3. `photo.funframephoto.com` is a tiny static site whose only job is a proxy rule:
   `/:code` -> `https://ufbjphmsblgwzkofpgai.supabase.co/functions/v1/share-link/:code`.
   Two equivalent configs are included: `vercel/` (recommended, see below) and `netlify/`.
4. The `share-link` edge function (public, `verify_jwt = false`) looks the code up and serves the overlaid image.
   Browsers and link-preview crawlers get a branded HTML page with Open Graph tags. `?raw=1` streams the image inline.
   Add `?dl=1` to force a download. Photos past `retention_expires_at` / `purge_after` return 410.

## Setup order (nothing is applied by the PR)
1. Apply `share_code.sql`.
2. Deploy the `share-link` edge function.
3. Create the proxy site:
   - **Vercel (recommended):** new project with root directory `docs/branded-share-links/vercel` (no framework, no build). Add domain `photo.funframephoto.com`.
     Note: Vercel's free Hobby plan is for non-commercial use only; a business should use Pro.
   - **Netlify (alternative):** deploy the `docs/branded-share-links/netlify` folder (drag-and-drop works). Add custom domain `photo.funframephoto.com`.
4. GoDaddy DNS, add a new record (nothing exists at `photo` today):
   - Vercel: Type CNAME, Name `photo`, Value `cname.vercel-dns.com`, TTL 1 hour.
   - Netlify: Type CNAME, Name `photo`, Value = the Netlify site address (`<site-name>.netlify.app`), TTL 1 hour.
   The host issues the HTTPS certificate automatically.
5. Test: `https://photo.funframephoto.com/<a real share_code>` shows the preview page, and `?raw=1` shows the image.

(`photos.funframephoto.com`, with an s, is a Snappic address and is not used.)
