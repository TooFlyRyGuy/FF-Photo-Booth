Apply exactly one new migration. Use the full contents of `docs/print-station/print_station_schema.sql` as that migration and run it. Do not edit any other file. Do not renumber or rewrite existing migrations. Do not drop or alter existing columns, policies, or functions. The SQL only adds print columns on `events`, the `print_stations` and `print_jobs` tables, their RLS, and the print RPCs. Leave the existing anon update policy on `events` unchanged.

The newest additions on top of the original set:

- `events.card_sheet_media` text, not null, default '5x7', check in ('5x7','4x6'). Trading card sheet media: '5x7' two cards per sheet (printer cuts), '4x6' one card per sheet on the DNP 3.5x5 area (staff trim the 1-inch blank, then fold). The anon print-modification guard covers it, and column-scoped grants are included in the file.
- The kiosk uploads trading card sheets with two file-name markers the station app must act on:
  - `card-sheet-...` (5x7): split at the printer's cut line into the two 3.5x5 halves and print both on one panel, as it does today.
  - `card-sheet-4x6-...` (4x6): print the image AS-IS, 1050x1500 px on the driver's 3.5x5 paper setting, 4x6 media. Do NOT split or cut it. The 1-inch blank at the end of the media is the printer's own handling; staff trim and fold by hand.
  Both markers live in the image file name because the print job's paper_size and cut columns stay as the event saved them. Keep the markers in sync with `TradingCards.FileMarker` / `TradingCards.FileMarker4x6` in FF-Print-Station.
