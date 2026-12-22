import { z } from 'zod'
import { GOALS, validDate, type ProfileId, type Workspace } from '../domain/model'
import { planningMetadataSchema, planInputSchema, structuredWorkoutSchema } from '../domain/structured-planning'
import { fitTimingSchema, powerAnalysisSchema } from '../domain/interval-power'
const str=z.string().max(10000), n=z.number().finite(), opt=n.optional(), id=z.string().min(1).max(200)
const profile=z.object({id:z.string().min(1).max(200),displayName:z.string().max(80).optional(),gender:z.enum(['','male','female']),age:n.nullable(),weight:n.nullable(),ftp:n.nullable(),
  goal:z.enum(['',...GOALS]),customGoal:str,sessionsPerWeek:n.nullable(),hoursPerWeek:n.nullable(),days:z.array(n).max(7),
  maxMinutes:n,notes:str,timezone:str,experience:z.enum(['beginner','intermediate','experienced']),weekStart:z.union([z.literal(0),z.literal(1)]),
  provider:z.enum(['openai','openrouter','groq']),model:z.enum(['openai/gpt-4.1-mini','openai/gpt-4.1','groq/openai/gpt-oss-120b','groq/openai/gpt-oss-20b']),
  preferences:z.object({upper:n,lower:n,reviewed:z.boolean()})})
const sample=z.object({time:str,watts:opt,heartRate:opt,cadence:opt,altitude:opt,distance:opt})
const activity=z.object({id,fingerprint:str,source:str,sourceId:str.optional(),sport:str,start:str,sourceTimezone:str.optional(),
  name:z.string().max(200).optional(),tss:z.number().finite().min(0).optional(),
  sampleCount:z.number().int().min(0).optional(),
  fitTiming:fitTimingSchema.optional(),
  elapsed:opt,moving:opt,distance:opt,elevation:opt,averagePower:opt,averageHeartRate:opt,averageCadence:opt,
  samples:z.array(sample).max(1000000),permissions:z.enum(['local-only','cloud-no-ai']),filename:str})
const session=z.object({id,planId:id,date:str,timezone:str,title:str,purpose:str,kind:z.enum(['cycling','strength','recovery']),
  focus:z.enum(['upper','lower']).optional(),minutes:n,warmup:n,main:n,recovery:n,cooldown:n,intensity:str,rpe:n,ftp:n.nullable(),
  status:z.enum(['planned','completed','skipped','canceled']),activityId:id.optional(),instructions:str.optional(),workout:structuredWorkoutSchema.optional(),
  actualRpe:z.number().int().min(1).max(10).optional(),modified:z.boolean().optional(),powerAnalysis:powerAnalysisSchema.optional()})
const job=z.object({id,created:str,state:z.enum(['queued','processing','completed','partially completed','interrupted','failed']),total:n,
  source:str.optional(),doneIndexes:z.array(n).optional(),manifest:z.array(z.object({name:str,size:n})).optional(),files:z.array(z.object({name:str,status:z.enum(['imported','duplicate','possible duplicate','unsupported','failed']),message:str,activityId:id.optional(),batchIndex:opt}))})
const proposal=z.object({id,version:n,noteId:id.optional(),kind:z.enum(['plan','adaptation']),explanation:str,sessions:z.array(session),created:str,
  state:z.enum(['pending','accepted','canceled']),revisions:z.array(str),weeks:opt,requestId:id.optional(),planning:planningMetadataSchema.optional()})
const workspace=z.object({schema:z.literal(2),id:z.string().min(1).max(200),version:n,calendarVersion:n,profile,
  activities:z.array(activity),pendingDuplicates:z.array(activity),sessions:z.array(session),
  notes:z.array(z.object({id,sessionId:id,text:str,updated:str})),ftpHistory:z.array(z.object({watts:n,date:str})),
  imports:z.array(job),proposals:z.array(proposal),changes:z.array(z.object({id,date:str,description:str,before:z.array(session),after:z.array(session),undone:z.boolean().optional()})),
  requests:z.array(z.object({id,kind:str,state:z.enum(['processing','completed','failed','unknown']),date:str,context:z.object({calendarVersion:n,start:str.optional(),weeks:opt,noteId:id.optional(),challenge:str.optional(),planningInput:planInputSchema.optional()}).optional()}))})
export function exportBackup(state:Workspace):string {
  // Parsing strips unknown fields, including any accidental credential properties.
  return JSON.stringify({format:'veloflow',schema:2,exported:new Date().toISOString(),workspace:workspace.parse(state)})
}
export function validateBackup(text:string,id:ProfileId):Workspace {
  if(text.length>150*1024*1024)throw new Error('Backup exceeds the 150 MB limit.')
  let raw:any
  try{raw=JSON.parse(text)}catch{throw new Error('This is not a valid JSON backup.')}
  if(raw?.format!=='veloflow'||![1,2].includes(raw.schema))throw new Error('Unsupported backup format or version.')
  if(raw.schema===1&&raw.workspace){
    raw.workspace={...raw.workspace,schema:2,calendarVersion:raw.workspace.calendarVersion??0,pendingDuplicates:raw.workspace.pendingDuplicates??[],
      changes:raw.workspace.changes??[],proposals:raw.workspace.proposals??[],requests:raw.workspace.requests??[]}
  }
  const parsed=workspace.safeParse(raw.workspace)
  if(!parsed.success)throw new Error('Backup contents are invalid or incomplete.')
  if(parsed.data.id!==id||parsed.data.profile.id!==id)throw new Error('This backup belongs to a different local profile.')
  try{new Intl.DateTimeFormat('en',{timeZone:parsed.data.profile.timezone}).format()}catch{throw new Error('Backup contains an invalid timezone.')}
  const ids=new Set<string>(), fingerprints=new Set<string>()
  for(const a of parsed.data.activities){
    if(ids.has(a.id)||fingerprints.has(a.fingerprint))throw new Error('Backup contains duplicate activities.')
    ids.add(a.id);fingerprints.add(a.fingerprint)
    if(!Number.isFinite(Date.parse(a.start)))throw new Error('Backup contains an invalid activity date.')
  }
  const sessionIds=new Set<string>()
  for(const s of parsed.data.sessions){
    if(sessionIds.has(s.id)||!validDate(s.date))throw new Error('Backup contains invalid sessions.')
    sessionIds.add(s.id)
  }
  return parsed.data as Workspace
}
