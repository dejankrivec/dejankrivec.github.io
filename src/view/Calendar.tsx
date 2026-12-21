import { useState } from 'react'
import { ChevronLeft, ChevronRight, CalendarDays } from 'lucide-react'
import { addDays, dayOfWeek, localDate, weekOf, type Session, type Workspace } from '../domain/model'
import { DAYS, duration, formatDate, KindIcon, Pill } from './ui'
export function Calendar({state,onSession,compact=false}:{state:Workspace;onSession:(s:Session)=>void;compact?:boolean}){
  const today=localDate(state.profile.timezone)
  const [anchor,setAnchor]=useState(today),[view,setView]=useState<'week'|'month'>('week')
  const first=view==='week'?weekOf(anchor,state.profile.weekStart):weekOf(anchor.slice(0,7)+'-01',state.profile.weekStart)
  const monthEnd=()=>{const d=new Date(anchor.slice(0,7)+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+1);return d.toISOString().slice(0,10)}
  const count=view==='week'?7:Math.ceil((Math.round((Date.parse(monthEnd())-Date.parse(first))/86400000))/7)*7
  const days=Array.from({length:count},(_,i)=>addDays(first,i))
  const shift=(n:number)=>{
    if(view==='week')setAnchor(addDays(anchor,n*7))
    else{const d=new Date(anchor.slice(0,7)+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);setAnchor(d.toISOString().slice(0,10))}
  }
  return <section className={'panel calendar '+(compact?'compact':'')}>
    <div className="calendar-head"><div className="section-title"><h2><CalendarDays size={20}/> Training calendar</h2><p>{view==='week'?formatDate(first)+' – '+formatDate(addDays(first,6))+' · '+first.slice(0,4):formatDate(anchor,{month:'long',year:'numeric'})}</p></div>
      <div className="calendar-controls"><div className="segmented"><button className={view==='week'?'active':''} onClick={()=>setView('week')}>Week</button><button className={view==='month'?'active':''} onClick={()=>setView('month')}>Month</button></div>
      <button className="small-btn" onClick={()=>setAnchor(today)}>Today</button><button className="icon-btn" aria-label="Previous period" onClick={()=>shift(-1)}><ChevronLeft size={18}/></button><button className="icon-btn" aria-label="Next period" onClick={()=>shift(1)}><ChevronRight size={18}/></button></div>
    </div>
    <div className="calendar-scroll"><div className="calendar-grid">{days.slice(0,7).map(d=><div className="day-label" key={'label'+d}>{DAYS[dayOfWeek(d)].slice(0,3)}</div>)}
      {days.map(d=><div key={d} className={'calendar-day '+(d===today?'today ':'')+(view==='month'&&!d.startsWith(anchor.slice(0,7))?'outside':'')}>
        <div className="date-num">{Number(d.slice(-2))}</div>
        {state.sessions.filter(s=>s.date===d&&s.status!=='canceled').map(s=><button key={s.id} className={'session-chip '+s.kind} onClick={()=>onSession(s)}><span><KindIcon kind={s.kind} size={14}/> {s.kind}</span><strong>{s.title}</strong><small>{duration(s.minutes)} · {s.status}</small></button>)}
        {d===today&&!state.sessions.some(s=>s.date===d&&s.status!=='canceled')&&<span className="today-label">Today</span>}
      </div>)}
    </div></div>
    <div className="calendar-legend"><span><i className="legend cycling"/> Cycling</span><span><i className="legend strength"/> Strength</span><span><i className="legend recovery"/> Recovery</span></div>
  </section>
}
export function SessionDetails({session,state,onClose,onMove,onStatus,onNote,onAnalyze,onLink,onUndo}:{session:Session;state:Workspace;onClose:()=>void;
  onMove:(date:string)=>Promise<void>;onStatus:(status:Session['status'])=>Promise<void>;onNote:(text:string)=>Promise<void>;onAnalyze:()=>Promise<void>;onLink:(id:string)=>Promise<void>;onUndo:()=>Promise<void>}){
  const [date,setDate]=useState(session.date),[note,setNote]=useState(state.notes.find(n=>n.sessionId===session.id)?.text??''),[link,setLink]=useState(session.activityId??''),[error,setError]=useState('')
  const run=async(f:()=>Promise<void>)=>{try{setError('');await f()}catch(e){setError(e instanceof Error?e.message:String(e))}}
  return <div className="form-stack">
    <div className="detail-meta"><Pill tone={session.kind}><KindIcon kind={session.kind}/> {session.kind}</Pill><Pill>{session.status}</Pill><Pill>{formatDate(session.date,{weekday:'long',month:'short',day:'numeric'})}</Pill></div>
    <p>{session.purpose}</p>{session.instructions&&<p>{session.instructions}</p>}<div className="detail-grid">{[['Duration',duration(session.minutes)],['Intensity',session.intensity],['Warm-up',session.warmup+' min'],['Main work',session.main+' min'],['Recovery',session.recovery+' min'],['Cool-down',session.cooldown+' min']].map(([a,b])=><div key={a}><small>{a}</small><strong>{b}</strong></div>)}</div>
    {session.status==='planned'&&<form className="inline-form" onSubmit={e=>{e.preventDefault();run(()=>onMove(date))}}><label>Move to date<input type="date" min={localDate(state.profile.timezone)} value={date} onChange={e=>setDate(e.target.value)} required/></label><button className="secondary">Preview move</button></form>}
    <label>Session status<select value={session.status} onChange={e=>run(()=>onStatus(e.target.value as Session['status']))}>{['planned','completed','skipped','canceled'].map(s=><option key={s}>{s}</option>)}</select></label>
    <label>Link an imported activity<select value={link} onChange={e=>{setLink(e.target.value);run(()=>onLink(e.target.value))}}><option value="">None</option>{state.activities.map(a=><option value={a.id} key={a.id}>{a.filename} · {a.start.slice(0,10)}</option>)}</select></label>
    <label>Training note<textarea rows={4} value={note} maxLength={5000} onChange={e=>{const text=e.target.value;setNote(text);run(()=>onNote(text))}}/><small>Saved as you type.</small></label>
    <button className="secondary fit" disabled={!note.trim()} onClick={()=>run(onAnalyze)}>Analyze note</button>
    {state.changes.some(c=>!c.undone)&&<button className="text-btn fit" onClick={()=>run(onUndo)}>Undo latest calendar change</button>}
    {error&&<p role="alert" className="error-text">{error}</p>}
    <button className="primary fit" onClick={onClose}>Done</button>
  </div>
}
