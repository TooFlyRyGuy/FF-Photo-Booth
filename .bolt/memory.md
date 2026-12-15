# Project memory

## Product intent & audience

- **AI Booth admin** for **Fun Frame Photo** — event/photo-booth management app with admin-controlled events, start/end time locks, and pass activation.
- Public-facing marketing page with Fun Frame social link previews (og/twitter tags).
- Admin-controlled **AI image generation** via Supabase edge functions (Gemini image gen; `prompt-assistant` for text helpers).
- Kiosk flow: attract screen ("Tap to Start") → guest customization screen ("Tell us about you") whose card fields feed the image prompt.
- Photo delivery to guests via email, SMS, WhatsApp, and QR code — all channels must deliver the **direct image file URL** (e.g. `photos.smugmug.com/.../X2/i-....jpg`), never the SmugMug gallery page URL.

## Brand personality & voice

- Brand is **Fun Frame / Fun Frame Photo**, not Bolt; link previews, images, titles, and descriptions must reflect Fun Frame branding.

## Visual design & UX direction

- Event editor uses `TimezoneDateTimePicker` for Start/End; default tz **America/Los_Angeles**; typed wall-clock times must round-trip exactly.
- **Attract screen bottom layout (3-zone):** Exit Kiosk (left), language selector (center), "Share last photo" pill (right) — avoids overlap on short landscape kiosks.
- **Pill pattern** for kiosk controls: frosted translucent white, thin light-gray border, rounded, soft shadow, small medium-weight text, slate gray tones (no purple/indigo or event brand colors), 44px+ touch targets.
- **Guest customization screen:** AI-expandable fields show a sparkle AI button in kiosk pill styling (slate/green); busy state "Writing…" with button disabled; failure shows plain friendly message keeping the form usable. Contextual label "Create with AI" (empty) / "Expand with AI" (filled), plus short helper text; subtle slate-toned AI area consistent with kiosk style.

## Decisions, constraints & rationale

- **Stack:** Vite + React; backend **Supabase** (Postgres migrations, triggers, RPCs, edge functions) on one shared project used by app and kiosk.
- **DB conventions:** both `public.is_admin()` and `is_admin(p_user_id uuid)` overloads required (trigger `prevent_start_time_change_with_activated_pass` calls `is_admin(auth.uid())`); admin check reads `user_profiles.role = 'admin'`; migrations in `supabase/migrations/`, never re-applied, idempotent `CREATE OR REPLACE FUNCTION`.
- **Timezone fix:** `createDateTimeInTimezone` interprets input as wall-clock in target tz (was double-converting, 8-hour shift); `dateToLocalInputValue` unchanged.
- **Gemini safety:** `gemini-generate-image` sets all four harm categories to `"BLOCK_NONE"` (admin-controlled app); surfaces `promptFeedback.blockReason`.
- **AI-expandable fields (implemented, tests + build green):**
  - Fields with `aiGenerated: true` are guest-visible text/paragraph fields; guest-visibility rule and card routing use that flag.
  - Calls `prompt-assistant` edge function (live on shared Supabase project, guest access enabled) via POST JSON: `type: "expandField"`, `fieldLabel`, `guestInput`, `promptTemplate`, `otherAnswers`, optional `authorInstructions`; anon key in both `Authorization: Bearer` and `apikey` headers.
  - Response `{ text }` fills the field; character-limit clamping applied; editable and re-tappable; never required to submit.
  - **Guest content is authoritative:** photo generation uses the guest's submitted value exactly as written — no automatic AI rewriting. AI only runs on explicit tap.
- **SmugMug delivery = direct image URL (implemented, deployed):**
  - Root cause: SmugMug upload response's web URL (`image.URL`) became `shareUrl` and was sent raw by SMS/WhatsApp/QR; only email converted it.
  - Fix at source: `smugmug-api` edge function now resolves the true direct image file URL from SmugMug's image API after upload and returns/saves it in `smugmug_url`; falls back to converting the gallery page URL if lookup fails.
  - Safety net in kiosk: SMS, WhatsApp, and QR pass `shareUrl` through the existing `smugmugDirectImageUrl` helper before sending, so legacy saved gallery-page links also convert correctly.
  - Added missing `smugmug-api` config entry for the deploy tool. One test updated to assert direct-URL delivery.
- All kiosk strings added to all 8 languages, registered in the customize-screen key list, anchored to existing `kiosk.aiGenerating` naming.
- 297 tests pass; build succeeds. Publish happens via Bolt Publish button (user action).

## Open questions & assumptions

- Kiosk and app share one Supabase project (confirmed for `prompt-assistant`); user to flag if kiosk uses a separate backend.
- For a **required** AI-expandable field left empty, Continue blocks until text exists (hand-typed or AI-expanded) — assumed, unconfirmed.
- Pending live verification: AI-expandable field on the real kiosk (preview test account has no events); attract-screen 3-zone layout; timezone round-trip; Fun Frame og tags; Gemini relaxed safety; direct image URL delivery via real SMS/QR at the user's next event.