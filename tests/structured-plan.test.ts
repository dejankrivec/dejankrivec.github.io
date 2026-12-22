import { describe, expect, it, vi } from 'vitest'
import { WorkspaceService } from '../src/application/workspace'
import { addDays, localDate, type AiProvider, type Repository } from '../src/domain/model'
import { undoChange } from '../src/domain/planning'
import { buildStructuredPlan, firstWeekLimits, structuredPlanJson, workoutTargets, type StructuredPlanInput } from '../src/domain/structured-planning'
import { exportBackup, validateBackup } from '../src/infrastructure/backup'
import { ready, session } from './helpers'

const start = addDays(localDate('UTC'), 7)
const ftp: StructuredPlanInput = {
  goal: 'ftp',
  baseline: { weeklyMinutes: 240, longestMinutes: 100, demandingDays: 1, thresholdMinutes: 24, highMinutes: 0, interrupted: false }
}
const step = (phase: string, minutes: number, effort: string) => ({ phase, seconds: minutes * 60, effort })
function steady(day: number, minutes: number, template = 'endurance') {
  return { day, template, purpose: 'Build consistent endurance.', sets: [{ repeats: 1, steps: [step('work', minutes, 'endurance')] }] }
}
function threshold(day: number, minutes: number) {
  return {
    day, template: 'threshold', purpose: 'Build sustained power.',
    sets: [
      { repeats: 1, steps: [step('warmup', 10, 'easy')] },
      { repeats: 2, steps: [step('work', minutes, 'threshold'), step('recovery', 4, 'easy')] },
      { repeats: 1, steps: [step('cooldown', 5, 'easy')] }
    ]
  }
}
const output = (...weeks: unknown[][]) => ({
  primaryDemand: 'Sustained power', gap: 'Sustained work fades late in a ride.', progressMarker: 'Finish both efforts on target.',
  weeks: weeks.map(sessions => ({ sessions }))
})

