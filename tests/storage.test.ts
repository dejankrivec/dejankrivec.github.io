import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { IndexedRepository } from '../src/infrastructure/storage'
import { exportBackup, validateBackup } from '../src/infrastructure/backup'
import { newWorkspace } from '../src/domain/model'
import { PROFILE_IDS, ready, session } from './helpers'

describe('local storage',()=>{
  it('separates profiles and rejects stale writes from another tab',async()=>{
    const a=new IndexedRepository(),b=new IndexedRepository()
    await a.delete(PROFILE_IDS[0]);await a.delete(PROFILE_IDS[1])
    const first=await a.get(PROFILE_IDS[0]),stale=await b.get(PROFILE_IDS[0])
    await a.save({...first,profile:{...first.profile,notes:'Private note'}},0)
    await expect(b.save(stale,0)).rejects.toThrow('another tab')
    expect((await b.get(PROFILE_IDS[1])).profile.notes).toBe('')
    expect((await b.get(PROFILE_IDS[0])).profile.notes).toBe('Private note')
    await a.delete(PROFILE_IDS[0])
  })
  it('isolates cloud caches and preserves empty note drafts',async()=>{
    const repo=new IndexedRepository(),a=ready()
    await repo.cache(a)
    expect(await repo.cached(PROFILE_IDS[1])).toBeNull()
    await repo.draft(PROFILE_IDS[0],'session','')
    expect(await repo.draft(PROFILE_IDS[0],'session')).toBe('')
    expect(await repo.draft(PROFILE_IDS[1],'session')).toBeNull()
    await repo.draft(PROFILE_IDS[0],'session',null)
    expect(await repo.draft(PROFILE_IDS[0],'session')).toBeNull()
  })
  it('exports only known fields, validates identity, and migrates older backups',()=>{
    const s=ready();s.sessions=[session('2030-01-01')]
    const text=exportBackup({...s,apiKey:'secret'} as typeof s)
    expect(text).not.toContain('secret')
    expect(validateBackup(text,PROFILE_IDS[0]).sessions).toHaveLength(1)
    expect(()=>validateBackup(text,PROFILE_IDS[1])).toThrow('different')
    expect(()=>validateBackup('{"format":"veloflow","schema":2,"workspace":{}}',PROFILE_IDS[0])).toThrow()
    const old:any=JSON.parse(text);old.schema=1;old.workspace.schema=1
    delete old.workspace.calendarVersion;delete old.workspace.requests;delete old.workspace.pendingDuplicates
    expect(validateBackup(JSON.stringify(old),PROFILE_IDS[0]).schema).toBe(2)
    expect(newWorkspace(PROFILE_IDS[1]).id).toBe(PROFILE_IDS[1])
  })
})
