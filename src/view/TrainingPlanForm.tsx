import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { addDays, localDate, type Workspace } from '../domain/model'
import { validateStart } from '../domain/planning'
import { eventPlanWeeks, firstWeekLimits, validateStructuredInput, type StructuredPlanInput } from '../domain/structured-planning'
import { duration, formatDate, Notice } from './ui'

const fields = [
  ['weeklyMinutes', 'Typical weekly cycling minutes', 2400],
  ['longestMinutes', 'Longest ride you regularly complete (minutes)', 900],
  ['demandingDays', 'Typical hard cycling days per week', 7],
  ['thresholdMinutes', 'Typical weekly tempo or threshold work (minutes)', 600],
  ['highMinutes', 'Typical weekly VO₂ or harder work (minutes)', 600]
] as const
type BaselineField = typeof fields[number][0]
type GoalSelection = StructuredPlanInput['goal'] | 'profile'
export function TrainingPlanForm({state,providerLabel,connected,onConnect,onGenerate,busy}:{
  state:Workspace;providerLabel:string;connected:boolean;onConnect:()=>void;busy:boolean
  onGenerate:(start:string,weeks:number,input?:StructuredPlanInput)=>Promise<void>
}){
  const {profile}=state, today=localDate(profile.timezone)
  const [goal,setGoal]=useState<GoalSelection>(profile.goal==='Improve FTP'?'ftp':'profile')
  const [start,setStart]=useState(today),[weeks,setWeeks]=useState(6)
  const [baseline,setBaseline]=useState<Record<BaselineField,string>>({
    weeklyMinutes:'',longestMinutes:'',demandingDays:'0',thresholdMinutes:'0',highMinutes:'0'
  })
  const [interrupted,setInterrupted]=useState(false),[consent,setConsent]=useState(false),[error,setError]=useState('')
  const [event,setEvent]=useState({date:'',distanceKm:'',elevationM:'',expectedMinutes:'',objective:'finish' as 'finish'|'target-time',terrain:''})
  const [eventMode,setEventMode]=useState(false),[target,setTarget]=useState('')
  const eventWeeks=goal==='gran-fondo'&&eventMode&&event.date>start?eventPlanWeeks(start,event.date):null
  const maximumWeeks=eventWeeks??12
  const input:StructuredPlanInput|undefined=goal==='profile'?undefined:{
    goal,
    baseline:{
      weeklyMinutes:Number(baseline.weeklyMinutes),longestMinutes:Number(baseline.longestMinutes),
      demandingDays:Number(baseline.demandingDays),thresholdMinutes:Number(baseline.thresholdMinutes),highMinutes:Number(baseline.highMinutes),
      interrupted
    },
    ...(goal==='gran-fondo'&&eventMode?{event:{...event,distanceKm:Number(event.distanceKm),
      elevationM:Number(event.elevationM),expectedMinutes:Number(event.expectedMinutes)}}:{}),
    ...(goal==='gran-fondo'&&!eventMode&&target.trim()?{enduranceTarget:target.trim()}:{})
  }
  const limits=input&&baseline.weeklyMinutes!==''&&baseline.longestMinutes!==''?firstWeekLimits(profile,input):null
  const submit=async(e:React.FormEvent)=>{
    e.preventDefault()
    if(busy||!consent||!connected)return
    setError('')
    try{
      validateStart(profile,start,weeks)
      if(input)validateStructuredInput(profile,start,weeks,input)
      await onGenerate(start,weeks,input)
    }catch(error){setError(error instanceof Error?error.message:String(error))}
  }
  return <form className="form-stack" onSubmit={submit}>
    <label>Training goal<select value={goal} onChange={e=>{
      const next=e.target.value as GoalSelection
      setGoal(next);setConsent(false);setWeeks(next==='gran-fondo'&&eventMode&&event.date>start?eventPlanWeeks(start,event.date):next==='profile'?8:6)
    }}>
      <option value="ftp">Improve FTP</option>
      <option value="gran-fondo">Gran fondo</option>
      {profile.goal!=='Improve FTP'&&<option value="profile">Profile goal · {profile.goal}</option>}
    </select></label>
    <label>Start date<input type="date" min={today} value={start} onChange={e=>{
      const date=e.target.value
      setStart(date)
      if(goal==='gran-fondo'&&eventMode&&date&&event.date>date)setWeeks(eventPlanWeeks(date,event.date))
    }} required/></label>
    {goal==='gran-fondo'&&<><label>Gran Fondo preparation<select value={eventMode?'event':'fitness'} onChange={e=>{
      const dated=e.target.value==='event';setEventMode(dated);setConsent(false);setWeeks(dated&&event.date>start?eventPlanWeeks(start,event.date):interrupted?3:6)
    }}><option value="fitness">Build Gran Fondo fitness</option><option value="event">Prepare for an event</option></select></label>
    {!eventMode&&<label>Endurance target (optional)<textarea value={target} maxLength={500} onChange={e=>setTarget(e.target.value)} placeholder="For example, ride four hours comfortably with steady pacing" rows={2}/></label>}</>}
    {goal==='gran-fondo'&&eventMode&&<div className="inset form-stack">
      <label>Event date<input type="date" min={addDays(start||today,1)} value={event.date} onChange={e=>{
        const date=e.target.value
        setEvent({...event,date});if(date>start)setWeeks(eventPlanWeeks(start,date))
      }} required/></label>
      <div className="form-grid">
        <label>Event distance (km)<input type="number" min="1" max="1000" step="any" value={event.distanceKm} onChange={e=>setEvent({...event,distanceKm:e.target.value})} required/></label>
        <label>Elevation gain (m)<input type="number" min="0" max="20000" value={event.elevationM} onChange={e=>setEvent({...event,elevationM:e.target.value})} required/></label>
        <label>Expected riding time (minutes)<input type="number" min="1" max="1440" value={event.expectedMinutes} onChange={e=>setEvent({...event,expectedMinutes:e.target.value})} required/></label>
        <label>Event objective<select value={event.objective} onChange={e=>setEvent({...event,objective:e.target.value==='target-time'?'target-time':'finish'})}><option value="finish">Finish comfortably</option><option value="target-time">Ride for a target time</option></select></label>
      </div>
      <label>Terrain and key climbs<textarea value={event.terrain} maxLength={500} rows={2} placeholder="For example, a 30-minute climb near the finish" onChange={e=>setEvent({...event,terrain:e.target.value})} required/></label>
      {Number(event.expectedMinutes)>profile.maxMinutes&&<small>Adjust your longest available slot in Profile if you can. The plan will use shorter rehearsals within your current {duration(profile.maxMinutes)} limit.</small>}
    </div>}
    <label>Duration (weeks)<input type="number" min="1" max={maximumWeeks} value={weeks||''} onChange={e=>setWeeks(Number(e.target.value))} required/></label>
    {eventWeeks!=null&&<small>{formatDate(event.date,{month:'long',day:'numeric',year:'numeric'})} event · {addDays(start,weeks*7)<event.date?'This block ends before the event. Review progress before generating the next block.':'The plan reserves event day.'}</small>}
    {input&&<div className="inset form-stack">
      <strong>Recent training baseline</strong>
      <small>Use a representative recent week. Enter zero if you haven’t been riding. {profile.ftp?`Workouts use your confirmed ${profile.ftp} W FTP.`:'Workouts use perceived effort (RPE).'}</small>
      <div className="form-grid">{fields.map(([name,label,max])=><label key={name}>{label}<input type="number" min="0" max={max} value={baseline[name]} onChange={e=>setBaseline({...baseline,[name]:e.target.value})} required/></label>)}</div>
      <label className="check"><input type="checkbox" checked={interrupted} onChange={e=>{
        setInterrupted(e.target.checked)
        if(e.target.checked&&(goal==='ftp'||(goal==='gran-fondo'&&!eventMode)))setWeeks(3)
      }}/> I’m returning from a training break</label>
      {limits&&<small>Week 1 limits · {duration(limits.minutes)} cycling · {duration(limits.longest)} longest ride · {limits.demandingDays} hard days · {limits.threshold} min tempo or threshold · {limits.high} min VO₂</small>}
    </div>}
    <div className="inset"><strong>Information shared with {providerLabel}</strong><p>{input?
      'Goal, optional event or endurance target, availability, experience, FTP, strength preferences, your confirmed training baseline and calendar time constraints. Ride files and sensor readings stay out of the request.':
      'Goal, availability, experience, FTP, strength preferences, profile notes, dates and up to 12 recent completed unlinked sessions. Imported activities and sensor data are excluded.'}</p></div>
    {!connected?<><Notice>A validated credential is required to generate a plan.</Notice><button type="button" className="secondary fit" onClick={onConnect}>Configure credential</button></>:<>
      <label className="check"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> I consent to sharing this information with {providerLabel}. Requests may incur charges.</label>
      <button className="primary fit" disabled={!consent||busy}><Sparkles size={16}/> {busy?'Generating…':'Generate preview'}</button>
    </>}
    {error&&<Notice kind="error">{error}</Notice>}
  </form>
}
