# Branded share links (private sharing mode)

Guests get `https://photos.funframephoto.com/<10-char code>` instead of the raw Supabase storage URL.
Public-sharing events are unchanged.

## How it works
1. The kiosk saves the photo (`event_photos` row). The database gives the row a `share_code`.
2. In **private sharing mode** the kiosk reads that code and uses `https://photos.funframephoto.com/<code>` as the share URL
   (SMS, email, WhatsApp, QR, "Share last photo" all use that one URL). If the code can't be read, it falls back to the old link.
3. `photos.funframephoto.com` is a tiny static Netlify site (folder `netlify/`) whose only job is a proxy rule:
   `/:code` -> `https://ufbjphmsblgwzkofpgai.supabase.co/functions/v1/share-link/:code`.
4. The `share-link` edge function (public, `verify_jwt = false`) looks the code up and streams the overlaid image.
   Add `?dl=1` to force a download. Photos past `retention_expires_at` / `purge_after` return 410.

## Setup order (nothing is applied by the PR)
1. Apply `share_code.sql`.
2. Deploy the `share-link` edge function.
3. Create a Netlify site from the `docs/branded-share-links/netlify` folder (drag-and-drop deploy works). Add custom domain `photos.funframephoto.com`.
4. GoDaddy DNS: CNAME, Name `photos`, Value = the Netlify site address (e.g. `<site-name>.netlify.app`), TTL 1 hour. Netlify issues the HTTPS certificate automatically.
5. Test: `https://photos.funframephoto.com/<a real share_code>` shows the image. Then turn on a private-sharing test event.

NOTE: `photos.funframephoto.com` currently points (CNAME) at `events.getsnappic.com` (Snappic). Step 4 replaces that record, which would break any Snappic links on that host. Pick another name (for example `photo` or `pics`) if Snappic still uses it, and set `VITE_SHARE_LINK_BASE` (or change the default in `lib/shareLinks.ts`).
