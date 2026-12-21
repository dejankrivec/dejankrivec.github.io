-- Apply through Supabase migrations. No application credentials belong here.
create extension if not exists supabase_vault with schema vault;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table public.training_workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null default 0,
  updated_at timestamptz not null default now()
);
create table public.training_records (
  user_id uuid not null references public.training_workspaces(user_id) on delete cascade,
  key text not null check(length(key) between 1 and 300),
  value jsonb not null,
  primary key(user_id,key)
);
create table private.training_staging (
  user_id uuid not null references auth.users(id) on delete cascade,
  operation uuid not null,
  key text not null,
  value jsonb,
  created_at timestamptz not null default now(),
  primary key(user_id,operation,key)
);
create table private.training_operations (
  user_id uuid not null references auth.users(id) on delete cascade,
  operation uuid not null,
  revision bigint not null,
  primary key(user_id,operation)
);
alter table public.training_workspaces enable row level security;
alter table public.training_records enable row level security;
create policy workspace_read on public.training_workspaces for select to authenticated using ((select auth.uid())=user_id);
create policy records_read on public.training_records for select to authenticated using ((select auth.uid())=user_id);
revoke all on public.training_workspaces,public.training_records from anon,authenticated;
grant select on public.training_workspaces,public.training_records to authenticated;

create function public.training_stage(p_operation uuid,p_records jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); r jsonb;
begin
  if u is null then raise exception 'Authentication required'; end if;
  if jsonb_typeof(p_records)<>'array' or jsonb_array_length(p_records)>100 or octet_length(p_records::text)>1048576 then raise exception 'Upload batch too large'; end if;
  -- Serialize staging/commits for this account, bounding abandoned upload storage.
  perform pg_advisory_xact_lock(hashtextextended(u::text,0));
  delete from private.training_staging where user_id=u and created_at<now()-interval '1 day';
  for r in select * from jsonb_array_elements(p_records) loop
    if length(r->>'key') not between 1 and 300 or not (r ? 'value') then raise exception 'Invalid record'; end if;
    insert into private.training_staging(user_id,operation,key,value)
      values(u,p_operation,r->>'key',r->'value')
      on conflict(user_id,operation,key) do update set value=excluded.value,created_at=now();
  end loop;
  if (select coalesce(sum(octet_length(value::text)),0) from private.training_staging where user_id=u)>67108864 then raise exception 'Staging limit exceeded (64 MB)'; end if;
end $$;

create function public.training_commit(p_operation uuid,p_expected bigint,p_deletes text[],p_reset boolean default false)
returns bigint language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); rev bigint; result bigint; meta jsonb;
begin
  if u is null then raise exception 'Authentication required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(u::text,0));
  select revision into result from private.training_operations where user_id=u and operation=p_operation;
  if found then
    select revision into rev from public.training_workspaces where user_id=u;
    if rev<>result then raise exception 'STALE_WORKSPACE' using errcode='40001'; end if;
    return result;
  end if;
  insert into public.training_workspaces(user_id) values(u) on conflict do nothing;
  select revision into rev from public.training_workspaces where user_id=u for update;
  if rev<>p_expected then raise exception 'STALE_WORKSPACE' using errcode='40001'; end if;
  if cardinality(p_deletes)>100000 then raise exception 'Too many deletions'; end if;
  if p_reset then
    delete from public.training_records where user_id=u;
    delete from private.ai_credentials where user_id=u;
    delete from private.ai_results where user_id=u;
    delete from private.ai_limits where user_id=u;
    delete from private.import_leases where user_id=u;
    delete from private.training_staging where user_id=u;
  else
    delete from public.training_records where user_id=u and key=any(p_deletes);
    insert into public.training_records(user_id,key,value)
      select user_id,key,value from private.training_staging where user_id=u and operation=p_operation
      on conflict(user_id,key) do update set value=excluded.value;
    select value into meta from public.training_records where user_id=u and key='meta';
    if jsonb_typeof(meta) is distinct from 'object' or (meta->>'id') is distinct from u::text or (meta->'profile'->>'id') is distinct from u::text or (meta->>'schema') is distinct from '2' then raise exception 'Invalid workspace owner or schema'; end if;
    if exists(select 1 from public.training_records where user_id=u and
      key<>'meta' and key !~ '^(activities|pendingDuplicates|sessions|notes|imports|proposals|changes|requests|ftpHistory)/[^/]+(/samples/[0-9]+)?$') then raise exception 'Invalid record type'; end if;
    if (select coalesce(sum(octet_length(value::text)),0) from public.training_records where user_id=u)>67108864 then raise exception 'Workspace limit exceeded (64 MB)'; end if;
    if (select count(*) from public.training_records where user_id=u)>100000 then raise exception 'Too many records'; end if;
  end if;
  update public.training_workspaces set revision=rev+1,updated_at=now() where user_id=u;
  insert into private.training_operations values(u,p_operation,rev+1);
  delete from private.training_staging where user_id=u and operation=p_operation;
  return rev+1;
end $$;
revoke all on function public.training_stage(uuid,jsonb),public.training_commit(uuid,bigint,text[],boolean) from public,anon;
grant execute on function public.training_stage(uuid,jsonb),public.training_commit(uuid,bigint,text[],boolean) to authenticated;

