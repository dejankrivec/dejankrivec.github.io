import { newWorkspace, type Profile, type Session, type Workspace } from '../src/domain/model'
export const PROFILE_IDS=['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002'] as const
export function ready():Workspace{
  const s=newWorkspace(PROFILE_IDS[0],'UTC')
  s.profile={...s.profile,gender:'female',age:30,weight:65,goal:'Improve FTP',sessionsPerWeek:4,hoursPerWeek:6,
    preferences:{upper:0,lower:0,reviewed:true}}
  return s
}
export function session(date:string,id='s1'):Session{
  return {id,planId:'plan',date,timezone:'UTC',title:'Endurance ride',purpose:'Aerobic endurance',kind:'cycling',
    minutes:60,warmup:10,main:40,recovery:0,cooldown:10,intensity:'150 W (75% FTP)',rpe:4,ftp:200,status:'planned'}
}
export function rawPlan(weeks=1){
  const item={instructions:'Ride steadily for the main block.',title:'Endurance',purpose:'Build aerobic fitness',kind:'cycling',focus:'none',warmup:10,main:30,recovery:0,cooldown:5,rpe:4,percent:0}
  return {explanation:'Conservative training block',weeks:Array.from({length:weeks},()=>({sessions:[{...item},{...item}]}))}
}
export class MemoryStorage implements Storage{
  private m=new Map<string,string>()
  get length(){return this.m.size}
  clear(){this.m.clear()}
  getItem(k:string){return this.m.get(k)??null}
  key(i:number){return [...this.m.keys()][i]??null}
  removeItem(k:string){this.m.delete(k)}
  setItem(k:string,v:string){this.m.set(k,String(v))}
}
