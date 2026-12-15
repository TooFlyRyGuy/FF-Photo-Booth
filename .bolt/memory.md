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
- **AI-expandable fields (implemented, tests + build green):**
  - Fields with `aiGenerated: true` are guest-visible text/paragraph fields; calls `prompt-assistant` edge function (`type: "expandField"`) with anon key in both `Authorization: Bearer` and `apikey` headers.
  - Response `{ text }` fills field, clamped to char limit; editable, re-tappable, never required.
  - **Guest content is authoritative:** photo generation uses the guest's submitted value exactly; AI only runs on explicit tap.
- **SmugMug delivery — direct file URLs:**
  - Direct file URLs contain a secret token segment obtainable only from SmugMug's image API (guessed `/XL/` patterns 404 — do not retry).
  - `smugmug-api` edge function queries SmugMug's image endpoint post-upload for the tokenized URL, saved in `smugmug_url`; fallback is the gallery page URL, never a guessed URL.
  - Kiosk-side link rewriting removed — all channels deliver the saved URL unchanged.
- **Photo-save failure + recovery ( Holiday Sampler, resolved live):**
  - A kiosk photo can generate and land in storage while the post-generation record-keeping step silently fails (no DB row, no SmugMug upload, no gallery entry). Orphaned storage files can be identified by comparing storage timestamps against photo tables; the missing record, analytics row, and SmugMug upload can be back-filled manually.
  - **SmugMug race:** immediately after upload, SmugMug may not yet serve the image's details, so direct-URL lookup fails. Fixed: lookup retries for several seconds before falling back to the gallery page URL.
  - **New recovery action:** re-resolve any already-saved photo that only has a gallery page URL. Album image internal addresses end in a sequence number (`.../image/<key>-0`) that can't be guessed — resolve via the album's image list, matching entries by photo key.
  - **OAuth gotchas:** query-string params (e.g. `?count=`) must not be included in the OAuth signature (default page size already 500); failed signature attempts can flag the SmugMug connection as needing re-authorization ("Connection not active") — check/restore the connection when OAuth errors cluster.
- **Overlaid-vs-clean caveat:** if the record-keeping step fails, the composited (overlaid) photo was never uploaded; manual recovery uploads the clean storage file, so its saved link lacks the overlay. Normal new photos bake the overlay before upload.
- **Kiosk ↔ event binding:** the kiosk runs the event whose kiosk link (passcode URL) was used to open it. Multiple events can be active simultaneously; a tablet left on a stale link saves photos to that event with that event's settings. Testing a specific event requires opening that event's own kiosk link from its admin page.
- Overlay presence is per-event (event's overlay image setting) — a missing overlay means the wrong event was active, not a generation bug.
- All kiosk strings in all 8 languages, anchored to `kiosk.aiGenerating` naming.
- Tests pass; build succeeds; publish via Bolt Publish button (user action).

## Open questions & assumptions

- For a **required** AI-expandable field left empty, Continue blocks until text exists — assumed, unconfirmed.
- Pending verification: a **fresh** Holiday Sampler kiosk photo — should show overlay, land in Holiday Sampler's gallery, and deliver a working direct link on email/text/QR (prior recovered photo's link is the clean/no-overlay image).
- Pending verification: AI-expandable field on real kiosk; attract-screen 3-zone layout; timezone round-trip; Fun Frame og tags.
- Root cause of the original silent save failure (record step) not yet identified — may recur.