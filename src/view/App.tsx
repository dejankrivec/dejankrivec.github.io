import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Activity as ActivityIcon, ArrowDownToLine, ArrowRight, BarChart3, Bike, CalendarDays, CheckCircle2, ChevronDown, CircleHelp, ClipboardList, Database, FileUp, Gauge, KeyRound, LayoutDashboard, LogOut, Menu, Plus, Settings2, ShieldCheck, Sparkles, Target, Timer, Upload, UserRound, Users, X } from 'lucide-react'
import { addDays, localDate, profileErrors, uid, weekOf, type Activity, type ProfileId, type Proposal, type Session, type Workspace } from '../domain/model'
import { activityDate, activityName, canCompleteRide, isCyclingActivity, linkWorkout, matchCandidates, matchScore, requireRideLink } from '../domain/activity-calendar'
import { proposalEnd, recordChange, replacementScope, reschedule, undoChange } from '../domain/planning'
import { firstWeekLimits, structuredDose, structuredPlanEnd, workoutTargets } from '../domain/structured-planning'
import { IndexedRepository, withBrowserLock } from '../infrastructure/storage'
import { CloudAiProvider, type CredentialStatus } from '../infrastructure/cloud-ai'
import { AI_MODELS, providerForModel, providerLabel, type AiProviderName } from '../domain/ai-models'
import { SupabaseRepository, type SyncStatus } from '../infrastructure/cloud'
import { exportBackup, validateBackup } from '../infrastructure/backup'
import { WorkspaceService } from '../application/workspace'
import { addImported, newImport, processFile, recoverJobs } from '../application/imports'
import { supabase } from '../infrastructure/auth'
import type { User } from '@supabase/supabase-js'
import { BrandMark, Dialog, duration, Empty, formatDate, HeroArt, KindIcon, Notice, Pill } from './ui'
import { ProfileForm } from './ProfileForm'
import { ActivityMetrics, Calendar, SessionDetails } from './Calendar'
import { ActivityHistory, ImportHistory } from './History'
import { useCloudQuery, usePagedCloudQuery } from './useCloudQuery'
import { TrainingPlanForm } from './TrainingPlanForm'

