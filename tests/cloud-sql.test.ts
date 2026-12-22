import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'
import { describe,it,expect,beforeAll,afterAll } from 'vitest'
let db:PGlite
const userA='00000000-0000-4000-8000-000000000001',userB='00000000-0000-4000-8000-000000000002'
let operation=0
const op=()=> '10000000-0000-4000-8000-'+String(++operation).padStart(12,'0')
const asUser=async(user:string|null,role='authenticated')=>{
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user??''])
  await db.exec('set role '+role)
}
beforeAll(async()=>{
  db=new PGlite()
  await db.exec(`
    create role anon;create role authenticated;create role service_role;
    create schema auth;create table auth.users(id uuid primary key);
    insert into auth.users values('${userA}'),('${userB}');
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    grant usage on schema auth to anon,authenticated,service_role;
    grant execute on function auth.uid() to anon,authenticated,service_role;
    create schema vault;
    create table vault.secrets(id uuid primary key default gen_random_uuid(),secret text);
    create view vault.decrypted_secrets as select id,secret as decrypted_secret from vault.secrets;
    create function vault.create_secret(text) returns uuid language plpgsql as $$
      declare sid uuid;begin insert into vault.secrets(secret) values($1) returning id into sid;return sid;end $$;
    create function vault.update_secret(uuid,text) returns void language sql as $$
      update vault.secrets set secret=$2 where id=$1
    $$;
  `)
  // Vault encryption is provided by hosted Supabase. This stub tests permissions and lifecycle only.
  const sql=(await readFile('supabase/migrations/202612210001_cloud.sql','utf8')).replace('create extension if not exists supabase_vault with schema vault;','')
  await db.exec(sql)
  await db.exec(await readFile('supabase/migrations/202612210002_openai.sql','utf8'))
  await db.exec(await readFile('supabase/migrations/202612210003_selective_reads.sql','utf8'))
  await db.exec(await readFile('supabase/migrations/202612220001_groq.sql','utf8'))
},30000)
afterAll(async()=>{await db.close()})
describe('cloud SQL access and transactions',()=>{
  it('isolates accounts and rejects direct writes and secret reads',async()=>{
    await asUser(userA)
    const operation=op(),meta={id:userA,schema:2,profile:{id:userA}}
    await db.query('select public.training_stage($1,$2)',[operation,JSON.stringify([{key:'meta',value:meta}])])
    expect((await db.query<{training_commit:number}>('select public.training_commit($1,0,array[]::text[],false)',[operation])).rows[0].training_commit).toBe(1)
    expect((await db.query('select * from public.training_records')).rows).toHaveLength(1)
    await expect(db.query('delete from public.training_records')).rejects.toThrow('permission denied')
    await expect(db.query("select public.ai_secret($1,'read')",[userB])).rejects.toThrow('permission denied')
    await expect(db.query('select * from vault.decrypted_secrets')).rejects.toThrow('permission denied')
    await asUser(userB)
    expect((await db.query('select * from public.training_records')).rows).toHaveLength(0)
    await asUser(null,'anon')
    await expect(db.query('select * from public.training_records')).rejects.toThrow('permission denied')
    await expect(db.query('select public.training_stage($1,$2)',[op(),'[]'])).rejects.toThrow('permission denied')
  })
  it('commits idempotently and rejects stale or foreign-owner snapshots',async()=>{
    await asUser(userA)
    const operation=op()
    expect((await db.query<{training_commit:number}>('select public.training_commit($1,1,array[]::text[],false)',[operation])).rows[0].training_commit).toBe(2)
    expect((await db.query<{training_commit:number}>('select public.training_commit($1,1,array[]::text[],false)',[operation])).rows[0].training_commit).toBe(2)
    await expect(db.query('select public.training_commit($1,1,array[]::text[],false)',[op()])).rejects.toThrow('STALE_WORKSPACE')
    const foreign=op()
    await db.query('select public.training_stage($1,$2)',[foreign,JSON.stringify([{key:'meta',value:{id:userB,schema:2,profile:{id:userB}}}])])
    await expect(db.query('select public.training_commit($1,2,array[]::text[],false)',[foreign])).rejects.toThrow('Invalid workspace')
    expect((await db.query<{revision:number}>('select revision from public.training_workspaces')).rows[0].revision).toBe(2)
  })
  it('retains a deletion revision, and import leases exclude a second device',async()=>{
    await asUser(userA)
    const lease=op(),other=op()
    expect((await db.query<{training_import_lease:boolean}>('select public.training_import_lease($1)',[lease])).rows[0].training_import_lease).toBe(true)
    expect((await db.query<{training_import_lease:boolean}>('select public.training_import_lease($1)',[other])).rows[0].training_import_lease).toBe(false)
    await db.query('select public.training_import_lease($1,true)',[lease])
    expect((await db.query<{training_import_lease:boolean}>('select public.training_import_lease($1)',[other])).rows[0].training_import_lease).toBe(true)
    await db.query('select public.training_commit($1,2,array[]::text[],true)',[op()])
    expect((await db.query('select * from public.training_records')).rows).toHaveLength(0)
    expect((await db.query<{revision:number}>('select revision from public.training_workspaces')).rows[0].revision).toBe(3)
    await expect(db.query('select public.training_commit($1,2,array[]::text[],false)',[op()])).rejects.toThrow('STALE')
  })
  it('stores, replaces and removes credentials through server-only functions',async()=>{
    await asUser(userA,'service_role')
    await db.query("select public.ai_secret($1,'save','synthetic-test-key-one','openai/gpt-4.1-mini')",[userA])
    expect((await db.query<{ai_secret:string}>("select public.ai_secret($1,'read',null,'openai/gpt-4.1-mini')",[userA])).rows[0].ai_secret).toBe('synthetic-test-key-one')
    await asUser(userA)
    const status=(await db.query<{ai_credential_status:any}>('select public.ai_credential_status()')).rows[0].ai_credential_status
    expect(status.configured).toBe(true);expect(JSON.stringify(status)).not.toContain('synthetic')
    await asUser(userB)
    expect((await db.query<{ai_credential_status:any}>('select public.ai_credential_status()')).rows[0].ai_credential_status.configured).toBe(false)
    await asUser(userA,'service_role')
    await db.query("select public.ai_secret($1,'save','synthetic-test-key-two','openai/gpt-4.1')",[userA])
    await db.query("select public.ai_secret($1,'remove')",[userA])
    expect((await db.query<{ai_secret:string|null}>("select public.ai_secret($1,'read')",[userA])).rows[0].ai_secret).toBeNull()
  })
  it('stores Groq keys with their model and never releases them for another provider or model',async()=>{
    await asUser(userA,'service_role')
    await db.query("select public.ai_secret($1,'save','synthetic-groq-key','groq/openai/gpt-oss-120b')",[userA])
    const read=async(model:string)=>(await db.query<{ai_secret:string|null}>("select public.ai_secret($1,'read',null,$2)",[userA,model])).rows[0].ai_secret
    expect(await read('groq/openai/gpt-oss-120b')).toBe('synthetic-groq-key')
    expect(await read('openai/gpt-4.1')).toBeNull()
    expect(await read('groq/openai/gpt-oss-20b')).toBeNull()
    await asUser(userA)
    const status=(await db.query<{ai_credential_status:any}>('select public.ai_credential_status()')).rows[0].ai_credential_status
    expect(status).toMatchObject({configured:true,provider:'groq',model:'groq/openai/gpt-oss-120b'})
    await asUser(userA,'service_role')
    await db.query("select public.ai_secret($1,'remove')",[userA])
  })
  it('leases AI requests, recovers completed results only for their owner and clears secrets on training deletion',async()=>{
    await asUser(userA,'service_role')
    await db.query("select public.ai_secret($1,'save','synthetic-test-key-final','openai/gpt-4.1-mini')",[userA])
    const request=op()
    expect((await db.query<{ai_job:any}>("select public.ai_job($1,$2,'start')",[userA,request])).rows[0].ai_job.state).toBe('started')
    expect((await db.query<{ai_job:any}>("select public.ai_job($1,$2,'start')",[userA,request])).rows[0].ai_job.state).toBe('unknown')
    await expect(db.query("select public.ai_job($1,$2,'start')",[userA,op()])).rejects.toThrow('AI_BUSY')
    await db.query("select public.ai_job($1,$2,'complete',$3)",[userA,request,JSON.stringify({result:'plan'})])
    await db.query("select public.ai_job($1,$2,'fail')",[userA,request])
    await asUser(userA)
    expect((await db.query<{ai_result:any}>('select public.ai_result($1)',[request])).rows[0].ai_result).toEqual({state:'completed',result:{result:'plan'}})
    await asUser(userB)
    expect((await db.query<{ai_result:any}>('select public.ai_result($1)',[request])).rows[0].ai_result).toBeNull()
    await asUser(userA)
    await db.query('select public.training_commit($1,3,array[]::text[],true)',[op()])
    expect((await db.query<{ai_credential_status:any}>('select public.ai_credential_status()')).rows[0].ai_credential_status.configured).toBe(false)
    expect((await db.query<{ai_result:any}>('select public.ai_result($1)',[request])).rows[0].ai_result).toBeNull()
  })

  it('pages and filters summaries without exposing other accounts or downloading streams',async()=>{
    await asUser(userB)
    const operation=op(),activity=(id:string,start:string)=>({id,start,source:'Strava',fingerprint:id,samples:[],sampleCount:1})
    const rows=[{key:'meta',value:{id:userB,schema:2,profile:{id:userB},order:{activities:['a','b']}}},
      {key:'activities/a',value:activity('a','2030-03-10T04:30:00.000Z')},
      {key:'activities/a/samples/000000',value:[{time:'2030-03-10T04:30:00Z'}]},
      {key:'activities/b',value:activity('b','2030-03-10T07:30:00.000Z')},
      {key:'sessions/s',value:{activityId:'a'}},
      {key:'imports/j',value:{id:'j',created:'2030-03-10T08:00:00Z',state:'interrupted'}}]
    await db.query('select public.training_stage($1,$2)',[operation,JSON.stringify(rows)])
    await db.query('select public.training_commit($1,0,array[]::text[],false)',[operation])
    const core=(await db.query<{key:string;value:any}>('select * from public.training_read_core()')).rows
    expect(core.map(r=>r.key).sort()).toEqual(['activities/a','imports/j','meta','sessions/s'])
    expect(core.find(r=>r.key==='meta')?.value.order.activities).toBeUndefined()
    const page=(await db.query<{p:any}>("select public.training_activity_page(0,20,'2030-03-10','2030-03-11','America/New_York') p")).rows[0].p
    expect(page.total).toBe(1);expect(page.items[0].id).toBe('b')
    const all=(await db.query<{p:any}>('select public.training_activity_page(1,1) p')).rows[0].p
    expect(all.total).toBe(2);expect(all.items[0].id).toBe('a')
    expect((await db.query<{p:any}>('select public.training_import_page(0,10) p')).rows[0].p.total).toBe(1)
    const update=op()
    await db.query('select public.training_stage($1,$2)',[update,JSON.stringify([{key:'sessions/s',value:{activityId:'b'}}])])
    await db.query('select public.training_commit($1,1,array[]::text[],false)',[update])
    const delta=(await db.query<{p:any}>("select public.training_core_delta(1,array['meta','sessions/s','activities/a','imports/j']) p")).rows[0].p
    expect(delta.deletes).toEqual(['activities/a'])
    expect(delta.puts.map((r:any)=>r.key).sort()).toEqual(['activities/b','sessions/s'])
    expect((await db.query<{p:any}>('select public.training_core_delta(-1001,array[]::text[]) p')).rows[0].p).toBeNull()
    await asUser(userA)
    expect((await db.query<{p:any}>('select public.training_activity_page() p')).rows[0].p.total).toBe(0)
    await asUser(null,'anon')
    await expect(db.query('select * from public.training_read_core()')).rejects.toThrow('permission denied')
  })

})
