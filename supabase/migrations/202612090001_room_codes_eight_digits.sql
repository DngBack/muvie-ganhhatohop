-- Upgrade existing installations to the current eight-digit room code format.
alter table public.game_rooms
  drop constraint if exists game_rooms_code_check;

alter table public.game_rooms
  add constraint game_rooms_code_check check (code ~ '^([0-9]{6}|[0-9]{8})$');

drop policy if exists "room members can receive their room broadcasts" on realtime.messages;

create policy "room members can receive their room broadcasts"
on realtime.messages for select to anon, authenticated
using (
  extension in ('broadcast', 'presence')
  and realtime.topic() ~ '^room:([0-9]{6}|[0-9]{8}):[A-Za-z0-9_-]{20,}$'
  and (current_setting('request.jwt.claims', true)::jsonb ->> 'room_code') = split_part(realtime.topic(), ':', 2)
  and (current_setting('request.jwt.claims', true)::jsonb ->> 'room_token') = split_part(realtime.topic(), ':', 3)
  and exists (
    select 1 from public.game_rooms r
    where r.code = public.current_room_code()
      and (
        (r.state->'dmTokens') ? split_part(realtime.topic(), ':', 3)
        or exists (
          select 1 from jsonb_each(coalesce(r.state->'players', '{}'::jsonb)) p
          where p.value->>'token' = split_part(realtime.topic(), ':', 3)
        )
      )
  )
);
