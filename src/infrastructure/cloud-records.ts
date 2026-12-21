import { newWorkspace, type Workspace } from '../domain/model'
import { exportBackup, validateBackup } from './backup'

export interface CloudRecord { key:string; value:unknown }
export function encodeRecords(input:Workspace,partial=false):CloudRecord[] {
  const state=JSON.parse(exportBackup(input)).workspace as Workspace
  const {version,activities,pendingDuplicates,sessions,notes,ftpHistory,imports,proposals,changes,requests,...meta}=state
  const lists={activities,pendingDuplicates,sessions,notes,imports,proposals,changes,requests}
  const order=Object.fromEntries(Object.entries(lists).map(([k,v])=>[k,v.map(x=>x.id)]))
  if(partial)for(const kind of ['activities','pendingDuplicates','imports'])delete order[kind]
  const records:CloudRecord[]=[{key:'meta',value:{...meta,order}}]
  for(const [kind,list] of Object.entries(lists)){
    for(const entry of list){
      const value=structuredClone(entry)
      if('samples' in value){
        const samples=value.samples
        const sampleCount=samples.length||value.sampleCount||0
        delete value.sampleCount
        Object.assign(value,{sampleCount})
        value.samples=[]
        value.permissions='cloud-no-ai'
        // Fixed-size chunks keep request and row sizes bounded.
        for(let i=0;i<samples.length;i+=1000)
          records.push({key:kind+'/'+entry.id+'/samples/'+String(i/1000).padStart(6,'0'),value:samples.slice(i,i+1000)})
      }
      records.push({key:kind+'/'+entry.id,value})
    }
  }
  ftpHistory.forEach((value,i)=>records.push({key:'ftpHistory/'+String(i).padStart(6,'0'),value}))
  return records.sort((a,b)=>a.key.localeCompare(b.key))
}
export function decodeRecords(id:string,version:number,records:CloudRecord[],partial=false):Workspace {
  if(!records.length)return {...newWorkspace(id),version}
  const meta=records.find(r=>r.key==='meta')
  if(!meta)throw new Error('Cloud records are incomplete. Refresh before continuing.')
  const state={...meta.value as object,version} as Workspace
  const kinds=['activities','pendingDuplicates','sessions','notes','ftpHistory','imports','proposals','changes','requests'] as const
  const order=(meta.value as {order?:Record<string,string[]>}).order??{}
  for(const kind of kinds){
    const list=records.filter(r=>r.key.startsWith(kind+'/')&&!r.key.includes('/samples/')).sort((a,b)=>a.key.localeCompare(b.key))
    if(order[kind])list.sort((a,b)=>order[kind].indexOf(a.key.slice(kind.length+1))-order[kind].indexOf(b.key.slice(kind.length+1)))
    ;(state[kind] as unknown[])=list.map(r=>structuredClone(r.value))
  }
  for(const kind of ['activities','pendingDuplicates'] as const)
    for(const a of state[kind]){
      a.samples=records.filter(r=>r.key.startsWith(kind+'/'+a.id+'/samples/')).sort((a,b)=>a.key.localeCompare(b.key)).flatMap(r=>r.value as typeof a.samples)
      if(a.sampleCount!==a.samples.length&&(!partial||a.samples.length>0))throw new Error('Activity samples are incomplete. Refresh your data before analysis.')
    }
  return validateBackup(JSON.stringify({format:'veloflow',schema:2,workspace:state}),id)
}
export function diffRecords(before:CloudRecord[],after:CloudRecord[]){
  const old=new Map(before.map(r=>[r.key,JSON.stringify(r.value)])), next=new Map(after.map(r=>[r.key,r]))
  return {
    puts:after.filter(r=>old.get(r.key)!==JSON.stringify(r.value)),
    deletes:before.filter(r=>!next.has(r.key)).map(r=>r.key)
  }
}