type Page='Dashboard'|'Calendar'|'Activities'|'Profile'|'Settings'
type Modal='ai'|'import'|'workoutImport'|'match'|'activity'|'plan'|'proposal'|'session'|'move'|'ftp'|'restore'|'delete'|'analyze'|null
const nav=[{name:'Dashboard',icon:LayoutDashboard},{name:'Calendar',icon:CalendarDays},{name:'Activities',icon:ActivityIcon},{name:'Profile',icon:UserRound},{name:'Settings',icon:Settings2}] as const
const repo=new IndexedRepository()
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e)
function download(name:string,text:string){
  const url=URL.createObjectURL(new Blob([text],{type:'application/json'}))
  const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
export function App(){
  const [user,setUser]=useState<User|null>(null),[loading,setLoading]=useState(true),[key,setKey]=useState('')
  useEffect(()=>{
    if(!supabase){setLoading(false);return}
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>{
      setUser(current=>{if(current?.id!==session?.user?.id)setKey('');return session?.user??null})
      setLoading(false)
    })
    return()=>subscription.unsubscribe()
  },[])
  const signout=()=>{setKey('');setUser(null);void supabase?.auth.signOut()}
  if(loading)return <Shell page="Welcome"><Notice>Checking your session…</Notice></Shell>
  return user?<WorkspaceApp key={user.id} id={user.id} email={user.email??''} apiKey={key} setKey={setKey} onSignout={signout}/>:<Entry/>
}
function Shell({children,page,onNavigate,onSignout,id,ready=false}:{children:ReactNode;page:Page|'Welcome';onNavigate?:(p:Page)=>void;onSignout?:()=>void;id?:ProfileId;ready?:boolean}){
  const [menu,setMenu]=useState(false)
  const navigate=(p:Page)=>{onNavigate?.(p);setMenu(false)}
  return <div className="app-shell">
    {ready&&<aside className={'sidebar '+(menu?'open':'')}>
      <div className="brand"><BrandMark/><div><strong>CyclingGoats</strong><small>Training workspace</small></div><button className="icon-btn mobile-close" onClick={()=>setMenu(false)} aria-label="Close navigation"><X size={20}/></button></div>
      <div className="nav-label">WORKSPACE</div>
      <nav aria-label="Main navigation">{nav.map(({name,icon:Icon})=><button key={name} disabled={!ready} className={page===name?'nav-item active':'nav-item'} onClick={()=>navigate(name)}><Icon size={20}/><span>{name}</span>{page===name&&<span className="nav-indicator"/>}</button>)}</nav>
      <div className="sidebar-bottom">
        <div className="local-card"><ShieldCheck size={19}/><div><strong>Cloud workspace</strong><small>Synced with your account</small></div></div>
        {id&&<button className="switch" onClick={onSignout}><Users size={17}/> Sign out</button>}
      </div>
    </aside>}
    {ready&&menu&&<button aria-label="Close navigation" className="scrim" onClick={()=>setMenu(false)}/>}
    <div className="main-wrap">
      <header className="topbar"><div className="breadcrumb">{ready?<><button className="icon-btn menu-btn" aria-label="Open navigation" onClick={()=>setMenu(true)}><Menu size={21}/></button><span>Workspace</span><span className="crumb-slash">/</span><strong>{page}</strong></>:<div className="entry-brand"><BrandMark/><strong>CyclingGoats</strong></div>}</div>
        {ready&&<div className="top-right"><span className="local-indicator"><span/> Cloud sync</span>{id&&<button className="account-btn" onClick={()=>navigate('Profile')} aria-label="Open profile" title="Open profile"><span className="avatar">{id[0].toUpperCase()}</span><span className="account-name">{id.split('@')[0]}</span><ChevronDown size={16}/></button>}</div>}
      </header>
      <main className="main-content">{children}</main>
    </div>
  </div>
}
function Entry(){
  const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const submit=async(e:React.FormEvent)=>{
    e.preventDefault()
    if(!supabase){setError('Sign-in is temporarily unavailable. Please try again later.');return}
    setBusy(true);setError('')
    try{const {error}=await supabase.auth.signInWithPassword({email:email.trim(),password});if(error)throw error;setPassword('')}
    catch(e){setError(errorText(e))}
    finally{setBusy(false)}
  }
  return <Shell page="Welcome">
    <section className="hero entry-hero"><HeroArt/><div className="hero-content"><div className="eyebrow"><Bike size={15}/> CYCLING TRAINING</div>
      <h1>Ride with a plan.</h1><p>Your training, organized in one workspace.</p></div></section>
    <div className="entry-section"><div className="page-heading"><h2>Sign in</h2><p>Enter your email and password to continue.</p></div>
      <form className="panel form-stack login-form" onSubmit={submit}>
        <label>Email<input type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/></label>
        <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)}/></label>
        {error&&<Notice kind="error">{error}</Notice>}
        {!supabase&&<Notice kind="error">Sign-in is temporarily unavailable. Please try again later.</Notice>}
        <button className="primary fit" disabled={busy||!supabase}>{busy?'Signing in…':'Sign in'}</button>
      </form>
    </div>
  </Shell>
}
function WorkspaceApp({id,email,apiKey,setKey,onSignout}:{id:ProfileId;email:string;apiKey:string;setKey:(s:string)=>void;onSignout:()=>void}){
  const [credential,setCredential]=useState<CredentialStatus>({configured:false})
  const [state,setState]=useState<Workspace|null>(null),[page,setPage]=useState<Page>('Dashboard'),[modal,setModal]=useState<Modal>(null)
  const [error,setError]=useState(''),[toast,setToast]=useState(''),[busy,setBusy]=useState(false)
  const [importSource,setImportSource]=useState('Device'),[sessionId,setSessionId]=useState(''),[proposalId,setProposalId]=useState(''),[moveDate,setMoveDate]=useState(''),[moveVersion,setMoveVersion]=useState(0),[movePreview,setMovePreview]=useState<ReturnType<typeof reschedule>|null>(null)
  const [activityId,setActivityId]=useState(''),[matchSessionId,setMatchSessionId]=useState(''),[directMatch,setDirectMatch]=useState(false)
  const [rideNote,setRideNote]=useState(''),[actualRpe,setActualRpe]=useState(''),[modifiedRide,setModifiedRide]=useState(false),[confirmRideDate,setConfirmRideDate]=useState(false)
  const [historyReset,setHistoryReset]=useState(0)
  const [frozenViewRevision,setFrozenViewRevision]=useState<number|null>(null)
  const [sync,setSync]=useState<SyncStatus>({state:'loading',message:'Loading cloud records…'}),[legacy,setLegacy]=useState<Workspace|null>(null)
  const [backup,setBackup]=useState<Workspace|null>(null),[backupVersion,setBackupVersion]=useState(0),[analysisNote,setAnalysisNote]=useState(''),[challenge,setChallenge]=useState('')
  const serviceRef=useRef<WorkspaceService|null>(null),alive=useRef(true),running=useRef(false)
  const ai=useMemo(()=>new CloudAiProvider(supabase!),[])
  const cloud=useMemo(()=>new SupabaseRepository(supabase!,id,repo,status=>{if(alive.current)setSync(status)},true),[id])
  if(!serviceRef.current)serviceRef.current=new WorkspaceService(cloud,ai,id,s=>{if(alive.current)setState(s)},withBrowserLock)
  const service=serviceRef.current
  const updateCredential=(s:CredentialStatus)=>{if(alive.current){ai.configuredModel=s.model;setCredential(s);setKey(s.configured?'stored':'')}}
  const revision=frozenViewRevision??state?.version??-1
  const activityHistory=usePagedCloudQuery(page==='Activities'&&!!state,revision,historyReset,20,offset=>cloud.activityPage(offset,20))
  const importHistory=usePagedCloudQuery(page==='Activities'&&!!state,revision,historyReset,10,offset=>cloud.importPage(offset))
  const dashboard=useCloudQuery(page==='Dashboard'&&state?`dashboard:${revision}:${state.profile.timezone}:${weekOf(localDate(state.profile.timezone),state.profile.weekStart)}`:null,async()=>{
    const timezone=state!.profile.timezone,week=weekOf(localDate(timezone),state!.profile.weekStart)
    const [activities,imports,weekly]=await Promise.all([cloud.activityPage(0,20),cloud.importPage(0,1),cloud.activityRange(week,addDays(week,7),timezone)])
    return {activities:activities.items,imports:imports.items,weekly}
  })
  const canBrowseRides=!!state&&state.sessions.some(s=>s.id===sessionId&&canCompleteRide(s,localDate(state.profile.timezone)))
  const linkOptions=usePagedCloudQuery(modal==='session'&&canBrowseRides,revision,historyReset,20,offset=>cloud.activityPage(offset,20))
  useEffect(()=>{
    alive.current=true
    service.open().then(()=>{
      const previous=cloud.legacy
      if(previous&&localStorage.getItem('veloflow-migrated-'+id)!==String(previous.version))setLegacy(previous)
    }).catch(e=>setError(errorText(e)))
    const refresh=()=>{
      if(document.hidden||running.current)return
      void service.reload().catch(e=>{if(alive.current)setError(errorText(e))})
      void ai.status().then(updateCredential).catch(()=>{})
    }
    void ai.status().then(updateCredential).catch(e=>setError(errorText(e)))
    const timer=setInterval(refresh,30000)
    window.addEventListener('focus',refresh);window.addEventListener('online',refresh)
    return()=>{alive.current=false;cloud.dispose();clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('online',refresh)}
  },[service,id,cloud,ai])
  useEffect(()=>{if(!toast)return;const t=setTimeout(()=>setToast(''),4500);return()=>clearTimeout(t)},[toast])
  const run=async(f:()=>Promise<unknown>,message='')=>{setError('');try{await f();if(message)setToast(message)}catch(e){setError(errorText(e))}}
  const navigate=(p:Page)=>{setPage(p);setModal(null);setError('');window.scrollTo(0,0)}
  const close=()=>{setModal(null);setError('');setChallenge('')}
  const open=(m:Modal)=>{setError('');setModal(m)}
  const complete=state?profileErrors(state.profile).length===0&&state.profile.preferences.reviewed:false
  const requireProfile=(m:Modal)=>{if(!complete){navigate('Profile');setToast('Complete your profile before importing or creating training.')}else open(m)}
  const selectSession=(s:Session)=>{linkOptions.setPage(1);setSessionId(s.id);open('session')}
  const selectActivity=(a:Activity)=>{void run(async()=>{await service.includeActivities([a]);setActivityId(a.id);open('activity')})}
  const prepareMatch=async(a:Activity,id?:string,direct=false)=>{
    const current=await service.includeActivities([a])
    if(id)requireRideLink(current,id,a.id)
    setActivityId(a.id);setMatchSessionId(id??'');setDirectMatch(direct)
    setRideNote('');setActualRpe('');setModifiedRide(false);setConfirmRideDate(false);open('match')
  }
  const reviewMatch=(a:Activity,id?:string)=>{void run(()=>prepareMatch(a,id))}
  const loadRange=(from:string,to:string,timezone:string)=>cloud.activityRange(from,to,timezone)
  const selected=state?.sessions.find(s=>s.id===sessionId)
  const proposal=state?.proposals.find(p=>p.id===proposalId)
  const showProposal=(p:Proposal)=>{setProposalId(p.id);open('proposal')}
  const startImport=async(files:File[],resumeId?:string,workoutId?:string)=>{
    if(!state||!complete)throw new Error('Complete your profile first.')
    if(running.current)throw new Error('An import is already running.')
    if(workoutId){
      const current=service.current(),workout=current.sessions.find(s=>s.id===workoutId)
      if(!workout||!canCompleteRide(workout,localDate(current.profile.timezone))){
        throw new Error('Choose a planned cycling workout dated today or earlier.')
      }
      if(files.length!==1||!/\.fit$/i.test(files[0].name))throw new Error('Choose one recorded FIT activity file.')
    }
    if(!resumeId)setHistoryReset(n=>n+1)
    const job=resumeId?state.imports.find(j=>j.id===resumeId):newImport(files,importSource)
    if(!job)throw new Error('Import not found.')
    const execute=async()=>{
      const token=uid()
      const lease=await supabase!.rpc('training_import_lease',{p_token:token,p_release:false})
      if(lease.error||!lease.data)throw new Error('An import is running on another device. Wait a minute after it stops before resuming.')
      let leaseLost=false
      const heartbeat=setInterval(()=>{void supabase!.rpc('training_import_lease',{p_token:token,p_release:false}).then(r=>{if(r.error||!r.data)leaseLost=true})},15000)
      running.current=true
      setFrozenViewRevision(state.version)
      try{
        if(!resumeId){
          if(state.imports.filter(j=>['queued','processing','interrupted'].includes(j.state)).length>=3)throw new Error('Finish or discard an interrupted import first.')
          await service.update(s=>({...s,imports:[...s.imports,job]}))
          for(let i=0;i<files.length;i++)await repo.putFile(id,job.id,i,files[i],files[i].name)
        }else if(files.length){
          if(files.length!==job.total||job.manifest?.some((f,i)=>f.name!==files[i]?.name||f.size!==files[i]?.size))throw new Error('Select the original files in their original order.')
          for(let i=0;i<files.length;i++)await repo.putFile(id,job.id,i,files[i],files[i].name)
        }
        const stored=await repo.files(id,job.id)
        if(stored.length!==job.total)throw new Error('Original files are missing. Select the original batch to resume.')
        await service.update(s=>({...s,imports:s.imports.map(j=>j.id===job.id?{...j,state:'processing'}:j)}))
        for(const item of stored.sort((a,b)=>a.index-b.index)){
          if(!alive.current||leaseLost)throw new Error('Import interrupted. Resume when your connection is restored.')
          if(job.doneIndexes?.includes(item.index))continue
          await service.update(s=>({...s,imports:s.imports.map(j=>j.id===job.id?{...j,files:j.files.filter(f=>f.batchIndex!==item.index)}:j)}))
          try{
            await processFile(item.file,item.name,job.source??'Device',async m=>{
              if(workoutId&&m.type==='activity'){
                const {timezone}=service.current().profile
                if(!isCyclingActivity(m.activity))throw new Error('Choose a FIT file recorded as a cycling activity.')
                if(activityDate(m.activity,timezone)>localDate(timezone))throw new Error('The recorded ride date must be today or earlier.')
              }
              if(m.type==='activity')await service.includeActivities(await cloud.lookupActivity(m.activity))
              await service.update(s=>{
                const result=m.type==='activity'?addImported(s,m.activity):{state:s,result:{name:m.name,status:m.status,message:m.message}}
                return {...result.state,imports:result.state.imports.map(j=>j.id===job.id?{...j,files:[...j.files,{...result.result,batchIndex:item.index}]}:j)}
              })
            })
          }catch(e){
            if(!alive.current)throw e
            await service.update(s=>({...s,imports:s.imports.map(j=>j.id===job.id?{...j,files:[...j.files,{name:item.name,status:'failed',message:errorText(e),batchIndex:item.index}]}:j)}))
          }
          await service.update(s=>({...s,imports:s.imports.map(j=>j.id===job.id?{...j,doneIndexes:[...j.doneIndexes??[],item.index]}:j)}))
        }
        await service.update(s=>({...s,imports:s.imports.map(j=>j.id===job.id?{...j,state:!j.files.some(f=>['imported','duplicate','possible duplicate'].includes(f.status))?'failed':j.files.some(f=>f.status!=='imported'&&f.status!=='duplicate')?'partially completed':'completed'}:j)}))
        await repo.clearFiles(id,job.id)
        if(alive.current)setToast('Import finished. Review the results.')
      }catch(e){
        await service.update(s=>({...s,imports:s.imports.map(j=>j.id===job.id?{...j,state:'interrupted'}:j)})).catch(()=>{})
        throw e
      }finally{running.current=false;setFrozenViewRevision(null);clearInterval(heartbeat);await supabase!.rpc('training_import_lease',{p_token:token,p_release:true})}
    }
    if(navigator.locks)await navigator.locks.request('veloflow-import-'+id,{ifAvailable:true},async lock=>{if(!lock)throw new Error('An import is running in another tab.');await execute()})
    else await execute()
    return job.id
  }
  if(!state)return <Shell page="Dashboard"><Notice kind={error?'error':'info'}>{error||'Loading your cloud workspace…'}</Notice>{error&&<button onClick={onSignout}>Return to sign in</button>}</Shell>
  const activeModel=credential.model??state.profile.model
  const activeProvider=providerForModel(activeModel)??'openai'
  const activeProviderLabel=providerLabel(activeProvider)
  const today=localDate(state.profile.timezone),week=weekOf(today,state.profile.weekStart),end=addDays(week,7)
  const weekly=state.sessions.filter(s=>s.date>=week&&s.date<end)
  const planned=weekly.filter(s=>s.status==='planned'&&s.date>=today).reduce((n,s)=>n+s.minutes,0)
  const linked=new Set(state.sessions.filter(s=>s.activityId).map(s=>s.activityId))
  const completed=weekly.filter(s=>s.status==='completed'&&!s.activityId).reduce((n,s)=>n+s.minutes,0)+(dashboard.data?.weekly??[]).filter(a=>{
    const d=localDate(state.profile.timezone,new Date(a.start));return d>=week&&d<end
  }).reduce((n,a)=>n+(a.moving??a.elapsed??0)/60,0)
  const recent=activityHistory.data?.items??[]
  const suggestedMatches=page==='Activities'?[...new Map([...recent,...state.activities].map(a=>[a.id,a])).values()].map(a=>({activity:a,candidates:matchCandidates(state,a)})).filter(x=>x.candidates.length):[]
  const lastImport=dashboard.data?.imports[0]
  const upcoming=state.sessions.filter(s=>s.status==='planned'&&s.date>=today).sort((a,b)=>a.date.localeCompare(b.date))
  const displayName=state.profile.displayName?.trim()||email||'rider'
  const saveProfile=async(p:Workspace['profile'],expected:Workspace['profile'])=>{
    await service.update(s=>{if(JSON.stringify(s.profile)!==JSON.stringify(expected))throw new Error('Your profile changed on another device. Reopen Profile to review the saved settings.');return {...s,profile:p,calendarVersion:s.calendarVersion+1,ftpHistory:s.profile.ftp==null&&p.ftp!=null?[...s.ftpHistory,{watts:p.ftp,date:localDate(p.timezone)}]:s.ftpHistory}})
    setToast('Profile saved.');setPage('Dashboard')
  }
  const statusChange=async(status:Session['status'])=>{
    await service.update(s=>{
      const target=s.sessions.find(x=>x.id===sessionId)
      if(!target)throw new Error('Workout no longer exists.')
      if(target.activityId)throw new Error('Unlink the ride before changing completion.')
      if(status==='completed'&&target.date>localDate(s.profile.timezone))throw new Error('Only workouts dated today or earlier can be completed.')
      return recordChange(s,s.sessions.map(x=>x.id===sessionId?{...x,status}:x),'Session status changed')
    })
  }
  const linkActivity=async(activityId:string,chosen?:Activity)=>{
    if(activityId&&chosen){await prepareMatch(chosen,sessionId,true);return}
    if(!activityId)await service.update(s=>linkWorkout(s,sessionId,''))
  }
  const activeActivity=state.activities.find(a=>a.id===activityId)
  const matchSession=state.sessions.find(s=>s.id===matchSessionId)
  const rideDateMismatch=!!activeActivity&&!!matchSession&&activityDate(activeActivity,state.profile.timezone)!==matchSession.date
  const undo=async()=>{await service.update(s=>{const c=[...s.changes].reverse().find(x=>!x.undone);if(!c)throw new Error('No changes to undo.');return undoChange(s,c.id)});setToast('Calendar change undone.')}
  const analyze=()=>{const n=service.current().notes.find(n=>n.sessionId===sessionId);if(!n)throw new Error('Save the note first.');setAnalysisNote(n.id);open('analyze')}
  return <Shell page={page} onNavigate={navigate} onSignout={onSignout} id={email} ready>
    {error&&!modal&&<Notice kind="error">{error} <button className="text-btn" onClick={()=>run(()=>service.reload())}>Reload workspace</button></Notice>}
    <div className="sync-bar" role="status">{sync.message}{sync.lastSync&&<small> · Last checked {new Date(sync.lastSync).toLocaleTimeString()}</small>} <button className="text-btn" onClick={()=>run(()=>service.reload())}>Refresh</button></div>
    {legacy&&<section className="panel below"><h2>Training data found on this device</h2><p>{legacy.activities.length} activities and {legacy.sessions.length} sessions can be uploaded. This replaces your current cloud training data after confirmation. Your AI key is unaffected.</p>
      <div className="button-row"><button className="secondary" onClick={()=>download('cyclinggoats-local-backup.json',exportBackup(legacy))}>Export local backup</button>
      <button className="primary" onClick={()=>{setBackup(legacy);setBackupVersion(state.version);open('restore')}}>Review upload to account</button>
      <button className="text-btn" onClick={()=>{localStorage.setItem('veloflow-migrated-'+id,String(legacy.version));setLegacy(null)}}>Keep cloud data</button></div></section>}
    {toast&&<div className="toast" role="status"><CheckCircle2 size={17}/>{toast}</div>}
    {page==='Dashboard'&&<>
      <section className="hero dashboard-hero"><HeroArt/><div className="hero-content"><div className="eyebrow"><Bike size={15}/> TRAINING DASHBOARD</div>
        <h1>Welcome back, {displayName}.</h1><p>Here’s your training overview for {formatDate(today,{weekday:'long',month:'long',day:'numeric'})}.</p>
        <div className="hero-actions"><button className="primary" onClick={()=>requireProfile('plan')}><Plus size={18}/> Create training plan</button><button className="hero-secondary" onClick={()=>requireProfile('import')}><Upload size={17}/> Import activities</button></div>
      </div></section>
      {!complete&&<div className="onboard-banner"><div className="banner-icon"><ClipboardList size={22}/></div><div><strong>Complete your training profile</strong><p>Add your goals and availability to unlock imports and training plans.</p></div><button className="primary" onClick={()=>navigate('Profile')}>Complete profile <ArrowRight size={16}/></button></div>}
      <div className="stats-grid">
        <Stat icon={<Gauge/>} label="Current FTP" value={state.profile.ftp?state.profile.ftp+' W':'Not set'} detail={state.profile.ftp?'Manually set':'Add your FTP'} action={()=>open('ftp')}/>
        <Stat icon={<Timer/>} label="Weekly training" value={dashboard.data?duration(completed):dashboard.error?'Unavailable':'Loading…'} detail={duration(planned)+' planned remaining'}/>
        <Stat icon={<Target/>} label="Training goal" value={state.profile.goal||'Not set'} detail={complete?'Profile complete':'Profile needs setup'} action={()=>navigate('Profile')}/>
        <Stat icon={<KeyRound/>} label="AI credential" value={apiKey?'Connected':'Not configured'} detail={apiKey?'Saved for your account':'Required for plan generation'} action={()=>open('ai')}/>
      </div>
      <div className="section-row"><div><div className="overline">YOUR SCHEDULE</div><h2>Training overview</h2></div><button className="secondary" onClick={()=>requireProfile('import')}><FileUp size={17}/> Import files</button></div>
      <Calendar state={state} onSession={selectSession} onActivity={selectActivity} loadRange={loadRange} queryVersion={revision} compact/>
      {state.proposals.some(p=>p.state==='pending')&&<section className="panel below"><h2>Pending reviews</h2>{state.proposals.filter(p=>p.state==='pending').map(p=><button className="list-row" key={p.id} onClick={()=>showProposal(p)}><ClipboardList size={18}/><span><strong>{p.kind==='plan'?'Training plan':'Training adaptation'}</strong><small>{new Date(p.created).toLocaleString()}</small></span><ArrowRight size={16}/></button>)}</section>}
      {state.imports.some(j=>j.state==='processing'||j.state==='queued'||j.state==='interrupted')&&<Notice>Import {state.imports.at(-1)?.state}. <button className="text-btn" onClick={()=>navigate('Activities')}>View import progress</button></Notice>}
      {state.requests.filter(r=>r.context&&!state.proposals.some(p=>p.requestId===r.id)).map(r=><Notice key={r.id}>
        <strong>{r.kind} · {r.state}</strong><p>A request may still be running or may have a saved result. Check before repeating a potentially billable request.</p>
        <button className="text-btn" onClick={()=>run(async()=>{
          const result=await ai.result(r.id)
          if(result?.state!=='completed')throw new Error('No completed result is available yet. Wait and check again, or explicitly generate a new request.')
          await service.recoverResult(r.id,result.result)
        },'Saved AI result recovered. Review it in Pending reviews.')}>Check saved result</button>
      </Notice>)}
      <div className="lower-grid">
        <section className="panel"><div className="panel-title"><h2><CalendarDays size={19}/> Upcoming sessions</h2></div>
          {upcoming.length?upcoming.slice(0,4).map(s=><button className="list-row" key={s.id} onClick={()=>selectSession(s)}><span className={'kind-box '+s.kind}><KindIcon kind={s.kind}/></span><span><strong>{s.title}</strong><small>{formatDate(s.date)} · {duration(s.minutes)}</small></span><ArrowRight size={16}/></button>):<Empty icon={<CalendarDays size={22}/>} title="No upcoming sessions">Create a training plan when your profile and AI credential are ready.</Empty>}
        </section>
        <section className="panel"><div className="panel-title"><h2><ArrowDownToLine size={19}/> Recent imports</h2></div>
          {lastImport?<><p className="muted">{lastImport.state} · {lastImport.files.length} file results</p><p>Latest activity date {dashboard.data?.activities[0]?.start.slice(0,10)??'—'}</p><p>Last import time {new Date(lastImport.created).toLocaleString()}</p><button className="secondary" onClick={()=>navigate('Activities')}>View activities</button></>:dashboard.error?<p role="alert">{dashboard.error}</p>:!dashboard.data?<p role="status">Loading recent imports…</p>:<Empty icon={<FileUp size={22}/>} title="No activities yet">Import FIT, TCX, GPX or ZIP files from your ride recorder to start tracking.</Empty>}
        </section>
      </div>
    </>}
    {page==='Calendar'&&<><PageHeading title="Training calendar" description="Browse your sessions and manage your schedule." action={<button className="primary" onClick={()=>requireProfile('plan')}><Plus size={17}/> Create training plan</button>}/><Calendar state={state} onSession={selectSession} onActivity={selectActivity} loadRange={loadRange} queryVersion={revision}/><button className="secondary below" onClick={()=>run(undo,'Calendar change undone.')}>Undo latest change</button>
      {state.changes.length>0&&<section className="panel below"><h2>Calendar change history</h2>{state.changes.slice().reverse().map(c=><details className="job" key={c.id}><summary>{c.description} · {new Date(c.date).toLocaleString()} {c.undone?'· Undone':''}</summary>
        <p>Previous sessions</p>{c.before.map(s=><div className="file-result" key={s.id}><span>{s.date} · {s.title}</span><small>{state.notes.find(n=>n.sessionId===s.id)?.text}</small></div>)}
        <p>Updated sessions</p>{c.after.map(s=><div className="file-result" key={s.id}><span>{s.date} · {s.title}</span></div>)}
      </details>)}</section>}</>}
    {page==='Activities'&&<>
      <PageHeading title="Activities" description="Imported rides and their available measurements." action={<button className="primary" onClick={()=>requireProfile('import')}><Upload size={17}/> Import files</button>}/>
      {suggestedMatches.length>0&&<section className="panel below"><div className="panel-title"><h2>Suggested workout matches</h2><Pill>{suggestedMatches.length} to review</Pill></div>
        <p>Review suggested links before marking workouts completed.</p>
        {suggestedMatches.slice(0,10).map(({activity:a,candidates})=><div className="list-row static-row" key={a.id}><span><strong>{activityName(a)}</strong><small>{activityDate(a,state.profile.timezone)} · {candidates[0].title}</small></span><button className="secondary" onClick={()=>reviewMatch(a,candidates[0].id)}>Review match</button></div>)}
        {suggestedMatches.length>10&&<small>More matches are available in activity history.</small>}
      </section>}
      <ActivityHistory state={state} activities={recent} reset={historyReset} onMatch={reviewMatch} paging={{page:activityHistory.page,total:activityHistory.total,setPage:activityHistory.setPage,error:activityHistory.error,loading:!activityHistory.data&&!activityHistory.error}}/>
      {state.pendingDuplicates.length>0&&<section className="panel below"><h2>Possible duplicates</h2>{state.pendingDuplicates.map(a=><div className="list-row static-row" key={a.id}><span><strong>{a.filename}</strong><small>{a.start}</small></span><button className="secondary" onClick={()=>run(()=>service.update(s=>({...s,activities:[...s.activities,a],pendingDuplicates:s.pendingDuplicates.filter(x=>x.id!==a.id)})),'Activity kept.')}>Keep separately</button><button className="text-btn" onClick={()=>run(()=>service.update(s=>({...s,pendingDuplicates:s.pendingDuplicates.filter(x=>x.id!==a.id)})),'Duplicate discarded.')}>Discard</button></div>)}</section>}
      <ImportHistory jobs={importHistory.data?.items??[]} reset={historyReset} activeJobs={state.imports.filter(j=>['queued','processing','interrupted'].includes(j.state))}
        onJump={id=>{void run(async()=>importHistory.setPage(Math.floor(await cloud.importPosition(id)/10)+1))}}
        paging={{page:importHistory.page,total:importHistory.total,setPage:importHistory.setPage,error:importHistory.error,loading:!importHistory.data&&!importHistory.error}} actions={j=><>
        {['interrupted','processing','queued'].includes(j.state)&&<button className="secondary" onClick={()=>run(()=>startImport([],j.id))}>Resume import</button>}
        {['interrupted','processing','queued'].includes(j.state)&&<><label className="file-label">Reselect original batch<input type="file" multiple accept=".fit,.tcx,.gpx,.zip" onChange={e=>{const files=Array.from(e.target.files??[]);run(()=>startImport(files,j.id))}}/></label><button className="text-btn" onClick={()=>run(async()=>{await repo.clearFiles(id,j.id);await service.update(s=>({...s,imports:s.imports.map(x=>x.id===j.id?{...x,state:'failed'}:x)}))},'Import discarded.')}>Discard recovery files</button></>}
      </>}/>
    </>}
    {page==='Profile'&&<><PageHeading title="Training profile" description="Manage your personal details and planning preferences."/><ProfileForm key={state.profile.id} profile={state.profile} onSave={saveProfile}/></>}
    {page==='Settings'&&<><PageHeading title="Settings" description="Manage credentials and shared training data."/>
      <section className="panel"><div className="panel-title"><h2><KeyRound size={19}/> AI provider</h2><Pill tone={apiKey?'success':'neutral'}>{apiKey?'Connected':'Not configured'}</Pill></div><p>{apiKey?`${activeProviderLabel} · ${activeModel}. Your key is encrypted on Supabase and available on your other devices.`:'Configure an OpenAI or Groq credential for AI features.'}</p><button className="secondary" onClick={()=>open('ai')}>Manage credential</button></section>
      <section className="panel below"><h2><Database size={19}/> Account data</h2><p>Training records sync through Supabase. A cache is kept on this device. Export a backup regularly.</p>
        <div className="button-row"><button className="secondary" onClick={()=>run(async()=>download('cyclinggoats-backup-'+today+'.json',exportBackup(await cloud.fullWorkspace())))}><ArrowDownToLine size={17}/> Export backup</button>
          <label className="secondary file-label"><Upload size={17}/> Restore backup<input type="file" accept=".json,application/json" onChange={e=>{const f=e.target.files?.[0];if(f)run(async()=>{const b=validateBackup(await f.text(),id);setBackup(b);setBackupVersion(state.version);open('restore')});e.target.value=''}}/></label>
          <button className="danger" disabled={busy} onClick={()=>open('delete')}>Delete shared training data</button></div>
      </section>
      <section className="panel below"><h2><LogOut size={19}/> Account session</h2><p>Signing out clears this session. Your cloud records and encrypted AI key remain saved.</p><button className="secondary" onClick={onSignout}>Sign out</button></section>
    </>}
    {modal==='ai'&&<Dialog title="Configure AI credential" onClose={close}>
      <AiForm model={activeModel} connected={!!apiKey} onValidate={async(k,model)=>{
        await ai.validate(k,model)
        const provider=providerForModel(model)!
        updateCredential({configured:true,provider,model})
        await service.update(s=>({...s,profile:{...s.profile,provider,model}}))
        setKey('stored');close();setToast('AI key encrypted and saved to your account.')
      }} onRemove={async()=>{await ai.remove();updateCredential({configured:false});close();setToast('Saved credential removed.')}}/>
    </Dialog>}
    {modal==='import'&&<Dialog title="Import activity files" onClose={close}>
      <div className="form-stack">
        <p>Choose FIT, TCX, GPX or ZIP files exported from your recorder. Files are processed locally.</p>
        <div className="inset"><strong>Export guides</strong><p><a href="https://support.strava.com/en-us/articles/15401919-how-do-i-export-my-strava-data" target="_blank" rel="noreferrer">Strava export instructions</a> · <a href="https://mywhoosh.com/docs/how-do-i-view-my-past-rides-on-mywhoosh/" target="_blank" rel="noreferrer">MyWhoosh FIT exports</a></p></div>
        <label>File source<select value={importSource} onChange={e=>setImportSource(e.target.value)}><option>Device</option><option>Strava</option><option>MyWhoosh</option></select></label>
        <label className="dropzone"><FileUp size={26}/><strong>Select activity files</strong><span>Multiple files or ZIP archives · up to 80 MB</span><input type="file" multiple accept=".fit,.tcx,.gpx,.zip" disabled={busy} onChange={e=>{
          const files=Array.from(e.target.files??[]);if(!files.length)return
          close();setPage('Activities');setBusy(true);run(()=>startImport(files)).finally(()=>setBusy(false))
        }}/></label>
        <Notice>Keep this tab open while importing. Processing may stop when the browser closes. You can resume unfinished imports after reopening.</Notice>
        <small>Limits include 200 archive entries, 100 MB expanded per ZIP and a 30-second processing limit per file. Accepted activities and samples sync to your Supabase account. Original recovery files stay on this device.</small>
      </div>
    </Dialog>}
    {modal==='workoutImport'&&selected&&<Dialog title="Import completed ride" onClose={()=>{if(!busy)close()}}>
      <div className="form-stack"><p>Choose the recorded FIT file for <strong>{selected.title}</strong>. You can add a note and review the match before completing the workout.</p>
        <label>File source<select value={importSource} disabled={busy} onChange={e=>setImportSource(e.target.value)}><option>Device</option><option>Strava</option><option>MyWhoosh</option></select></label>
        <label className="dropzone"><FileUp size={26}/><strong>{busy?'Importing…':'Select FIT file'}</strong><input type="file" accept=".fit" disabled={busy} onChange={e=>{
          const file=e.target.files?.[0],target=selected.id;e.target.value='';if(!file)return
          void run(async()=>{
            setBusy(true)
            try{
              const jobId=await startImport([file],undefined,target)
              const current=service.current(),result=current.imports.find(j=>j.id===jobId)?.files[0]
              const activity=current.activities.find(a=>a.id===result?.activityId)
              if(!activity)throw new Error(result?.status==='possible duplicate'?'Review the possible duplicate in Activities first.':result?.message??'Import did not produce an activity.')
              await prepareMatch(activity,target,true)
            }finally{setBusy(false)}
          })
        }}/></label>
        <button className="text-btn fit" disabled={busy} onClick={()=>open('session')}>Back to workout</button>
        {error&&<Notice kind="error">{error}</Notice>}
      </div>
    </Dialog>}
    {modal==='match'&&activeActivity&&<Dialog title="Review workout match" onClose={()=>{if(!busy)close()}}>
      <div className="form-stack"><div className="inset"><strong>{activityName(activeActivity)}</strong><p>{activityDate(activeActivity,state.profile.timezone)}</p><ActivityMetrics activity={activeActivity}/></div>
        {directMatch?<p>Link this ride to <strong>{matchSession?.title??'the selected workout'}</strong> {matchSession&&<>scheduled for {formatDate(matchSession.date)}</>}?</p>:<label>Suggested workout<select value={matchSessionId} disabled={busy} onChange={e=>{setMatchSessionId(e.target.value);setConfirmRideDate(false)}}>
          {matchCandidates(state,activeActivity).map(s=><option key={s.id} value={s.id}>{s.date} · {s.title} · {duration(s.minutes)}</option>)}
        </select></label>}
        {rideDateMismatch&&<label className="check"><input type="checkbox" checked={confirmRideDate} disabled={busy} onChange={e=>setConfirmRideDate(e.target.checked)}/> I did this workout on a different day.</label>}
        {directMatch&&!rideDateMismatch&&matchSession&&matchScore(activeActivity,matchSession,state.profile.timezone)===null&&<Notice>The recorded duration differs from the planned workout. Check the match before saving.</Notice>}
        <label>Add a training note (optional)<textarea rows={3} maxLength={5000} value={rideNote} disabled={busy} onChange={e=>setRideNote(e.target.value)}/></label>
        <label>Perceived effort (optional)<select value={actualRpe} disabled={busy} onChange={e=>setActualRpe(e.target.value)}>
          <option value="">Select 1–10</option>{Array.from({length:10},(_,i)=><option key={i+1} value={i+1}>{i+1}</option>)}
        </select></label>
        <label className="check"><input type="checkbox" checked={modifiedRide} disabled={busy} onChange={e=>setModifiedRide(e.target.checked)}/> I modified or substituted the planned workout.</label>
        <div className="button-row"><button className="primary" disabled={busy||!matchSession||(rideDateMismatch&&!confirmRideDate)} onClick={()=>run(async()=>{
          setBusy(true)
          try{
            const saved=await service.completeRide(matchSessionId,activeActivity.id,{note:rideNote,
              actualRpe:actualRpe?Number(actualRpe):undefined,modified:modifiedRide,confirmDifferentDate:confirmRideDate},id=>cloud.activitySamples(id))
            const workout=saved.sessions.find(s=>s.id===matchSessionId)!
            selectSession(workout)
            setToast(workout.workout&&!workout.powerAnalysis?'Ride saved. Retry interval analysis from the workout.':'Ride saved and workout completed.')
          }finally{setBusy(false)}
        })}>{busy?'Saving ride…':'Complete workout'}</button><button className="secondary" disabled={busy} onClick={close}>Skip</button></div>
        {error&&<Notice kind="error">{error}</Notice>}
      </div>
    </Dialog>}
    {modal==='activity'&&activeActivity&&<Dialog title={activityName(activeActivity)} onClose={close}>
      <div className="form-stack"><p>{activityDate(activeActivity,state.profile.timezone)}</p><ActivityMetrics activity={activeActivity}/>
        {!!activeActivity.sampleCount&&<SensorSummary key={activeActivity.id} activity={activeActivity} load={()=>cloud.activitySamples(activeActivity.id)}/>}
        {matchCandidates(state,activeActivity).length>0&&<button className="secondary fit" onClick={()=>reviewMatch(activeActivity,matchCandidates(state,activeActivity)[0].id)}>Review workout match</button>}
        <button className="primary fit" onClick={close}>Done</button>
      </div>
    </Dialog>}
    {modal==='plan'&&<Dialog title="Create training plan" onClose={close}>
      <TrainingPlanForm key={activeModel} state={state} providerLabel={activeProviderLabel} connected={!!apiKey} onConnect={()=>open('ai')} busy={busy} onGenerate={async(start,weeks,input)=>{
        setBusy(true);setError('')
        try{const p=await service.plan(apiKey,start,weeks,input);showProposal(p)}catch(e){setError(errorText(e))}finally{setBusy(false)}
      }}/>
      {error&&<Notice kind="error">{error}</Notice>}
    </Dialog>}
    {modal==='proposal'&&proposal&&<Dialog title={proposal.kind==='plan'?'Review training plan':'Review suggested changes'} onClose={close} wide>
      <div className="form-stack"><Notice kind={proposal.version===state.calendarVersion?'info':'error'}>{proposal.version===state.calendarVersion?'Review this proposal before applying it to your calendar.':'Your calendar changed. Refresh this proposal before accepting.'}</Notice>
        <p className="preserve">{proposal.explanation}</p>
        {proposal.kind==='plan'&&<><h3>Interpreted constraints</h3><p>{proposal.planning?(proposal.planning.input.goal==='ftp'?'Improve FTP':'Gran fondo'):state.profile.goal} · {state.profile.sessionsPerWeek??'Flexible'} sessions/week · {state.profile.hoursPerWeek??'Flexible'} hours/week · maximum {state.profile.maxMinutes} min</p>
          {proposal.planning&&<StructuredPlanSummary proposal={proposal} state={state}/>}
          <div className="inset"><strong>Replacement scope</strong><p>{(()=>{const end=proposalEnd(proposal),scope=replacementScope(state,proposal.revisions[0],end);return scope.count? `${scope.count} uncompleted sessions from ${scope.from} through ${scope.through} will be replaced.`:'No existing uncompleted sessions will be replaced.'})()}</p></div>
        </>}
        {proposal.kind==='adaptation'&&<h3>Before and after</h3>}
        <div className="preview-list">{proposal.sessions.map(s=><div className="preview-row" key={s.id}><span className={'kind-box '+s.kind}><KindIcon kind={s.kind}/></span><div><strong>{s.title}</strong><small>{formatDate(s.date)} · {s.intensity} · {duration(s.minutes)}</small><small>{s.purpose}</small>{s.instructions&&<small>{s.instructions}</small>}
          {proposal.kind==='adaptation'&&<small>Before: {duration(state.sessions.find(x=>x.id===s.id)?.minutes??0)}</small>}
          {s.workout?workoutTargets(s.workout,s.ftp).map((text,index)=><small key={index}>{text}</small>):<small>{s.warmup}m warm-up · {s.main}m main · {s.recovery}m recovery · {s.cooldown}m cool-down</small>}</div></div>)}</div>
        {proposal.kind==='plan'&&!proposal.planning&&<div className="inset"><strong>Weekly totals</strong>{Array.from(new Set(proposal.sessions.map(s=>weekOf(s.date,state.profile.weekStart)))).map(w=><p key={w}>Week of {formatDate(w)} · {duration(proposal.sessions.filter(s=>weekOf(s.date,state.profile.weekStart)===w).reduce((n,s)=>n+s.minutes,0))}</p>)}</div>}
        {proposal.kind==='adaptation'&&<><label>Challenge this suggestion<textarea value={challenge} onChange={e=>setChallenge(e.target.value)} rows={2}/><small>Revising sends this challenge and the saved note to {activeProviderLabel}.</small></label>
          <button className="secondary fit" disabled={!apiKey||busy||!challenge.trim()} onClick={()=>run(async()=>{setBusy(true);try{const p=await service.suggestion(apiKey,proposal.noteId!,challenge,proposal.id);showProposal(p)}finally{setBusy(false)}})}>Revise suggestion</button></>}
        {proposal.version!==state.calendarVersion&&<button className="secondary fit" disabled={!apiKey||busy} onClick={()=>run(async()=>{
          setBusy(true);try{
            const p=proposal.kind==='plan'?await service.plan(apiKey,proposal.revisions[0],
              proposal.weeks??Math.max(1,Math.floor((Date.parse(proposal.sessions.map(s=>s.date).sort().at(-1)!)-Date.parse(proposal.revisions[0]))/604800000)+1),
              proposal.planning?.input):await service.suggestion(apiKey,proposal.noteId!,challenge,proposal.id)
            if(proposal.kind==='plan')await service.cancel(proposal.id)
            showProposal(p)
          }finally{setBusy(false)}
        })}>Refresh preview</button>}
        <div className="button-row"><button className="primary" disabled={proposal.version!==state.calendarVersion||busy} onClick={()=>run(async()=>{await service.accept(proposal);close()},'Changes saved to calendar.')}>{proposal.kind==='plan'?'Confirm replacement and save':'Accept changes'}</button>
          <button className="secondary" onClick={()=>run(async()=>{await service.cancel(proposal.id);close()},'Proposal canceled.')}>Cancel proposal</button></div>
        {error&&<Notice kind="error">{error}</Notice>}
      </div>
    </Dialog>}
    {modal==='session'&&selected&&<Dialog title={selected.title} onClose={close}>
      <SessionDetails key={selected.id} session={selected} state={state} activityOptions={linkOptions.data?.items} optionPage={linkOptions.page} optionTotal={linkOptions.data?.total??0} onOptionPage={linkOptions.setPage} onClose={close} onStatus={statusChange} onLink={linkActivity} onImport={()=>{setImportSource('Device');open('workoutImport')}}
        onStrength={async completed=>{await service.strength(selected.id,completed)}} onAnalyzePower={async()=>{await service.refreshRideAnalysis(selected.id,id=>cloud.activitySamples(id))}}
        onNote={async(text,expected)=>{await service.note(selected.id,text,expected)}} draft={{load:()=>repo.draft(id,selected.id),save:text=>repo.draft(id,selected.id,text),clear:()=>repo.draft(id,selected.id,null)}} onAnalyze={async()=>analyze()} onUndo={async()=>{await undo();close()}}
        onMove={async date=>{const preview=reschedule(state,selected.id,date);setMoveDate(date);setMoveVersion(state.calendarVersion);setMovePreview(preview);open('move')}}/>
    </Dialog>}
    {modal==='move'&&movePreview&&<Dialog title="Review schedule move" onClose={close}>
      <div className="form-stack"><p>Review the schedule changes for the move to {moveDate}.</p>
        {movePreview.moved.map(s=><div className="preview-row" key={s.id}><KindIcon kind={s.kind}/><div><strong>{s.title}</strong><small>{state.sessions.find(x=>x.id===s.id)?.date} → {s.date}</small></div></div>)}
        <div className="button-row"><button className="primary" onClick={()=>run(async()=>{
          const expected=moveVersion
          await service.update(s=>{if(s.calendarVersion!==expected)throw new Error('Calendar changed. Preview the move again.');return recordChange(s,movePreview.sessions,'Reschedule sessions')});close()
        },'Schedule updated. Undo is available in Calendar.')}>Confirm move</button><button className="secondary" onClick={close}>Cancel</button></div>
        {error&&<Notice kind="error">{error}</Notice>}
      </div>
    </Dialog>}
    {modal==='ftp'&&<Dialog title="Review FTP" onClose={close}>
      <FtpForm state={state} onSave={async(w,apply)=>{await service.ftp(w,apply);close();setToast('FTP updated.')}}/>
    </Dialog>}
    {modal==='analyze'&&<Dialog title="Analyze training note" onClose={close}>
      <div className="form-stack"><p>Your note is saved. {activeProviderLabel} will receive the note and a summary of up to 30 future sessions. It may incur API charges.</p>
        {!apiKey?<><Notice>Configure an AI credential to analyze this note.</Notice><button className="secondary" onClick={()=>open('ai')}>Configure credential</button></>:<ConsentAction key={activeModel} provider={activeProviderLabel} busy={busy} label="Analyze note" onClick={async()=>{
          setBusy(true);setError('');try{const p=await service.suggestion(apiKey,analysisNote);showProposal(p)}catch(e){setError(errorText(e))}finally{setBusy(false)}
        }}/>}
        {error&&<Notice kind="error">{error} Your note remains saved.</Notice>}
      </div>
    </Dialog>}
    {modal==='restore'&&backup&&<Dialog title="Restore training data" onClose={close}>
      <div className="form-stack"><Notice kind="error">Restoration uploads these records to Supabase and replaces the shared training data on all your devices. API credentials are unaffected.</Notice><p>Backup contains {backup.activities.length} activities, {backup.sessions.length} sessions and {backup.notes.length} notes.</p>
        <div className="button-row"><button className="danger" onClick={()=>run(async()=>{await service.replace({...recoverJobs(backup),version:backupVersion,calendarVersion:state.calendarVersion+1},backupVersion);if(legacy){localStorage.setItem('veloflow-migrated-'+id,String(legacy.version));setLegacy(null)}close()},'Backup restored.')}>Confirm restore</button><button className="secondary" onClick={close}>Cancel</button></div>
      </div>
    </Dialog>}
    {modal==='delete'&&<Dialog title="Delete shared training data" onClose={close}>
      <div className="form-stack"><Notice kind="error">This permanently deletes shared training data across all your devices and recovery files on this device. Your saved AI key is also removed. Export a backup first if you need it.</Notice>
        <div className="button-row"><button className="danger" onClick={()=>run(async()=>{await cloud.delete(id);await repo.delete(id);onSignout()})}>Confirm deletion</button><button className="secondary" onClick={close}>Cancel</button></div>
      </div>
    </Dialog>}
  </Shell>
}
function SensorSummary({activity,load}:{activity:Activity;load:()=>Promise<import('../domain/model').Sample[]>}){
  const [enabled,setEnabled]=useState(false)
  const query=useCloudQuery(enabled?activity.id:null,load)
  const power=query.data?.flatMap(s=>s.watts==null?[]:[s.watts])??[]
  const heart=query.data?.flatMap(s=>s.heartRate==null?[]:[s.heartRate])??[]
  const average=(values:number[])=>Math.round(values.reduce((a,b)=>a+b,0)/values.length)
  return <div className="inset"><strong>Sensor data</strong><p>{activity.sampleCount} recorded samples</p>
    {!enabled?<button className="secondary" onClick={()=>setEnabled(true)}>Load sensor data</button>:query.error?<p role="alert">{query.error} <button className="text-btn" onClick={()=>setEnabled(false)}>Retry</button></p>:!query.data?<p role="status">Loading sensor data…</p>:<p>{power.length?`Average power ${average(power)} W`:'No power samples'} · {heart.length?`Average heart rate ${average(heart)} bpm`:'No heart rate samples'}</p>}
  </div>
}
function PageHeading({title,description,action}:{title:string;description:string;action?:ReactNode}){
  return <div className="page-heading heading-row"><div><div className="overline">WORKSPACE</div><h1>{title}</h1><p>{description}</p></div>{action}</div>
}
function Stat({icon,label,value,detail,action}:{icon:ReactNode;label:string;value:string;detail:string;action?:()=>void}){
  return <div className="stat"><div className="stat-top"><span className="stat-icon">{icon}</span><span>{label}</span></div><strong>{value}</strong><div className="stat-detail">{detail}{action&&<button className="stat-action" onClick={action} aria-label={'Review '+label}><ArrowRight size={15}/></button>}</div></div>
}
function AiForm({model,connected,onValidate,onRemove}:{model:string;connected:boolean;onValidate:(k:string,m:string)=>Promise<void>;onRemove:()=>Promise<void>}){
  const [key,setKey]=useState(''),[m,setM]=useState(providerForModel(model)?model:AI_MODELS.openai[0].id),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const provider=providerForModel(m)??'openai'
  return <form className="form-stack" onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await onValidate(key.trim(),m)}catch(e){setError(errorText(e))}finally{setBusy(false)}}}>
    <p>Use your own API key. It is validated with the selected provider and saved encrypted on Supabase for use across your devices.</p>
    <label>Provider<select value={provider} disabled={busy} onChange={e=>{setM(AI_MODELS[e.target.value as AiProviderName][0].id);setKey('');setConsent(false);setError('')}}><option value="openai">OpenAI</option><option value="groq">Groq</option></select></label>
    <label>Model<select value={m} disabled={busy} onChange={e=>{setM(e.target.value);setConsent(false)}}>{AI_MODELS[provider].map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
    <small><a href={provider==='groq'?'https://console.groq.com/keys':'https://platform.openai.com/api-keys'} target="_blank" rel="noreferrer">Create a {providerLabel(provider)} API key</a></small>
    <label>API key<input type="password" autoComplete="off" value={key} onChange={e=>setKey(e.target.value)} required/></label>
    <label className="check"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> I consent to storing this key encrypted on Supabase and validating it with {providerLabel(provider)}.</label>
    <small>API usage may incur charges. The saved key is used on the server and is never returned to the browser. You can replace or remove it at any time.</small>
    {error&&<Notice kind="error">{error}</Notice>}
    <div className="button-row"><button className="primary" disabled={!consent||!key.trim()||busy}><KeyRound size={16}/> {busy?'Validating…':'Validate credential'}</button>{connected&&<button type="button" className="secondary" onClick={async()=>{setBusy(true);try{await onRemove()}catch(e){setError(errorText(e))}finally{setBusy(false)}}}>Remove credential</button>}</div>
  </form>
}
function ConsentAction({provider,busy,label,onClick}:{provider:string;busy:boolean;label:string;onClick:()=>Promise<void>}){
  const [consent,setConsent]=useState(false)
  return <><label className="check"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> I consent to sending this information to {provider}.</label>
    <button className="primary fit" disabled={!consent||busy} onClick={onClick}><Sparkles size={16}/> {busy?'Working…':label}</button></>
}
function StructuredPlanSummary({proposal,state}:{proposal:Proposal;state:Workspace}){
  const {input,gap,progressMarker}=proposal.planning!
  const start=proposal.revisions[0], weeks=proposal.weeks??1, end=structuredPlanEnd(start,weeks,input)
  const limits=firstWeekLimits(state.profile,input)
  const rows=Array.from({length:weeks},(_,index)=>{
    const from=addDays(start,index*7),to=addDays(from,7)
    const sessions=proposal.sessions.filter(s=>s.date>=from&&s.date<to)
    return {from,dose:structuredDose(sessions,limits.longest),strength:sessions.filter(s=>s.kind==='strength').reduce((n,s)=>n+s.minutes,0)}
  })
  const first=rows[0].dose
  const firstWithCompleted=structuredDose([...proposal.sessions.filter(s=>s.date<addDays(start,7)),
    ...state.sessions.filter(s=>s.status==='completed'&&s.date>=start&&s.date<addDays(start,7))],limits.longest)
  const event=input.event
  return <div className="inset">
    <p><strong>Training gap</strong> {gap}</p>
    <p><strong>Progress check</strong> {progressMarker}</p>
    {input.goal==='gran-fondo'&&!event&&<p><strong>Gran Fondo fitness</strong> {input.enduranceTarget||'Build repeatable long distance endurance.'} · Review by {formatDate(addDays(end,-1))} before generating the next block.</p>}
    {event&&<p><strong>Event</strong> {formatDate(event.date,{month:'long',day:'numeric',year:'numeric'})} · {event.distanceKm} km · {event.elevationM} m climbing
      {event.date>end?' · This block ends before the event. Review progress before scheduling the event-specific build and taper.':' · Event day is reserved.'}</p>}
    {event&&event.date>end&&<p><strong>Roadmap to the event</strong> Complete this block and review by {formatDate(addDays(end,-1))}. Use the next block to rehearse event pacing, fueling and climbing. Reserve the final days before {formatDate(event.date)} for a taper.</p>}
    {event&&event.expectedMinutes>state.profile.maxMinutes&&<p>The longest available training slot is shorter than the expected event duration. This preview uses shorter practice rides.</p>}
    <p><strong>Week 1 scheduled and completed / limit</strong> {duration(firstWithCompleted.minutes)} / {duration(limits.minutes)} cycling · {duration(firstWithCompleted.longest)} / {duration(limits.longest)} longest ride · {firstWithCompleted.demandingDays} / {limits.demandingDays} hard days</p>
    <p>{firstWithCompleted.threshold+firstWithCompleted.tempo} / {limits.threshold} min tempo or threshold · {firstWithCompleted.high} / {limits.high} min VO₂
      {firstWithCompleted.minutes>first.minutes?` · Includes ${duration(firstWithCompleted.minutes-first.minutes)} already completed.`:''}</p>
    <strong>Weekly totals</strong>
    {rows.map(({from,dose,strength})=><p key={from}>From {formatDate(from)} · {duration(dose.minutes)} cycling · {duration(strength)} strength · {dose.demandingDays} hard rides</p>)}
  </div>
}
function FtpForm({state,onSave}:{state:Workspace;onSave:(w:number,a:boolean)=>Promise<void>}){
  const [watts,setWatts]=useState(state.profile.ftp??''),[apply,setApply]=useState(false),[error,setError]=useState('')
  const future=state.sessions.filter(s=>s.status==='planned'&&s.date>=localDate(state.profile.timezone)&&s.kind==='cycling')
  return <form className="form-stack" onSubmit={async e=>{e.preventDefault();try{await onSave(Number(watts),apply)}catch(e){setError(errorText(e))}}}>
    <p>Current FTP {state.profile.ftp?state.profile.ftp+' W':'is not set'}.</p>

    <label>FTP (watts)<input type="number" min="50" max="700" value={watts} onChange={e=>setWatts(e.target.value===''?'':Number(e.target.value))} required/></label>
    <label className="check"><input type="checkbox" checked={apply} onChange={e=>setApply(e.target.checked)}/> Update eligible future cycling targets</label>
    {apply&&<div className="inset"><strong>Target preview</strong>{future.map(s=>{const m=s.intensity.match(/\((\d+)% FTP\)/);return <p key={s.id}>{s.date} · {s.title} · {s.workout&&s.ftp?workoutTargets(s.workout,Number(watts)).join(' · '):m?Math.round(Number(watts)*Number(m[1])/100)+' W':'unchanged (RPE)'}</p>})}</div>}
    <button className="primary fit">{apply?'Confirm FTP and target updates':'Confirm FTP value'}</button>{error&&<Notice kind="error">{error}</Notice>}
  </form>
}
