import { localDate, type Activity, type Session, type Workspace } from './model'
import { recordChange } from './planning'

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
  return scoreCompatible(a,s)
}
function scoreCompatible(a:Activity,s:Session):number|null {
  const sport=a.sport.toLowerCase().replace(/[^a-z]/g,'')
  const cycling=['cycling','biking','bike','ride','virtualride','virtualcycling','indoorcycling','indoorbike','roadcycling','mountainbiking','gravelcycling'].includes(sport)
  const strength=['strength','strengthtraining','weighttraining','weights','workout'].includes(sport)
  const unknown=!sport||sport==='unknown'
  if(!unknown&&!(s.kind==='cycling'&&cycling)&&!(s.kind==='strength'&&strength))return null
  const seconds=activitySeconds(a)
  if(seconds==null||s.minutes<=0)return null
  const difference=Math.abs(seconds/60-s.minutes)
  if(difference>Math.max(10,s.minutes*.2))return null
  return difference+(unknown?10:0)
}
export function matchCandidates(state:Workspace,a:Activity):Session[] {
  if(state.sessions.some(s=>s.activityId===a.id&&s.status!=='canceled'))return []
  const date=activityDate(a,state.profile.timezone)
  return state.sessions.filter(s=>s.status==='planned'&&!s.activityId&&s.date===date).map(s=>({s,score:scoreCompatible(a,s)}))
    .filter((x):x is {s:Session;score:number}=>x.score!==null)
    .sort((a,b)=>a.score-b.score||a.s.id.localeCompare(b.s.id)).map(x=>x.s)
}
export function linkWorkout(state:Workspace,sessionId:string,activityId:string):Workspace {
  const session=state.sessions.find(s=>s.id===sessionId)
  if(!session)throw new Error('Workout no longer exists.')
  if(activityId){
    if(!state.activities.some(a=>a.id===activityId))throw new Error('Activity no longer exists.')
    if(state.sessions.some(s=>s.id!==sessionId&&s.status!=='canceled'&&s.activityId===activityId))throw new Error('This activity is already linked to another workout.')
    if(session.status!=='planned'&&session.activityId!==activityId)throw new Error('Only planned workouts can be linked.')
  }
  if(session.activityId===activityId||(!session.activityId&&!activityId))return state
  return recordChange(state,state.sessions.map(s=>s.id===sessionId?{...s,activityId:activityId||undefined,status:activityId?'completed':s.status==='completed'?'planned':s.status}:activityId&&s.status==='canceled'&&s.activityId===activityId?{...s,activityId:undefined}:s),activityId?'Workout activity linked':'Workout activity unlinked')
}
