import { localDate, uid, type AiProvider, type Profile, type ProfileId, type Repository, type Workspace, type Proposal } from '../domain/model'
import { acceptPlan, recordChange, replacementScope } from '../domain/planning'
import { acceptAdaptation, analyzeNote, generatePlan, saveNote } from './training'

export type Exclusive = <T>(name:string,work:()=>Promise<T>)=>Promise<T>
export class WorkspaceService {
  private state!:Workspace
  private queue:Promise<unknown>=Promise.resolve()
  constructor(private repo:Repository,private ai:AiProvider,private id:ProfileId,private notify:(s:Workspace)=>void,
    private exclusive:Exclusive=async(_name,work)=>work()){}
  async open(){this.state=await this.repo.get(this.id);this.notify(this.state);return this.state}
  current(){return this.state}
  update(fn:(s:Workspace)=>Workspace):Promise<Workspace>{
    const operation=this.queue.then(async()=>{
      const next=fn(this.state)
      if(next.id!==this.id||next.profile.id!==this.id)throw new Error('Profile mismatch.')
      this.state=await this.repo.save(next,this.state.version);this.notify(this.state);return this.state
    })
    this.queue=operation.catch(()=>{})
    return operation
  }
  async reload(){await this.queue;return this.open()}
  async profile(p:Profile){
    return this.update(s=>({...s,profile:p}))
  }
  private async request<T>(kind:string,run:()=>Promise<T>):Promise<T>{
    return this.exclusive('veloflow-ai-'+this.id,()=>this.performRequest(kind,run))
  }
  private async performRequest<T>(kind:string,run:()=>Promise<T>):Promise<T>{
    const id=uid()
    await this.update(s=>({...s,requests:[...s.requests,{id,kind,state:'processing',date:new Date().toISOString()}]}))
    try{
      const result=await run()
      await this.update(s=>({...s,requests:s.requests.map(r=>r.id===id?{...r,state:'completed'}:r)}))
      return result
    }catch(e){
      await this.update(s=>({...s,requests:s.requests.map(r=>r.id===id?{...r,state:'failed'}:r)})).catch(()=>{})
      throw e
    }
  }
  async plan(key:string,start:string,weeks:number){
    const snapshot=this.state
    const result=await this.request('Plan generation',()=>generatePlan(this.ai,key,snapshot.profile,start,weeks,new Date(),snapshot.sessions))
    const p:Proposal={id:uid(),version:snapshot.calendarVersion,kind:'plan',explanation:result.explanation,
      sessions:result.sessions,weeks,created:new Date().toISOString(),state:'pending',revisions:[start]}
    await this.update(s=>({...s,proposals:[...s.proposals,p]}))
    return p
  }
  async accept(p:Proposal){
    return this.update(s=>{
      const stored=s.proposals.find(x=>x.id===p.id)
      if(!stored||stored.state!=='pending')throw new Error('This proposal is no longer pending.')
      return stored.kind==='plan'?acceptPlan(s,stored,stored.revisions[0]):acceptAdaptation(s,stored)
    })
  }
  async cancel(id:string){return this.update(s=>({...s,proposals:s.proposals.map(p=>p.id===id?{...p,state:'canceled'}:p)}))}
  async note(sessionId:string,text:string){
    let id=''
    await this.update(s=>{const r=saveNote(s,sessionId,text);id=r.note.id;return r.state})
    return id
  }
  async suggestion(key:string,noteId:string,challenge='',previousId?:string){
    const snapshot=this.state,note=snapshot.notes.find(n=>n.id===noteId)
    if(!note)throw new Error('Save the note first.')
    const p=await this.request('Note analysis',()=>analyzeNote(this.ai,key,snapshot,note,challenge))
    await this.update(s=>{
      const previous=s.proposals.find(x=>x.id===previousId)
      return {...s,...(previous?{proposals:[...s.proposals.map(x=>x.id===previousId?{...x,state:'canceled' as const}:x),{...p,revisions:[...previous.revisions,...p.revisions]}]}:{proposals:[...s.proposals,p]})}
    })
    return p
  }
  async ftp(watts:number,applyFuture:boolean){
    if(!Number.isFinite(watts)||watts<50||watts>700)throw new Error('Enter FTP between 50 and 700 W.')
    return this.update(s=>{
      const today=localDate(s.profile.timezone)
      let next:Workspace={...s,calendarVersion:s.calendarVersion+1,profile:{...s.profile,ftp:watts},ftpHistory:[...s.ftpHistory,{watts,date:today}]}
      if(applyFuture){
        const sessions=s.sessions.map(x=>{
          if(x.status!=='planned'||x.date<today||x.kind!=='cycling')return x
          const match=x.intensity.match(/\((\d+)% FTP\)/)
          return match?{...x,ftp:watts,intensity:Math.round(watts*Number(match[1])/100)+' W ('+match[1]+'% FTP)'}:x
        })
        next=recordChange(next,sessions,'Update future FTP targets')
      }
      return next
    })
  }
  scope(start:string){return replacementScope(this.state,start)}
}
