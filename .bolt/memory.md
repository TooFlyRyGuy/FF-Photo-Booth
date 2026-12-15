# Project memory

## Product intent & audience

- **AI Booth admin** for **Fun Frame Photo** — event/photo-booth management app with admin-controlled events, start/end time locks, and pass activation.
- Admin-controlled **AI image generation** via Supabase edge functions (Gemini image gen; `prompt-assistant` for text helpers).
- Kiosk flow: attract screen ("Tap to Start") → guest customization screen whose card fields feed the image prompt.
- Photo delivery to guests via email, SMS, WhatsApp, and QR code — all channels must deliver the **direct image file URL**, never the SmugMug gallery page URL.

## Brand personality & voice

- Brand is **Fun Frame / Fun Frame Photo**, not Bolt; link previews, images, titles, and descriptions must reflect Fun Frame branding.

## Visual design & UX direction

- Event editor uses `TimezoneDateTimePicker` for Start/End; default tz **America/Los_Angeles**; typed wall-clock times must round-trip exactly.
- **Attract screen bottom layout (3-zone):** Exit Kiosk (left), language selector (center), "Share last photo" pill (right) — avoids overlap on short landscape kiosks.
- **Pill pattern** for kiosk controls: frosted translucent white, thin light-gray border, rounded, soft shadow, small medium-weight text, slate gray tones (no purple/indigo or event brand colors), 44px+ touch targets.
- **Guest customization screen:** AI-expandable fields show sparkle AI button in kiosk pill styling (slate/green); busy state "Writing…"; friendly failure messages keep the form usable; labels "Create with AI" / "Expand with AI" with helper text.

## Decisions, constraints & rationale

- **Stack:** Vite + React; backend **Supabase** (Postgres migrations, triggers, RPCs, edge functions) on one shared project used by app and kiosk.
- **DB conventions:** both `public.is_admin()` and `is_admin(p_user_id uuid)` overloads required; admin check reads `user_profiles.role = 'admin'`; migrations in `supabase/migrations/`, idempotent `CREATE OR REPLACE FUNCTION`.
- **Timezone fix:** `createDateTimeInTimezone` interprets input as wall-clock in target tz (was double-converting).
- **Gemini safety:** `gemini-generate-image` sets all four harm categories to `"BLOCK_NONE"` (admin-controlled app); surfaces `promptFeedback.blockReason`.
- **AI-expandable fields (tests + build green):** guest-visible fields with `aiGenerated: true` call `prompt-assistant` (`type: "expandField"`) with anon key in both `Authorization: Bearer` and `apikey` headers; response `{ text }` fills field, clamped, editable, re-tappable, never required. **Guest content is authoritative** in photo generation; AI only runs on explicit tap.
- **Photo versions (implemented, 295 tests pass):**
  - Every kiosk photo now archives **all three versions** in event storage linked to one record: guest's original camera photo, bare AI generation (clean, no overlay), and overlaid version. Migration added original-photo archive columns. Nothing back-filled for pre-existing photos.
  - **Sharing always uses the overlaid version** from local storage immediately (no wait); if event has SmugMug, link upgrades in background to the SmugMug direct URL **only if the guest hasn't already received a link**; on SmugMug failure sharing still works from the local overlaid copy — **no clean-copy fallback for sharing anymore**.
  - SmugMug still receives the overlaid composite (plus originals when "upload originals" is on) in background, never blocking the guest.
- **One-year purge (implemented, cleanup deployed live):** new photo records get a hard "delete after" date one year out; cleanup purges photos on either event retention window or that deadline, deleting the record plus all three stored versions; also purges event-assets bucket files after one year alongside temp-file cleanup.
- **SmugMug delivery — direct file URLs:**
  - Direct file URLs contain a secret token segment obtainable only from SmugMug's image API (guessed `/XL/` patterns 404 — do not retry).
  - `smugmug-api` edge function queries SmugMug's image endpoint post-upload for the tokenized URL, saved in `smugmug_url`; fallback is the gallery page URL, never a guessed URL. Kiosk-side link rewriting removed — all channels deliver the saved URL unchanged.
- **Photo-save failure + recovery (Holiday Sampler, resolved live):**
  - A kiosk photo can land in storage while the record-keeping step silently fails (no DB row, no SmugMug upload); back-filled manually. Root cause not identified — may recur.
  - **SmugMug race:** right after upload, details endpoint may not serve yet — lookup retries for several seconds before gallery-page-URL fallback.
  - Album image internal addresses can't be guessed; resolve via the album's image list matched by photo key.
  - **OAuth gotchas:** query-string params must not be in the OAuth signature; failed signature attempts can flag the connection as needing re-auth ("Connection not active") — check/restore when OAuth errors cluster.
- **Recovered photo caveat:** the manually recovered Holiday Sampler photo's SmugMug link is the clean/no-overlay image (overlaid copy lost) — a one-off; new photos deliver the overlaid version.
- **Kiosk ↔ event binding:** kiosk runs the event whose passcode link opened it; multiple events can be active simultaneously; testing an event requires opening its own kiosk link. Missing overlay means wrong event was active, not a generation bug.
- All kiosk strings in all 8 languages, anchored to `kiosk.aiGenerating` naming.
- Tests pass (295); build succeeds; edge functions deployed; publish via Bolt Publish button (user action).

## Open questions & assumptions

- For a **required** AI-expandable field left empty, Continue blocks until text exists — assumed, unconfirmed.
- Pending live verification: fresh Holiday Sampler kiosk photo — all three copies land in storage, overlaid version delivers via email/text/QR with working direct link (and SmugMug upgrade when gallery connected).
- Pending verification: AI-expandable field on real kiosk; attract-screen 3-zone layout; timezone round-trip; Fun Frame og tags.
- Root cause of the original silent save failure (record step) not yet identified — may recur.