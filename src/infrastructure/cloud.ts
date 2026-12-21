import type { SupabaseClient } from '@supabase/supabase-js'
import { addDays, localDate, newWorkspace, type Activity, type ImportJob, type Repository, type Sample, type Workspace } from '../domain/model'
import { encodeRecords, decodeRecords, diffRecords, type CloudRecord } from './cloud-records'

export interface CloudCache {
  cached(id:string):Promise<Workspace|null>
  cache(state:Workspace):Promise<void>
  get(id:string):Promise<Workspace>
}
export interface SyncStatus { state:'loading'|'saved'|'saving'|'offline'|'error'; message:string; lastSync?:string }
export interface CloudPage<T> { items:T[]; total:number }
export class SupabaseRepository implements Repository {
  private records:CloudRecord[]=[]
  private coreRecords:CloudRecord[]|null=null
  private rangeCache=new Map<string,Activity[]>()
  private loadedVersion=-1
  private snapshot:Workspace|null=null
  private closed=false
  private pending:{version:number;signature:string;operation:string}|null=null
  legacy:Workspace|null=null
  constructor(private client:SupabaseClient,private owner:string,private cache:CloudCache,
    private notify:(status:SyncStatus)=>void=()=>{},private selective=false){}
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
  private async rpc<T>(name:string,args:Record<string,unknown>):Promise<T>{
    await this.check()
    const {data,error}=await this.client.rpc(name,args)
    if(error)this.fail(error)
    return data as T
  }
  async activityPage(offset:number,limit:number,from:string|null=null,to:string|null=null,timezone='UTC'){
    return this.rpc<CloudPage<Activity>>('training_activity_page',{p_offset:offset,p_limit:limit,p_from:from,p_to:to,p_timezone:timezone})
  }
  async activityRange(from:string,to:string,timezone:string):Promise<Activity[]>{
    const version=this.loadedVersion,days:string[]=[]
    for(let d=from;d<to;d=addDays(d,1))days.push(d)
    const key=(d:string)=>`${version}:${timezone}:${d}`
    for(let i=0;i<days.length;){
      if(this.rangeCache.has(key(days[i]))){i++;continue}
      const start=i
      while(i<days.length&&!this.rangeCache.has(key(days[i])))i++
      const end=i<days.length?days[i]:to,items:Activity[]=[]
      for(let offset=0;;offset+=500){
        const page=await this.activityPage(offset,500,days[start],end,timezone);items.push(...page.items)
        if(offset+page.items.length>=page.total||!page.items.length)break
      }
      if(this.loadedVersion!==version)return this.activityRange(from,to,timezone)
      const grouped=new Map<string,Activity[]>()
      for(const a of items){const d=localDate(timezone,new Date(a.start));grouped.set(d,[...grouped.get(d)??[],a])}
      for(const d of days.slice(start,i))this.rangeCache.set(key(d),grouped.get(d)??[])
    }
    const result=days.flatMap(d=>this.rangeCache.get(key(d))??[])
    if(this.rangeCache.size>250)this.rangeCache=new Map([...this.rangeCache].slice(-180))
    return result
  }
  async importPage(offset:number,limit=10){return this.rpc<CloudPage<ImportJob>>('training_import_page',{p_offset:offset,p_limit:limit})}
  async importPosition(id:string){return this.rpc<number>('training_import_position',{p_id:id})}
  async lookupActivity(a:Activity){return this.rpc<Activity[]>('training_activity_lookup',{p_fingerprint:a.fingerprint,p_source:a.source,p_source_id:a.sourceId??null,p_start:a.start})}
  async activitySamples(id:string):Promise<Sample[]>{
    if(!/^[a-zA-Z0-9_-]+$/.test(id))throw new Error('Invalid activity identifier.')
    await this.check()
    const samples:Sample[]=[]
    for(let offset=0;;offset+=250){
      const {data,error}=await this.client.from('training_records').select('value').eq('user_id',this.owner)
        .gte('key',`activities/${id}/samples/`).lt('key',`activities/${id}/samples/\uffff`).order('key').range(offset,offset+249)
      if(error)this.fail(error)
      for(const row of data??[])samples.push(...row.value as Sample[])
      if((data?.length??0)<250)return samples
    }
  }
  async includeActivities(activities:Activity[]):Promise<Workspace>{
    await this.check()
    if(!this.snapshot)throw new Error('Refresh your workspace first.')
    const known=new Set(this.snapshot.activities.map(a=>a.id))
    const additions=activities.filter(a=>!known.has(a.id))
    if(!additions.length)return this.snapshot
    const head=await this.client.from('training_workspaces').select('revision').eq('user_id',this.owner).maybeSingle()
    if(head.error)this.fail(head.error)
    if(Number(head.data?.revision??0)!==this.loadedVersion)throw new Error('Your data changed on another device. Refresh before continuing.')
    const next={...this.snapshot,activities:[...this.snapshot.activities,...additions]}
    this.snapshot=next;this.records=encodeRecords(next,this.selective)
    return next
  }
  private async readRecords(id:string,core:boolean):Promise<CloudRecord[]>{
    const records:CloudRecord[]=[]
    for(let offset=0;;offset+=250){
      await this.check(id)
      const query=core?this.client.rpc('training_read_core').order('key').range(offset,offset+249):
        this.client.from('training_records').select('key,value').eq('user_id',id).order('key').range(offset,offset+249)
      const page=await query
      if(page.error)this.fail(page.error)
      records.push(...page.data??[])
      if((page.data?.length??0)<250)return records
    }
  }
  private coreProjection(records:CloudRecord[],state:Workspace):CloudRecord[]{
    const linked=new Set(state.sessions.map(s=>s.activityId).filter(Boolean))
    const active=new Set(state.imports.filter(j=>['queued','processing','interrupted'].includes(j.state)).map(j=>j.id))
    return records.filter(r=>{
      if(r.key.startsWith('activities/'))return !r.key.includes('/samples/')&&linked.has(r.key.slice(11))
      if(r.key.startsWith('imports/'))return active.has(r.key.slice(8))
      return true
    })
  }
  private async readCoreDelta():Promise<CloudRecord[]|null>{
    if(!this.coreRecords||this.loadedVersion<0)return null
    const delta=await this.rpc<{puts:CloudRecord[];deletes:string[]}|null>('training_core_delta',{
      p_since:this.loadedVersion,p_known:this.coreRecords.map(r=>r.key)
    })
    if(!delta)return null
    const records=new Map(this.coreRecords.map(r=>[r.key,r]))
    for(const key of delta.deletes)records.delete(key)
    for(const row of delta.puts)records.set(row.key,row)
    return [...records.values()]
  }
  async fullWorkspace():Promise<Workspace>{
    await this.check()
    for(let attempt=0;attempt<3;attempt++){
      const head=await this.client.from('training_workspaces').select('revision').eq('user_id',this.owner).maybeSingle()
      if(head.error)this.fail(head.error)
      const revision=Number(head.data?.revision??0),records=await this.readRecords(this.owner,false)
      const tail=await this.client.from('training_workspaces').select('revision').eq('user_id',this.owner).maybeSingle()
      if(tail.error)this.fail(tail.error)
      if(Number(tail.data?.revision??0)===revision)return decodeRecords(this.owner,revision,records)
    }
    throw new Error('Data changed during backup. Try again.')
  }
  async replace(state:Workspace,expected:number):Promise<Workspace>{
    const full=await this.fullWorkspace()
    if(full.version!==expected)throw new Error('Your data changed. Review the restore again.')
    this.records=encodeRecords(full,this.selective);this.snapshot=full;this.loadedVersion=expected
    try{await this.save(state,expected)}finally{this.loadedVersion=-1;this.snapshot=null;this.records=[]}
    return this.get(this.owner)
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
        const records=(this.selective?await this.readCoreDelta():null)??await this.readRecords(id,this.selective)
        const tail=await this.client.from('training_workspaces').select('revision').eq('user_id',id).maybeSingle()
        if(tail.error)this.fail(tail.error)
        if(Number(tail.data?.revision??0)!==revision)continue
        const state=decodeRecords(id,revision,records,this.selective)
        this.records=this.selective?encodeRecords(state,true):records
        if(this.selective)this.coreRecords=records
        this.loadedVersion=revision;this.snapshot=state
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
    const next=encodeRecords(state,this.selective),delta=diffRecords(this.records,next)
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
      let saved=decodeRecords(state.id,revision,next,this.selective)
      if(this.selective){
        // Keep uploaded streams on the server and exclude them from subsequent client diffs.
        saved={...saved,activities:saved.activities.map(a=>({...a,sampleCount:a.sampleCount??a.samples.length,samples:[]}))}
      }
      this.records=this.selective?encodeRecords(saved,true):next
      if(this.selective)this.coreRecords=this.coreProjection(this.records,saved)
      this.loadedVersion=revision;this.snapshot=saved;this.pending=null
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
    this.records=[];this.coreRecords=null;this.loadedVersion=-1;this.snapshot=null;this.legacy=null
    await this.cache.cache(newWorkspace(id))
  }
}
