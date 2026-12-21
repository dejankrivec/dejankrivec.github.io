import { useEffect, useRef, useState } from 'react'
import type { CloudPage } from '../infrastructure/cloud'

export function useCloudQuery<T>(key:string|null,load:()=>Promise<T>):{key:string;data?:T;error?:string}{
  const loader=useRef(load);loader.current=load
  const cache=useRef(new Map<string,T>())
  const [result,setResult]=useState<{key:string;data?:T;error?:string}|null>(null)
  useEffect(()=>{
    if(!key)return
    if(cache.current.has(key)){setResult({key,data:cache.current.get(key)});return}
    let active=true
    void loader.current().then(data=>{
      if(!active)return
      if(cache.current.size>=20)cache.current.delete(cache.current.keys().next().value!)
      cache.current.set(key,data);setResult({key,data})
    }).catch(e=>{if(active)setResult({key,error:e instanceof Error?e.message:String(e)})})
    return()=>{active=false}
  },[key])
  return key&&result?.key===key?result:{key:key??'',data:key?cache.current.get(key):undefined}
}
export function usePagedCloudQuery<T>(enabled:boolean,version:number,reset:number,size:number,load:(offset:number)=>Promise<CloudPage<T>>){
  const [page,setPage]=useState(1)
  const lastTotal=useRef(0)
  useEffect(()=>{setPage(1)},[reset])
  const result=useCloudQuery(enabled?`${version}:${reset}:${page}`:null,()=>load((page-1)*size))
  if(result.data)lastTotal.current=result.data.total
  useEffect(()=>{if(result.data){const max=Math.max(1,Math.ceil(result.data.total/size));if(page>max)setPage(max)}},[result.data,page,size])
  return {...result,total:result.data?.total??lastTotal.current,page,setPage}
}
