-- Read projections over the existing account-scoped records. RLS applies to all functions.
create index training_activity_start_idx on public.training_records
  (user_id, (value->>'start') desc, key) where key ~ '^activities/[^/]+$';
create index training_activity_fingerprint_idx on public.training_records
  (user_id, (value->>'fingerprint')) where key ~ '^activities/[^/]+$';
create index training_import_created_idx on public.training_records
  (user_id, (value->>'created') desc, key) where key ~ '^imports/[^/]+$';
create index training_session_activity_idx on public.training_records
  (user_id, (value->>'activityId')) where key ~ '^sessions/[^/]+$';

create table private.training_record_changes (
  user_id uuid not null references public.training_workspaces(user_id) on delete cascade,
  revision bigint not null, key text not null, primary key(user_id,revision,key)
);
revoke all on private.training_record_changes from public,anon,authenticated;
create function private.track_training_record() returns trigger language plpgsql security definer set search_path='' as $$
declare u uuid; k text; rev bigint;
begin
  if tg_op='DELETE' then u:=old.user_id;k:=old.key; else u:=new.user_id;k:=new.key; end if;
  -- Activity streams are never part of the core projection.
  if k ~ '^activities/[^/]+/samples/' then return null; end if;
  select revision into rev from public.training_workspaces where user_id=u;
  if found then
    insert into private.training_record_changes values(u,rev+1,k) on conflict do nothing;
  end if;
  return null;
end $$;
create trigger track_training_record after insert or update or delete on public.training_records
  for each row execute function private.track_training_record();
create function private.prune_training_changes() returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from private.training_record_changes where user_id=new.user_id and revision<new.revision-1000;
  return null;
end $$;
create trigger prune_training_changes after update of revision on public.training_workspaces
  for each row execute function private.prune_training_changes();
revoke all on function private.track_training_record(),private.prune_training_changes() from public,anon,authenticated;

create function public.training_read_core()
returns table(key text,value jsonb) language sql stable security invoker set search_path='' as $$
  select r.key, case when r.key='meta' then
    r.value #- '{order,activities}' #- '{order,pendingDuplicates}' #- '{order,imports}'
    else r.value end
  from public.training_records r
  where r.user_id=auth.uid() and (
    r.key !~ '^(activities|pendingDuplicates|imports)/' or
    r.key ~ '^pendingDuplicates/[^/]+(/samples/[0-9]+)?$' or
    (r.key ~ '^imports/[^/]+$' and r.value->>'state' in ('queued','processing','interrupted')) or
    (r.key ~ '^activities/[^/]+$' and exists (
      select 1 from public.training_records s where s.user_id=r.user_id
      and s.key ~ '^sessions/[^/]+$' and s.value->>'activityId'=substring(r.key from 12)
    ))
  )
$$;

create function public.training_import_position(p_id text)
returns integer language sql stable security invoker set search_path='' as $$
  select count(*)::integer from public.training_records r
  where r.user_id=auth.uid() and r.key ~ '^imports/[^/]+$' and exists (
    select 1 from public.training_records target where target.user_id=r.user_id and target.key='imports/'||p_id
    and (r.value->>'created'>target.value->>'created' or
      (r.value->>'created'=target.value->>'created' and r.key<target.key)))
$$;

create function public.training_core_delta(p_since bigint,p_known text[])
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid(); rev bigint; result jsonb;
begin
  if u is null then raise exception 'Authentication required'; end if;
  select revision into rev from public.training_workspaces where user_id=u;
  if rev is null or p_since<rev-1000 or p_since>rev then return null; end if;
  with visible as (select * from public.training_read_core()), known as (select unnest(p_known) as key),
  changed as (select distinct key from private.training_record_changes where user_id=u and revision>p_since)
  select jsonb_build_object(
    'puts',coalesce((select jsonb_agg(jsonb_build_object('key',v.key,'value',v.value)) from visible v
      left join known k on k.key=v.key left join changed c on c.key=v.key where k.key is null or c.key is not null),'[]'::jsonb),
    'deletes',coalesce((select jsonb_agg(k.key) from known k left join visible v on v.key=k.key where v.key is null),'[]'::jsonb)
  ) into result;
  return result;
end $$;
revoke all on function public.training_core_delta(bigint,text[]) from public,anon;
grant execute on function public.training_core_delta(bigint,text[]) to authenticated;

create function public.training_activity_page(p_offset integer default 0,p_limit integer default 20,
  p_from date default null,p_to date default null,p_timezone text default 'UTC')
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare lo text; hi text; result jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if p_offset<0 or p_limit<1 or p_limit>500 then raise exception 'Invalid page'; end if;
  if p_from is not null then lo:=to_char((p_from::timestamp at time zone p_timezone) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'); end if;
  if p_to is not null then hi:=to_char((p_to::timestamp at time zone p_timezone) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'); end if;
  with matching as (
    select key,value from public.training_records where user_id=auth.uid() and key ~ '^activities/[^/]+$'
      and (lo is null or value->>'start'>=lo) and (hi is null or value->>'start'<hi)
  ), page as (
    select key,value from matching order by value->>'start' desc,key limit p_limit offset p_offset
  ) select jsonb_build_object('total',(select count(*) from matching),'items',
      coalesce((select jsonb_agg(value order by value->>'start' desc,key) from page),'[]'::jsonb)) into result;
  return result;
end $$;

create function public.training_import_page(p_offset integer default 0,p_limit integer default 10)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if p_offset<0 or p_limit<1 or p_limit>100 then raise exception 'Invalid page'; end if;
  with matching as (select key,value from public.training_records where user_id=auth.uid() and key ~ '^imports/[^/]+$'),
  page as (select key,value from matching order by value->>'created' desc,key limit p_limit offset p_offset)
  select jsonb_build_object('total',(select count(*) from matching),'items',
    coalesce((select jsonb_agg(value order by value->>'created' desc,key) from page),'[]'::jsonb)) into result;
  return result;
end $$;

create function public.training_activity_lookup(p_fingerprint text,p_source text,p_source_id text,p_start timestamptz)
returns setof jsonb language sql stable security invoker set search_path='' as $$
  select value from public.training_records where user_id=auth.uid() and key ~ '^activities/[^/]+$'
  and (value->>'fingerprint'=p_fingerprint or
    (p_source_id is not null and value->>'source'=p_source and value->>'sourceId'=p_source_id) or
    (value->>'start'>=to_char((p_start-interval '2 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') and
     value->>'start'<=to_char((p_start+interval '2 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
$$;
revoke all on function public.training_read_core(),public.training_activity_page(integer,integer,date,date,text),
  public.training_import_page(integer,integer),public.training_import_position(text),public.training_activity_lookup(text,text,text,timestamptz) from public,anon;
grant execute on function public.training_read_core(),public.training_activity_page(integer,integer,date,date,text),
  public.training_import_page(integer,integer),public.training_import_position(text),public.training_activity_lookup(text,text,text,timestamptz) to authenticated;
