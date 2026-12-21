import { describe,it,expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { SupabaseRepository,type CloudCache } from '../src/infrastructure/cloud'
import { newWorkspace,type Workspace } from '../src/domain/model'
import { ready,session } from './helpers'

// Emulates Supabase transport failures and the server's compare-and-swap boundary.
// SQL permissions and transaction behavior are separately tested against PostgreSQL.
class Remote {
  rows=new Map<string,unknown>();revision=0;operations=new Map<string,number>();stage=new Map<string,Map<string,unknown>>()
  offline=false;lostCommit=false
  client(owner:string){
    const remote=this
    return {
      auth:{getSession:async()=>({data:{session:{user:{id:owner}}}})},
      from(table:string){
        const q:any={select:()=>q,eq:()=>q,order:()=>q,range:()=>q,maybeSingle:()=>q,
          then(resolve:any,reject:any){
            if(remote.offline)return Promise.reject(new TypeError('Failed to fetch')).then(resolve,reject)
            return Promise.resolve({error:null,data:table==='training_workspaces'?{revision:remote.revision}:[...remote.rows].map(([key,value])=>({key,value}))}).then(resolve,reject)
          }}
        return q
      },
      rpc:async(name:string,args:any)=>{
        if(remote.offline)return {error:{message:'Failed to fetch'},data:null}
        if(name==='training_stage'){
          const staged=remote.stage.get(args.p_operation)??new Map()
          for(const row of args.p_records)staged.set(row.key,structuredClone(row.value))
          remote.stage.set(args.p_operation,staged);return {error:null,data:null}
        }
        const previous=remote.operations.get(args.p_operation)
        if(previous)return {error:null,data:previous}
        if(args.p_expected!==remote.revision)return {error:{message:'STALE_WORKSPACE'},data:null}
        if(args.p_reset)remote.rows.clear()
        else{
          for(const key of args.p_deletes)remote.rows.delete(key)
          for(const [key,value] of remote.stage.get(args.p_operation)??[])remote.rows.set(key,value)
        }
        remote.revision++;remote.operations.set(args.p_operation,remote.revision)
        if(remote.lostCommit){remote.lostCommit=false;return {error:{message:'Failed to fetch'},data:null}}
        return {error:null,data:remote.revision}
      }
    } as unknown as SupabaseClient
  }
}
function cache(id:string):CloudCache{
  let saved:Workspace|null=null
  return {cached:async()=>structuredClone(saved),cache:async s=>{saved=structuredClone(s)},get:async()=>newWorkspace(id)}
}
describe('cross-device repository',()=>{
  it('shares data, rejects stale saves and retries a lost commit response exactly once',async()=>{
    const remote=new Remote(),seed=ready(),a=new SupabaseRepository(remote.client(seed.id),seed.id,cache(seed.id)),b=new SupabaseRepository(remote.client(seed.id),seed.id,cache(seed.id))
    await a.get(seed.id);await b.get(seed.id)
    const saved=await a.save(seed,0)
    expect(saved.version).toBe(1)
    await expect(b.save({...seed,profile:{...seed.profile,notes:'stale'}},0)).rejects.toThrow('another device')
    const second=await b.get(seed.id)
    expect(second.profile.age).toBe(30)
    remote.lostCommit=true
    const changed=await b.save({...second,sessions:[session('2030-01-01')]},1)
    expect(changed.version).toBe(2);expect(remote.revision).toBe(2)
    expect((await a.get(seed.id)).sessions).toHaveLength(1)
  })
  it('uses the account cache offline and rejects writes until the network returns',async()=>{
    const remote=new Remote(),seed=ready(),device=new SupabaseRepository(remote.client(seed.id),seed.id,cache(seed.id))
    await device.get(seed.id);await device.save(seed,0)
    remote.offline=true
    expect((await device.get(seed.id)).profile.age).toBe(30)
    await expect(device.save({...seed,version:1,profile:{...seed.profile,notes:'draft'}},1)).rejects.toThrow()
    remote.offline=false
    expect((await device.get(seed.id)).profile.notes).toBe('')
  })
  it('does not resurrect deleted records or run after sign-out',async()=>{
    const remote=new Remote(),seed=ready(),a=new SupabaseRepository(remote.client(seed.id),seed.id,cache(seed.id)),b=new SupabaseRepository(remote.client(seed.id),seed.id,cache(seed.id))
    await a.get(seed.id);await a.save(seed,0);const stale=await b.get(seed.id)
    await a.delete(seed.id)
    await expect(b.save(stale,stale.version)).rejects.toThrow('another device')
    expect((await b.get(seed.id)).sessions).toEqual([])
    b.dispose()
    await expect(b.get(seed.id)).rejects.toThrow('Sign in again')
  })
})
