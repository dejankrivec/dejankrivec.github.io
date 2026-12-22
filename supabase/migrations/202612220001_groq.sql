-- Keep existing OpenAI credentials usable. Legacy OpenRouter keys require replacement.
create or replace function public.ai_credential_status()
returns jsonb language sql security definer set search_path='' as $$
  select coalesce((select jsonb_build_object('configured',provider in ('openai','groq'),'provider',provider,'model',model,'suffix',suffix,'updated',updated_at)
    from private.ai_credentials where user_id=auth.uid()),'{"configured":false}'::jsonb);
$$;

create or replace function public.ai_secret(p_user uuid,p_action text,p_key text default null,p_model text default null)
returns text language plpgsql security definer set search_path='' as $$
declare sid uuid; result text; existing_provider text; existing_model text; new_provider text;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text,1));
  select secret_id,provider,model into sid,existing_provider,existing_model from private.ai_credentials where user_id=p_user;
  if p_action='read' then
    -- Older deployed OpenAI functions read without a model during rollout.
    if p_model is null and existing_provider='openai' then p_model:=existing_model; end if;
    if existing_provider is null or existing_provider not in ('openai','groq') or p_model is null or existing_model is distinct from p_model then return null; end if;
    select decrypted_secret into result from vault.decrypted_secrets where id=sid;
    return result;
  elsif p_action='remove' then
    delete from private.ai_credentials where user_id=p_user;
    delete from vault.secrets where id=sid;
    return null;
  elsif p_action='save' then
    if p_model in ('openai/gpt-4.1-mini','openai/gpt-4.1') then new_provider:='openai';
    elsif p_model in ('groq/openai/gpt-oss-120b','groq/openai/gpt-oss-20b') then new_provider:='groq';
    else raise exception 'Invalid credential'; end if;
    if p_key is null or length(p_key) not between 10 and 512 then raise exception 'Invalid credential'; end if;
    if sid is null then select vault.create_secret(p_key) into sid;
    else perform vault.update_secret(sid,p_key); end if;
    insert into private.ai_credentials(user_id,secret_id,model,suffix,provider) values(p_user,sid,p_model,right(p_key,4),new_provider)
      on conflict(user_id) do update set model=excluded.model,suffix=excluded.suffix,provider=excluded.provider,updated_at=now();
    return null;
  end if;
  raise exception 'Invalid action';
end $$;
revoke all on function public.ai_secret(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.ai_secret(uuid,text,text,text) to service_role;
revoke all on function public.ai_credential_status() from public,anon;
grant execute on function public.ai_credential_status() to authenticated;
