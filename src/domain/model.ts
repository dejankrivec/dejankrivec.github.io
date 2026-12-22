import type { PlanningMetadata, StructuredPlanInput, StructuredWorkout } from './structured-planning'
import type { FitTiming, PowerAnalysis } from './interval-power'
export type { AiProvider } from './ai-provider'

export type ProfileId = string
export const GOALS = ['Improve FTP','Improve endurance','Improve climbing','Improve general performance','Custom'] as const
export type Goal = typeof GOALS[number]
export type Kind = 'cycling' | 'strength' | 'recovery'
export type Status = 'planned' | 'completed' | 'skipped' | 'canceled'
export interface Preferences { upper: number; lower: number; reviewed: boolean }
export interface Profile {
  id: ProfileId; displayName?:string; gender: '' | 'male' | 'female'; age: number | null; weight: number | null;
  ftp: number | null; goal: Goal | ''; customGoal: string; sessionsPerWeek: number | null;
  hoursPerWeek: number | null; days: number[]; maxMinutes: number; notes: string;
  timezone: string; experience: 'beginner' | 'intermediate' | 'experienced';
  weekStart: 0 | 1; provider: 'openai' | 'openrouter' | 'groq'; model: string; preferences: Preferences
}
export interface Sample { time: string; watts?: number; heartRate?: number; cadence?: number; altitude?: number; distance?: number }
export interface Activity {
  id: string; fingerprint: string; source: string; sourceId?: string; sport: string;
  name?: string; tss?: number;
  sampleCount?: number;
  fitTiming?: FitTiming;
  start: string; sourceTimezone?: string; elapsed?: number; moving?: number; distance?: number;
  elevation?: number; averagePower?: number; averageHeartRate?: number; averageCadence?: number;
  samples: Sample[]; permissions: 'local-only' | 'cloud-no-ai'; filename: string
}
export interface Session {
  id: string; planId: string; date: string; timezone: string; title: string; purpose: string;
  kind: Kind; focus?: 'upper' | 'lower'; minutes: number; warmup: number; main: number;
  recovery: number; cooldown: number; intensity: string; rpe: number; ftp: number | null;
  status: Status; activityId?: string; instructions?:string
  workout?: StructuredWorkout
  actualRpe?: number
  modified?: boolean
  powerAnalysis?: PowerAnalysis
}
export interface Note { id: string; sessionId: string; text: string; updated: string }
export interface FtpEntry { watts: number; date: string }
export interface ImportFileResult { name: string; status: 'imported' | 'duplicate' | 'possible duplicate' | 'unsupported' | 'failed'; message: string; activityId?: string; batchIndex?:number }
export interface ImportJob { id: string; created: string; state: 'queued' | 'processing' | 'completed' | 'partially completed' | 'interrupted' | 'failed'; files: ImportFileResult[]; total: number; source?:string; doneIndexes?:number[]; manifest?:{name:string;size:number}[] }
export interface Proposal { id: string; version: number; noteId?: string; kind: 'plan' | 'adaptation'; explanation: string; sessions: Session[]; created: string; state: 'pending' | 'accepted' | 'canceled'; revisions: string[]; weeks?:number; requestId?:string; planning?:PlanningMetadata }
export interface AiRequest { id:string; kind:string; state:'processing'|'completed'|'failed'|'unknown'; date:string; context?:{calendarVersion:number;start?:string;weeks?:number;noteId?:string;challenge?:string; planningInput?:StructuredPlanInput} }
export interface Change { id: string; date: string; description: string; before: Session[]; after: Session[]; undone?: boolean }
export interface Workspace {
  schema: 2; id: ProfileId; version: number; calendarVersion:number; profile: Profile; activities: Activity[]; pendingDuplicates:Activity[];
  sessions: Session[]; notes: Note[]; ftpHistory: FtpEntry[]; imports: ImportJob[];
  proposals: Proposal[]; changes: Change[]; requests:AiRequest[]
}
export const uid = () => crypto.randomUUID()
export function newWorkspace(id: ProfileId, timezone = Intl.DateTimeFormat().resolvedOptions().timeZone): Workspace {
  return { schema:2,id,version:0,calendarVersion:0, profile:{id,gender:'',age:null,weight:null,ftp:null,goal:'',customGoal:'',
    sessionsPerWeek:null,hoursPerWeek:null,days:[],maxMinutes:90,notes:'',timezone,experience:'beginner',
    weekStart:1,provider:'openai',model:'openai/gpt-4.1-mini',preferences:{upper:0,lower:0,reviewed:false}},
    activities:[],sessions:[],notes:[],ftpHistory:[],imports:[],pendingDuplicates:[],proposals:[],changes:[],requests:[] }
}
export function profileErrors(p: Profile): string[] {
  const e: string[] = []
  if(p.displayName!==undefined && (typeof p.displayName!=='string'||p.displayName.length>80)) e.push('Display name must be at most 80 characters.')
  if (!['male','female'].includes(p.gender)) e.push('Choose a gender.')
  if (!Number.isInteger(p.age) || !p.age || p.age < 18 || p.age > 100) e.push('Age must be between 18 and 100.')
  if (!p.weight || !Number.isFinite(p.weight) || p.weight < 30 || p.weight > 250) e.push('Weight must be between 30 and 250 kg.')
  if (!GOALS.includes(p.goal as Goal)) e.push('Choose a training goal.')
  if (p.goal === 'Custom' && !p.customGoal.trim()) e.push('Describe your custom goal.')
  if (!p.sessionsPerWeek && !p.hoursPerWeek) e.push('Enter sessions or hours per week.')
  if (p.sessionsPerWeek != null && (!Number.isInteger(p.sessionsPerWeek) || p.sessionsPerWeek < 1 || p.sessionsPerWeek > 7)) e.push('Sessions must be between 1 and 7.')
  if (p.hoursPerWeek != null && (!Number.isFinite(p.hoursPerWeek) || p.hoursPerWeek < 0.25 || p.hoursPerWeek > 40)) e.push('Hours must be between 0.25 and 40.')
  if (!Number.isInteger(p.maxMinutes) || p.maxMinutes < 20 || p.maxMinutes > 480) e.push('Maximum duration must be 20–480 minutes.')
  if (p.ftp != null && (!Number.isFinite(p.ftp) || p.ftp < 50 || p.ftp > 700)) e.push('FTP must be 50–700 W.')
  try { new Intl.DateTimeFormat('en', {timeZone:p.timezone}).format() } catch { e.push('Enter a valid IANA timezone.') }
  if (new Set(p.days).size !== p.days.length || p.days.some(d=>!Number.isInteger(d)||d<0||d>6)) e.push('Choose valid training days.')
  if (p.sessionsPerWeek && p.days.length && p.days.length < p.sessionsPerWeek) e.push('Preferred days are fewer than requested sessions.')
  if (![p.preferences.upper,p.preferences.lower].every(n=>Number.isInteger(n)&&n>=0&&n<=7) || p.preferences.upper+p.preferences.lower>7) e.push('Strength preferences must total at most seven sessions.')
  if (p.sessionsPerWeek && p.preferences.upper+p.preferences.lower>=p.sessionsPerWeek) e.push('Leave at least one session for cycling.')
  if (p.hoursPerWeek && p.sessionsPerWeek && p.hoursPerWeek*60 < p.sessionsPerWeek*20) e.push('Weekly hours cannot fit the requested sessions.')
  return e
}
export function interpretNotes(text: string): Preferences {
  const number = '(one|two|three|four|five|six|seven|[1-7])'
  const values: Record<string,number> = {one:1,two:2,three:3,four:4,five:5,six:6,seven:7}
  const read = (part:string) => {
    const m=text.toLowerCase().match(new RegExp(number+'\\s+(?:'+part+')(?:[- ]body)?','i'))
    return m ? values[m[1]] ?? Number(m[1]) : 0
  }
  return {upper:read('upper'),lower:read('lower'),reviewed:false}
}
const dateFormats=new Map<string,Intl.DateTimeFormat>()
export function localDate(timezone: string, now = new Date()): string {
  let formatter=dateFormats.get(timezone)
  if(!formatter){formatter=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'});dateFormats.set(timezone,formatter)}
  const parts = formatter.formatToParts(now)
  const get=(k:string)=>parts.find(p=>p.type===k)!.value
  return get('year')+'-'+get('month')+'-'+get('day')
}
export function addDays(date:string, days:number):string {
  const d=new Date(date+'T12:00:00Z'); d.setUTCDate(d.getUTCDate()+days); return d.toISOString().slice(0,10)
}
export function dayOfWeek(date:string):number { return new Date(date+'T12:00:00Z').getUTCDay() }
export function weekOf(date:string,start:0|1=1):string { return addDays(date,-((dayOfWeek(date)-start+7)%7)) }
export function validDate(s:string):boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s+'T12:00:00Z')) && new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s
}
export interface Repository {
  get(id:ProfileId): Promise<Workspace>
  save(state:Workspace, expectedVersion:number): Promise<Workspace>
  delete(id:ProfileId): Promise<void>
}
