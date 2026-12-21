import { localDate, type Activity, type Session, type Workspace } from './model'
import { recordChange } from './planning'
import type { PowerAnalysis } from './interval-power'

export function activityDate(a:Activity,timezone:string):string {
  return localDate(timezone,new Date(a.start))
}
export function activityName(a:Activity):string {
  const file=a.filename.split('/').at(-1)?.replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ').trim()
  return a.name?.trim()|| (file&&!/^([a-z0-9]{16,}|\d+)$/i.test(file)?file:'Imported activity')
}
export function activitySeconds(a:Activity):number|undefined {
  return [a.moving,a.elapsed].find((n):n is number=>n!=null&&Number.isFinite(n)&&n>=0)
}
export function activitySource(a:Activity):'Strava'|'MyWhoosh'|undefined {
  const source=a.source.trim().toLowerCase()
  return source==='strava'?'Strava':source==='mywhoosh'?'MyWhoosh':undefined
}
export function calendarActivities(state:Workspace):Activity[] {
  const linked=new Set(state.sessions.filter(s=>s.status!=='canceled'&&s.activityId).map(s=>s.activityId))
  return state.activities.filter(a=>!linked.has(a.id)).sort((a,b)=>a.start.localeCompare(b.start))
}
export function matchScore(a:Activity,s:Session,timezone:string):number|null {
  if(s.status!=='planned'||s.activityId||activityDate(a,timezone)!==s.date)return null
  if(s.kind!=='cycling'||!canLinkRide(a))return null
  const seconds=activitySeconds(a)
  if(seconds==null||s.minutes<=0)return null
  const difference=Math.abs(seconds/60-s.minutes)
  if(difference>Math.max(10,s.minutes*.2))return null
  return difference+(isCyclingActivity(a)?0:10)
}
export function isCyclingActivity(activity:Activity):boolean {
  const sport=activity.sport.toLowerCase().replace(/[^a-z]/g,'')
  return ['cycling','biking','bike','ride','virtualride','virtualcycling','indoorcycling','indoorbike','roadcycling','mountainbiking','gravelcycling','bmx','cyclocross','ebiking'].includes(sport)
}
export function canLinkRide(activity:Activity):boolean {
  return isCyclingActivity(activity)||['','unknown'].includes(activity.sport.trim().toLowerCase())
}
export function canCompleteRide(session:Session,today:string):boolean {
  return session.kind==='cycling'&&session.status==='planned'&&!session.activityId&&session.date<=today
}
export function matchCandidates(state:Workspace,a:Activity,now=new Date()):Session[] {
  if(state.sessions.some(s=>s.activityId===a.id&&s.status!=='canceled'))return []
  const date=activityDate(a,state.profile.timezone)
  const today=localDate(state.profile.timezone,now)
  return state.sessions.filter(s=>canCompleteRide(s,today)&&s.date===date).map(s=>({s,score:matchScore(a,s,state.profile.timezone)}))
    .filter((x):x is {s:Session;score:number}=>x.score!==null)
    .sort((a,b)=>a.score-b.score||a.s.id.localeCompare(b.s.id)).map(x=>x.s)
}
export function requireRideLink(state:Workspace,sessionId:string,activityId:string,now=new Date()){
  const session=state.sessions.find(s=>s.id===sessionId)
  if(!session)throw new Error('Workout no longer exists.')
  const activity=state.activities.find(a=>a.id===activityId)
  if(!activity)throw new Error('Activity no longer exists.')
  if(state.sessions.some(s=>s.id!==sessionId&&s.status!=='canceled'&&s.activityId===activityId))throw new Error('This activity is already linked to another workout.')
  const today=localDate(state.profile.timezone,now)
  if(session.activityId!==activityId&&!canCompleteRide(session,today)){
    throw new Error('Link rides to planned cycling workouts dated today or earlier.')
  }
  if(session.kind!=='cycling'||!canLinkRide(activity)||activityDate(activity,state.profile.timezone)>today)throw new Error('Choose a cycling ride recorded today or earlier.')
  return {session,activity}
}
export interface RideResult {actualRpe?:number;modified?:boolean;powerAnalysis?:PowerAnalysis}
export function linkWorkout(state:Workspace,sessionId:string,activityId:string,now=new Date(),result?:RideResult):Workspace {
  const session=state.sessions.find(s=>s.id===sessionId)
  if(!session)throw new Error('Workout no longer exists.')
  if(activityId)requireRideLink(state,sessionId,activityId,now)
  if(session.activityId===activityId||(!session.activityId&&!activityId))return state
  const clear={activityId:undefined,actualRpe:undefined,modified:undefined,powerAnalysis:undefined}
  const sessions=state.sessions.map(s=>{
    if(s.id===sessionId)return activityId?{...s,...clear,...result,activityId,status:'completed' as const}:
      {...s,...clear,status:s.status==='completed'?'planned' as const:s.status}
    return activityId&&s.status==='canceled'&&s.activityId===activityId?{...s,...clear}:s
  })
  return recordChange(state,sessions,activityId?'Workout activity linked':'Workout activity unlinked')
}

export function completeStrength(state:Workspace,sessionId:string,completed:boolean,now=new Date()):Workspace {
  const session=state.sessions.find(s=>s.id===sessionId)
  if(!session||session.kind!=='strength')throw new Error('Strength workout no longer exists.')
  if(session.date>localDate(state.profile.timezone,now)||session.status==='canceled')throw new Error('Only current or past strength workouts can be completed.')
  if(completed===(session.status==='completed'))return state
  return recordChange(state,state.sessions.map(s=>s.id===sessionId?
    {...s,status:completed?'completed':'planned',...(!completed&&s.activityId?{activityId:undefined}: {})}:s),
    completed?'Strength workout completed':'Strength workout marked incomplete')
}
