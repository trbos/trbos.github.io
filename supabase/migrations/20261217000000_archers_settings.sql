create table public.archers_settings_sessions (
  id uuid primary key,
  profile_hash text not null,
  seen_at timestamptz not null default now()
);
create index on public.archers_settings_sessions (seen_at);

create table public.archers_settings_grants (
  profile_hash text not null,
  seat smallint not null check (seat in (0, 1)),
  option text not null check (option in ('god', 'stamina', 'reload', 'arrows', 'score', 'wave')),
  primary key (profile_hash, seat, option)
);
alter table public.archers_settings_sessions enable row level security;
alter table public.archers_settings_grants enable row level security;
revoke all on public.archers_settings_sessions, public.archers_settings_grants from public, anon, authenticated;
grant select, insert, update, delete on public.archers_settings_sessions, public.archers_settings_grants to service_role;

create function public.archers_settings_sync(p_id uuid, p_hash text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.archers_settings_sessions where seen_at < now() - interval '1 day';
  insert into public.archers_settings_sessions as s (id, profile_hash)
  values (p_id, p_hash)
  on conflict (id) do update set seen_at = now()
    where s.profile_hash = excluded.profile_hash;
  return coalesce((
    select jsonb_agg(jsonb_build_object('seat', seat, 'option', option))
    from public.archers_settings_grants where profile_hash = p_hash
  ), '[]'::jsonb);
end;
$$;

create function public.archers_settings_list(p_ids uuid[])
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_object_agg(id, grants), '{}'::jsonb)
  from (
    select s.id, coalesce(jsonb_agg(jsonb_build_object('seat', g.seat, 'option', g.option))
      filter (where g.option is not null), '[]'::jsonb) as grants
    from public.archers_settings_sessions s
    left join public.archers_settings_grants g using (profile_hash)
    where s.id = any (p_ids) and s.seen_at > now() - interval '2 minutes'
    group by s.id
  ) as settings;
$$;

create function public.archers_settings_set(p_id uuid, p_seat smallint, p_option text, p_enabled boolean)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  target text;
begin
  select profile_hash into target from public.archers_settings_sessions
    where id = p_id and seen_at > now() - interval '2 minutes';
  if target is null then return false; end if;
  if p_enabled then
    insert into public.archers_settings_grants values (target, p_seat, p_option)
      on conflict do nothing;
  else
    delete from public.archers_settings_grants
      where profile_hash = target and seat = p_seat and option = p_option;
  end if;
  return true;
end;
$$;

revoke execute on function public.archers_settings_sync(uuid, text),
  public.archers_settings_list(uuid[]), public.archers_settings_set(uuid, smallint, text, boolean)
  from public, anon, authenticated;
grant execute on function public.archers_settings_sync(uuid, text),
  public.archers_settings_list(uuid[]), public.archers_settings_set(uuid, smallint, text, boolean)
  to service_role;
