import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { IndexedRepository, storageError } from '../src/infrastructure/storage'
import { PROFILE_IDS } from '../src/domain/model'
import { ready } from './helpers'
describe('storage migration and failures',()=>{
  it('migrates a version-one database without losing records',async()=>{
    globalThis.indexedDB=new IDBFactory()
    const old:any=ready();old.schema=1;delete old.calendarVersion;delete old.pendingDuplicates;delete old.requests
    await new Promise<void>((resolve,reject)=>{
      const r=indexedDB.open('veloflow-local',1)
      r.onupgradeneeded=()=>r.result.createObjectStore('workspaces',{keyPath:'id'}).put(old)
      r.onsuccess=()=>{r.result.close();resolve()};r.onerror=()=>reject(r.error)
    })
    const s=await new IndexedRepository().get(PROFILE_IDS[0])
    expect(s.schema).toBe(2);expect(s.profile.age).toBe(30);expect(s.calendarVersion).toBe(0);expect(s.requests).toEqual([])
  })
  it('explains quota failures',()=>{
    expect(storageError(new DOMException('full','QuotaExceededError')).message).toContain('storage is full')
  })
})
