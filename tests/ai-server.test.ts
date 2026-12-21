import { describe,it,expect,vi } from 'vitest'
import { aiHandler,type AiServer } from '../supabase/functions/_shared/ai-handler'
const model='openai/gpt-4.1-mini'
function server():AiServer{
  return {authenticate:async token=>token==='valid-session'?'user-a':null,status:async()=>({configured:true}),
    secret:vi.fn(async(_user,action)=>action==='read'?'synthetic-api-secret':null),
    job:vi.fn(async()=>({state:'started'})),validate:vi.fn(async()=>{}),generate:vi.fn(async()=>({explanation:'Test plan',weeks:[]}))}
}
const request=(body:unknown,token='valid-session')=>new Request('https://example.test/functions/v1/ai',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)})
describe('authenticated AI function',()=>{
  it('rejects unauthenticated callers before reading a key or invoking a provider',async()=>{
    const s=server(),response=await aiHandler(s)(request({action:'generate'},'invalid'))
    expect(response.status).toBe(401);expect(s.secret).not.toHaveBeenCalled();expect(s.generate).not.toHaveBeenCalled()
  })
  it('derives ownership from verified auth and never returns a saved key',async()=>{
    const s=server(),response=await aiHandler(s)(request({action:'save',user:'user-b',key:'synthetic-input-secret',model}))
    expect(response.status).toBe(200)
    expect(s.secret).toHaveBeenCalledWith('user-a','save','synthetic-input-secret',model)
    expect(await response.text()).not.toContain('secret')
  })
  it('uses the saved server credential and returns only generation output',async()=>{
    const s=server(),response=await aiHandler(s)(request({action:'generate',operation:crypto.randomUUID(),model,instruction:'Generate a plan',data:{goal:'endurance'},schema:{type:'object'}}))
    expect(response.status).toBe(200)
    expect(s.generate).toHaveBeenCalledWith('synthetic-api-secret',model,'Generate a plan',{goal:'endurance'},{type:'object'})
    expect(await response.text()).not.toContain('synthetic-api-secret')
  })
  it('does not repeat requests with an unknown outcome and reuses completed results',async()=>{
    const s=server();s.job=vi.fn(async()=>({state:'unknown'}))
    expect((await aiHandler(s)(request({action:'generate',operation:crypto.randomUUID(),model,instruction:'test',schema:{}}))).status).toBe(409)
    expect(s.generate).not.toHaveBeenCalled()
    s.job=vi.fn(async()=>({state:'completed',result:{message:'persisted'}}))
    const response=await aiHandler(s)(request({action:'generate',operation:crypto.randomUUID(),model,instruction:'test',schema:{}}))
    expect(await response.json()).toEqual({result:{message:'persisted'}})
    expect(s.generate).not.toHaveBeenCalled()
  })
  it('sanitizes backend errors and enforces payload and model limits',async()=>{
    const s=server();s.secret=async()=>{throw new Error('sensitive backend details')}
    const response=await aiHandler(s)(request({action:'save',key:'synthetic-key',model}))
    expect(await response.text()).not.toContain('sensitive backend')
    expect((await aiHandler(server())(request({action:'save',key:'x'.repeat(140000),model}))).status).toBe(413)
    expect((await aiHandler(server())(request({action:'save',key:'synthetic-key',model:'unknown'}))).status).toBe(400)
  })
})
