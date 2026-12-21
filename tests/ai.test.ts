import { afterEach, describe, expect, it, vi } from 'vitest'
import { OpenAiProvider, providerError } from '../src/infrastructure/openai'
import { acceptAdaptation, analyzeNote, generatePlan, saveNote } from '../src/application/training'
import { WorkspaceService } from '../src/application/workspace'
import { addDays, localDate, type AiProvider, type Repository, type Workspace } from '../src/domain/model'
import { rawPlan, ready, session } from './helpers'
afterEach(()=>vi.unstubAllGlobals())
describe('AI integration',()=>{
  it('classifies errors and does not retry invalid credentials',async()=>{
    expect(providerError(401,'')).toContain('invalid')
    expect(providerError(429,'quota exhausted')).toContain('quota')
    expect(providerError(400,'billing disabled')).toContain('billing')
    expect(providerError(404,'')).toContain('model')
    const fetch=vi.fn().mockResolvedValue(new Response('API_KEY_INVALID',{status:400}))
    vi.stubGlobal('fetch',fetch)
    await expect(new OpenAiProvider().validate('test-key','openai/gpt-4.1-mini')).rejects.toThrow('invalid')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(String(fetch.mock.calls[0][0])).not.toContain('test-key')
  })
  it('rejects invalid structured output and network errors',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({candidates:[{content:{parts:[{text:'bad json'}]}}]}))))
    await expect(new OpenAiProvider().generate('test','openai/gpt-4.1-mini','test',{},{})).rejects.toThrow('invalid structured')
    vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new TypeError('network')))
    await expect(new OpenAiProvider().validate('test','openai/gpt-4.1-mini')).rejects.toThrow('could not reach')
  })
  it('requires a credential and rejects invalid model plans',async()=>{
    const ai:AiProvider={validate:async()=>{},generate:async()=>({weeks:[]})}
    const p=ready().profile,t=localDate(p.timezone)
    await expect(generatePlan(ai,'',p,t,1)).rejects.toThrow('credential')
    await expect(generatePlan(ai,'test',p,t,1)).rejects.toThrow()
  })
  it('retains notes after failed analysis and supports challenge, cancel, accept and stale checks',async()=>{
    let stored:Workspace=ready()
    stored.sessions=[session(addDays(localDate('UTC'),2))]
    const repo:Repository={get:async()=>structuredClone(stored),save:async(s,v)=>{
      if(stored.version!==v)throw new Error('conflict')
      stored={...s,version:v+1};return stored
    },delete:async()=>{}}
    const ai:AiProvider={validate:async()=>{},generate:async()=>{throw new Error('offline')}}
    const service=new WorkspaceService(repo,ai,stored.id,()=>{})
    await service.open()
    const id=await service.note('s1','That felt too hard')
    await expect(service.suggestion('test',id)).rejects.toThrow('offline')
    expect(stored.notes[0].text).toBe('That felt too hard')
    ai.generate=async()=>({interpretation:'Fatigue',reasoning:'Reduce duration',changes:[{id:'s1',percent:75}]})
    const first=await service.suggestion('test',id)
    const revised=await service.suggestion('test',id,'Keep the next ride easy',first.id)
    expect(stored.proposals.find(p=>p.id===first.id)?.state).toBe('canceled')
    expect(stored.proposals.find(p=>p.id===revised.id)?.revisions).toHaveLength(2)
    expect(()=>acceptAdaptation({...stored,calendarVersion:1},revised)).toThrow('changed')
    await service.accept(revised)
    expect(stored.sessions[0].minutes).toBe(45)
    expect(stored.proposals.find(p=>p.id===revised.id)?.state).toBe('accepted')
    expect(stored.notes).toHaveLength(1)
    await service.cancel(first.id)
  })
  it('keeps canceled plan previews out of the calendar and records explicit FTP changes',async()=>{
    let stored=ready()
    const repo:Repository={get:async()=>stored,save:async(s,v)=>stored={...s,version:v+1},delete:async()=>{}}
    const ai:AiProvider={validate:async()=>{},generate:async()=>rawPlan()}
    const service=new WorkspaceService(repo,ai,stored.id,()=>{})
    await service.open()
    const p=await service.plan('test',localDate('UTC'),1)
    expect(stored.sessions).toHaveLength(0)
    await service.cancel(p.id)
    expect(stored.sessions).toHaveLength(0)
    await service.ftp(230,false)
    expect(stored.ftpHistory[0].watts).toBe(230)
    expect(stored.profile.ftp).toBe(230)
  })
  it('rejects suggestions affecting unknown sessions or increasing intensity',async()=>{
    const s=ready();s.sessions=[session(addDays(localDate('UTC'),1))]
    const note=saveNote(s,'s1','Pain').note
    const ai:AiProvider={validate:async()=>{},generate:async()=>({interpretation:'Pain',reasoning:'Rest',changes:[{id:'s1',percent:120}]})}
    await expect(analyzeNote(ai,'test',s,note)).rejects.toThrow('invalid')
    ai.generate=async()=>({interpretation:'Pain',reasoning:'Rest',changes:[{id:'unknown',percent:75}]})
    await expect(analyzeNote(ai,'test',s,note)).rejects.toThrow('unknown')
  })
})

