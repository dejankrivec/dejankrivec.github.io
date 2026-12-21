import { describe, expect, it } from 'vitest'
import { Encoder, Profile } from '@garmin/fitsdk'
import { zipSync, strToU8 } from 'fflate'
import { parseActivity, unpack } from '../src/infrastructure/parsers'
import { addImported, duplicateOf, recoverJobs } from '../src/application/imports'
import { ready } from './helpers'
const gpx='<gpx><trk><type>cycling</type><trkseg><trkpt lat="46" lon="14"><ele>100</ele><time>2026-01-01T10:00:00Z</time></trkpt><trkpt lat="46.001" lon="14"><ele>110</ele><time>2026-01-01T10:01:00Z</time></trkpt></trkseg></trk></gpx>'
const tcx='<TrainingCenterDatabase><Activities><Activity Sport="Biking"><Id>2026-01-01T10:00:00+01:00</Id><Lap><TotalTimeSeconds>60</TotalTimeSeconds><DistanceMeters>500</DistanceMeters><Track><Trackpoint><Time>2026-01-01T10:00:00+01:00</Time><HeartRateBpm><Value>120</Value></HeartRateBpm><Extensions><TPX><Watts>200</Watts></TPX></Extensions></Trackpoint></Track></Lap></Activity></Activities></TrainingCenterDatabase>'
describe('activity parsing',()=>{
  it('parses GPX and TCX with UTC timestamps, units and missing values',async()=>{
    const g=await parseActivity('ride.gpx',strToU8(gpx))
    expect(g.distance).toBeGreaterThan(100);expect(g.elevation).toBe(10);expect(g.averagePower).toBeUndefined()
    const t=await parseActivity('strava.tcx',strToU8(tcx))
    expect(t.start).toBe('2026-01-01T09:00:00.000Z');expect(t.sourceTimezone).toBe('+01:00')
    expect(t.samples[0].watts).toBe(200);expect(t.averageHeartRate).toBe(120)
  })
  it('parses a synthetic indoor FIT ride without GPS',async()=>{
    const encoder=new Encoder(),date=new Date('2026-01-01T10:00:00Z')
    encoder.onMesg(Profile.MesgNum.FILE_ID,{type:'activity',manufacturer:'development',timeCreated:date} as any)
    encoder.onMesg(Profile.MesgNum.RECORD,{timestamp:date,power:200,heartRate:130,cadence:85} as any)
    encoder.onMesg(Profile.MesgNum.SESSION,{startTime:date,sport:'cycling',totalElapsedTime:60,totalTimerTime:60,avgPower:200} as any)
    const a=await parseActivity('mywhoosh.fit',encoder.close())
    expect(a.source).toBe('MyWhoosh');expect(a.averagePower).toBe(200);expect(a.samples[0].cadence).toBe(85)
    expect(a.distance).toBeUndefined()
  })
  it('rejects malformed, mislabeled and unsafe XML and FIT',async()=>{
    await expect(parseActivity('bad.gpx',strToU8('<!DOCTYPE gpx [<!ENTITY x "x">]><gpx/>'))).rejects.toThrow()
    await expect(parseActivity('bad.fit',strToU8(gpx))).rejects.toThrow()
    await expect(parseActivity('bad.tcx',strToU8(gpx))).rejects.toThrow()
    await expect(parseActivity('bad.gpx',strToU8('<gpx>'))).rejects.toThrow()
  })
  it('finds nested ZIP files, reports metadata and rejects unsafe paths',()=>{
    const z=zipSync({'activities/ride.gpx':strToU8(gpx),'metadata.csv':strToU8('x')})
    expect(unpack('batch.zip',z).map(x=>[x.name,!!x.error])).toEqual([['activities/ride.gpx',false],['metadata.csv',true]])
    expect(()=>unpack('bad.zip',zipSync({'../ride.gpx':strToU8(gpx)}))).toThrow('Unsafe')
    expect(()=>unpack('bomb.zip',zipSync({'ride.gpx':new Uint8Array(100000)}))).toThrow('safety')
  })
  it('deduplicates repeated files and cross-provider rides, retaining uncertain matches for review',async()=>{
    const a=await parseActivity('mywhoosh.gpx',strToU8(gpx)),s=ready()
    const first=addImported(s,a)
    expect(first.result.status).toBe('imported')
    expect(addImported(first.state,a).result.status).toBe('duplicate')
    const other={...a,id:'other',fingerprint:'other',source:'Strava'}
    expect(duplicateOf(other,[a])).toBe('duplicate')
    const uncertain={...other,distance:undefined}
    expect(addImported(first.state,uncertain).result.status).toBe('possible duplicate')
    expect(addImported(first.state,uncertain).state.pendingDuplicates).toHaveLength(1)
  })
  it('marks unfinished work interrupted on reopening',()=>{
    const s=ready();s.imports=[{id:'i',created:'now',state:'processing',files:[],total:1}]
    s.requests=[{id:'r',kind:'plan',state:'processing',date:'now'}]
    expect(recoverJobs(s).imports[0].state).toBe('interrupted')
    expect(recoverJobs(s).requests[0].state).toBe('unknown')
  })
})
