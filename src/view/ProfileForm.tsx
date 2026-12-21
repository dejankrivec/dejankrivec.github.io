import { useState, useRef } from 'react'
import { GOALS, interpretNotes, profileErrors, type Profile, type Goal } from '../domain/model'
import { DAYS, Notice } from './ui'
import { Save, Sparkles } from 'lucide-react'
export function ProfileForm({profile,onSave}:{profile:Profile;onSave:(p:Profile,expected:Profile)=>Promise<void>}){
  const baseline=useRef(profile)
  const [p,setP]=useState(profile),[errors,setErrors]=useState<string[]>([]),[saved,setSaved]=useState(false),[busy,setBusy]=useState(false)
  const set=<K extends keyof Profile>(k:K,v:Profile[K])=>{setP(old=>({...old,[k]:v}));setSaved(false)}
  const number=(v:string)=>v===''?null:Number(v)
  const submit=async(e:React.FormEvent)=>{
    e.preventDefault();const issues=profileErrors(p)
    if(!p.preferences.reviewed)issues.push('Review the planning preferences before saving.')
    setErrors(issues);if(issues.length)return
    setBusy(true);try{await onSave(p,baseline.current);setSaved(true)}catch(e){setErrors([String(e)])}finally{setBusy(false)}
  }
  return <form onSubmit={submit} className="form-stack">
    <section className="panel form-section"><div className="section-title"><h2>Personal details</h2><p>Used to tailor your training workspace.</p></div>
      <div className="form-grid">
        <label>Display name<input value={p.displayName??''} maxLength={80} autoComplete="nickname" onChange={e=>set('displayName',e.target.value)}/><small>Shown on your dashboard. Leave blank to use your email.</small></label>
        <label>Gender<select value={p.gender} onChange={e=>set('gender',e.target.value as Profile['gender'])}><option value="">Select gender</option><option value="male">Male</option><option value="female">Female</option></select></label>
        <label>Age<input type="number" min="18" max="100" value={p.age??''} onChange={e=>set('age',number(e.target.value))}/></label>
        <label>Weight (kg)<input type="number" min="30" max="250" step="0.1" value={p.weight??''} onChange={e=>set('weight',number(e.target.value))}/></label>
        <label>Current FTP (W, optional)<input type="number" min="50" max="700" value={p.ftp??''} disabled={profile.ftp!=null} onChange={e=>set('ftp',number(e.target.value))}/>{profile.ftp!=null&&<small>Use the dashboard FTP review to change this value.</small>}</label>
      </div>
    </section>
    <section className="panel form-section"><div className="section-title"><h2>Training preferences</h2><p>Set the limits your plan should follow.</p></div>
      <div className="form-grid">
        <label>Training goal<select value={p.goal} onChange={e=>set('goal',e.target.value as Goal)}><option value="">Select a goal</option>{GOALS.map(g=><option key={g}>{g}</option>)}</select></label>
        <label>Training experience<select value={p.experience} onChange={e=>set('experience',e.target.value as Profile['experience'])}>{['beginner','intermediate','experienced'].map(x=><option key={x} value={x}>{x[0].toUpperCase()+x.slice(1)}</option>)}</select></label>
        {p.goal==='Custom'&&<label className="full">Custom goal<input value={p.customGoal} onChange={e=>set('customGoal',e.target.value)} maxLength={500}/></label>}
        <label>Sessions per week<input type="number" min="1" max="7" value={p.sessionsPerWeek??''} onChange={e=>set('sessionsPerWeek',number(e.target.value))}/></label>
        <label>Hours per week<input type="number" min=".25" max="40" step=".25" value={p.hoursPerWeek??''} onChange={e=>set('hoursPerWeek',number(e.target.value))}/></label>
        <label>Maximum session (minutes)<input type="number" min="20" max="480" value={p.maxMinutes} onChange={e=>set('maxMinutes',Number(e.target.value))}/></label>
        <label>Timezone<input value={p.timezone} onChange={e=>set('timezone',e.target.value)} placeholder="Europe/Ljubljana"/></label>
      </div>
      <fieldset><legend>Preferred training days</legend><div className="day-picker">{[1,2,3,4,5,6,0].map(d=><button type="button" className={p.days.includes(d)?'selected':''} aria-pressed={p.days.includes(d)} key={d} onClick={()=>set('days',p.days.includes(d)?p.days.filter(x=>x!==d):[...p.days,d])}>{DAYS[d].slice(0,3)}</button>)}</div><small>Leave empty for any day.</small></fieldset>
      <label>Week starts on<select value={p.weekStart} onChange={e=>set('weekStart',Number(e.target.value) as 0|1)}><option value="1">Monday</option><option value="0">Sunday</option></select></label>
      <label>Additional notes<textarea rows={4} maxLength={5000} value={p.notes} placeholder="For example, three strength sessions: two upper body and one lower body." onChange={e=>{setP({...p,notes:e.target.value,preferences:{...p.preferences,reviewed:false}});setSaved(false)}}/></label>
      <button type="button" className="secondary fit" onClick={()=>set('preferences',interpretNotes(p.notes))}><Sparkles size={16}/> Interpret strength notes</button>
      <div className="inset"><h3>Planning preferences</h3><p>Review the strength sessions inferred from your notes. Adjust them as needed.</p>
        <div className="form-grid">{(['upper','lower'] as const).map(k=><label key={k}>{k==='upper'?'Upper-body':'Lower-body'} sessions per week<input type="number" min="0" max="7" value={p.preferences[k]} onChange={e=>set('preferences',{...p.preferences,[k]:Number(e.target.value),reviewed:false})}/></label>)}</div>
        <label className="check"><input type="checkbox" checked={p.preferences.reviewed} onChange={e=>set('preferences',{...p.preferences,reviewed:e.target.checked})}/> I have reviewed these preferences</label>
      </div>
    </section>
    {errors.length>0&&<Notice kind="error"><strong>Please check these fields</strong><ul>{errors.map(e=><li key={e}>{e}</li>)}</ul></Notice>}
    {saved&&<Notice kind="success">Profile saved.</Notice>}
    <button className="primary fit" disabled={busy}><Save size={17}/> {busy?'Saving…':'Save profile'}</button>
  </form>
}