describe('explicit approvals',()=>{
  it('does not accept a canceled proposal',async()=>{
    let stored=ready()
    const repo:Repository={get:async()=>stored,save:async(s,v)=>stored={...s,version:v+1},delete:async()=>{}}
    const ai:AiProvider={validate:async()=>{},generate:async()=>rawPlan()}
    const service=new WorkspaceService(repo,ai,stored.id,()=>{})
    await service.open()
    const p=await service.plan('test',localDate('UTC'),1)
    await service.cancel(p.id)
    await expect(service.accept(p)).rejects.toThrow('no longer pending')
    expect(stored.sessions).toHaveLength(0)
  })
  it('updates future targets only after confirmation and preserves completed FTP',async()=>{
    let stored=ready()
    const today=localDate('UTC')
    stored.sessions=[session(addDays(today,1),'future'),{...session(today,'past'),status:'completed'}]
    const repo:Repository={get:async()=>stored,save:async(s,v)=>stored={...s,version:v+1},delete:async()=>{}}
    const ai:AiProvider={validate:async()=>{},generate:async()=>rawPlan()}
    const service=new WorkspaceService(repo,ai,stored.id,()=>{})
    await service.open()
    await service.ftp(240,false)
    expect(stored.sessions[0].intensity).toContain('150 W')
    await service.ftp(240,true)
    expect(stored.sessions[0].intensity).toContain('180 W')
    expect(stored.sessions[1].ftp).toBe(200)
  })
})

describe('cloud note conflicts and result recovery',()=>{
  it('preserves a conflicting note and reconstructs an interrupted plan from saved output',async()=>{
    let stored=ready()
    stored.sessions=[session(addDays(localDate('UTC'),2))]
    stored.notes=[{id:'note',sessionId:'s1',text:'From another device',updated:'now'}]
    const repo:Repository={get:async()=>stored,save:async(s,v)=>stored={...s,version:v+1},delete:async()=>{}}
    const ai:AiProvider={validate:async()=>{},generate:async()=>rawPlan()}
    const service=new WorkspaceService(repo,ai,stored.id,()=>{})
    await service.open()
    await expect(service.note('s1','My draft','Original note')).rejects.toThrow('another device')
    expect(stored.notes[0].text).toBe('From another device')
    stored.requests=[{id:'request',kind:'Plan generation',state:'unknown',date:'now',context:{calendarVersion:0,start:localDate('UTC'),weeks:1}}]
    await service.recoverResult('request',rawPlan())
    expect(stored.proposals[0].requestId).toBe('request')
    expect(stored.sessions).toHaveLength(1)
    await expect(service.recoverResult('request',rawPlan())).rejects.toThrow('already')
  })
})

describe('OpenAI API transport',()=>{
  it('uses the OpenAI API and model identifiers with structured output',async()=>{
    const fetch=vi.fn().mockResolvedValue(new Response(JSON.stringify({choices:[{message:{content:'{"ok":true}'}}]}),{status:200}))
    vi.stubGlobal('fetch',fetch)
    const result=await new OpenAiProvider().generate('test-key','openai/gpt-4.1-mini','test',{goal:'endurance'},{type:'OBJECT',properties:{ok:{type:'BOOLEAN'}},required:['ok']})
    expect(result).toEqual({ok:true})
    expect(fetch.mock.calls[0][0]).toBe('https://api.openai.com/v1/chat/completions')
    const body=JSON.parse(fetch.mock.calls[0][1].body)
    expect(body.model).toBe('gpt-4.1-mini')
    expect(body.provider).toBeUndefined()
    expect(body.response_format.json_schema.schema.additionalProperties).toBe(false)
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer test-key')
  })
})
