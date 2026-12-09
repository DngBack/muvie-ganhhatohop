-- Room snapshot store used by the existing game engine's persistence hook.
create table if not exists public.game_rooms (
  code text primary key check (code ~ '^[0-9]{8}$'),
  state jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '3 days')
);

create index if not exists game_rooms_expires_at_idx on public.game_rooms (expires_at);
alter table public.game_rooms enable row level security;
-- No client-facing policies on game_rooms. Reads/writes use the server-only key.

create or replace function public.create_game_room(room_code text, room_state jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.game_rooms(code,state,created_at,updated_at,expires_at)
  values (room_code, room_state,
    to_timestamp((room_state->>'createdAt')::double precision),
    to_timestamp((room_state->>'updatedAt')::double precision),
    to_timestamp((room_state->>'updatedAt')::double precision) + interval '3 days');
end;
$$;
revoke all on function public.create_game_room(text,jsonb) from public, anon, authenticated;
grant execute on function public.create_game_room(text,jsonb) to service_role;

create or replace function public.mutate_game_room(room_code text, payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare current_state jsonb; next_state jsonb;
begin
  if payload->>'mode'='create' then
    insert into public.game_rooms(code,state,created_at,updated_at,expires_at)
    values(room_code,payload->'state',to_timestamp((payload->'state'->>'createdAt')::double precision),to_timestamp((payload->'state'->>'updatedAt')::double precision),to_timestamp((payload->'state'->>'updatedAt')::double precision)+interval '3 days');
    return payload->'state';
  elsif payload->>'mode'='read' then
    select state into current_state from public.game_rooms where code=room_code and expires_at>now();
    return current_state;
  elsif payload->>'mode'='mutate' then
    select state into current_state from public.game_rooms where code=room_code and expires_at>now() for update;
    if current_state is null then return null; end if;
    if payload ? 'expectedUpdatedAt' and
       (current_state->>'updatedAt')::numeric <> (payload->>'expectedUpdatedAt')::numeric then
      return jsonb_build_object('conflict', true);
    end if;
    if coalesce(payload->>'token','')<>'' and not ((current_state->'dmTokens') ? (payload->>'token') or exists(select 1 from jsonb_each(coalesce(current_state->'players','{}'::jsonb)) p where p.value->>'token'=payload->>'token')) then raise exception 'invalid room token'; end if;
    if payload ? 'charId' then
      if current_state->'players' ? payload->>'charId' and current_state->'players'->(payload->>'charId')->>'token' is not null and current_state->'players'->(payload->>'charId')->>'token' <> payload->>'token' then raise exception 'character already claimed'; end if;
      if coalesce(payload->>'token','') <> '' and exists(select 1 from jsonb_each(coalesce(current_state->'players','{}'::jsonb)) p where p.value->>'token'=payload->>'token' and p.key <> payload->>'charId') then raise exception 'token belongs to another character'; end if;
    end if;
    if payload->>'action'='release' and not (current_state->'dmTokens' ? payload->>'token') then raise exception 'DM permission required'; end if;
    next_state:=payload->'state';
    if next_state->>'code'<>room_code then raise exception 'room code mismatch'; end if;
    update public.game_rooms set state=next_state,updated_at=to_timestamp((next_state->>'updatedAt')::double precision),expires_at=to_timestamp((next_state->>'updatedAt')::double precision)+interval '3 days' where code=room_code;
    return next_state;
  end if;
  raise exception 'invalid room mutation';
end;
$$;
revoke all on function public.mutate_game_room(text,jsonb) from public, anon, authenticated;
grant execute on function public.mutate_game_room(text,jsonb) to service_role;

create or replace function public.current_room_code()
returns text language sql stable as $$
  select split_part(realtime.topic(), ':', 2)
$$;

create policy "room members can receive their room broadcasts"
on realtime.messages for select to anon, authenticated
using (
  extension in ('broadcast', 'presence')
  and realtime.topic() ~ '^room:[0-9]{8}:[A-Za-z0-9_-]{20,}$'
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

create policy "clients cannot publish room broadcasts"
on realtime.messages for insert to anon, authenticated
with check (false);

create policy "room members can publish presence"
on realtime.messages for insert to authenticated
with check (
  extension = 'presence'
  and (current_setting('request.jwt.claims', true)::jsonb ->> 'room_code') = split_part(realtime.topic(), ':', 2)
  and (current_setting('request.jwt.claims', true)::jsonb ->> 'room_token') = split_part(realtime.topic(), ':', 3)
);

create or replace function public.purge_expired_game_rooms()
returns integer language plpgsql security definer set search_path = public as $$
declare deleted_count integer;
begin
  delete from public.game_rooms where expires_at < now();
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;
revoke all on function public.purge_expired_game_rooms() from public, anon, authenticated;
grant execute on function public.purge_expired_game_rooms() to service_role;

comment on table public.game_rooms is 'Authoritative JSON snapshots for Ganh Hat O Hop game rooms; private server access only.';
