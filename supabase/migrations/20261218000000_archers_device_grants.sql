create function public.archers_settings_set_device(p_id uuid, p_options text[], p_enabled boolean)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  target text;
begin
  select profile_hash into target from public.archers_settings_sessions
    where id = p_id and seen_at > now() - interval '2 minutes';
  if target is null then return false; end if;

  if p_enabled then
    insert into public.archers_settings_grants (profile_hash, seat, option)
      select target, slots.seat, options.option
      from (values (0::smallint), (1::smallint)) as slots(seat)
      cross join unnest(p_options) as options(option)
      order by slots.seat, options.option
      on conflict do nothing;
  else
    delete from public.archers_settings_grants
      where profile_hash = target and option = any (p_options);
  end if;
  return true;
end;
$$;

revoke execute on function public.archers_settings_set_device(uuid, text[], boolean)
  from public, anon, authenticated;
grant execute on function public.archers_settings_set_device(uuid, text[], boolean)
  to service_role;

-- Older Owner panel tabs already use this entry point. Apply their changes
-- to the same device scope while the website update rolls out.
create or replace function public.archers_settings_set(p_id uuid, p_seat smallint, p_option text, p_enabled boolean)
returns boolean language sql security invoker set search_path = '' as $$
  select case when p_seat in (0, 1)
    then public.archers_settings_set_device(p_id, array[p_option], p_enabled)
    else false end;
$$;

-- Keep every permission previously granted to either player on this browser.
insert into public.archers_settings_grants (profile_hash, seat, option)
  select distinct existing.profile_hash, slots.seat, existing.option
  from public.archers_settings_grants as existing
  cross join (values (0::smallint), (1::smallint)) as slots(seat)
  on conflict do nothing;
