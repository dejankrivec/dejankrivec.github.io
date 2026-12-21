import { z } from 'zod'
import type { Activity, Sample, Session } from './model'
import { workoutPowerRange, type StructuredWorkout } from './structured-planning'

const seconds = z.number().finite().min(0)
const span = z.object({ start: seconds, end: seconds })
export const fitTimingSchema = z.object({
  laps: z.array(span.extend({ stepIndex: seconds.int().optional(), timerSeconds: seconds.optional() })).max(1500),
  pauses: z.array(span).max(1500)
})
export type FitTiming = z.infer<typeof fitTimingSchema>
const resultSchema = z.object({
  targetLow: seconds, targetHigh: seconds, plannedSeconds: seconds,
  recordedSeconds: seconds.optional(), coveredSeconds: seconds.optional(),
  averageWatts: seconds.optional(), inRangeSeconds: seconds.optional(),
  status: z.enum(['met', 'off-target', 'short', 'unknown'])
})
export const powerAnalysisSchema = z.object({
  version: z.literal(1), activityId: z.string().min(1).max(200),
  status: z.enum(['met', 'partial', 'unknown']),
  alignment: z.enum(['workout-steps', 'laps', 'none']),
  reason: z.enum(['no-plan', 'no-target', 'no-laps', 'alignment', 'coverage']).optional(),
  intervals: z.array(resultSchema).max(1000)
})
export type PowerAnalysis = z.infer<typeof powerAnalysisSchema>

type Step = StructuredWorkout['sets'][number]['steps'][number]
type Lap = FitTiming['laps'][number]
const durationTolerance = (duration: number) => Math.max(3, Math.min(15, duration * .08))
const overlap = (start: number, end: number, otherStart: number, otherEnd: number) =>
  Math.max(0, Math.min(end, otherEnd) - Math.max(start, otherStart))

function activeSeconds(start: number, end: number, pauses: FitTiming['pauses']) {
  let active=end-start
  let low=0,high=pauses.length
  while(low<high){
    const middle=(low+high)>>>1
    if(pauses[middle].end<=start)low=middle+1
    else high=middle
  }
  for(let i=low;i<pauses.length;i++){
    const pause=pauses[i]
    if(pause.start>=end)break
    active-=overlap(start,end,pause.start,pause.end)
  }
  return Math.max(0,active)
}

function expandWorkout(workout: StructuredWorkout) {
  const steps: { step: Step; index: number; indexWithRepeat: number }[]=[]
  let index=0, indexWithRepeat=0
  for(const set of workout.sets){
    for(let repeat=0;repeat<set.repeats;repeat++){
      set.steps.forEach((step,offset)=>steps.push({step,index:index+offset,indexWithRepeat:indexWithRepeat+offset}))
    }
    index+=set.steps.length
    indexWithRepeat+=set.steps.length+(set.repeats>1?1:0)
  }
  return steps
}

