import type { SupabaseClient } from '@supabase/supabase-js'
import { newWorkspace, type Repository, type Workspace } from '../domain/model'
import { encodeRecords, decodeRecords, diffRecords, type CloudRecord } from './cloud-records'

export interface CloudCache {
  cached(id:string):Promise<Workspace|null>
  cache(state:Workspace):Promise<void>
  get(id:string):Promise<Workspace>
}
export interface SyncStatus { state:'loading'|'saved'|'saving'|'offline'|'error'; message:string; lastSync?:string }
export class SupabaseRepository implements Repository {
  private records:CloudRecord[]=[]
  private loadedVersion=-1
  private snapshot:Workspace|null=null
  private closed=false
  private pending:{version:number;signature:string;operation:string}|null=null
  legacy:Workspace|null=null
  constructor(private client:SupabaseClient,private owner:string,private cache:CloudCache,
    private notify:(status:SyncStatus)=>void=()=>{}){}
  dispose(){this.closed=true}
  private async check(id=this.owner){
    const {data}=await this.client.auth.getSession()
    if(this.closed||id!==this.owner||data.session?.user.id!==this.owner)throw new Error('Sign in again before accessing training data.')
  }
  private fail(error:unknown):never {
    const message=String((error as {message?:string})?.message??error)
    if(message.includes('STALE_WORKSPACE'))throw new Error('Your data changed on another device. Refresh and review your changes before saving again.')
    if(/training_|schema cache|does not exist/i.test(message))throw new Error('Cloud storage is not configured. Apply the Supabase migration before using this version.')
    throw new Error(message)
  }
  async get(id:string):Promise<Workspace>{
    await this.check(id)
    try{
      // Revision checks prevent mixing pages from different saves.
      for(let attempt=0;attempt<3;attempt++){
        const head=await this.client.from('training_workspaces').select('revision').eq('user_id',id).maybeSingle()
        if(head.error)this.fail(head.error)
        const revision=Number(head.data?.revision??0)
        if(revision===this.loadedVersion){
          const cached=this.snapshot??decodeRecords(id,revision,this.records)
          this.notify({state:'saved',message:'All changes saved',lastSync:new Date().toISOString()});return cached
        }
        const records:CloudRecord[]=[]
        for(let offset=0;;offset+=250){
          await this.check(id)
          const page=await this.client.from('training_records').select('key,value').eq('user_id',id).order('key').range(offset,offset+249)
          if(page.error)this.fail(page.error)
          records.push(...page.data)
          if(page.data.length<250)break
        }
        const tail=await this.client.from('training_workspaces').select('revision').eq('user_id',id).maybeSingle()
        if(tail.error)this.fail(tail.error)
        if(Number(tail.data?.revision??0)!==revision)continue
        const state=decodeRecords(id,revision,records)
        this.records=records;this.loadedVersion=revision;this.snapshot=state
        const local=await this.cache.get(id).catch(()=>newWorkspace(id))
        this.legacy=local.version>0?local:null
        let cached=true
        await this.cache.cache(state).catch(()=>{cached=false})
        this.notify({state:'saved',message:cached?'All changes saved':'Cloud data loaded. The device cache is unavailable.',lastSync:new Date().toISOString()})
        return state
      }
      throw new Error('Data is changing on another device. Try refreshing again.')
    }catch(error){
      // Only a transport failure can use cached data. Permissions/configuration errors stay visible.
      if(error instanceof TypeError||/Failed to fetch|NetworkError|network request failed/i.test(String((error as Error).message))){
        const cached=await this.cache.cached(id).catch(()=>null)
        this.notify({state:'offline',message:'Offline. Cached data is available. Changes need a connection.'})
        if(cached)return cached
      }
      this.notify({state:'error',message:String((error as Error).message)})
      return this.fail(error)
    }
  }
  async save(state:Workspace,expectedVersion:number):Promise<Workspace>{
    await this.check(state.id)
    this.notify({state:'saving',message:'Saving changes…'})
    if(this.loadedVersion!==expectedVersion)throw new Error('Refresh your workspace before saving.')
    const next=encodeRecords(state),delta=diffRecords(this.records,next)
    const signature=JSON.stringify(delta)
    const operation=this.pending?.version===expectedVersion&&this.pending.signature===signature?this.pending.operation:crypto.randomUUID()
    this.pending={version:expectedVersion,signature,operation}
    try{
      let batch:CloudRecord[]=[],bytes=0
      const stage=async()=>{
        if(!batch.length)return
        await this.check()
        const {error}=await this.client.rpc('training_stage',{p_operation:operation,p_records:batch})
        if(error)this.fail(error);batch=[];bytes=0
      }
      for(const row of delta.puts){
        const size=new TextEncoder().encode(JSON.stringify(row)).length
        if(size>900000)throw new Error('A training record exceeds the cloud upload limit. Export a backup and reduce its size.')
        if(batch.length>=50||bytes+size>900000)await stage()
        batch.push(row);bytes+=size
      }
      await stage();await this.check()
      // Safe to retry a lost response using this same operation ID.
      let response=await this.client.rpc('training_commit',{p_operation:operation,p_expected:expectedVersion,p_deletes:delta.deletes,p_reset:false})
      if(response.error&&/fetch|network/i.test(response.error.message)){
        await this.check()
        response=await this.client.rpc('training_commit',{p_operation:operation,p_expected:expectedVersion,p_deletes:delta.deletes,p_reset:false})
      }
      if(response.error)this.fail(response.error)
      const revision=Number(response.data)
      if(revision!==expectedVersion+1)throw new Error('Save outcome requires a refresh. Your records remain on the server.')
      const saved=decodeRecords(state.id,revision,next)
      this.records=next;this.loadedVersion=revision;this.snapshot=saved;this.pending=null
      await this.cache.cache(saved).catch(()=>{})
      this.notify({state:'saved',message:'All changes saved',lastSync:new Date().toISOString()})
      return saved
    }catch(e){
      await this.client.rpc('training_abort',{p_operation:operation}).then(()=>{},()=>{})
      this.notify({state:'error',message:String((e as Error).message)});return this.fail(e)
    }
  }
  async delete(id:string):Promise<void>{
    await this.check(id)
    const operation=crypto.randomUUID()
    const {error}=await this.client.rpc('training_commit',{p_operation:operation,p_expected:this.loadedVersion,p_deletes:[],p_reset:true})
    if(error)this.fail(error)
    this.records=[];this.loadedVersion=-1;this.snapshot=null;this.legacy=null
    await this.cache.cache(newWorkspace(id))
  }
}
