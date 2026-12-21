import { newWorkspace, PROFILE_IDS, type ProfileId, type Repository, type Workspace } from '../domain/model'
import type { Exclusive } from '../application/workspace'
export const withBrowserLock:Exclusive=async(name,work)=>{
  if(!navigator.locks)return work()
  return navigator.locks.request(name,{ifAvailable:true},async lock=>{
    if(!lock)throw new Error('An operation is already running in another tab.')
    return work()
  })
}
const DB='veloflow-local', VERSION=2
export class ConflictError extends Error { constructor(){super('This workspace changed in another tab. Reload and try again.')} }
export function storageError(error:unknown):Error {
  if(error instanceof Error && (error.name==='QuotaExceededError'||error.name==='NS_ERROR_DOM_QUOTA_REACHED')) return new Error('Browser storage is full. Export a backup and free space before retrying.')
  return error instanceof Error?error:new Error('Local storage could not be updated.')
}
export function openDatabase():Promise<IDBDatabase> {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(DB,VERSION)
    req.onupgradeneeded=(event)=>{
      const db=req.result
      if(!db.objectStoreNames.contains('workspaces')) db.createObjectStore('workspaces',{keyPath:'id'})
      if(!db.objectStoreNames.contains('files')) db.createObjectStore('files',{keyPath:'key'})
      if(event.oldVersion<2 && req.transaction) {
        const cursor=req.transaction.objectStore('workspaces').openCursor()
        cursor.onsuccess=()=>{const c=cursor.result;if(c){const v=c.value;if(v.schema===1){v.schema=2;v.pendingDuplicates??=[];v.changes??=[];v.requests??=[];v.calendarVersion??=0;v.proposals??=[];c.update(v)}c.continue()}}
      }
    }
    req.onsuccess=()=>{req.result.onversionchange=()=>req.result.close();resolve(req.result)}
    req.onerror=()=>reject(storageError(req.error))
    req.onblocked=()=>reject(new Error('Close other VeloFlow tabs to update local storage.'))
  })
}
export class IndexedRepository implements Repository {
  private db:Promise<IDBDatabase>
  constructor(db=openDatabase()){this.db=db}
  async get(id:ProfileId):Promise<Workspace>{
    const db=await this.db
    return new Promise((resolve,reject)=>{
      const r=db.transaction('workspaces').objectStore('workspaces').get(id)
      r.onsuccess=()=>resolve(r.result??newWorkspace(id))
      r.onerror=()=>reject(storageError(r.error))
    })
  }
  async save(state:Workspace,expectedVersion:number):Promise<Workspace>{
    const db=await this.db
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('workspaces','readwrite'), store=tx.objectStore('workspaces')
      let failure:Error|undefined
      const next={...state,version:expectedVersion+1}
      const get=store.get(state.id)
      get.onsuccess=()=>{
        if((get.result?.version??0)!==expectedVersion){failure=new ConflictError();tx.abort();return}
        store.put(next)
      }
      tx.oncomplete=()=>resolve(next)
      tx.onabort=()=>reject(failure??storageError(tx.error))
      tx.onerror=()=>{}
    })
  }
  async delete(id:ProfileId):Promise<void>{
    const db=await this.db
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['workspaces','files'],'readwrite')
      tx.objectStore('workspaces').delete(id)
      const r=tx.objectStore('files').openCursor()
      r.onsuccess=()=>{const c=r.result;if(c){if(c.value.profile===id)c.delete();c.continue()}}
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(storageError(tx.error))
    })
  }
  async putFile(profile:ProfileId,job:string,index:number,file:Blob,name:string):Promise<void>{
    const db=await this.db
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('files','readwrite')
      tx.objectStore('files').put({key:profile+'|'+job+'|'+index,profile,job,index,file,name})
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(storageError(tx.error))
    })
  }
  async files(profile:ProfileId,job:string):Promise<{index:number;file:Blob;name:string}[]>{
    const db=await this.db
    return new Promise((resolve,reject)=>{
      const r=db.transaction('files').objectStore('files').getAll(IDBKeyRange.bound(profile+'|'+job+'|',profile+'|'+job+'|\uffff'))
      r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(storageError(r.error))
    })
  }
  async clearFiles(profile:ProfileId,job:string):Promise<void>{
    const db=await this.db
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('files','readwrite')
      tx.objectStore('files').delete(IDBKeyRange.bound(profile+'|'+job+'|',profile+'|'+job+'|\uffff'))
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(storageError(tx.error))
    })
  }
}
export const PREFERENCE_KEY='veloflow-profile'
export function rememberProfile(id:ProfileId,storage:Storage=localStorage,now=Date.now()){
  const old=readPreference(storage,now)
  storage.setItem(PREFERENCE_KEY,JSON.stringify({id,created:old===id?JSON.parse(storage.getItem(PREFERENCE_KEY)!).created:now,active:now}))
}
export function readPreference(storage:Storage=localStorage,now=Date.now()):ProfileId|null {
  try {
    const raw=JSON.parse(storage.getItem(PREFERENCE_KEY)??'null')
    if(!raw||!PROFILE_IDS.some(id=>id===raw.id)||!Number.isFinite(raw.created)||!Number.isFinite(raw.active)||now<raw.active||now-raw.created>=30*86400000||now-raw.active>=7*86400000){
      storage.removeItem(PREFERENCE_KEY);return null
    }
    return raw.id
  } catch {return null}
}
