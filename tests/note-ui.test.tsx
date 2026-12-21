// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe,it,expect,vi } from 'vitest'
import { SessionDetails } from '../src/view/Calendar'
import { ready,session } from './helpers'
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
