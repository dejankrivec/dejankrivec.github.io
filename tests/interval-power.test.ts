import { Encoder, Profile } from '@garmin/fitsdk'
import { describe, expect, it, vi } from 'vitest'
import { WorkspaceService } from '../src/application/workspace'
import { completeStrength } from '../src/domain/activity-calendar'
import { analyzeIntervalPower, type FitTiming } from '../src/domain/interval-power'
import { addDays, localDate, type Activity, type Repository, type Sample, type Session } from '../src/domain/model'
import { exportBackup, validateBackup } from '../src/infrastructure/backup'
import { parseActivity } from '../src/infrastructure/parsers'
import { ready, session } from './helpers'

const today=localDate('UTC')
const origin=Date.parse(today+'T01:00:00Z')
const date=(seconds:number)=>new Date(origin+seconds*1000)
const steps=[60,120,60,120,60]
const bases=[0,60,180,240,360]
const planned:Session={...session(today),ftp:250,workout:{template:'threshold',sets:[
  {repeats:1,steps:[{phase:'warmup',seconds:60,effort:'easy'}]},
  {repeats:1,steps:[{phase:'work',seconds:120,effort:'threshold'},{phase:'recovery',seconds:60,effort:'easy'}]},
  {repeats:1,steps:[{phase:'work',seconds:120,effort:'threshold'},{phase:'cooldown',seconds:60,effort:'easy'}]}
]}}
const timing:FitTiming={
  laps:steps.map((length,i)=>({start:bases[i],end:bases[i]+length,stepIndex:i,timerSeconds:length})),pauses:[]
}
const activity:Activity={id:'ride',fingerprint:'test-fingerprint',source:'Device',sport:'cycling',start:date(0).toISOString(),
  moving:420,elapsed:420,filename:'test.fit',samples:[],permissions:'cloud-no-ai',fitTiming:timing}
const samples:Sample[]=Array.from({length:421},(_,i)=>({time:date(i).toISOString(),watts:i>=60&&i<180?235:i>=240&&i<360?195:110}))

describe('FIT interval power',()=>{
  it('uses the saved wattage range, measured coverage and time in range for each work step',()=>{
    const report=analyzeIntervalPower(planned,activity,samples)
    expect(report).toMatchObject({status:'partial',alignment:'workout-steps'})
    expect(report.intervals).toEqual([
      {targetLow:220,targetHigh:250,plannedSeconds:120,recordedSeconds:120,coveredSeconds:120,averageWatts:235,inRangeSeconds:120,status:'met'},
      {targetLow:220,targetHigh:250,plannedSeconds:120,recordedSeconds:120,coveredSeconds:120,averageWatts:195,inRangeSeconds:0,status:'off-target'}
    ])
    const fallback={...activity,fitTiming:{...timing,laps:timing.laps.map(({stepIndex,...lap})=>lap)}}
    expect(analyzeIntervalPower(planned,fallback,samples).alignment).toBe('laps')
    expect(analyzeIntervalPower(planned,{...fallback,elapsed:999},samples).reason).toBe('alignment')
  })

  it('removes timer pauses, counts zero watts, and leaves uncertain intervals unassessed',()=>{
    const paused:Activity={...activity,elapsed:430,fitTiming:{
      laps:timing.laps.map(l=>({...l,start:l.start>=180?l.start+10:l.start,end:l.end>=180?l.end+10:l.end})),
      pauses:[{start:100,end:110}]
    }}
    const withPause=samples.map((s,i)=>i>=100?{...s,time:date(i+10).toISOString()}:s)
    expect(analyzeIntervalPower(planned,paused,withPause).intervals[0]).toMatchObject({recordedSeconds:120,coveredSeconds:119,averageWatts:235,status:'met'})
    expect(analyzeIntervalPower(planned,activity,samples.map(s=>({...s,watts:0}))).intervals[0]).toMatchObject({averageWatts:0,status:'off-target'})
    const incomplete=samples.filter((_,i)=>i<85||i>=180&&i<280)
    expect(analyzeIntervalPower(planned,activity,incomplete)).toMatchObject({status:'unknown',reason:'coverage'})
    expect(analyzeIntervalPower(planned,{...activity,fitTiming:undefined},samples).reason).toBe('no-laps')
    expect(analyzeIntervalPower({...planned,ftp:null},activity,samples).reason).toBe('no-target')
  })

  it('does not describe a shortened final recorded step as failed unless a following step confirms the end',()=>{
    const truncated={...activity,fitTiming:{pauses:[],laps:[timing.laps[0],{...timing.laps[1],end:130,timerSeconds:70}]}}
    expect(analyzeIntervalPower(planned,truncated,samples).intervals[0]).toMatchObject({recordedSeconds:70,status:'unknown'})
    const withRecovery={...truncated,fitTiming:{...truncated.fitTiming,laps:[...truncated.fitTiming.laps,{start:130,end:190,stepIndex:2,timerSeconds:60}]}}
    expect(analyzeIntervalPower(planned,withRecovery,samples).intervals[0].status).toBe('short')
  })

  it('decodes real FIT lap and timer fields from a synthetic FIT activity',async()=>{
    const encoder=new Encoder()
    encoder.onMesg(Profile.MesgNum.FILE_ID,{type:'activity',manufacturer:'development',timeCreated:date(0)} as any)
    encoder.onMesg(Profile.MesgNum.EVENT,{timestamp:date(0),event:'timer',eventType:'start'} as any)
    encoder.onMesg(Profile.MesgNum.RECORD,{timestamp:date(0),power:180} as any)
    encoder.onMesg(Profile.MesgNum.EVENT,{timestamp:date(10),event:'timer',eventType:'stopAll'} as any)
    encoder.onMesg(Profile.MesgNum.EVENT,{timestamp:date(15),event:'timer',eventType:'start'} as any)
    encoder.onMesg(Profile.MesgNum.LAP,{startTime:date(0),timestamp:date(50),totalTimerTime:45,wktStepIndex:0} as any)
    encoder.onMesg(Profile.MesgNum.SESSION,{startTime:date(0),timestamp:date(50),sport:'cycling',totalElapsedTime:50,totalTimerTime:45} as any)
    const parsed=await parseActivity('recorded.fit',encoder.close())
    expect(parsed.fitTiming).toEqual({laps:[{start:0,end:50,timerSeconds:45,stepIndex:0}],pauses:[{start:10,end:15}]})
  })
})

