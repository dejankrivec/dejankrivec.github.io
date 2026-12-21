import { describe, expect, it } from 'vitest'
import { Encoder, Profile } from '@garmin/fitsdk'
import { strToU8 } from 'fflate'
import { activityDate, activityName, activitySeconds, activitySource, calendarActivities, linkWorkout, matchCandidates, matchScore } from '../src/domain/activity-calendar'
import type { Activity } from '../src/domain/model'
import { undoChange } from '../src/domain/planning'
import { addImported } from '../src/application/imports'
import { parseActivity } from '../src/infrastructure/parsers'
import { encodeRecords, decodeRecords } from '../src/infrastructure/cloud-records'
import { ready, session } from './helpers'

const ride=(over:Partial<Activity>={}):Activity=>({id:'a',fingerprint:'hash',source:'Strava',sport:'cycling',start:'2030-01-01T10:00:00Z',
  elapsed:3600,filename:'123456789.gpx',samples:[],permissions:'local-only',...over})
const afterRide=new Date('2030-01-02T12:00:00Z')

describe('activity calendar',()=>{
  it('uses profile dates, readable fallbacks and known sources',()=>{
    const a=ride({start:'2030-01-01T00:30:00Z',moving:3300})
    expect(activityDate(a,'America/New_York')).toBe('2029-12-31')
    expect(activityName(a)).toBe('Imported activity')
    expect(activityName({...a,name:'Morning Ride'})).toBe('Morning Ride')
    expect(activitySeconds(a)).toBe(3300)
    expect(activitySource(a)).toBe('Strava')
    expect(activitySource({...a,source:'mywhoosh'})).toBe('MyWhoosh')
    expect(activitySource({...a,source:'Device'})).toBeUndefined()
  })
  it('suggests only compatible planned workouts and links once with undo',()=>{
    const s=ready(),a=ride();s.activities=[a]
    s.sessions=[session('2030-01-01'),session('2030-01-02','next'),{...session('2030-01-01','strength'),kind:'strength'}]
    expect(matchCandidates(s,a,afterRide).map(x=>x.id)).toEqual(['s1'])
    expect(matchScore({...a,elapsed:900},s.sessions[0],'UTC')).toBeNull()
    const linked=linkWorkout(s,'s1','a',afterRide)
    expect(linked.sessions[0]).toMatchObject({status:'completed',activityId:'a'})
    expect(calendarActivities(linked)).toEqual([])
    expect(()=>linkWorkout(linked,'next','a',afterRide)).toThrow('already linked')
    expect(linkWorkout(linked,'s1','').sessions[0].status).toBe('planned')
    expect(undoChange(linked,linked.changes[0].id).sessions).toEqual(s.sessions)
  })
  it('shows rides linked only to canceled workouts and permits relinking',()=>{
    const s=ready();s.activities=[ride()];s.sessions=[{...session('2030-01-01'),status:'canceled',activityId:'a'},session('2030-01-01','next')]
    expect(calendarActivities(s)).toHaveLength(1)
    const linked=linkWorkout(s,'next','a',afterRide)
    expect(linked.sessions[0].activityId).toBeUndefined()
    expect(linked.sessions[1].activityId).toBe('a')
  })
  it('preserves metadata in cloud records and enriches duplicates without changing links',()=>{
    const s=ready();s.activities=[ride()];s.sessions=[{...session('2030-01-01'),activityId:'a',status:'completed'}]
    const updated=addImported(s,ride({id:'new',name:'Morning Ride',tss:48})).state
    expect(updated.activities[0]).toMatchObject({id:'a',name:'Morning Ride',tss:48})
    expect(updated.sessions[0].activityId).toBe('a')
    expect(decodeRecords(s.id,2,encodeRecords(updated)).activities[0]).toMatchObject({name:'Morning Ride',tss:48})
    s.activities=[ride({source:'Device'})]
    expect(addImported(s,ride()).state.activities[0].source).toBe('Strava')
  })
  it('reads GPX names and explicit TSS, leaving absent values unknown',async()=>{
    const xml='<gpx><trk><name>Morning Ride</name><type>cycling</type><extensions><TSS>48</TSS></extensions><trkseg><trkpt lat="46" lon="14"><time>2030-01-01T10:00:00Z</time></trkpt><trkpt lat="46" lon="14"><time>2030-01-01T11:00:00Z</time></trkpt></trkseg></trk></gpx>'
    const a=await parseActivity('strava.gpx',strToU8(xml))
    expect(a).toMatchObject({name:'Morning Ride',tss:48,elapsed:3600,source:'Strava'})
    expect((await parseActivity('ride.gpx',strToU8(xml.replace('<TSS>48</TSS>','')))).tss).toBeUndefined()
    expect((await parseActivity('ride.gpx',strToU8(xml.replace('<TSS>48</TSS>','<TSS>-1</TSS>')))).tss).toBeUndefined()
    expect((await parseActivity('123456.gpx',strToU8(xml.replace('<gpx>','<gpx creator="StravaGPX">')))).source).toBe('Strava')
  })
  it('reads FIT session training stress score',async()=>{
    const encoder=new Encoder(),date=new Date('2030-01-01T10:00:00Z')
    encoder.onMesg(Profile.MesgNum.FILE_ID,{type:'activity',manufacturer:'development',timeCreated:date} as any)
    encoder.onMesg(Profile.MesgNum.SESSION,{startTime:date,sport:'cycling',totalElapsedTime:3600,trainingStressScore:48} as any)
    const a=await parseActivity('mywhoosh.fit',encoder.close())
    expect(a.tss).toBeCloseTo(48,1)
  })
})
