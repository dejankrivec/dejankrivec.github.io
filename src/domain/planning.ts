import { addDays, dayOfWeek, localDate, profileErrors, uid, validDate, weekOf, type Profile, type Session, type Workspace, type Proposal } from './model'
import { z } from 'zod'

export const prescription = z.object({
  instructions:z.string().min(1).max(1000), title:z.string().min(1).max(100), purpose:z.string().min(1).max(500),
  kind:z.enum(['cycling','strength','recovery']), focus:z.enum(['upper','lower']).nullable(),
  warmup:z.number().int().min(0).max(60), main:z.number().int().min(1).max(480),
  recovery:z.number().int().min(0).max(60), cooldown:z.number().int().min(0).max(60),
  rpe:z.number().int().min(1).max(8), percent:z.number().int().min(0).max(120)
})
export const planResponse = z.object({ explanation:z.string().min(1).max(2000), weeks:z.array(z.object({sessions:z.array(prescription).min(1).max(7)})).min(1).max(12) })
export type Prescription = z.infer<typeof prescription>
export type PlanResponse = z.infer<typeof planResponse>
export const planJson = {
  type:'OBJECT', properties:{
    explanation:{type:'STRING'},
    weeks:{type:'ARRAY',items:{type:'OBJECT',properties:{
      sessions:{type:'ARRAY',items:{type:'OBJECT',properties:{
        instructions:{type:'STRING'},title:{type:'STRING'},purpose:{type:'STRING'},kind:{type:'STRING',enum:['cycling','strength','recovery']},
        focus:{type:'STRING',enum:['upper','lower','none']},warmup:{type:'INTEGER'},main:{type:'INTEGER'},
        recovery:{type:'INTEGER'},cooldown:{type:'INTEGER'},rpe:{type:'INTEGER'},percent:{type:'INTEGER'}
      },required:['instructions','title','purpose','kind','focus','warmup','main','recovery','cooldown','rpe','percent']}}
    },required:['sessions']}}
  },required:['explanation','weeks']
}
export function normalizePlan(raw:unknown):PlanResponse {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid plan response.')
  const obj=raw as {weeks?:{sessions?:{focus?:string}[]}[]}
  const normalized={...obj,weeks:obj.weeks?.map(w=>({...w,sessions:w.sessions?.map(s=>({...s,focus:s.focus==='none'?null:s.focus}))}))}
  const result=planResponse.safeParse(normalized)
  if (!result.success) throw new Error('The provider returned an invalid plan. Please retry.')
  return result.data
}
export function validateStart(p:Profile, start:string, weeks:number, now=new Date()) {
  const errors=profileErrors(p)
  if(errors.length) throw new Error(errors.join(' '))
  if(!validDate(start) || start<localDate(p.timezone,now)) throw new Error('Start date must be today or later in your timezone.')
  if(!Number.isInteger(weeks)||weeks<1||weeks>12) throw new Error('Choose 1–12 weeks.')
  if(!p.preferences.reviewed) throw new Error('Review your planning preferences first.')
}
function hard(s:Pick<Session,'kind'|'rpe'>):boolean { return s.kind==='cycling' && s.rpe>=7 }
function adjacentSafe(a:Session,b:Session):boolean {
  if(addDays(a.date,1)!==b.date) return true
  return !(hard(a)&&hard(b)) && !(a.kind==='strength'&&a.focus==='lower'&&hard(b)) && !(hard(a)&&b.kind==='strength'&&b.focus==='lower')
}
function fitsWeek(candidate:Session,others:Session[],p:Profile):boolean {
  const first=weekOf(candidate.date,p.weekStart), last=addDays(first,7)
  const week=others.filter(s=>s.date>=first&&s.date<last)
  return (!p.sessionsPerWeek||week.length+1<=p.sessionsPerWeek)&&
    (!p.hoursPerWeek||week.reduce((n,s)=>n+s.minutes,0)+candidate.minutes<=p.hoursPerWeek*60)
}
function compatible(candidate:Session, others:Session[]):boolean {
  return others.every(o=>o.date!==candidate.date && adjacentSafe(o,candidate) && adjacentSafe(candidate,o))
}
export function buildPlan(p:Profile, start:string, weeks:number, raw:unknown, now=new Date()):{sessions:Session[];explanation:string} {
  validateStart(p,start,weeks,now)
  const plan=normalizePlan(raw)
  if(plan.weeks.length!==weeks) throw new Error('The plan has an unexpected number of weeks.')
  const planId=uid(), sessions:Session[]=[]
  const loads:number[]=[]
  for(let w=0;w<weeks;w++){
    const items=plan.weeks[w].sessions
    if(items.length>6) throw new Error('Include at least one rest day per week.')
    const load=items.reduce((a,s)=>a+(s.warmup+s.main+s.recovery+s.cooldown)*s.rpe,0)
    if(w>0&&load>Math.max(...loads.slice(-3))*1.2) throw new Error('Weekly loading increases too quickly. Retry generation.')
    if((w+1)%4===0&&load>Math.max(...loads.slice(-3))*.85) throw new Error('Every fourth week must reduce training load. Retry generation.')
    loads.push(load)
    const sum=items.reduce((a,s)=>a+s.warmup+s.main+s.recovery+s.cooldown,0)
    if(p.sessionsPerWeek && items.length>p.sessionsPerWeek) throw new Error('Plan exceeds weekly sessions.')
    if(p.hoursPerWeek && sum>p.hoursPerWeek*60) throw new Error('Plan exceeds weekly hours.')
    if(items.filter(s=>s.kind==='strength'&&s.focus==='upper').length!==p.preferences.upper ||
       items.filter(s=>s.kind==='strength'&&s.focus==='lower').length!==p.preferences.lower) throw new Error('Plan does not match strength preferences.')
    const batch=items.map(s=>{
      const minutes=s.warmup+s.main+s.recovery+s.cooldown
      if(minutes<20 || minutes>p.maxMinutes || (s.kind==='strength'&&!s.focus) || (s.kind!=='strength'&&s.focus) || (s.kind!=='cycling'&&s.percent!==0)||(!p.ftp&&s.percent!==0)||(s.percent>=95&&s.rpe<7)) throw new Error('Plan violates session constraints.')
      return {id:uid(),planId,date:start,timezone:p.timezone,title:s.title,purpose:s.purpose,kind:s.kind,focus:s.focus??undefined,
        minutes,warmup:s.warmup,main:s.main,recovery:s.recovery,cooldown:s.cooldown,instructions:s.instructions,
        intensity:s.kind==='cycling'&&p.ftp&&s.percent ? Math.round(p.ftp*s.percent/100)+' W ('+s.percent+'% FTP)' : 'RPE '+s.rpe,
        rpe:s.rpe,ftp:p.ftp,status:'planned' as const} satisfies Session
    })
    // Search the seven-day window, favoring earlier dates. Backtrack for recovery.
    const place=(index:number, placed:Session[]):Session[]|null=>{
      if(index===batch.length) return placed
      for(let d=0;d<7;d++){
        const date=addDays(start,w*7+d)
        if(p.days.length&&!p.days.includes(dayOfWeek(date))) continue
        const candidate={...batch[index],date}
        if(!compatible(candidate,[...sessions,...placed])||!fitsWeek(candidate,[...sessions,...placed],p)) continue
        const found=place(index+1,[...placed,candidate]); if(found) return found
      }
      return null
    }
    const placed=place(0,[])
    if(!placed) throw new Error('Training days and recovery constraints conflict. Adjust availability or retry.')
    sessions.push(...placed)
  }
  if(weeks>=3&&!loads.some((load,i)=>i>0&&(i+1)%4!==0&&load>loads[0]))
    throw new Error('The plan needs progressive loading. Retry generation.')
  return {sessions:sessions.sort((a,b)=>a.date.localeCompare(b.date)),explanation:plan.explanation}
}
export function replacementScope(state:Workspace,start:string) {
  const affected=state.sessions.filter(s=>s.status!=='completed'&&s.date>=start)
  return {count:affected.length,from:start,through:affected.map(s=>s.date).sort().at(-1)??start}
}
export function acceptPlan(state:Workspace, proposal:Proposal, start:string):Workspace {
  validateStart(state.profile,start,1)
  if(proposal.version!==state.calendarVersion || proposal.state!=='pending') throw new Error('Calendar changed. Refresh the preview before accepting.')
  if(proposal.sessions.some(s=>s.date<start)) throw new Error('Invalid replacement dates.')
  const before=state.sessions
  const after=[...before.filter(s=>!(s.status!=='completed'&&s.date>=start)),...proposal.sessions]
  return {...state,calendarVersion:state.calendarVersion+1,sessions:after,proposals:state.proposals.map(p=>p.id===proposal.id?{...p,state:'accepted'}:p),
    changes:[...state.changes,{id:uid(),date:new Date().toISOString(),description:'Training plan replacement',before,after}]}
}
export function reschedule(state:Workspace,id:string,date:string,now=new Date()):{sessions:Session[]; moved:Session[]} {
  const p=state.profile, today=localDate(p.timezone,now), target=state.sessions.find(s=>s.id===id)
  if(!target||target.status!=='planned') throw new Error('Only planned sessions can be moved.')
  if(!validDate(date)||date<today) throw new Error('Choose today or a future date.')
  if(p.days.length&&!p.days.includes(dayOfWeek(date))) throw new Error('Choose a preferred training day or update availability.')
  const following=state.sessions.filter(s=>s.status==='planned'&&s.id!==id&&s.date>=target.date).sort((a,b)=>a.date.localeCompare(b.date))
  const ids=new Set([id,...following.map(s=>s.id)])
  const fixed=state.sessions.filter(s=>!ids.has(s.id)&&['planned','completed'].includes(s.status))
  if(fixed.some(s=>s.status==='planned'&&s.date>=date&&s.date<target.date)) throw new Error('The move would change session order. Choose a later date.')
  const targetWeek=weekOf(date,p.weekStart)
  const inWeek=fixed.filter(s=>s.date>=targetWeek&&s.date<addDays(targetWeek,7))
  if((p.sessionsPerWeek&&inWeek.length+1>p.sessionsPerWeek)||(p.hoursPerWeek&&inWeek.reduce((n,s)=>n+s.minutes,0)+target.minutes>p.hoursPerWeek*60))
    throw new Error('The target week exceeds availability. Choose another date.')
  const moved=[{...target,date}]
  if(!compatible(moved[0],fixed)) throw new Error('The requested date conflicts with another session. Choose another date.')
  let cursor=date
  for(const s of following){
    let candidate:Session|null=null
    for(let d=1;d<=90;d++){
      const next=addDays(cursor,d)
      if(p.days.length&&!p.days.includes(dayOfWeek(next))) continue
      const attempt={...s,date:next}
      const week=weekOf(next,p.weekStart)
      const sameWeek=[...fixed,...moved].filter(x=>x.date>=week&&x.date<addDays(week,7))
      if(p.sessionsPerWeek&&sameWeek.length>=p.sessionsPerWeek) continue
      if(p.hoursPerWeek&&sameWeek.reduce((n,x)=>n+x.minutes,0)+s.minutes>p.hoursPerWeek*60) continue
      if(compatible(attempt,[...fixed,...moved])) {candidate=attempt;break}
    }
    if(!candidate) throw new Error('Recovery or availability prevents scheduling. Choose a different date or update availability.')
    moved.push(candidate);cursor=candidate.date
  }
  const map=new Map(moved.map(s=>[s.id,s]))
  return {sessions:state.sessions.map(s=>map.get(s.id)??s),moved:moved.filter(s=>state.sessions.find(old=>old.id===s.id)?.date!==s.date)}
}
export function recordChange(state:Workspace,sessions:Session[],description:string):Workspace {
  return {...state,calendarVersion:state.calendarVersion+1,sessions,changes:[...state.changes,{id:uid(),date:new Date().toISOString(),description,before:state.sessions,after:sessions}]}
}
export function undoChange(state:Workspace,id:string):Workspace {
  const c=state.changes.find(x=>x.id===id)
  if(!c||c.undone||JSON.stringify(state.sessions)!==JSON.stringify(c.after)) throw new Error('Later calendar changes prevent undo.')
  return {...state,calendarVersion:state.calendarVersion+1,sessions:c.before,changes:state.changes.map(x=>x.id===id?{...x,undone:true}:x)}
}
export function ftpAssessment(state:Workspace,now=new Date()):{watts:number;confidence:'moderate';evidence:string[]}|null {
  const cutoff=now.getTime()-42*86400000
  const efforts:{watts:number;activity:string;day:string}[]=[]
  for(const a of state.activities){
    if(!/cycl|ride|bik/i.test(a.sport)||Date.parse(a.start)<cutoff||Date.parse(a.start)>now.getTime()) continue
    const samples=a.samples.filter(s=>s.watts!=null&&s.watts>=0&&s.watts<=2000).sort((x,y)=>x.time.localeCompare(y.time))
    // Require near-contiguous 20-minute data, at most 5 seconds between samples.
    let left=0, sum=0, best=0
    for(let right=0;right<samples.length;right++){
      const t=Date.parse(samples[right].time)
      if(right && t-Date.parse(samples[right-1].time)>5000){left=right;sum=0}
      sum+=samples[right].watts!
      while(left<right&&t-Date.parse(samples[left].time)>1200000){sum-=samples[left].watts!;left++}
      if(t-Date.parse(samples[left].time)>=1195000 && right-left>=239 && right-left<=1200) best=Math.max(best,sum/(right-left+1))
    }
    if(best>=60&&best<=740) efforts.push({watts:Math.round(best*.95),activity:a.filename,day:a.start.slice(0,10)})
  }
  efforts.sort((a,b)=>b.watts-a.watts)
  const distinct=efforts.filter((e,i)=>efforts.findIndex(x=>x.day===e.day)===i)
  if(distinct.length<2)return null
  return {watts:distinct[1].watts,confidence:'moderate',evidence:distinct.slice(0,2).map(e=>e.activity+' · '+e.watts+' W estimate')}
}
