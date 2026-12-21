import { useEffect, useRef, type ReactNode } from 'react'
import { X, Bike, Dumbbell, Leaf, Activity, Check } from 'lucide-react'
import type { Kind } from '../domain/model'
export function Dialog({title,children,onClose,wide=false}:{title:string;children:ReactNode;onClose:()=>void;wide?:boolean}){
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{const d=ref.current;d?.showModal();return()=>d?.close()},[])
  return <dialog ref={ref} className={'dialog '+(wide?'wide':'')} onCancel={e=>{e.preventDefault();onClose()}}>
    <div className="dialog-head"><h2>{title}</h2><button className="icon-btn" aria-label="Close dialog" onClick={onClose}><X size={20}/></button></div>
    <div className="dialog-body">{children}</div>
  </dialog>
}
export function BrandMark(){return <svg viewBox="0 0 42 42" aria-hidden="true" className="brand-mark"><rect width="42" height="42" rx="13" fill="#f06439"/><path d="M8 26l9-13 6 9 5-7 7 11H8z" fill="none" stroke="white" strokeWidth="2.7" strokeLinejoin="round"/><path d="M14 30h17" stroke="white" strokeWidth="2.2" strokeLinecap="round"/></svg>}
export function HeroArt(){
  const contours=Array.from({length:15},(_,i)=>i)
  return <svg className="hero-art" viewBox="0 0 560 270" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs><linearGradient id="route" x1="0" x2="1"><stop stopColor="#ff9364"/><stop offset="1" stopColor="#ff6036"/></linearGradient></defs>
    <g fill="none" stroke="#71839e" strokeWidth="1" opacity=".36">
      {contours.map(i=><path key={i} d={`M ${-100+i*9} 290 C ${-40+i*10} ${190-i*6}, ${48+i*6} ${274-i*10}, ${123+i*4} ${188-i*10} S ${230+i*5} ${20-i*6}, ${290+i*6} ${82-i*7} S ${398+i*7} ${196-i*10}, 590 ${68-i*8}`}/>)}
      {contours.slice(0,9).map(i=><path key={'b'+i} d={`M ${255+i*10} 290 C ${300+i*9} ${230-i*7}, ${365+i*7} ${275-i*10}, ${425+i*5} ${220-i*10} S 540 ${155-i*8}, 600 ${165-i*9}`}/>)}
    </g>
    <path d="M39 236 C91 216 110 236 145 197 S196 164 220 132 S255 72 287 79 S323 117 350 112 S394 75 419 62 S462 64 511 28" fill="none" stroke="url(#route)" strokeWidth="3.5" strokeLinecap="round"/>
    {[ [39,236],[220,132],[287,79],[419,62],[511,28] ].map(([x,y],i)=><g key={x}><circle cx={x} cy={y} r={i===4?8:5} fill="#ff7347" opacity=".25"/><circle cx={x} cy={y} r={i===4?4:2.8} fill="#ff8257" stroke="#ffbc98" strokeWidth="1"/></g>)}
    <g transform="translate(304 124)" stroke="#d8e2f1" strokeWidth="2.7" strokeLinecap="round" strokeLinejoin="round" fill="none" opacity=".9">
      <circle cx="0" cy="31" r="13"/><circle cx="47" cy="31" r="13"/><path d="M0 31l14-23 13 23H0m27 0L39 9l8 22M35 9h8l2 5M10 8h9"/><circle cx="29" cy="-15" r="5" fill="#d8e2f1" stroke="none"/><path d="M24-7l-10 12 13 7 0 14m-13-21l-5 9 13 5M24-7l9 12 9 2"/>
    </g>
  </svg>
}
export function KindIcon({kind,size=16}:{kind:Kind;size?:number}){return kind==='cycling'?<Bike size={size}/>:kind==='strength'?<Dumbbell size={size}/>:<Leaf size={size}/>}
export function Pill({children,tone='neutral'}:{children:ReactNode;tone?:string}){return <span className={'pill '+tone}>{children}</span>}
export function Empty({icon, title, children}:{icon?:ReactNode;title:string;children:ReactNode}){return <div className="empty"><div className="empty-icon">{icon??<Activity size={21}/>}</div><strong>{title}</strong><p>{children}</p></div>}
export function Notice({children,kind='info'}:{children:ReactNode;kind?:string}){return <div className={'notice '+kind} role={kind==='error'?'alert':'status'}>{kind==='success'&&<Check size={16}/>}<div>{children}</div></div>}
export const DAYS=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
export function formatDate(s:string,options:Intl.DateTimeFormatOptions={month:'short',day:'numeric'}){
  return new Intl.DateTimeFormat('en',{...options,timeZone:'UTC'}).format(new Date(s+'T12:00:00Z'))
}
export function duration(minutes:number){return minutes>=60?Math.floor(minutes/60)+'h '+String(Math.round(minutes%60)).padStart(2,'0')+'m':Math.round(minutes)+'m'}
