import { describe,it,expect } from 'vitest'
import { encodeRecords,decodeRecords,diffRecords } from '../src/infrastructure/cloud-records'
import { ready,session } from './helpers'
describe('cloud record serialization',()=>{
  it('roundtrips history order, samples and missing values without credentials',()=>{
    const s=ready();s.changes=[{id:'z',date:'now',description:'first',before:[],after:[]},{id:'a',date:'now',description:'second',before:[],after:[]}]
    s.sessions=[session('2030-01-01','z'),session('2030-01-02','a')]
    s.activities=[{id:'ride',fingerprint:'test',source:'Device',sport:'cycling',start:'2030-01-01T10:00:00Z',permissions:'local-only',filename:'ride.fit',
      samples:Array.from({length:2501},(_,i)=>({time:new Date(1900000000000+i*1000).toISOString(),watts:i%2?undefined:200}))}]
    const records=encodeRecords({...s,apiKey:'never store this'} as typeof s)
    expect(records.filter(r=>r.key.includes('/samples/'))).toHaveLength(3)
    const decoded=decodeRecords(s.id,42,records)
    expect(decoded.activities[0].samples).toEqual(s.activities[0].samples.map(x=>JSON.parse(JSON.stringify(x))))
    expect(decoded.activities[0].permissions).toBe('cloud-no-ai')
    expect(decoded.changes.map(x=>x.id)).toEqual(['z','a'])
    expect(decoded.sessions.map(x=>x.id)).toEqual(['z','a'])
    expect(decoded.version).toBe(42)
    expect(JSON.stringify(records)).not.toContain('never store this')
    const after=encodeRecords({...decoded,notes:[{id:'note',sessionId:'z',text:'Good ride',updated:'now'}]})
    expect(diffRecords(records,after).puts.map(r=>r.key)).toEqual(['meta','notes/note'])
  })
  it('rejects foreign ownership and preserves a deletion revision',()=>{
    expect(decodeRecords('test',7,[]).version).toBe(7)
    const state=ready()
    expect(()=>decodeRecords('different',1,encodeRecords(state))).toThrow('different')
  })
})
