// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { ActivityHistory, ImportHistory, pageRange } from '../src/view/History'
import type { Activity, ImportJob } from '../src/domain/model'
import { ready } from './helpers'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true

const activities:Activity[]=Array.from({length:21},(_,i)=>({id:String(i),fingerprint:String(i),source:'Strava',sport:'cycling',
  start:'2030-01-01T10:00:00Z',name:'Ride '+i,filename:i+'.fit',samples:[],permissions:'local-only'}))
const jobs:ImportJob[]=Array.from({length:11},(_,i)=>({id:String(i),created:`2030-01-${String(11-i).padStart(2,'0')}T10:00:00Z`,
  state:i===10?'interrupted':'completed',total:21,files:Array.from({length:21},(_,n)=>({name:`File ${n}`,status:'imported',message:'Imported'}))}))
function button(el:Element,label:string){return [...el.querySelectorAll('button')].find(b=>b.textContent===label)!}
describe('history pagination',()=>{
  it('bounds empty, partial and out-of-range pages',()=>{
    expect(pageRange(0,20,5)).toEqual({page:1,pages:1,start:0,end:0,first:0})
    expect(pageRange(21,20,5)).toEqual({page:2,pages:2,start:20,end:21,first:21})
  })
  it('navigates independently, jumps to interrupted jobs and expands paginated results',async()=>{
    const el=document.createElement('div'),root=createRoot(el),s=ready()
    const render=(a=activities,j=jobs,reset=0)=><><ActivityHistory state={s} activities={a} reset={reset} onMatch={vi.fn()}/><ImportHistory jobs={j} reset={reset} actions={()=>null}/></>
    await act(async()=>root.render(render()))
    const activity=el.querySelectorAll('section')[0],imports=el.querySelectorAll('section')[1]
    expect(activity.querySelectorAll('.list-row')).toHaveLength(20)
    expect(imports.querySelectorAll('.job')).toHaveLength(10)
    await act(async()=>button(activity,'Next').click())
    expect(activity.textContent).toContain('Showing 21–21 of 21')
    expect(imports.textContent).toContain('Page 1 of 2')
    await act(async()=>imports.querySelector<HTMLButtonElement>('.notice button')!.click())
    expect(imports.textContent).toContain('Showing 11–11 of 11')
    const details=imports.querySelector('details')!
    await act(async()=>{details.open=true;details.dispatchEvent(new Event('toggle'))})
    expect(imports.querySelectorAll('.file-result')).toHaveLength(20)
    await act(async()=>button(imports.querySelector('.job')!,'Next').click())
    expect(imports.querySelectorAll('.file-result')).toHaveLength(1)
    await act(async()=>root.render(render(activities.slice(0,2),jobs.slice(0,1))))
    expect(activity.querySelectorAll('.list-row')).toHaveLength(2)
    expect(imports.querySelectorAll('.job')).toHaveLength(1)
    await act(async()=>root.render(render(activities,jobs,1)))
    expect(activity.textContent).toContain('Page 1 of 2')
    await act(async()=>root.unmount())
  })
})
