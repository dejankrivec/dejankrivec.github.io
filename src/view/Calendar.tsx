import { useState, useEffect, useRef } from 'react'
import { ChevronLeft, ChevronRight, CalendarDays, Flag } from 'lucide-react'
import { addDays, dayOfWeek, localDate, weekOf, type Activity, type Session, type Workspace } from '../domain/model'
import { activityDate, activityName, activitySeconds, activitySource, calendarActivities, canCompleteRide, canLinkRide } from '../domain/activity-calendar'
import { DAYS, duration, formatDate, KindIcon, Pill } from './ui'
import { useCloudQuery } from './useCloudQuery'
import { workoutTargets } from '../domain/structured-planning'
import { IntervalPower } from './IntervalPower'
export function SourceFlag({activity}:{activity:Activity}){
  const source=activitySource(activity)
  return source?<span className={'source-flag '+source.toLowerCase()}><Flag size={12} aria-hidden="true"/>{source}</span>:null
}
export function ActivityMetrics({activity}:{activity:Activity}){
  const seconds=activitySeconds(activity)
  return <><small>{seconds==null?'Duration unavailable':duration(Math.round(seconds/60))}{activity.tss!=null?' · '+Math.round(activity.tss)+' TSS':''}</small><SourceFlag activity={activity}/></>
}
export function Calendar({state,onSession,onActivity,loadRange,queryVersion=state.version,compact=false}:{state:Workspace;onSession:(s:Session)=>void;onActivity:(a:Activity)=>void;loadRange?:(from:string,to:string,timezone:string)=>Promise<Activity[]>;queryVersion?:number;compact?:boolean}){
  const today=localDate(state.profile.timezone)
  const [anchor,setAnchor]=useState(today),[view,setView]=useState<'week'|'month'>('week')
  const first=view==='week'?weekOf(anchor,state.profile.weekStart):weekOf(anchor.slice(0,7)+'-01',state.profile.weekStart)
  const monthEnd=()=>{const d=new Date(anchor.slice(0,7)+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+1);return d.toISOString().slice(0,10)}
  const count=view==='week'?7:Math.ceil((Math.round((Date.parse(monthEnd())-Date.parse(first))/86400000))/7)*7
  const days=Array.from({length:count},(_,i)=>addDays(first,i))
  const from=view==='week'?addDays(first,-7):first,to=view==='week'?addDays(first,14):addDays(first,count)
  const query=useCloudQuery(loadRange?`${queryVersion}:${state.profile.timezone}:${from}:${to}`:null,()=>loadRange!(from,to,state.profile.timezone))
  const activities=new Map(state.activities.map(a=>[a.id,a]))
  for(const a of query.data??[])if(!activities.has(a.id))activities.set(a.id,a)
  const activitiesByDate=new Map<string,Activity[]>()
  for(const a of calendarActivities({...state,activities:[...activities.values()]})){
    const date=activityDate(a,state.profile.timezone)
    activitiesByDate.set(date,[...activitiesByDate.get(date)??[],a])
  }
  const shift=(n:number)=>{
    if(view==='week')setAnchor(addDays(anchor,n*7))
    else{const d=new Date(anchor.slice(0,7)+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);setAnchor(d.toISOString().slice(0,10))}
  }
  return <section className={'panel calendar '+(compact?'compact':'')}>
    <div className="calendar-head"><div className="section-title"><h2><CalendarDays size={20}/> Training calendar</h2><p>{view==='week'?formatDate(first)+' – '+formatDate(addDays(first,6))+' · '+first.slice(0,4):formatDate(anchor,{month:'long',year:'numeric'})}</p></div>
      <div className="calendar-controls"><div className="segmented"><button className={view==='week'?'active':''} onClick={()=>setView('week')}>Week</button><button className={view==='month'?'active':''} onClick={()=>setView('month')}>Month</button></div>
      <button className="small-btn" onClick={()=>setAnchor(today)}>Today</button><button className="icon-btn" aria-label="Previous period" onClick={()=>shift(-1)}><ChevronLeft size={18}/></button><button className="icon-btn" aria-label="Next period" onClick={()=>shift(1)}><ChevronRight size={18}/></button></div>
    </div>
    {query.error&&<p role="alert" className="error-text">Calendar activities could not be loaded. {query.error}</p>}
    {loadRange&&!query.data&&!query.error&&<small role="status">Loading calendar activities…</small>}
    <div className="calendar-scroll"><div className="calendar-grid">{days.slice(0,7).map(d=><div className="day-label" key={'label'+d}>{DAYS[dayOfWeek(d)].slice(0,3)}</div>)}
      {days.map(d=><div key={d} className={'calendar-day '+(d===today?'today ':'')+(view==='month'&&!d.startsWith(anchor.slice(0,7))?'outside':'')}>
        <div className="date-num">{Number(d.slice(-2))}</div>
        {state.sessions.filter(s=>s.date===d&&s.status!=='canceled').map(s=>{const a=state.activities.find(a=>a.id===s.activityId);return <button key={s.id} className={'session-chip '+s.kind} onClick={()=>onSession(s)}>{!a&&<span><KindIcon kind={s.kind} size={14}/> {s.kind}</span>}<strong>{s.title}</strong>{a?<ActivityMetrics activity={a}/>:<small>{duration(s.minutes)} · {s.status}</small>}</button>})}
        {activitiesByDate.get(d)?.map(a=><button key={a.id} className="session-chip imported" onClick={()=>onActivity(a)}><strong>{activityName(a)}</strong><ActivityMetrics activity={a}/></button>)}
        {d===today&&!state.sessions.some(s=>s.date===d&&s.status!=='canceled')&&!activitiesByDate.has(d)&&<span className="today-label">Today</span>}
      </div>)}
    </div></div>
    <div className="calendar-legend"><span><i className="legend cycling"/> Cycling</span><span><i className="legend strength"/> Strength</span><span><i className="legend recovery"/> Recovery</span></div>
  </section>
}
export function SessionDetails({session,state,activityOptions,optionPage=1,optionTotal=0,onOptionPage,onClose,onMove,onStatus,onNote,onAnalyze,onLink,onImport,onUndo,onStrength,onAnalyzePower,draft}:{session:Session;state:Workspace;onClose:()=>void;
  activityOptions?:Activity[];optionPage?:number;optionTotal?:number;onOptionPage?:(page:number)=>void;
  onMove:(date:string)=>Promise<void>;onStatus:(status:Session['status'])=>Promise<void>;onNote:(text:string,expected:string)=>Promise<void>;onAnalyze:()=>Promise<void>;onLink:(id:string,activity?:Activity)=>Promise<void>;onUndo:()=>Promise<void>;
  onImport:()=>void;
  onStrength?:(completed:boolean)=>Promise<void>;
  onAnalyzePower?:()=>Promise<void>;
  draft?:{load:()=>Promise<string|null>;save:(text:string)=>Promise<unknown>;clear:()=>Promise<unknown>}}){
  const [date,setDate]=useState(session.date),[note,setNote]=useState(state.notes.find(n=>n.sessionId===session.id)?.text??''),[link,setLink]=useState(session.activityId??''),[error,setError]=useState('')
  const [noteStatus,setNoteStatus]=useState('Saved to account')
  const [chosen,setChosen]=useState<Activity|undefined>()
  const [working,setWorking]=useState(false)
  const today=localDate(state.profile.timezone), canUpload=canCompleteRide(session,today)
  const linkedRide=state.activities.find(a=>a.id===session.activityId)
  const options=[...new Map([...state.activities,...activityOptions??[],...chosen?[chosen]:[]].map(a=>[a.id,a])).values()]
  const base=useRef(note),current=useRef(note),timer=useRef<ReturnType<typeof setTimeout>|null>(null),saving=useRef<Promise<void>|null>(null)
  useEffect(()=>{
    let active=true
    void draft?.load().then(text=>{
      if(active&&text!=null&&current.current===base.current){current.current=text;setNote(text);setNoteStatus('Draft on this device. Review before saving.')}
    }).catch(()=>{if(active)setError('The local draft could not be loaded.')})
    return()=>{active=false;if(timer.current)clearTimeout(timer.current)}
  },[session.id])
  const save=async()=>{
    if(timer.current)clearTimeout(timer.current)
    if(saving.current)await saving.current
    const text=current.current
    if(text===base.current)return
    const operation=(async()=>{
      setNoteStatus('Saving…')
      await onNote(text,base.current)
      base.current=text
      if(current.current===text){await draft?.clear();setNoteStatus('Saved to account')}
    })()
    saving.current=operation
    try{await operation}catch(e){setNoteStatus('Draft saved on this device. Cloud save failed.');throw e}
    finally{saving.current=null}
  }
  const run=async(f:()=>Promise<void>)=>{try{setError('');await f()}catch(e){setError(e instanceof Error?e.message:String(e))}}
  const saveThen=async(f:()=>Promise<void>|void)=>{
    setWorking(true)
    try{await save();await f()}finally{setWorking(false)}
  }
  return <div className="form-stack">
    <div className="detail-meta"><Pill tone={session.kind}><KindIcon kind={session.kind}/> {session.kind}</Pill><Pill>{session.status}</Pill><Pill>{formatDate(session.date,{weekday:'long',month:'short',day:'numeric'})}</Pill></div>
    <p>{session.purpose}</p>{session.instructions&&<p>{session.instructions}</p>}<div className="detail-grid">{[['Duration',duration(session.minutes)],['Intensity',session.intensity],['Warm-up',session.warmup+' min'],['Main work',session.main+' min'],['Recovery',session.recovery+' min'],['Cool-down',session.cooldown+' min']].map(([a,b])=><div key={a}><small>{a}</small><strong>{b}</strong></div>)}</div>
    {session.workout&&<div className="inset"><strong>Workout steps</strong><ol>{workoutTargets(session.workout,session.ftp).map((target,index)=><li key={index}>{target}</li>)}</ol></div>}
    {session.status==='planned'&&<form className="inline-form" onSubmit={e=>{e.preventDefault();run(()=>onMove(date))}}><label>Move to date<input type="date" min={localDate(state.profile.timezone)} value={date} onChange={e=>setDate(e.target.value)} required/></label><button className="secondary">Preview move</button></form>}
    {session.kind==='strength'&&session.date<=today&&session.status!=='canceled'&&onStrength&&
      <button className="secondary fit" disabled={working} onClick={()=>run(()=>saveThen(()=>onStrength(session.status!=='completed')))}>{session.status==='completed'?'Mark incomplete':'Mark complete'}</button>}
    {session.kind!=='strength'&&!session.activityId&&<label>Session status<select value={session.status} onChange={e=>run(()=>onStatus(e.target.value as Session['status']))}>{['planned','completed','skipped','canceled'].map(s=><option key={s} disabled={s==='completed'&&session.date>today}>{s}</option>)}</select></label>}
    {canUpload&&<>
      <button className="secondary fit" disabled={working} onClick={()=>run(()=>saveThen(onImport))}>Import completed ride</button>
      <label>Link an imported ride<select value={link} onChange={e=>{setLink(e.target.value);setChosen(options.find(a=>a.id===e.target.value))}}><option value="">Select a ride</option>{options.filter(a=>canLinkRide(a)&&activityDate(a,state.profile.timezone)<=today&&!state.sessions.some(s=>s.activityId===a.id&&s.status!=='canceled')).map(a=><option value={a.id} key={a.id}>{activityName(a)} · {activityDate(a,state.profile.timezone)}</option>)}</select></label>
      {optionTotal>20&&onOptionPage&&<div className="button-row"><button className="small-btn" disabled={optionPage===1} onClick={()=>onOptionPage(optionPage-1)}>Previous activities</button><small>Page {optionPage}</small><button className="small-btn" disabled={optionPage*20>=optionTotal} onClick={()=>onOptionPage(optionPage+1)}>Next activities</button></div>}
      {link&&chosen&&<button className="secondary fit" disabled={working} onClick={()=>run(()=>saveThen(()=>onLink(link,chosen)))}>Review ride link</button>}
    </>}
    {session.kind==='cycling'&&session.activityId&&<>
      {linkedRide&&<div className="inset"><strong>{activityName(linkedRide)}</strong><p>{activityDate(linkedRide,state.profile.timezone)}</p><ActivityMetrics activity={linkedRide}/></div>}
      {session.actualRpe!=null&&<p>Reported effort {session.actualRpe}/10</p>}
      {session.modified&&!session.powerAnalysis&&<p>Modified by rider</p>}
      {session.powerAnalysis?.activityId===session.activityId&&<IntervalPower analysis={session.powerAnalysis} modified={session.modified}/>}
      {session.workout&&onAnalyzePower&&(!session.powerAnalysis||session.powerAnalysis.reason==='no-laps'&&!!linkedRide?.fitTiming?.laps.length)&&
        <button className="secondary fit" disabled={working} onClick={()=>run(()=>saveThen(onAnalyzePower))}>Analyze interval power</button>}
      <button className="secondary fit" disabled={working} onClick={()=>run(async()=>{await saveThen(()=>onLink(''));setLink('');setChosen(undefined)})}>Unlink ride</button>
    </>}
    <label>Training note<textarea rows={4} value={note} maxLength={5000} onChange={e=>{
      const text=e.target.value;current.current=text;setNote(text);setNoteStatus('Saving draft…')
      void run(async()=>{await draft?.save(text);if(current.current===text)setNoteStatus('Draft on this device')})
      if(timer.current)clearTimeout(timer.current)
      timer.current=setTimeout(()=>{void run(save)},700)
    }}/><small>{noteStatus}</small></label>
    <button className="secondary fit" onClick={()=>run(save)}>Save note to account</button>
    {note!==base.current&&<small>Saved version for comparison — {state.notes.find(n=>n.sessionId===session.id)?.text||'No note saved'}</small>}
    <button className="secondary fit" disabled={!note.trim()} onClick={()=>run(async()=>{await save();await onAnalyze()})}>Analyze note</button>
    {state.changes.some(c=>!c.undone)&&<button className="text-btn fit" onClick={()=>run(onUndo)}>Undo latest calendar change</button>}
    {error&&<p role="alert" className="error-text">{error}</p>}
    <button className="primary fit" onClick={onClose}>Done</button>
  </div>
}