describe('scheduled workout completion',()=>{
  it('saves notes, linked ride, effort and analysis together and persists them through storage',async()=>{
    let stored=ready()
    stored.sessions=[planned]
    stored.activities=[activity]
    stored.notes=[{id:'prior',sessionId:planned.id,text:'Existing note',updated:date(0).toISOString()}]
    const repo:Repository={
      get:async()=>structuredClone(stored),
      save:async (state,version)=>stored=validateBackup(exportBackup({...state,version:version+1}),state.id),
      delete:async()=>{}
    }
    const service=new WorkspaceService(repo,{validate:async()=>{},generate:vi.fn()},stored.id,()=>{})
    await service.open()
    const load=vi.fn(async()=>samples)
    await service.completeRide(planned.id,activity.id,{note:'Legs felt heavy',actualRpe:8,modified:true},load)
    expect(load).toHaveBeenCalledOnce()
    expect(stored.sessions[0]).toMatchObject({status:'completed',activityId:activity.id,actualRpe:8,modified:true,
      powerAnalysis:{status:'partial',activityId:activity.id}})
    expect(stored.notes[0].text).toBe('Existing note\n\nLegs felt heavy')
    expect(stored.activities[0].fitTiming).toEqual(timing)
    expect(stored.changes).toHaveLength(1)
  })

  it('requires date confirmation and rejects completing future strength workouts',async()=>{
    const state=ready()
    state.sessions=[{...planned,date:addDays(today,-1)}, {...session(today,'gym'),kind:'strength'},
      {...session(addDays(today,1),'future-gym'),kind:'strength'}]
    state.activities=[activity]
    const service=new WorkspaceService({get:async()=>state,save:vi.fn(),delete:async()=>{}},
      {validate:async()=>{},generate:vi.fn()},state.id,()=>{})
    await service.open()
    const load=vi.fn(async()=>samples)
    await expect(service.completeRide(planned.id,activity.id,{},load)).rejects.toThrow('different day')
    expect(load).not.toHaveBeenCalled()
    const completed=completeStrength(state,'gym',true)
    expect(completed.sessions[1].status).toBe('completed')
    expect(completeStrength(completed,'gym',false).sessions[1].status).toBe('planned')
    expect(()=>completeStrength(state,'future-gym',true)).toThrow('past')
    expect(()=>completeStrength(state,planned.id,true)).toThrow('Strength')
  })
})