create table private.ai_credentials (
  user_id uuid primary key references auth.users(id) on delete cascade,
  secret_id uuid not null,
  model text not null,
  suffix text not null,
  updated_at timestamptz not null default now()
);
create table private.ai_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  lease uuid,
  until_at timestamptz,
  window_at timestamptz not null default now(),
  calls integer not null default 0
);
create table private.ai_results (
  user_id uuid not null references auth.users(id) on delete cascade,
  operation uuid not null,
  state text not null,
  result jsonb,
  created_at timestamptz not null default now(),
  primary key(user_id,operation)
);
create function public.ai_credential_status()
returns jsonb language sql security definer set search_path='' as $$
  select coalesce((select jsonb_build_object('configured',true,'model',model,'suffix',suffix,'updated',updated_at)
    from private.ai_credentials where user_id=auth.uid()),'{"configured":false}'::jsonb);
$$;
revoke all on function public.ai_credential_status() from public,anon;
grant execute on function public.ai_credential_status() to authenticated;

-- These functions are callable only by the authenticated Edge Function's admin client.
create function public.ai_secret(p_user uuid,p_action text,p_key text default null,p_model text default null)
returns text language plpgsql security definer set search_path='' as $$
declare sid uuid; result text;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text,1));
  select secret_id into sid from private.ai_credentials where user_id=p_user;
  if p_action='read' then
    select decrypted_secret into result from vault.decrypted_secrets where id=sid;
    return result;
  elsif p_action='remove' then
    delete from private.ai_credentials where user_id=p_user;
    delete from vault.secrets where id=sid;
    return null;
  elsif p_action='save' then
    if p_key is null or length(p_key) not between 10 and 512 or p_model not in ('openai/gpt-4.1-mini','openai/gpt-4.1') then raise exception 'Invalid credential'; end if;
    if sid is null then
      select vault.create_secret(p_key) into sid;
    else
      perform vault.update_secret(sid,p_key);
    end if;
    insert into private.ai_credentials(user_id,secret_id,model,suffix) values(p_user,sid,p_model,right(p_key,4))
      on conflict(user_id) do update set model=excluded.model,suffix=excluded.suffix,updated_at=now();
    return null;
  end if;
  raise exception 'Invalid action';
end $$;

create function public.ai_job(p_user uuid,p_operation uuid,p_action text,p_result jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare lim private.ai_limits; previous private.ai_results;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text,2));
  if p_action='start' then
    select * into previous from private.ai_results where user_id=p_user and operation=p_operation;
    if found then return jsonb_build_object('state',previous.state,'result',previous.result); end if;
    insert into private.ai_limits(user_id) values(p_user) on conflict do nothing;
    select * into lim from private.ai_limits where user_id=p_user for update;
    if lim.until_at>now() then raise exception 'AI_BUSY'; end if;
    if lim.window_at<now()-interval '1 minute' then lim.calls:=0;lim.window_at:=now(); end if;
    if lim.calls>=6 then raise exception 'AI_RATE_LIMIT'; end if;
    update private.ai_limits set lease=p_operation,until_at=now()+interval '3 minutes',calls=lim.calls+1,window_at=lim.window_at where user_id=p_user;
    insert into private.ai_results(user_id,operation,state) values(p_user,p_operation,'unknown');
    return '{"state":"started"}'::jsonb;
  elsif p_action in ('complete','fail') then
    if octet_length(coalesce(p_result,'null'::jsonb)::text)>1048576 then raise exception 'Result too large'; end if;
    update private.ai_results set state=case when p_action='complete' then 'completed' else 'failed' end,result=p_result where user_id=p_user and operation=p_operation and (p_action='complete' or state<>'completed');
    update private.ai_limits set until_at=now() where user_id=p_user and lease=p_operation;
    return '{}'::jsonb;
  end if;
  raise exception 'Invalid action';
end $$;
revoke all on function public.ai_secret(uuid,text,text,text),public.ai_job(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.ai_secret(uuid,text,text,text),public.ai_job(uuid,uuid,text,jsonb) to service_role;
-- Revoke access to the private schema even if project defaults grant new functions broadly.
revoke all on all tables in schema private from anon,authenticated;

create table private.import_leases(
  user_id uuid primary key references auth.users(id) on delete cascade,
  token uuid not null,
  expires timestamptz not null
);
create function public.training_import_lease(p_token uuid,p_release boolean default false)
returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();
begin
  if u is null then raise exception 'Authentication required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(u::text,3));
  if p_release then
    delete from private.import_leases where user_id=u and token=p_token;
    return true;
  end if;
  insert into private.import_leases(user_id,token,expires) values(u,p_token,now()+interval '60 seconds')
    on conflict(user_id) do update set token=excluded.token,expires=excluded.expires
      where private.import_leases.expires<now() or private.import_leases.token=p_token;
  return found;
end $$;
revoke all on function public.training_import_lease(uuid,boolean) from public,anon;
grant execute on function public.training_import_lease(uuid,boolean) to authenticated;
revoke all on private.import_leases from anon,authenticated;

create function private.delete_ai_secret()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from vault.secrets where id=old.secret_id;
  return old;
end $$;
create trigger remove_ai_secret after delete on private.ai_credentials
  for each row execute function private.delete_ai_secret();
revoke all on function private.delete_ai_secret() from public,anon,authenticated;

create function public.ai_result(p_operation uuid)
returns jsonb language sql security definer set search_path='' as $$
  select jsonb_build_object('state',state,'result',result)
    from private.ai_results where user_id=auth.uid() and operation=p_operation;
$$;
revoke all on function public.ai_result(uuid) from public,anon;
grant execute on function public.ai_result(uuid) to authenticated;

create function public.training_abort(p_operation uuid)
returns void language sql security definer set search_path='' as $$
  delete from private.training_staging where user_id=auth.uid() and operation=p_operation;
$$;
revoke all on function public.training_abort(uuid) from public,anon;
grant execute on function public.training_abort(uuid) to authenticated;
