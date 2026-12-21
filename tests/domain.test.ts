import { describe, expect, it } from 'vitest'
import { addDays, interpretNotes, localDate, PROFILE_IDS, profileErrors } from '../src/domain/model'
import { acceptPlan, buildPlan, ftpAssessment, recordChange, replacementScope, reschedule, undoChange, validateStart } from '../src/domain/planning'
import { ready, rawPlan, session } from './helpers'
import type { Activity, Proposal } from '../src/domain/model'

describe('profile and dates',()=>{
  it('requires core fields and checks conflicting constraints',()=>{
    const p=ready().profile
    expect(profileErrors(p)).toEqual([])
    expect(profileErrors({...p,goal:'Custom',customGoal:'',days:[1],age:null}).length).toBeGreaterThan(2)
    expect(interpretNotes('Three strength sessions: two upper body and one lower body')).toEqual({upper:2,lower:1,reviewed:false})
  })
  it('uses the profile timezone at midnight and across DST',()=>{
    const t=new Date('2026-03-29T00:30:00Z')
    expect(localDate('America/Los_Angeles',t)).toBe('2026-03-28')
    expect(localDate('Europe/Ljubljana',t)).toBe('2026-03-29')
    expect(addDays('2026-03-29',1)).toBe('2026-03-30')
    const p={...ready().profile,timezone:'America/Los_Angeles'}
    expect(()=>validateStart(p,'2026-03-28',1,t)).not.toThrow()
    expect(()=>validateStart(p,'2026-03-27',1,t)).toThrow()
    expect(()=>validateStart({...p,timezone:'Europe/Ljubljana'},'2026-03-28',1,t)).toThrow()
  })
})
describe('planning and calendar',()=>{
  const now=new Date('2030-01-01T10:00:00Z'),start='2030-01-02'
  it('validates AI plans, availability and strength before producing sessions',()=>{
    const p=ready().profile
    expect(buildPlan(p,start,2,rawPlan(2),now).sessions).toHaveLength(4)
    expect(()=>buildPlan(p,start,2,rawPlan(1),now)).toThrow('number of weeks')
    expect(()=>buildPlan({...p,preferences:{upper:1,lower:0,reviewed:true}},start,1,rawPlan(),now)).toThrow('strength')
    expect(()=>buildPlan({...p,days:[1],sessionsPerWeek:null},start,1,rawPlan(),now)).toThrow('recovery')
    expect(()=>buildPlan(p,start,1,{weeks:[]},now)).toThrow()
  })
  it('cancels without changes and replaces all future planned sessions only on acceptance',()=>{
    const state=ready(),today=localDate('UTC'),future=addDays(today,5)
    state.sessions=[session(addDays(today,-1),'past'),session(today,'done'),session(future,'future'),session(addDays(today,100),'later')]
    state.sessions[1].status='completed'
    const p:Proposal={id:'p',version:0,kind:'plan',explanation:'Test',sessions:[session(future,'new')],created:new Date().toISOString(),state:'pending',revisions:[today]}
    expect(replacementScope(state,today)).toEqual({count:2,from:today,through:addDays(today,100)})
    expect(()=>acceptPlan(state,{...p,state:'canceled'},today)).toThrow()
    expect(state.sessions).toHaveLength(4)
    const changed=acceptPlan(state,p,today)
    expect(changed.sessions.map(s=>s.id)).toEqual(['past','done','new'])
    expect(undoChange(changed,changed.changes[0].id).sessions).toEqual(state.sessions)
    expect(()=>acceptPlan({...state,calendarVersion:1},p,today)).toThrow('changed')
  })
  it('reschedules following sessions, preserves completed records, supports undo',()=>{
    const s=ready(),today=localDate('UTC')
    s.sessions=[session(today),session(addDays(today,2),'s2'),{...session(addDays(today,-1),'done'),status:'completed'}]
    const result=reschedule(s,'s1',addDays(today,1))
    expect(result.sessions.find(x=>x.id==='done')).toEqual(s.sessions[2])
    expect(result.sessions.find(x=>x.id==='s2')!.date>addDays(today,1)).toBe(true)
    const next=recordChange(s,result.sessions,'Move')
    expect(undoChange(next,next.changes[0].id).sessions).toEqual(s.sessions)
    expect(()=>reschedule(s,'s1',addDays(today,-1))).toThrow()
    expect(()=>reschedule({...s,profile:{...s.profile,days:[1]}},'s1','2030-01-01')).toThrow()
    expect(()=>undoChange({...next,sessions:[]},next.changes[0].id)).toThrow()
  })
  it('requires recent continuous power from two rides for FTP',()=>{
    const s=ready(),now=new Date(),start=new Date(now.getTime()-86400000*2)
    const samples=Array.from({length:1201},(_,i)=>({time:new Date(start.getTime()+i*1000).toISOString(),watts:250}))
    const a:Activity={id:'a',fingerprint:'a',source:'Device',sport:'cycling',start:start.toISOString(),samples,permissions:'local-only',filename:'a.fit'}
    expect(ftpAssessment({...s,activities:[a]})).toBeNull()
    expect(ftpAssessment({...s,activities:[a,{...a,id:'b',filename:'b.fit',start:new Date(start.getTime()-86400000).toISOString(),samples:samples.map(x=>({...x,time:new Date(Date.parse(x.time)-86400000).toISOString()}))}]})?.watts).toBe(238)
    expect(ftpAssessment({...s,activities:[{...a,samples:[]},{...a,samples:[]}]})).toBeNull()
    expect(s.profile.ftp).toBeNull()
  })
})

describe('training load and recovery constraints',()=>{
  it('rejects flat progression and requires a recovery week',()=>{
    const p=ready().profile,now=new Date('2030-01-01T10:00:00Z')
    expect(()=>buildPlan(p,'2030-01-02',3,rawPlan(3),now)).toThrow('progressive')
    const plan=rawPlan(4)
    plan.weeks[1].sessions[0].main=35
    plan.weeks[2].sessions[0].main=38
    expect(()=>buildPlan(p,'2030-01-02',4,plan,now)).toThrow('fourth week')
    plan.weeks[3].sessions.forEach(s=>s.main=20)
    expect(buildPlan(p,'2030-01-02',4,plan,now).sessions).toHaveLength(8)
  })
  it('rejects a move onto an adjacent hard ride',()=>{
    const s=ready(),today=localDate('UTC')
    s.sessions=[{...session(today,'hard'),rpe:7},{...session(addDays(today,4),'lower'),kind:'strength',focus:'lower'}]
    expect(()=>reschedule(s,'lower',addDays(today,1))).toThrow('conflicts')
  })
  it('archives all future uncompleted statuses while retaining completed sessions',()=>{
    const s=ready(),today=localDate('UTC')
    s.sessions=[{...session(today,'skipped'),status:'skipped'},{...session(today,'canceled'),status:'canceled'},
      {...session(today,'completed'),status:'completed'}]
    const p:Proposal={id:'p',version:0,kind:'plan',explanation:'Test',sessions:[session(addDays(today,1),'new')],created:new Date().toISOString(),state:'pending',revisions:[today]}
    expect(replacementScope(s,today).count).toBe(2)
    expect(acceptPlan(s,p,today).sessions.map(x=>x.id)).toEqual(['completed','new'])
  })
})
