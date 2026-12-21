export interface AiProvider {
  validate(key:string, model:string): Promise<void>
  generate(key:string, model:string, instruction:string, data:unknown, schema:object,requestId?:string): Promise<unknown>
}
