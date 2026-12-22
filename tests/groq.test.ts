import { afterEach, describe, expect, it, vi } from 'vitest'
import { GroqProvider, groqError } from '../src/infrastructure/groq'
import { aiHandler } from '../supabase/functions/_shared/ai-handler'

const model='groq/openai/gpt-oss-120b'
afterEach(()=>vi.unstubAllGlobals())
describe('Groq integration',()=>{
  it('falls back once to JSON mode only on Groq JSON validation failure',async()=>{
    const fetch=vi.fn().mockResolvedValueOnce(Response.json({error:{code:'json_validate_failed',message:'invalid'}},{status:400}))
      .mockResolvedValueOnce(Response.json({choices:[{message:{content:'{"ok":true}'}}]}))
    vi.stubGlobal('fetch',fetch)
    expect(await new GroqProvider().generate('key',model,'test',{}, {type:'object',properties:{ok:{type:'boolean'}},required:['ok']})).toEqual({ok:true})
    expect(JSON.parse(fetch.mock.calls[0][1].body).response_format.json_schema.strict).toBe(true)
    expect(JSON.parse(fetch.mock.calls[1][1].body).response_format.type).toBe('json_object')
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('distinguishes schema and size failures without leaking provider details',()=>{
    expect(groqError(400,'Invalid json_schema secret-value')).toContain('output schema')
    expect(groqError(400,'context length exceeded secret-value')).toContain('request size')
    expect(groqError(400,'secret-value')).not.toContain('secret-value')
  })
  it('validates the selected model and requests strict structured output from Groq',async()=>{
    const fetch=vi.fn().mockResolvedValueOnce(Response.json({data:[{id:'openai/gpt-oss-120b'}]}))
      .mockResolvedValueOnce(Response.json({choices:[{message:{content:'{"ok":true}'}}]}))
    vi.stubGlobal('fetch',fetch)
    const provider=new GroqProvider()
    await provider.validate('synthetic-key',model)
    expect(await provider.generate('synthetic-key',model,'test',{goal:'ftp'},{type:'OBJECT',properties:{ok:{type:'BOOLEAN'}},required:['ok']})).toEqual({ok:true})
    expect(fetch.mock.calls[0][0]).toBe('https://api.groq.com/openai/v1/models')
    expect(fetch.mock.calls[1][0]).toBe('https://api.groq.com/openai/v1/chat/completions')
    const body=JSON.parse(fetch.mock.calls[1][1].body)
    expect(body.model).toBe('openai/gpt-oss-120b')
    expect(body.response_format.json_schema).toMatchObject({strict:true,schema:{type:'object',additionalProperties:false}})
    expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer synthetic-key')
  })
  it('rejects unsupported models and sanitizes provider errors',async()=>{
    const fetch=vi.fn().mockResolvedValue(new Response('secret details',{status:429}))
    vi.stubGlobal('fetch',fetch)
    await expect(new GroqProvider().validate('key','openai/gpt-4.1')).rejects.toThrow('Unsupported model')
    expect(fetch).not.toHaveBeenCalled()
    await expect(new GroqProvider().validate('key',model)).rejects.toThrow('rate or quota')
  })
  it('binds server credential reads to the selected model',async()=>{
    const secret=vi.fn(async()=>null),generate=vi.fn()
    const handler=aiHandler({authenticate:async()=> 'user',status:async()=>null,secret,
      job:async()=>({state:'started'}),validate:async()=>{},generate})
    const response=await handler(new Request('https://example.test',{method:'POST',body:JSON.stringify({action:'generate',operation:crypto.randomUUID(),model,instruction:'test',schema:{}})}))
    expect(secret).toHaveBeenCalledWith('user','read',undefined,model)
    expect(generate).not.toHaveBeenCalled()
    expect(response.status).toBe(400)
  })
})
