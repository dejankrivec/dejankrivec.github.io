import { createClient } from 'npm:@supabase/supabase-js@2.120.1'
import { OpenAiProvider } from '../../../src/infrastructure/openai.ts'
import { GroqProvider } from '../../../src/infrastructure/groq.ts'
import { providerForModel } from '../../../src/domain/ai-models.ts'
import { aiHandler } from '../_shared/ai-handler.ts'

const url=Deno.env.get('SUPABASE_URL')!
const serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ??
  JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')??'{}').default
if(!serviceKey)throw new Error('Server credentials are not configured.')
const admin=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}})
const openai=new OpenAiProvider(),groq=new GroqProvider()
const provider=(model:string)=>{
  const name=providerForModel(model)
  if(!name)throw new Error('Unsupported model.')
  return name==='groq'?groq:openai
}
const rpc=async(name:string,args:object)=>{
  const {data,error}=await admin.rpc(name,args)
  if(error)throw new Error(error.message)
  return data
}
Deno.serve(aiHandler({
  authenticate:async token=>{
    if(!token)return null
    const {data,error}=await admin.auth.getUser(token)
    return error?null:data.user?.id??null
  },
  status:async()=>null,
  secret:(user,action,key,model)=>rpc('ai_secret',{p_user:user,p_action:action,p_key:key??null,p_model:model??null}),
  job:(user,operation,action,result)=>rpc('ai_job',{p_user:user,p_operation:operation,p_action:action,p_result:result??null}),
  validate:(key,model)=>provider(model).validate(key,model),
  generate:(key,model,instruction,data,schema)=>provider(model).generate(key,model,instruction,data,schema)
}))
