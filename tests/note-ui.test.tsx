// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe,it,expect,vi } from 'vitest'
import { SessionDetails } from '../src/view/Calendar'
import { ready,session } from './helpers'
import { addDays, localDate } from '../src/domain/model'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true
describe('note draft interface',()=>{
  it('restores a local draft and retains it after a failed cloud save',async()=>{
    const s=ready();s.sessions=[session('2030-01-01')]
    const note=vi.fn(async()=>{throw new Error('Offline')})
    const clear=vi.fn(async()=>null)
    const container=document.createElement('div'),root=createRoot(container)
    await act(async()=>root.render(<SessionDetails session={s.sessions[0]} state={s} onClose={()=>{}} onMove={async()=>{}}
      onStatus={async()=>{}} onNote={note} onAnalyze={async()=>{}} onLink={async()=>{}} onImport={()=>{}} onUndo={async()=>{}}
      draft={{load:async()=>'Keep this draft',save:async()=>null,clear}}/>))
    expect(container.querySelector('textarea')?.value).toBe('Keep this draft')
    const button=[...container.querySelectorAll('button')].find(b=>b.textContent==='Save note to account')!
    await act(async()=>button.click())
    expect(note).toHaveBeenCalledWith('Keep this draft','')
    expect(clear).not.toHaveBeenCalled()
    expect(container.textContent).toContain('Cloud save failed')
    expect(container.querySelector('textarea')?.value).toBe('Keep this draft')
    await act(async()=>root.unmount())
  })
})

describe('scheduled workout completion controls',()=>{
  it('uses a reversible strength action and only offers ride import for cycling on or before today',async()=>{
    const state=ready(),today=localDate(state.profile.timezone)
    const rootElement=document.createElement('div'),root=createRoot(rootElement)
    const onStrength=vi.fn(async()=>{}),onImport=vi.fn()
    const props={state,onClose:()=>{},onMove:async()=>{},onStatus:async()=>{},onNote:async()=>{},
      onAnalyze:async()=>{},onLink:async()=>{},onUndo:async()=>{},onImport,onStrength}
    const buttons=()=>Array.from(rootElement.querySelectorAll('button'))
    const strength={...session(today,'gym'),kind:'strength' as const}
    await act(async()=>root.render(<SessionDetails key="gym" {...props} session={strength}/>))
    expect(rootElement.textContent).not.toContain('Link an imported ride')
    expect(buttons().some(b=>b.textContent==='Import completed ride')).toBe(false)
    await act(async()=>buttons().find(b=>b.textContent==='Mark complete')!.click())
    expect(onStrength).toHaveBeenLastCalledWith(true)
    await act(async()=>root.render(<SessionDetails key="gym" {...props} session={{...strength,status:'completed'}}/>))
    await act(async()=>buttons().find(b=>b.textContent==='Mark incomplete')!.click())
    expect(onStrength).toHaveBeenLastCalledWith(false)
    await act(async()=>root.render(<SessionDetails key="future" {...props} session={session(addDays(today,1),'future')}/>))
    expect(buttons().some(b=>b.textContent==='Import completed ride')).toBe(false)
    await act(async()=>root.render(<SessionDetails key="today" {...props} session={session(today,'today')}/>))
    await act(async()=>buttons().find(b=>b.textContent==='Import completed ride')!.click())
    expect(onImport).toHaveBeenCalledOnce()
    await act(async()=>root.unmount())
  })
})
