import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiProvider } from '../domain/model'
import type { AiProviderName } from '../domain/ai-models'
export interface CredentialStatus { configured:boolean; provider?:AiProviderName; model?:string; suffix?:string; updated?:string }
export class CloudAiProvider implements AiProvider {
  configuredModel?:string
  constructor(private client:SupabaseClient){}
  async status():Promise<CredentialStatus>{
    const {data,error}=await this.client.rpc('ai_credential_status')
    if(error)throw new Error('AI settings could not be loaded. Check Supabase setup and your connection.')
    return data
  }
  private async invoke(body:object){
    const {data,error}=await this.client.functions.invoke('ai',{body})
    if(error){
      let message='AI service could not be reached. Check your connection and Supabase function setup.'
      try{const response=await error.context?.json();if(typeof response?.error==='string')message=response.error}catch{}
      throw new Error(message)
    }
    if(data?.error)throw new Error(data.error)
    return data
  }
  async validate(key:string,model:string):Promise<void>{await this.invoke({action:'save',key,model})}
  async result(operation:string){const {data,error}=await this.client.rpc('ai_result',{p_operation:operation});if(error)throw new Error('AI result could not be loaded.');return data as {state:string;result?:unknown}|null}
  async remove(){await this.invoke({action:'remove'})}
  async generate(_credential:string,_model:string,instruction:string,data:unknown,schema:object,requestId?:string):Promise<unknown>{
    const status=await this.status()
    if(!status.configured||!status.model)throw new Error('Configure and validate an AI credential first.')
    if(status.model!==this.configuredModel)throw new Error('Your AI credential changed. Refresh the page and review the provider before retrying.')
    const response=await this.invoke({action:'generate',operation:requestId??crypto.randomUUID(),model:status.model,instruction,data,schema})
    return response.result
  }
}
