/*
# Fix events.card_sheet_media column comment (3.5x5, not 3.6x5)

1. Summary
   - Comment-only follow-up to `20261215231419_20261216010000_add_card_sheet_media_to_events`.
   - The 4x6 trading-card sheet is composed for the DNP driver's 3.5x5 in paper
     setting on 4x6 media (1050x1500 px at 300 dpi), not 3.6x5. The earlier
     migration's column comment said 3.6x5; this corrects the wording.
2. Changes
   - `comment on column public.events.card_sheet_media` updated. No column,
     type, default, constraint, policy, or grant changes. No data touched.
3. Security
   - None. RLS, policies, and grants are unchanged.
*/

comment on column public.events.card_sheet_media is
  'Media for trading card print sheets. 5x7: two cards per sheet, printer cuts. 4x6: one card per sheet on the DNP 3.5x5 area, 1-inch strip trimmed before folding.';
