import { providerForModel } from '../../../src/domain/ai-models.ts'
export interface AiServer {
  authenticate(token:string):Promise<string|null>
  status(user:string):Promise<unknown>
  secret(user:string,action:'read'|'save'|'remove',key?:string,model?:string):Promise<string|null>
  job(user:string,operation:string,action:'start'|'complete'|'fail',result?:unknown):Promise<{state?:string;result?:unknown}>
  validate(key:string,model:string):Promise<void>
  generate(key:string,model:string,instruction:string,data:unknown,schema:object):Promise<unknown>
}
export function aiHandler(server:AiServer){
  return async(req:Request):Promise<Response>=>{
    // CORS permits the static application; authentication authorizes every operation.
    const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS','Content-Type':'application/json','Cache-Control':'no-store'}
    const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers})
    if(req.method==='OPTIONS')return new Response(null,{status:204,headers})
    if(req.method!=='POST')return reply({error:'Method not allowed.'},405)
    let user:string|null=null
    try{user=await server.authenticate(req.headers.get('Authorization')?.replace(/^Bearer\s+/i,'')??'')}catch{}
    if(!user)return reply({error:'Sign in again before using AI.'},401)
    let operation:string|undefined,started=false
    try{
      // Enforce actual streamed bytes even when Content-Length is absent.
      const reader=req.body?.getReader();let size=0,text=''
      const decoder=new TextDecoder()
      if(reader){for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>131072){await reader.cancel();return reply({error:'AI request exceeds 128 KB.'},413)}text+=decoder.decode(value,{stream:true})}text+=decoder.decode()}
      const b=JSON.parse(text)
      if(!b||!['save','remove','generate'].includes(b.action))return reply({error:'Invalid AI operation.'},400)
      if(b.action==='remove'){
        await server.secret(user,'remove')
        return reply({configured:false})
      }
      if(b.action!=='remove'&&(typeof b.model!=='string'||!providerForModel(b.model)))return reply({error:'Unsupported model.'},400)
      if(b.action==='save'&&(typeof b.key!=='string'||b.key.length<10||b.key.length>512))return reply({error:'Enter a valid API key.'},400)
      if(b.action==='generate'&&(typeof b.instruction!=='string'||b.instruction.length>12000||!b.schema||typeof b.schema!=='object'))return reply({error:'Invalid AI request.'},400)
      operation=b.action==='generate'?b.operation:crypto.randomUUID()
      if(typeof operation!=='string'||!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(operation))return reply({error:'Invalid request identifier.'},400)
      const job=await server.job(user,operation,'start')
      if(job.state==='completed')return reply({result:job.result})
      if(job.state!=='started')return reply({error:'The earlier request has an unknown or failed outcome. Review and retry explicitly; another request may incur a charge.'},409)
      started=true
      if(b.action==='save'){
        await server.validate(b.key,b.model)
        await server.secret(user,'save',b.key,b.model)
        await server.job(user,operation,'complete',null)
        return reply({configured:true})
      }
      const key=await server.secret(user,'read',undefined,b.model)
      if(!key)throw new Error('No AI key is saved for this model. Configure a credential in Settings.')
      const result=await server.generate(key,b.model,b.instruction,b.data,b.schema)
      await server.job(user,operation,'complete',result)
      return reply({result})
    }catch(error){
      if(started&&operation)await server.job(user,operation,'fail').catch(()=>{})
      const message=error instanceof Error?error.message:''
      if(message.includes('AI_BUSY'))return reply({error:'An AI request is already running on your account. Try again shortly.'},409)
      if(message.includes('AI_RATE_LIMIT'))return reply({error:'Too many AI requests. Wait a minute before trying again.'},429)
      // Only fixed application/provider error messages may reach the caller.
      const allowed=/^(The API key|API |Access denied|This model|Unsupported model|The provider|The request timed out|The AI service could not reach (OpenAI|Groq)\.|The browser could not|This API key|No AI key)/
      return reply({error:allowed.test(message)?message:'AI service failed. Your saved training data is unchanged.'},400)
    }
  }
}
