# Project memory

## Product intent & audience

- **AI Booth admin** for **Fun Frame Photo** — event/photo-booth management app with admin-controlled events, start/end time locks, and pass activation.
- Public-facing marketing page with social link previews (og/twitter tags).
- Admin-controlled **AI image generation** via Supabase edge functions (Gemini image gen; `prompt-assistant` for text helpers).
- Kiosk flow with attract screen ("Tap to Start") and a guest customization screen ("Tell us about you") where card fields collect guest input that flows into the image prompt.

## Brand personality & voice

- Brand is **Fun Frame / Fun Frame Photo**, not Bolt. Link previews, images, titles, and descriptions must reflect Fun Frame branding.

## Visual design & UX direction

- Event editor uses a `TimezoneDateTimePicker` for Start/End; default timezone **America/Los_Angeles**; typed wall-clock times must round-trip exactly.
- **Attract screen bottom layout (3-zone):** Exit Kiosk link (bottom-left), language selector (bottom-center), "Share last photo" pill (bottom-right); prevents overlap on short landscape kiosks.
- **Pill pattern** preferred for kiosk controls: frosted translucent white, thin light-gray border, rounded, soft shadow, small medium-weight text, slate gray tones (no purple/indigo or event brand colors), 44px+ touch targets.
- **Guest customization screen:** fields are single-line text or paragraph; sparkle "Expand with AI" button goes beside/below the input, matching existing kiosk pill styling and slate/green tones. Busy state shows "Writing…" with button disabled; failure shows a plain friendly message while keeping the form usable.

## Decisions, constraints & rationale

- **Stack:** Vite + React; backend is **Supabase** (Postgres migrations, triggers, RPCs, edge functions) on a single shared project used by both app and kiosk.
- **Database conventions:** both `public.is_admin()` and `is_admin(p_user_id uuid)` overloads required (trigger `prevent_start_time_change_with_activated_pass` calls `is_admin(auth.uid())`); admin check reads `user_profiles.role = 'admin'`; migrations in `supabase/migrations/`, never re-apply applied migrations, use idempotent `CREATE OR REPLACE FUNCTION`.
- **Timezone fix:** `createDateTimeInTimezone` previously double-converted causing an 8-hour shift; now interprets input as wall-clock in target tz → matching UTC instant, no browser-local involvement. `dateToLocalInputValue` unchanged.
- **Link previews:** `index.html` og/twitter tags replaced with Fun Frame image/title/description/url (was bolt.new default).
- **Gemini safety:** edge function `gemini-generate-image` sets all four harm categories to `"BLOCK_NONE"` (admin-controlled app; avoids false refusals like "Snowboard surfing"); surfaces `promptFeedback.blockReason` on block.
- **AI-assisted field expansion (new):**
  - Card fields with `aiGenerated: true` change meaning: they become **guest-visible** text/paragraph fields with an "Expand with AI" button, instead of hidden admin-filled fields. Guest-visibility rule and "does card need guest input?" routing must both use the new rule; admin field-editor wording updated accordingly.
  - Calls existing `prompt-assistant` edge function (same shared Supabase project) via POST JSON: `type: "expandField"`, `fieldLabel`, `guestInput`, `promptTemplate`, `otherAnswers` (keyed by field label), optional `authorInstructions`; anon key in both `Authorization: Bearer` and `apikey` headers (already used by the app's Supabase client).
  - Response `{ text }` fills the field; apply existing character-limit clamping; editable and re-tappable for a fresh version; never required to submit — submitted value is the live field content at Continue.
  - New strings ("Expand with AI", "Writing…", failure message) added to all 8 languages in the translation file, following existing kiosk key naming.

## Open questions & assumptions

- Assumes kiosk and app share the same Supabase project (confirmed for `prompt-assistant`); user was asked to flag if the kiosk uses a separate backend.
- Unresolved: for a **required** AI-expandable field left empty, does Continue still block? Assumption: required fields block until text exists (hand-typed or AI-expanded).
- Verification pending: timezone round-trip, Fun Frame og tags, Gemini with relaxed safety after redeploy, attract-screen 3-zone layout on live kiosk, and the new expand-with-AI flow (visibility/routing tests, translations, visual check before publish).