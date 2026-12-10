-- Online status: records when each device (player or DM) last fetched room state.
-- Stored outside `state` so heartbeats never conflict with optimistic locking on game actions.
alter table public.game_rooms
  add column if not exists seen jsonb not null default '{}'::jsonb;

create or replace function public.touch_game_room(room_code text, who text)
returns jsonb language sql security definer set search_path = public as $$
  update public.game_rooms
     set seen = seen || jsonb_build_object(who, extract(epoch from now()))
   where code = room_code and expires_at > now()
  returning seen;
$$;
revoke all on function public.touch_game_room(text, text) from public, anon, authenticated;
grant execute on function public.touch_game_room(text, text) to service_role;

notify pgrst, 'reload schema';
