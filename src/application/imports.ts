import { uid, type Activity, type ImportJob, type ImportFileResult, type Workspace } from '../domain/model'
import { LIMITS } from '../domain/limits'
export function duplicateOf(a:Activity,existing:Activity[]):'duplicate'|'possible duplicate'|null {
  for(const b of existing){
    if(a.fingerprint===b.fingerprint||(a.sourceId&&a.source===b.source&&a.sourceId===b.sourceId))return 'duplicate'
    const delta=Math.abs(Date.parse(a.start)-Date.parse(b.start))
    const durationA=a.moving??a.elapsed,durationB=b.moving??b.elapsed
    if(delta<=2000&&durationA!=null&&durationB!=null&&Math.abs(durationA-durationB)<=3&&a.distance!=null&&b.distance!=null&&Math.abs(a.distance-b.distance)<=50)return 'duplicate'
    if(delta<=120000&&durationA!=null&&durationB!=null&&Math.abs(durationA-durationB)<=Math.max(30,durationA*.03))return 'possible duplicate'
  }
  return null
}
export function addImported(state:Workspace,activity:Activity):{state:Workspace;result:ImportFileResult}{
  const duplicate=duplicateOf(activity,state.activities)
  if(duplicate==='duplicate'){
    const existing=state.activities.find(a=>a.fingerprint===activity.fingerprint||(activity.sourceId&&a.source===activity.source&&a.sourceId===activity.sourceId))??state.activities.find(a=>duplicateOf(activity,[a])==='duplicate')
    return {state:existing?{...state,activities:state.activities.map(a=>a.id===existing.id?{...a,name:a.name??activity.name,tss:a.tss??activity.tss,
      ...(a.fingerprint===activity.fingerprint&&!a.fitTiming&&activity.fitTiming?{fitTiming:activity.fitTiming}:{}),
      ...(a.source==='Device'&&activity.source!=='Device'?{source:activity.source,sourceId:activity.sourceId}:{})}:a)}:state,
      result:{name:activity.filename,status:'duplicate',message:'Already imported.',activityId:existing?.id}}
  }
  if(duplicate==='possible duplicate'){
    const existing=state.pendingDuplicates.find(a=>a.fingerprint===activity.fingerprint)
    return {state:existing?state:{...state,pendingDuplicates:[...state.pendingDuplicates,activity]},result:{name:activity.filename,status:duplicate,message:'Review before counting this activity.',activityId:existing?.id??activity.id}}
  }
  return {state:{...state,activities:[...state.activities,activity]},result:{name:activity.filename,status:'imported',message:'Activity imported.',activityId:activity.id}}
}
export function newImport(files:File[],source='Device'):ImportJob {
  if(!files.length||files.length>LIMITS.files||files.reduce((s,f)=>s+f.size,0)>LIMITS.upload)throw new Error('Select up to 200 files, totaling at most 80 MB.')
  return {id:uid(),created:new Date().toISOString(),state:'queued',files:[],total:files.length,source,manifest:files.map(f=>({name:f.name,size:f.size}))}
}
export function recoverJobs(state:Workspace):Workspace {
  return {...state,imports:state.imports.map(j=>j.state==='processing'||j.state==='queued'?{...j,state:'interrupted'}:j),
    requests:state.requests.map(r=>r.state==='processing'?{...r,state:'unknown'}:r)}
}
export type WorkerMessage = {type:'activity';activity:Activity;name:string}|{type:'result';name:string;status:'unsupported'|'failed';message:string}|{type:'done'}|{type:'error';message:string}
export function processFile(file:Blob,name:string,source:string,onMessage:(m:Extract<WorkerMessage,{type:'activity'|'result'}>)=>Promise<void>):Promise<void>{
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('../infrastructure/import.worker.ts',import.meta.url),{type:'module'})
    let chain=Promise.resolve()
    const timer=setTimeout(()=>{worker.terminate();chain.finally(()=>reject(new Error('File processing timed out.'))) },LIMITS.timeout)
    const finish=(error?:Error)=>{clearTimeout(timer);worker.terminate();chain.then(()=>error?reject(error):resolve(),reject)}
    worker.onmessage=(e:MessageEvent<WorkerMessage>)=>{
      const m=e.data
      if(m.type==='done'){finish();return}
      if(m.type==='error'){finish(new Error(m.message));return}
      chain=chain.then(()=>onMessage(m))
    }
    worker.onerror=()=>finish(new Error('The file processor stopped.'))
    worker.postMessage({file,name,source})
  })
}
