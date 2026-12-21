import { Decoder, Stream } from '@garmin/fitsdk'
import { XMLParser, XMLValidator } from 'fast-xml-parser'
import { unzipSync } from 'fflate'
import type { Activity, Sample } from '../domain/model'
import type { FitTiming } from '../domain/interval-power'
import { uid } from '../domain/model'
import { LIMITS } from '../domain/limits'
const arr=(v:any):any[]=>v==null?[]:Array.isArray(v)?v:[v]
const num=(v:any):number|undefined=>v==null||v===''||!Number.isFinite(Number(v))?undefined:Number(v)
function timestamp(v:any):string|undefined {
  if(v instanceof Date) return Number.isNaN(v.getTime())?undefined:v.toISOString()
  if(typeof v!=='string'|| !/(Z|[+-]\d\d:\d\d)$/i.test(v)) return undefined
  const n=Date.parse(v);return Number.isNaN(n)?undefined:new Date(n).toISOString()
}
function zone(v:any):string|undefined {return typeof v==='string'?v.match(/(Z|[+-]\d\d:\d\d)$/i)?.[1]:undefined}
function fitTiming(start:string,laps:any[],events:any[]):FitTiming|undefined {
  if(!laps.length||laps.length>1500||events.length>3000)return
  const origin=Date.parse(start)
  const second=(v:unknown)=>{
    const time=timestamp(v)
    if(time==null)return undefined
    const offset=(Date.parse(time)-origin)/1000
    return offset>=0?offset:undefined
  }
  const lapTimes:FitTiming['laps']=[]
  for(const lap of laps){
    const from=second(lap.startTime),to=second(lap.timestamp)
    if(from==null||to==null||to<=from)return
    const index=num(lap.wktStepIndex),timerSeconds=num(lap.totalTimerTime)
    lapTimes.push({start:from,end:to,stepIndex:index!=null&&Number.isInteger(index)&&index>=0?index:undefined,
      timerSeconds:timerSeconds!=null&&timerSeconds>=0?timerSeconds:undefined})
  }
  const pauses:FitTiming['pauses']=[]
  let stopped:number|undefined
  for(const event of events){
    if(event.event!=='timer')continue
    const at=second(event.timestamp)
    if(at==null)continue
    if(['stop','stopAll','stopDisable','stopDisableAll'].includes(event.eventType))stopped??=at
    if(event.eventType==='start'&&stopped!=null){
      if(at>stopped)pauses.push({start:stopped,end:at})
      stopped=undefined
    }
  }
  return {laps:lapTimes.sort((a,b)=>a.start-b.start),pauses:pauses.sort((a,b)=>a.start-b.start)}
}
function deep(v:any,key:string):any {
  if(!v||typeof v!=='object')return undefined
  if(v[key]!=null)return v[key]
  for(const x of Object.values(v)){const r=deep(x,key);if(r!=null)return r}
}
function mean(values:(number|undefined)[]):number|undefined {
  const valid=values.filter((v):v is number=>v!=null)
  return valid.length?valid.reduce((a,b)=>a+b,0)/valid.length:undefined
}
function haversine(a:any,b:any):number|undefined {
  const lat1=num(a?.['@_lat']),lon1=num(a?.['@_lon']),lat2=num(b?.['@_lat']),lon2=num(b?.['@_lon'])
  if([lat1,lon1,lat2,lon2].some(x=>x==null))return undefined
  const rad=Math.PI/180, h=Math.sin((lat2!-lat1!)*rad/2)**2+Math.cos(lat1!*rad)*Math.cos(lat2!*rad)*Math.sin((lon2!-lon1!)*rad/2)**2
  return 6371000*2*Math.asin(Math.min(1,Math.sqrt(h)))
}
export async function fingerprint(bytes:Uint8Array):Promise<string>{
  const hash=await crypto.subtle.digest('SHA-256',new Uint8Array(bytes).buffer)
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
}
export async function parseActivity(name:string,bytes:Uint8Array):Promise<Activity>{
  const ext=name.split('.').at(-1)?.toLowerCase()
  let start:string|undefined, sourceTimezone:string|undefined, sport='cycling', elapsed:number|undefined,moving:number|undefined,distance:number|undefined,elevation:number|undefined
  let samples:Sample[]=[],source=/mywhoosh/i.test(name)?'MyWhoosh':/strava/i.test(name)?'Strava':'Device',sourceId:string|undefined
  let avgPower:number|undefined,avgHr:number|undefined,avgCad:number|undefined
  let workoutName:string|undefined,tss:number|undefined
  let timing:FitTiming|undefined
  const nameValue=(v:unknown)=>typeof v==='string'&&v.trim()?v.trim().slice(0,200):undefined
  const stress=(v:unknown)=>{const n=num(v);return n!=null&&n>=0?n:undefined}
  const identifySource=(v:unknown)=>{
    if(typeof v!=='string')return
    if(/mywhoosh/i.test(v))source='MyWhoosh'
    else if(/strava/i.test(v))source='Strava'
  }
  if(ext==='fit'){
    const stream=Stream.fromByteArray(Array.from(bytes)), decoder=new Decoder(stream)
    if(!decoder.isFIT()||!decoder.checkIntegrity())throw new Error('Invalid FIT header or checksum.')
    const {messages,errors}=decoder.read()
    if(errors.length)throw new Error('FIT file could not be decoded.')
    const sessions=messages.sessionMesgs??[]
    const session=sessions[0]
    const fileId=messages.fileIdMesgs?.[0] as any
    if(source==='Device')identifySource(fileId?.productName)
    workoutName=nameValue((messages.workoutMesgs?.[0] as any)?.wktName)
    tss=stress(session?.trainingStressScore)
    const records=(messages.recordMesgs??[]) as any[]
    if(!session&&!records.length)throw new Error('No activity records found.')
    start=timestamp(session?.startTime)??timestamp(records[0]?.timestamp)
    sport=sessions.length>1?'multisport':String(session?.sport??'unknown')
    elapsed=num(session?.totalElapsedTime);moving=num(session?.totalTimerTime);distance=num(session?.totalDistance)
    elevation=num(session?.totalAscent);avgPower=num(session?.avgPower);avgHr=num(session?.avgHeartRate);avgCad=num(session?.avgCadence)
    samples=records.flatMap(r=>{const time=timestamp(r.timestamp);return time?[{time,watts:num(r.power),heartRate:num(r.heartRate),cadence:num(r.cadence),altitude:num(r.enhancedAltitude??r.altitude),distance:num(r.distance)}]:[]})
    if(start&&sessions.length===1)timing=fitTiming(start,messages.lapMesgs??[],messages.eventMesgs??[])
  } else if(ext==='tcx'||ext==='gpx'){
    const xml=new TextDecoder().decode(bytes)
    if(/<!DOCTYPE|<!ENTITY/i.test(xml)||XMLValidator.validate(xml)!==true)throw new Error('Invalid or unsafe XML.')
    const doc=new XMLParser({ignoreAttributes:false,removeNSPrefix:true,parseTagValue:false,parseAttributeValue:false,processEntities:false}).parse(xml)
    if(ext==='tcx'){
      const activity=arr(doc?.TrainingCenterDatabase?.Activities?.Activity)[0]
      if(!activity)throw new Error('No TCX activity found.')
      if(source==='Device')identifySource(activity.Creator?.Name??doc?.TrainingCenterDatabase?.Author?.Name)
      workoutName=nameValue(activity.Name)
      tss=stress(deep(activity.Extensions,'TrainingStressScore')??deep(activity.Extensions,'TSS'))
      sport=String(activity['@_Sport']??'unknown').toLowerCase()
      const laps=arr(activity.Lap),points=laps.flatMap(l=>arr(l.Track).flatMap(t=>arr(t.Trackpoint)))
      const raw=activity.Id??laps[0]?.['@_StartTime']??points[0]?.Time
      start=timestamp(raw);sourceTimezone=zone(raw)
      const sum=(key:string)=>{const a=laps.map(l=>num(l[key])).filter((x):x is number=>x!=null);return a.length?a.reduce((x,y)=>x+y,0):undefined}
      moving=sum('TotalTimeSeconds');distance=sum('DistanceMeters')
      samples=points.flatMap(p=>{const time=timestamp(p.Time);return time?[{time,watts:num(deep(p.Extensions,'Watts')),heartRate:num(p.HeartRateBpm?.Value),cadence:num(p.Cadence??deep(p.Extensions,'RunCadence')),altitude:num(p.AltitudeMeters),distance:num(p.DistanceMeters)}]:[]})
    }else{
      const gpx=doc?.gpx
      if(!gpx)throw new Error('No GPX track found.')
      if(source==='Device')identifySource(gpx['@_creator'])
      const tracks=arr(gpx.trk),points=tracks.flatMap(t=>arr(t.trkseg).flatMap(s=>arr(s.trkpt)))
      if(!points.length)throw new Error('No GPX track points found.')
      workoutName=nameValue(tracks[0]?.name)
      tss=stress(deep(tracks[0]?.extensions,'TrainingStressScore')??deep(tracks[0]?.extensions,'TSS'))
      start=timestamp(points[0]?.time);sourceTimezone=zone(points[0]?.time)
      sport=String(tracks[0]?.type??'unknown').toLowerCase()
      let meters=0,ascent=0,hasDistance=false,hasElevation=false
      for(let i=1;i<points.length;i++){
        const d=haversine(points[i-1],points[i]);if(d!=null){meters+=d;hasDistance=true}
        const a=num(points[i-1].ele),b=num(points[i].ele);if(a!=null&&b!=null){ascent+=Math.max(0,b-a);hasElevation=true}
      }
      distance=hasDistance?meters:undefined;elevation=hasElevation?ascent:undefined
      samples=points.flatMap(p=>{const time=timestamp(p.time);return time?[{time,watts:num(deep(p,'power')??deep(p,'watts')),heartRate:num(deep(p,'hr')),cadence:num(deep(p,'cad')),altitude:num(p.ele)}]:[]})
    }
  } else throw new Error('Unsupported file type.')
  if(!start)throw new Error('A timestamp with a timezone is required.')
  samples.sort((a,b)=>a.time.localeCompare(b.time))
  if(elevation==null){
    let ascent=0,known=false
    for(let i=1;i<samples.length;i++){
      const a=samples[i-1].altitude,b=samples[i].altitude
      if(a!=null&&b!=null){ascent+=Math.max(0,b-a);known=true}
    }
    if(known)elevation=ascent
  }
  if(elapsed==null&&samples.length>1)elapsed=(Date.parse(samples.at(-1)!.time)-Date.parse(samples[0].time))/1000
  avgPower??=mean(samples.map(s=>s.watts));avgHr??=mean(samples.map(s=>s.heartRate));avgCad??=mean(samples.map(s=>s.cadence))
  if(source==='Strava')sourceId=name.split('/').at(-1)?.match(/^(\d+)(?:[_.-]|$)/)?.[1]
  return {id:uid(),fingerprint:await fingerprint(bytes),source,sourceId,sport,name:workoutName,tss,start,sourceTimezone,elapsed,moving,distance,elevation,fitTiming:timing,
    averagePower:avgPower,averageHeartRate:avgHr,averageCadence:avgCad,samples,permissions:'local-only',filename:name}
}
export function unpack(name:string,bytes:Uint8Array):{name:string;bytes?:Uint8Array;error?:string}[]{
  if(bytes.byteLength>LIMITS.upload)throw new Error('File exceeds the upload limit.')
  if(!name.toLowerCase().endsWith('.zip'))return [{name,bytes}]
  if(bytes[0]!==0x50||bytes[1]!==0x4b)throw new Error('Invalid ZIP archive.')
  let count=0,total=0
  const entries:{name:string;error?:string}[]=[]
  const files=unzipSync(bytes,{filter:f=>{
    count++;total+=f.originalSize
    if(count>LIMITS.files||total>LIMITS.expanded||f.originalSize>Math.max(1,f.size)*LIMITS.ratio)throw new Error('Archive exceeds safety limits.')
    if(f.name.startsWith('/')||f.name.includes('\\')||f.name.split('/').includes('..')||/^[a-z]:/i.test(f.name))throw new Error('Unsafe archive path.')
    if(f.name.endsWith('/'))return false
    const supported=/\.(fit|tcx|gpx)$/i.test(f.name)
    entries.push({name:f.name,error:supported?undefined:'Unsupported file type.'})
    return supported
  }})
  return entries.map(e=>({...e,bytes:e.error?undefined:files[e.name]}))
}
