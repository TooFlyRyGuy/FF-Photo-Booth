/*
# Add card sheet media setting for trading card printing

1. Plain-English summary
   Trading card events print on a 5x7 sheet today (two cards per sheet, printer cuts it in half).
   This adds a per-event choice of print media for those card sheets:
   - '5x7' (default, unchanged): two cards per sheet, printer cuts.
   - '4x6': one card per sheet printed on the DNP 3.6x5 area of 4x6 media, flush left,
     leaving a 1-inch blank strip to trim before folding.

2. Modified tables
   - `events`: new column `card_sheet_media text not null default '5x7'`, limited to '5x7' or '4x6'.
     Existing events keep today's behavior via the default.

3. Security changes
   - Column-scoped SELECT/UPDATE grants for `card_sheet_media` to anon, authenticated, service_role
     (matches the other print settings columns).
   - `prevent_anon_event_print_modification` is recreated to also guard `card_sheet_media`,
     so only the event owner, a collaborator, or an admin can change it.

4. Important notes
   - Idempotent: safe to re-run.
   - The kiosk reads this column through the event row (camelCase `cardSheetMedia`).
*/

alter table public.events add column if not exists card_sheet_media text not null default '5x7';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'events_card_sheet_media_chk') then
    alter table public.events add constraint events_card_sheet_media_chk
      check (card_sheet_media in ('5x7', '4x6'));
  end if;
end
$$;

comment on column public.events.card_sheet_media is
  'Media for trading card print sheets. 5x7: two cards per sheet, printer cuts. 4x6: one card per sheet on the DNP 3.6x5 area, 1-inch strip trimmed before folding.';

grant select (card_sheet_media) on public.events to anon, authenticated, service_role;
grant update (card_sheet_media) on public.events to anon, authenticated, service_role;

create or replace function public.prevent_anon_event_print_modification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if new.print_enabled is not distinct from old.print_enabled
     and new.print_paper_size is not distinct from old.print_paper_size
     and new.print_cut is not distinct from old.print_cut
     and new.print_delivery is not distinct from old.print_delivery
     and new.print_max_copies is not distinct from old.print_max_copies
     and new.print_event_limit is not distinct from old.print_event_limit
     and new.card_sheet_media is not distinct from old.card_sheet_media then
    return new;
  end if;

  if coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated') then
    return new;
  end if;

  if v_uid is not null and (
    old.user_id = v_uid
    or public.is_admin(v_uid)
    or exists (
      select 1 from public.event_access ea
      where ea.event_id = old.id and ea.user_id = v_uid
    )
  ) then
    return new;
  end if;

  raise exception 'Only the event owner, a collaborator, or an admin can change print settings';
end;
$$;
