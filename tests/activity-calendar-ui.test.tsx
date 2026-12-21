// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { Calendar } from '../src/view/Calendar'
import { ready, session } from './helpers'
import type { Activity } from '../src/domain/model'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true

describe('calendar activity cards',()=>{
  it('requests three weeks and the visible month grid when navigating',async()=>{
    vi.useFakeTimers();vi.setSystemTime(new Date('2030-01-01T12:00:00Z'))
    const el=document.createElement('div'),root=createRoot(el),load=vi.fn(async()=>[])
    await act(async()=>root.render(<Calendar state={ready()} onSession={()=>{}} onActivity={()=>{}} loadRange={load}/>))
    expect(load).toHaveBeenCalledWith('2029-12-24','2030-01-14','UTC')
    await act(async()=>[...el.querySelectorAll('button')].find(b=>b.textContent==='Month')!.click())
    expect(load).toHaveBeenLastCalledWith('2029-12-31','2030-02-04','UTC')
    await act(async()=>root.unmount());vi.useRealTimers()
  })
  it('shows imported and linked rides once in week and month views',async()=>{
    vi.useFakeTimers();vi.setSystemTime(new Date('2030-01-01T12:00:00Z'))
    const s=ready(),base:Activity={id:'a',fingerprint:'a',source:'Strava',sport:'cycling',start:'2030-01-01T10:00:00Z',
      elapsed:3600,tss:48,name:'Morning Ride',filename:'a.gpx',samples:[],permissions:'local-only'}
    s.activities=[base,{...base,id:'b',fingerprint:'b',name:'Indoor Ride',source:'MyWhoosh',tss:undefined}]
    s.sessions=[{...session('2030-01-01'),activityId:'b',status:'completed'}]
    const container=document.createElement('div'),root=createRoot(container),onActivity=vi.fn()
    await act(async()=>root.render(<Calendar state={s} onSession={()=>{}} onActivity={onActivity}/>))
    expect(container.textContent).toContain('Morning Ride')
    expect(container.textContent).toContain('48 TSS')
    expect(container.textContent).toContain('Strava')
    expect(container.textContent).toContain('MyWhoosh')
    expect(container.textContent).not.toContain('Indoor Ride')
    await act(async()=>container.querySelector<HTMLButtonElement>('.imported')!.click())
    expect(onActivity).toHaveBeenCalledWith(base)
    await act(async()=>[...container.querySelectorAll('button')].find(b=>b.textContent==='Month')!.click())
    expect(container.querySelectorAll('.imported')).toHaveLength(1)
    await act(async()=>root.unmount());vi.useRealTimers()
  })
})
