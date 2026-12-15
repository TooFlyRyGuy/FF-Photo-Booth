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
- **SmugMug direct-URL delivery — history & current state:**
  - First fix guessed a direct-URL pattern (`/XL/` short form) → **404**; a brief flawed deployment saved dead guessed links (e.g. the photo at 21:56). Direct file URLs contain a secret token segment obtainable **only from SmugMug's image API**.
  - `smugmug-api` edge function now queries SmugMug's image endpoint post-upload for the tokenized direct file URL, saves it in `smugmug_url`; fallback is the gallery page URL (always works), never a guessed URL.
  - Kiosk-side `smugmugDirectImageUrl` converter and email-only link rewriting were removed — all channels deliver the saved URL unchanged.
  - **Repaired** the one dead saved link (21:56 photo) to its gallery page URL; older photos keep gallery-page links (still work); only new uploads get direct URLs.
  - User has not yet tested a photo taken after the corrected fix went live.
- All kiosk strings in all 8 languages, anchored to `kiosk.aiGenerating` naming.
- 294 tests pass; build succeeds; publish via Bolt Publish button (user action).

## Open questions & assumptions

- For a **required** AI-expandable field left empty, Continue blocks until text exists — assumed, unconfirmed.
- **Top priority:** live verification that a new kiosk photo (post-fix) delivers the tokenized direct file URL via SMS/QR/WhatsApp/email. If the next test still returns a gallery page, inspect the SmugMug image-lookup API response.
- Pending verification: AI-expandable field on real kiosk; attract-screen 3-zone layout; timezone round-trip; Fun Frame og tags; Gemini relaxed safety.