# Project memory

## Product intent & audience

- **AI Booth admin** for **Fun Frame Photo** — event/photo-booth management app with admin-controlled events, start/end time locks, and pass activation.
- Admin-controlled **AI image generation** via Supabase edge functions (Gemini image gen; `prompt-assistant` for text helpers).
- Kiosk flow: attract screen ("Tap to Start") → guest customization screen whose card fields feed the image prompt.
- Photo delivery to guests via email, SMS, WhatsApp, and QR code — all channels must deliver the **direct image file URL**, never the SmugMug gallery page URL.
- **Trading card prints** from kiosk, with external FF-Print-Station PC app handling printer-side cutting (see Decisions).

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
- **AI-expandable fields:** guest-visible fields with `aiGenerated: true` call `prompt-assistant` (`type: "expandField"`) with anon key in both `Authorization: Bearer` and `apikey` headers; response `{ text }` fills field, clamped, editable, re-tappable, never required. **Guest content is authoritative** in photo generation; AI only runs on explicit tap.
- **Photo versions (implemented):** every kiosk photo archives **all three versions** in event storage linked to one record: guest original, bare AI generation (clean), and overlaid version. Pre-existing photos not back-filled.
  - **Sharing always uses the overlaid version** from local storage immediately; if event has SmugMug, link upgrades in background to direct SmugMug URL **only if guest hasn't already received a link**; on failure, sharing works from local overlaid copy — **no clean-copy fallback for sharing**.
  - SmugMug receives the overlaid composite (plus originals when "upload originals" is on) in background, never blocking the guest.
- **One-year purge (deployed live):** new photo records get a hard "delete after" date one year out; cleanup purges on event retention window or that deadline, deleting record plus all three versions; event-assets bucket files purged after one year too.
- **SmugMug delivery — direct file URLs:**
  - Direct file URLs contain a secret token segment obtainable only from SmugMug's image API (guessed `/XL/` patterns 404 — do not retry).
  - `smugmug-api` edge function queries SmugMug's image endpoint post-upload for the tokenized URL, saved in `smugmug_url`; fallback is the gallery page URL, never a guessed URL. Kiosk-side link rewriting removed — channels deliver the saved URL unchanged.
  - **Race:** right after upload, details endpoint may not serve yet — lookup retries several seconds before gallery-page-URL fallback.
  - **OAuth gotchas:** query-string params must not be in the OAuth signature; failed signature attempts can flag the connection as needing re-auth ("Connection not active") — check/restore when OAuth errors cluster.
- **Kiosk ↔ event binding:** kiosk runs the event whose passcode link opened it; multiple events can be active simultaneously; testing an event requires opening its own kiosk link. Missing overlay means wrong event was active, not a generation bug.
- **Trading cards (implemented, 298 tests pass):**
  - **5×7 sleeve layout (default):** two cards per sheet, print station cuts.
  - **4×6 option ("trim and fold"):** event editor "Card sheet media" choice; picking 4×6 switches event print size to 4×6 and reminds staff to set the DNP driver to **3.5×5** on 4×6 media (printer leaves 1″ blank strip; earlier 3.6×5 wording corrected to 3.5×5 across admin editor, kiosk comments, print-station library, and DB comment).
  - Kiosk builds a **1050×1500 sheet** matching the driver's 3.5×5 printable area; card strip fills printable width exactly (no white sliver — only the printer's 1″ media strip is blank). Card rotated to run across the paper flush left; trim 1″ end, fold at 2.5″. Single rotation reads upright on both faces — counter-rotation intentionally dropped (verify on printed sample). Back above the fold, front below.
  - **FF-Print-Station coordination (markers):** file-name prefix `card-sheet-4x6-` (5×7 uses `card-sheet-`). Match `card-sheet-4x6` **before** `card-sheet` (plain prefix otherwise matches 4×6 sheets and would split them). `card-sheet-4x6-` files print **as-is** (no split/cut/rotation); regular 4×6 photo prints unchanged. Marker must ride in the file name (job `paper_size`/`cut` columns stay as event saved them). Marker strings must stay identical to booth side; full spec in `docs/print-station/` — handoff spec now says 1050×1500 on driver's 3.5×5 setting.
  - `CardSheetMedia` type added; DB setting protected like other print settings. 5×7 events unchanged.
- **Photo-save failure + recovery (Holiday Sampler, resolved live):** a kiosk photo once landed in storage while the DB row silently failed (manually back-filled; root cause unidentified, may recur). Album image addresses resolved via the album's image list matched by photo key — not guessable.
- All kiosk strings in all 8 languages, anchored to `kiosk.aiGenerating` naming.
- Tests pass (298; 295 baseline + 3 new 4×6 geometry tests, updated for 1050×1500); build succeeds; edge functions deployed; publish via Bolt Publish button (user action).

## Open questions & assumptions

- For a **required** AI-expandable field left empty, Continue blocks until text exists — assumed, unconfirmed.
- Pending live verification: fresh Holiday Sampler kiosk photo — all three copies land in storage, overlaid version delivers via email/text/QR with working direct link (and SmugMug upgrade when gallery connected).
- Pending verification: AI-expandable field on real kiosk; attract-screen 3-zone layout; timezone round-trip; Fun Frame og tags.
- **4×6 trading card:** print a sample to confirm the 1″ trim strip and fold orientation; FF-Print-Station PC app must be updated with the corrected spec (`card-sheet-4x6-` marker, driver 3.5×5, image 1050×1500, printed as-is) — docs written; user action.
- Root cause of the original silent save failure (record step) not yet identified — may recur.