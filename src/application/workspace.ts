import { localDate, uid, type Activity, type Sample, type AiProvider, type Profile, type ProfileId, type Repository, type Workspace, type Proposal, type AiRequest } from '../domain/model'
import { acceptPlan, buildPlan, recordChange, replacementScope, retainedSessions, validateStart } from '../domain/planning'
import { buildStructuredPlan, structuredPlanEnd, validateStructuredInput, type StructuredPlanInput } from '../domain/structured-planning'
import { acceptAdaptation, analyzeNote, buildAdaptation, generatePlan, generateStructuredPlan, saveNote } from './training'
import { activityDate, completeStrength, linkWorkout, requireRideLink } from '../domain/activity-calendar'
import { analyzeIntervalPower } from '../domain/interval-power'

export interface RideCompletionInput { note?:string; actualRpe?:number; modified?:boolean; confirmDifferentDate?:boolean }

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
  async reload(){
    const operation=this.queue.then(()=>this.open())
    this.queue=operation.catch(()=>{})
    return operation
  }
  includeActivities(activities:Activity[]):Promise<Workspace>{
    const operation=this.queue.then(async()=>{
      const repo=this.repo as Repository & {includeActivities:(a:Activity[])=>Promise<Workspace>}
      this.state=await repo.includeActivities(activities);this.notify(this.state);return this.state
    })
    this.queue=operation.catch(()=>{});return operation
  }
  replace(state:Workspace,expected:number):Promise<Workspace>{
    const operation=this.queue.then(async()=>{
      const repo=this.repo as Repository & {replace:(s:Workspace,v:number)=>Promise<Workspace>}
      this.state=await repo.replace(state,expected);this.notify(this.state);return this.state
    })
    this.queue=operation.catch(()=>{});return operation
  }
  async profile(p:Profile){
    return this.update(s=>({...s,profile:p}))
  }
  private async request<T>(kind:string,run:(id:string)=>Promise<T>,context?:AiRequest['context']):Promise<T>{
    return this.exclusive('veloflow-ai-'+this.id,()=>this.performRequest(kind,run,context))
  }
  private async performRequest<T>(kind:string,run:(id:string)=>Promise<T>,context?:AiRequest['context']):Promise<T>{
    const id=uid()
    await this.update(s=>({...s,requests:[...s.requests,{id,kind,state:'processing',date:new Date().toISOString(),context}]}))
    try{
      const result=await run(id)
      await this.update(s=>({...s,requests:s.requests.map(r=>r.id===id?{...r,state:'completed'}:r)}))
      return result
    }catch(e){
      await this.update(s=>({...s,requests:s.requests.map(r=>r.id===id?{...r,state:'failed'}:r)})).catch(()=>{})
      throw e
    }
  }
  async plan(key:string,start:string,weeks:number,input?:StructuredPlanInput){
    const snapshot=this.state
    if(!key)throw new Error('Configure and validate an AI credential first.')
    validateStart(snapshot.profile,start,weeks)
    if(input)validateStructuredInput(snapshot.profile,start,weeks,input)
    let requestId=''
    const result=await this.request('Plan generation',id=>{
      requestId=id
      return input?generateStructuredPlan(this.ai,key,snapshot,start,weeks,input,id):
        generatePlan(this.ai,key,snapshot.profile,start,weeks,new Date(),snapshot.sessions,id)
    },{calendarVersion:snapshot.calendarVersion,start,weeks,planningInput:input})
    const p:Proposal={id:uid(),version:snapshot.calendarVersion,kind:'plan',explanation:result.explanation,
      sessions:result.sessions,weeks,requestId,created:new Date().toISOString(),state:'pending',revisions:[start],
      ...('planning' in result?{planning:result.planning as Proposal['planning']}:{})}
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
  async note(sessionId:string,text:string,expectedText?:string){
    let id=''
    await this.update(s=>{
      if(expectedText!==undefined&&(s.notes.find(n=>n.sessionId===sessionId)?.text??'')!==expectedText)
        throw new Error('This note changed on another device. Your draft is kept here. Reopen the session to compare it with the saved note.')
      const r=saveNote(s,sessionId,text);id=r.note.id;return r.state
    })
    return id
  }
  async strength(sessionId:string,completed:boolean){
    return this.update(s=>completeStrength(s,sessionId,completed))
  }
  async completeRide(sessionId:string,activityId:string,input:RideCompletionInput,loadSamples:(id:string)=>Promise<Sample[]>){
    const snapshot=this.state
    const {session,activity}=requireRideLink(snapshot,sessionId,activityId)
    if(session.activityId)throw new Error('This workout already has a linked ride.')
    if(activityDate(activity,snapshot.profile.timezone)!==session.date&&!input.confirmDifferentDate){
      throw new Error('Confirm that you completed this workout on a different day.')
    }
    if(input.actualRpe!=null&&(!Number.isInteger(input.actualRpe)||input.actualRpe<1||input.actualRpe>10))throw new Error('Enter perceived effort from 1 to 10.')
    const samples=session.workout&&session.ftp&&activity.fitTiming?.laps.length?
      await loadSamples(activityId).catch(()=>null):[]
    const powerAnalysis=session.workout&&samples?analyzeIntervalPower(session,activity,samples):undefined
    return this.update(s=>{
      if(s.calendarVersion!==snapshot.calendarVersion)throw new Error('The calendar changed. Reopen the workout before saving.')
      const {activity:latest}=requireRideLink(s,sessionId,activityId)
      if(latest.fingerprint!==activity.fingerprint||JSON.stringify(latest.fitTiming)!==JSON.stringify(activity.fitTiming)){
        throw new Error('The imported ride changed. Review it again before saving.')
      }
      const linked=linkWorkout(s,sessionId,activityId,new Date(),{actualRpe:input.actualRpe,modified:input.modified,powerAnalysis})
      const note=input.note?.trim()
      if(!note)return linked
      const existing=s.notes.find(n=>n.sessionId===sessionId)?.text
      const combined=existing?.trim()?[existing,note].join('\n\n'):note
      if(combined.length>5000)throw new Error('The combined training note exceeds 5,000 characters. Shorten it before saving.')
      return saveNote(linked,sessionId,combined).state
    })
  }
  async refreshRideAnalysis(sessionId:string,loadSamples:(id:string)=>Promise<Sample[]>){
    const snapshot=this.state,session=snapshot.sessions.find(s=>s.id===sessionId)
    if(session?.kind!=='cycling'||session.status!=='completed'||!session.activityId||!session.workout){
      throw new Error('Link a ride to a structured cycling workout first.')
    }
    const {activity}=requireRideLink(snapshot,sessionId,session.activityId)
    const samples=session.ftp&&activity.fitTiming?.laps.length?await loadSamples(activity.id):[]
    const powerAnalysis=analyzeIntervalPower(session,activity,samples)
    return this.update(s=>{
      if(s.calendarVersion!==snapshot.calendarVersion)throw new Error('The workout changed. Reopen it before analyzing.')
      const {activity:latest}=requireRideLink(s,sessionId,activity.id)
      if(latest.fingerprint!==activity.fingerprint||JSON.stringify(latest.fitTiming)!==JSON.stringify(activity.fitTiming)){
        throw new Error('The imported ride changed. Reopen it before analyzing.')
      }
      return recordChange(s,s.sessions.map(item=>item.id===sessionId?{...item,powerAnalysis}:item),'Ride interval analysis updated')
    })
  }
  async suggestion(key:string,noteId:string,challenge='',previousId?:string){
    const snapshot=this.state,note=snapshot.notes.find(n=>n.id===noteId)
    if(!note)throw new Error('Save the note first.')
    let requestId=''
    const result=await this.request('Note analysis',id=>{requestId=id;return analyzeNote(this.ai,key,snapshot,note,challenge,id)},{calendarVersion:snapshot.calendarVersion,noteId,challenge})
    const p={...result,requestId}
    await this.update(s=>{
      const previous=s.proposals.find(x=>x.id===previousId)
      return {...s,...(previous?{proposals:[...s.proposals.map(x=>x.id===previousId?{...x,state:'canceled' as const}:x),{...p,revisions:[...previous.revisions,...p.revisions]}]}:{proposals:[...s.proposals,p]})}
    })
    return p
  }
  async recoverResult(requestId:string,raw:unknown){
    return this.update(s=>{
      if(s.proposals.some(p=>p.requestId===requestId))throw new Error('This result already has a proposal. Open Pending reviews.')
      const request=s.requests.find(r=>r.id===requestId),context=request?.context
      if(!context)throw new Error('The saved request has no recovery context. Generate a new preview.')
      let proposal:Proposal
      if(request.kind==='Plan generation'&&context.start&&context.weeks){
        const {start,weeks,planningInput}=context
        if(planningInput&&s.calendarVersion!==context.calendarVersion)throw new Error('Calendar changed. Generate a new plan preview.')
        validateStart(s.profile,start,weeks)
        const result=planningInput?
          buildStructuredPlan(s.profile,start,weeks,planningInput,raw,retainedSessions(s,start,structuredPlanEnd(start,weeks,planningInput))):
          buildPlan(s.profile,start,weeks,raw)
        proposal={id:uid(),kind:'plan',version:context.calendarVersion,explanation:result.explanation,sessions:result.sessions,weeks:context.weeks,
          state:'pending',created:new Date().toISOString(),revisions:[context.start],requestId,
          ...('planning' in result?{planning:result.planning as Proposal['planning']}:{})}
      }else{
        const note=s.notes.find(n=>n.id===context.noteId)
        if(!note)throw new Error('The original note is missing. Generate a new suggestion.')
        proposal={...buildAdaptation(s,note,raw,context.challenge),version:context.calendarVersion,requestId}
      }
      return {...s,proposals:[...s.proposals,proposal],requests:s.requests.map(r=>r.id===requestId?{...r,state:'completed'}:r)}
    })
  }
  async ftp(watts:number,applyFuture:boolean){
    if(!Number.isFinite(watts)||watts<50||watts>700)throw new Error('Enter FTP between 50 and 700 W.')
    return this.update(s=>{
      const today=localDate(s.profile.timezone)
      let next:Workspace={...s,calendarVersion:s.calendarVersion+1,profile:{...s.profile,ftp:watts},ftpHistory:[...s.ftpHistory,{watts,date:today}]}
      if(applyFuture){
        const sessions=s.sessions.map(x=>{
          if(x.status!=='planned'||x.date<today||x.kind!=='cycling')return x
          if(x.workout&&x.ftp)return {...x,ftp:watts}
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