describe('FTP and gran fondo planning', () => {
  it('accepts unambiguous single-set and encoded sets while validating their contents',()=>{
    const workout=steady(0,40)
    const single=workout.sets[0]
    const profile=ready().profile
    const fitness:StructuredPlanInput={...ftp,goal:'gran-fondo'}
    expect(buildStructuredPlan(profile,start,1,fitness,output([{...workout,sets:single}]),[]).sessions).toHaveLength(1)
    expect(buildStructuredPlan(profile,start,1,fitness,output([{...workout,sets:JSON.stringify(workout.sets)}]),[]).sessions).toHaveLength(1)
    expect(()=>buildStructuredPlan(profile,start,1,ftp,output([{...workout,sets:{repeats:0,steps:[]}}]),[])).toThrow('invalid plan field')
  })
  it('constrains provider day offsets and rejects offsets outside the block week',()=>{
    const schema=structuredPlanJson as any
    expect(schema.properties.weeks.items.properties.sessions.items.properties.day.enum).toEqual([0,1,2,3,4,5,6])
    const workout=steady(7,40)
    expect(()=>buildStructuredPlan(ready().profile,start,1,ftp,output([workout]),[])).toThrow('day offset')
  })
  it('reports the invalid field or week count without saving a partial plan',()=>{
    const {profile}=ready()
    expect(()=>buildStructuredPlan(profile,start,2,ftp,output([steady(0,40)]),[])).toThrow('1 weeks instead of 2')
    const workout=steady(0,40)
    workout.sets[0].steps[0].seconds=5
    const invalid=output([workout])
    expect(()=>buildStructuredPlan(profile,start,1,ftp,invalid,[])).toThrow('weeks.0.sessions.0.sets.0.steps.0.seconds')
  })
  it('builds event-free Gran Fondo fitness and limits simultaneous progression', () => {
    const {profile}=ready()
    profile.maxMinutes=180
    const fitness:StructuredPlanInput={...ftp,goal:'gran-fondo',enduranceTarget:'Ride four hours comfortably'}
    const plan=buildStructuredPlan(profile,start,2,fitness,output(
      [threshold(0,10),steady(4,90)], [threshold(0,10),steady(4,100)]
    ),[])
    expect(plan.planning.input.enduranceTarget).toBe('Ride four hours comfortably')
    expect(plan.sessions).toHaveLength(4)
    expect(()=>buildStructuredPlan(profile,start,2,fitness,output(
      [threshold(0,10),steady(4,90)], [threshold(0,12),steady(4,100)]
    ),[])).toThrow('Increase long ride duration')
    expect(()=>buildStructuredPlan(profile,start,1,fitness,output([steady(0,40,'rehearsal')]),[])).toThrow('event-free')
  })

  it('uses the same baseline for distinct AI proposals and keeps structured workouts through preview, save and undo', async () => {
    let stored = ready()
    stored.profile = { ...stored.profile, maxMinutes: 150, ftp: 250 }
    stored.sessions = [
      { ...session(addDays(start, -2),'finished'), status: 'completed' },
      session(addDays(start, 1),'replace'),
      session(addDays(start, 29),'later')
    ]
    const repo: Repository = {
      get: async () => structuredClone(stored),
      save: async (state, version) => {
        expect(stored.version).toBe(version)
        stored = validateBackup(exportBackup({...state,version:version+1}),state.id)
        return structuredClone(stored)
      },
      delete: async () => {}
    }
    const generate = vi.fn<AiProvider['generate']>().mockImplementation(async(_key,_model,_prompt,data)=>{
      if((data as {goal:string}).goal==='ftp')return output(
        [threshold(0,10),steady(4,90)], [threshold(0,12),steady(4,90)],
        [threshold(0,12),steady(4,95)], [steady(0,45),steady(4,80)]
      )
      return output(
        [steady(0,45),steady(4,90)], [steady(0,43),steady(4,105,'rehearsal')],
        [steady(0,45),steady(4,115,'rehearsal')], [steady(0,40),steady(4,50)]
      )
    })
    const service = new WorkspaceService(repo,{validate:async()=>{},generate},stored.id,()=>{})
    await service.open()
    await expect(service.plan('',start,4,ftp)).rejects.toThrow('credential')
    expect(generate).not.toHaveBeenCalled()
    const ftpProposal = await service.plan('stored',start,4,ftp)
    const fondoProposal = await service.plan('stored',start,4,{
      ...ftp,goal:'gran-fondo',event:{date:addDays(start,28),distanceKm:120,elevationM:1800,expectedMinutes:300,
        objective:'finish',terrain:'Sustained final climb'}
    })
    expect(generate.mock.calls[0][3]).toMatchObject({goal:'ftp',firstWeekLimits:{minutes:240,longest:100}})
    expect(generate.mock.calls[1][3]).toMatchObject({goal:'gran-fondo',firstWeekLimits:{minutes:240,longest:100}})
    expect(stored.sessions.map(s=>s.id)).toEqual(['finished','replace','later'])
    expect(ftpProposal.sessions.some(s=>s.workout?.template==='threshold')).toBe(true)
    expect(fondoProposal.sessions.some(s=>s.workout?.template==='rehearsal')).toBe(true)
    expect(stored.requests[1].context?.planningInput?.event?.distanceKm).toBe(120)
    await service.accept(fondoProposal)
    expect(stored.sessions.some(s=>s.id==='replace')).toBe(false)
    expect(stored.sessions.some(s=>s.id==='finished')).toBe(true)
    expect(stored.sessions.some(s=>s.id==='later')).toBe(true)
    const rehearsal=stored.sessions.find(s=>s.workout?.template==='rehearsal')!
    expect(workoutTargets(rehearsal.workout!,rehearsal.ftp)[0]).toContain('138–188 W')
    await expect(service.accept(ftpProposal)).rejects.toThrow('changed')
    await service.update(s=>undoChange(s,s.changes.at(-1)!.id))
    expect(stored.sessions.map(s=>s.id)).toEqual(['finished','replace','later'])
  })

  it('rejects generated sessions exceeding each first-week limit or conflicting with completed sessions', () => {
    const {profile}=ready()
    profile.maxMinutes=180
    expect(()=>buildStructuredPlan(profile,start,1,ftp,output([threshold(0,10),steady(3,110)]),[])).toThrow('Week one')
    expect(()=>buildStructuredPlan(profile,start,1,ftp,output([threshold(0,15)]),[])).toThrow('Week one')
    expect(()=>buildStructuredPlan(profile,start,1,ftp,output([threshold(0,10),threshold(3,2)]),[])).toThrow('Week one')
    expect(()=>buildStructuredPlan(profile,start,1,ftp,output([threshold(0,10),steady(2,100),steady(4,100)]),[])).toThrow('Week one')
    expect(()=>buildStructuredPlan(profile,start,1,ftp,output([threshold(0,10)]),[{...session(start),status:'completed'}])).toThrow('conflicts')
  })

  it('uses a conservative RPE introduction after a break and reserves the event date', () => {
    const {profile}=ready()
    const returning={...ftp,baseline:{...ftp.baseline,interrupted:true}}
    expect(firstWeekLimits(profile,returning)).toMatchObject({minutes:168,longest:75,demandingDays:0,threshold:0,high:0})
    const intro=buildStructuredPlan(profile,start,1,returning,output([steady(0,40)]),[])
    expect(workoutTargets(intro.sessions[0].workout!,intro.sessions[0].ftp)[0]).toContain('RPE 2–4')
    expect(()=>buildStructuredPlan(profile,start,1,returning,output([threshold(0,5)]),[])).toThrow('Week one')
    const event:StructuredPlanInput={...ftp,goal:'gran-fondo',
      event:{date:addDays(start,2),distanceKm:120,elevationM:1800,expectedMinutes:300,objective:'finish',terrain:'Hilly'}}
    expect(()=>buildStructuredPlan(profile,start,1,event,output([steady(2,30)]),[])).toThrow('outside')
  })

  it('leaves the calendar intact when the provider fails or the generated workout exceeds the first-week limit', async () => {
    let stored=ready()
    stored.profile.maxMinutes=180
    stored.sessions=[session(addDays(start,1),'keep')]
    const repo:Repository={
      get:async()=>structuredClone(stored),
      save:async (state,version)=>stored={...state,version:version+1},
      delete:async()=>{}
    }
    const generate=vi.fn<AiProvider['generate']>().mockRejectedValueOnce(new Error('Provider unavailable'))
      .mockResolvedValueOnce(output([threshold(0,10),steady(4,110)]))
    const service=new WorkspaceService(repo,{validate:async()=>{},generate},stored.id,()=>{})
    await service.open()
    await expect(service.plan('stored',start,1,ftp)).rejects.toThrow('Provider unavailable')
    await expect(service.plan('stored',start,1,ftp)).rejects.toThrow('Week one')
    expect(stored.sessions.map(s=>s.id)).toEqual(['keep'])
    expect(stored.proposals).toEqual([])
  })
})
