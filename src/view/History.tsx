import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Bike, Activity as ActivityIcon } from 'lucide-react'
import { activityDate, activityName, matchCandidates } from '../domain/activity-calendar'
import type { Activity, ImportJob, Workspace } from '../domain/model'
import { Empty, Pill } from './ui'
import { SourceFlag } from './Calendar'

export function pageRange(total:number,size:number,requested:number){
  const pages=Math.max(1,Math.ceil(total/size)),page=Math.min(pages,Math.max(1,requested))
  const start=(page-1)*size,end=Math.min(total,start+size)
  return {page,pages,start,end,first:total?start+1:0}
}
function usePages(total:number,size:number,reset:number){
  const [requested,setPage]=useState(1)
  const range=pageRange(total,size,requested)
  useEffect(()=>{setPage(1)},[reset])
  useEffect(()=>{setPage(p=>pageRange(total,size,p).page)},[total,size])
  return {...range,setPage}
}
function Pagination({label,total,range,onPage}:{label:string;total:number;range:ReturnType<typeof pageRange>;onPage:(n:number)=>void}){
  if(range.pages<=1)return null
  return <nav className="pagination" aria-label={label+' pagination'}>
    <span role="status" aria-live="polite">Showing {range.first}–{range.end} of {total}</span>
    <div><button className="small-btn" disabled={range.page===1} onClick={()=>onPage(range.page-1)}>Previous</button>
      <span>Page {range.page} of {range.pages}</span><button className="small-btn" disabled={range.page===range.pages} onClick={()=>onPage(range.page+1)}>Next</button></div>
  </nav>
}
function useHeadingNavigation(setPage:(n:number)=>void){
  const heading=useRef<HTMLHeadingElement>(null)
  const go=(n:number)=>{setPage(n);heading.current?.focus({preventScroll:true});heading.current?.scrollIntoView?.({block:'start',behavior:'smooth'})}
  return {heading,go}
}
type RemotePaging={page:number;total:number;setPage:(n:number)=>void;error?:string;loading?:boolean}
export function ActivityHistory({state,activities,reset,onMatch,paging}:{state:Workspace;activities:Activity[];reset:number;onMatch:(a:Activity,id:string)=>void;paging?:RemotePaging}){
  const local=usePages(activities.length,20,reset),range=paging?{...pageRange(paging.total,20,paging.page),setPage:paging.setPage}:local
  const {heading,go}=useHeadingNavigation(range.setPage),total=paging?.total??activities.length
  const visible=paging?activities:activities.slice(range.start,range.end)
  return <section className="panel"><div className="panel-title"><h2 ref={heading} tabIndex={-1}><ActivityIcon size={19}/> Activity history</h2><Pill>{total} activities</Pill></div>
    {paging?.error&&<p role="alert">{paging.error}</p>}{paging?.loading&&<p role="status">Loading activities…</p>}
    {visible.length?visible.map(a=>{const candidates=matchCandidates(state,a),linked=state.sessions.find(s=>s.activityId===a.id&&s.status!=='canceled');return <div className="list-row static-row" key={a.id}><span className="kind-box cycling"><Bike size={18}/></span><span><strong>{activityName(a)}</strong><small>{activityDate(a,state.profile.timezone)} · {a.sport}</small><SourceFlag activity={a}/>{linked&&<small>Linked to {linked.title}</small>}</span><span className="row-end">{a.distance!=null?(a.distance/1000).toFixed(1)+' km':'Distance unavailable'} · {a.averagePower!=null?Math.round(a.averagePower)+' W':'No power'}</span>{candidates.length>0&&<button className="secondary" onClick={()=>onMatch(a,candidates[0].id)}>Review match</button>}</div>}):!paging?.loading&&!paging?.error&&<Empty title="No activities imported">Export a ride from Strava or MyWhoosh, then import the file here.</Empty>}
    <Pagination label="Activity history" total={total} range={range} onPage={go}/>
  </section>
}
function FileResults({job}:{job:ImportJob}){
  const range=usePages(job.files.length,20,0),{heading,go}=useHeadingNavigation(range.setPage)
  const results=useRef<HTMLDivElement>(null)
  return <><h3 ref={heading} tabIndex={-1} className="visually-hidden">File results</h3><div className="file-results" ref={results}>{job.files.slice(range.start,range.end).map((f,i)=><div className="file-result" key={range.start+i}><span>{f.name}</span><Pill tone={f.status==='imported'?'success':'neutral'}>{f.status}</Pill><small>{f.message}</small></div>)}</div>
    <Pagination label="File results" total={job.files.length} range={range} onPage={n=>{if(results.current)results.current.scrollTop=0;go(n)}}/></>
}
function ImportEntry({job,actions}:{job:ImportJob;actions:(j:ImportJob)=>ReactNode}){
  const [expanded,setExpanded]=useState(false)
  return <div className="job"><strong>{new Date(job.created).toLocaleString()} · {job.state}</strong><p>{job.files.length} results · {job.total} uploaded files</p>
    {job.files.length>0&&<details onToggle={e=>setExpanded(e.currentTarget.open)}><summary>File results</summary>{expanded&&<FileResults job={job}/>}</details>}
    {actions(job)}
  </div>
}
export function ImportHistory({jobs,reset,actions,paging,activeJobs,onJump}:{jobs:ImportJob[];reset:number;actions:(j:ImportJob)=>ReactNode;paging?:RemotePaging;activeJobs?:ImportJob[];onJump?:(id:string)=>void}){
  const ordered=[...jobs].sort((a,b)=>b.created.localeCompare(a.created)||a.id.localeCompare(b.id))
  const local=usePages(ordered.length,10,reset),range=paging?{...pageRange(paging.total,10,paging.page),setPage:paging.setPage}:local,{heading,go}=useHeadingNavigation(range.setPage)
  const active=ordered.map((j,i)=>({j,page:Math.floor(i/10)+1})).filter(({j})=>['interrupted','processing','queued'].includes(j.state))
  const total=paging?.total??jobs.length,visible=paging?ordered:ordered.slice(range.start,range.end)
  return <section className="panel below"><div className="panel-title"><h2 ref={heading} tabIndex={-1}>Import history</h2><Pill>{total} imports</Pill></div>
    {activeJobs?.length?<div className="notice"><div><strong>Imports requiring attention</strong>{activeJobs.map(j=><button className="text-btn" key={j.id} onClick={()=>onJump?.(j.id)}>{new Date(j.created).toLocaleString()} · {j.state} · View import</button>)}</div></div>:!paging&&active.length>0?<div className="notice"><div><strong>Imports requiring attention</strong>{active.map(({j,page})=><button className="text-btn" key={j.id} onClick={()=>go(page)}>{new Date(j.created).toLocaleString()} · {j.state} · View page {page}</button>)}</div></div>:null}
    {paging?.error&&<p role="alert">{paging.error}</p>}{paging?.loading&&<p role="status">Loading imports…</p>}
    {visible.length?visible.map(j=><ImportEntry key={j.id} job={j} actions={actions}/>):!paging?.loading&&!paging?.error&&<p className="muted">Import results will appear here.</p>}
    <Pagination label="Import history" total={total} range={range} onPage={go}/>
  </section>
}
