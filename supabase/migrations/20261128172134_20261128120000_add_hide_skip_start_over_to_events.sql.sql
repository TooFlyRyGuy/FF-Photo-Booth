/*
# Add hide_skip_start_over column to events table

## Purpose
Adds a new boolean column `hide_skip_start_over` to the `events` table.
When enabled (true), this flag removes ALL "Start Over" links from the
kiosk sharing screen — both the "Skip & Start Over" button and the
"Start Over Now" button during the countdown. The auto-reset countdown
text remains visible regardless of this setting.

## Changes
1. New column: `events.hide_skip_start_over`
   - Type: boolean
   - Default: false (links are shown by default)
   - NOT NULL constraint
   - Idempotent: uses DO block to check column existence before adding

## Security
- No RLS policy changes. Existing policies on `events` already cover
  SELECT, INSERT, UPDATE, and DELETE for the new column.
- No new grants needed — existing grants on `events` cover all columns.
*/

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
    AND table_name = 'events'
    AND column_name = 'hide_skip_start_over'
  ) THEN
    ALTER TABLE events ADD COLUMN hide_skip_start_over boolean DEFAULT false NOT NULL;
  END IF;
END $$;