export function analyzeIntervalPower(session: Session,activity: Activity,samples: Sample[]): PowerAnalysis {
  const unknown=(reason: NonNullable<PowerAnalysis['reason']>):PowerAnalysis=>({
    version:1,activityId:activity.id,status:'unknown',alignment:'none',reason,intervals:[]
  })
  if(!session.workout)return unknown('no-plan')
  if(!session.ftp)return unknown('no-target')
  const timing=activity.fitTiming
  if(!timing?.laps.length)return unknown('no-laps')
  const steps=expandWorkout(session.workout)
  if(steps.length>1000)return unknown('alignment')
  const {laps,pauses}=timing
  if(pauses.some((p,i)=>p.end<=p.start||(i>0&&p.start<pauses[i-1].end))||
     laps.some((lap,i)=>lap.end<=lap.start||(i>0&&(lap.start<laps[i-1].end||
        activeSeconds(laps[i-1].end,lap.start,pauses)>2))))return unknown('alignment')
  if(activeSeconds(0,laps[0].start,pauses)>5||laps.length>steps.length)return unknown('alignment')

  const activeByLap=laps.map(lap=>activeSeconds(lap.start,lap.end,pauses))
  const matchesLength=(lap:Lap,i:number)=>Math.abs(activeByLap[i]-steps[i].step.seconds)<=durationTolerance(steps[i].step.seconds)
  const withMarkers=laps.some(matchesLength)&&laps.every(lap=>lap.stepIndex!=null)&&(
    laps.every((lap,i)=>lap.stepIndex===i)||
    laps.every((lap,i)=>lap.stepIndex===steps[i].index)||
    laps.every((lap,i)=>lap.stepIndex===steps[i].indexWithRepeat))
  // Unindexed lap boundaries are usable only when the whole duration pattern matches.
  const rideEnd=activity.elapsed
  const withLaps=laps.every(lap=>lap.stepIndex==null)&&laps.length===steps.length&&laps.length>=3&&
    new Set(steps.map(({step})=>step.seconds)).size>=2&&laps.every(matchesLength)&&
    rideEnd!=null&&Math.abs(laps.at(-1)!.end-rideEnd)<=5
  if(!withMarkers&&!withLaps)return unknown('alignment')
  if(laps.some((lap,i)=>lap.timerSeconds!=null&&Math.abs(lap.timerSeconds-activeByLap[i])>3))return unknown('alignment')

  const origin=Date.parse(activity.start)
  if(!Number.isFinite(origin)||(activity.sampleCount!=null&&activity.sampleCount!==samples.length))return unknown('coverage')
  const points=samples.map(s=>({second:(Date.parse(s.time)-origin)/1000,watts:s.watts}))
    .filter(p=>Number.isFinite(p.second)).sort((a,b)=>a.second-b.second)
  let cursor=0
  const intervals:PowerAnalysis['intervals']=[]
  steps.forEach(({step},index)=>{
    if(step.phase!=='work')return
    const range=workoutPowerRange(step.effort,session.ftp!)
    if(!range)return
    const [targetLow,targetHigh]=range
    const result:PowerAnalysis['intervals'][number]={targetLow,targetHigh,plannedSeconds:step.seconds,status:'unknown'}
    const lap=laps[index]
    intervals.push(result)
    if(!lap)return
    const recorded=activeByLap[index]
    result.recordedSeconds=recorded
    while(cursor+1<points.length&&points[cursor+1].second<=lap.start)cursor++
    let covered=0,weighted=0,inRange=0
    for(let i=cursor;i+1<points.length&&points[i].second<lap.end;i++){
      const {second,watts}=points[i],next=points[i+1].second
      if(watts==null||!Number.isFinite(watts)||watts<0||next<=second||next-second>5)continue
      const from=Math.max(second,lap.start),to=Math.min(next,lap.end)
      if(from>=to)continue
      const active=activeSeconds(from,to,pauses)
      covered+=active
      weighted+=watts*active
      if(watts>=targetLow&&watts<=targetHigh)inRange+=active
    }
    result.coveredSeconds=covered
    if(!covered||covered<recorded*.8)return
    result.averageWatts=Math.round(weighted/covered)
    result.inRangeSeconds=inRange
    if(recorded<step.seconds-durationTolerance(step.seconds)){
      // The next identifiable step confirms an early end. A recording that simply stops does not.
      if(laps[index+1])result.status='short'
      return
    }
    if(!matchesLength(lap,index))return
    result.status=weighted/covered>=targetLow&&weighted/covered<=targetHigh&&inRange/covered>=.7?'met':'off-target'
  })
  const status=intervals.length&&intervals.every(i=>i.status==='met')?'met':
    intervals.some(i=>i.status==='off-target'||i.status==='short')?'partial':'unknown'
  return {version:1,activityId:activity.id,status,alignment:withMarkers?'workout-steps':'laps',
    reason:status==='unknown'?'coverage':undefined,intervals}
}
