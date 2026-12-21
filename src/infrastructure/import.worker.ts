import { parseActivity, unpack } from './parsers'
self.onmessage=async (event:MessageEvent<{name:string;file:Blob;source:string}>)=>{
  try {
    const {name,file,source}=event.data
    const entries=unpack(name,new Uint8Array(await file.arrayBuffer()))
    for(const entry of entries){
      if(entry.error){self.postMessage({type:'result',name:entry.name,status:'unsupported',message:entry.error});continue}
      if(!/\.(fit|tcx|gpx)$/i.test(entry.name)){self.postMessage({type:'result',name:entry.name,status:'unsupported',message:'Unsupported file type.'});continue}
      try {const activity=await parseActivity(entry.name,entry.bytes!);if(source&&source!=='Device')activity.source=source;activity.sourceId=activity.source==='Strava'?entry.name.split('/').at(-1)?.match(/^(\d+)(?:[_.-]|$)/)?.[1]:undefined;self.postMessage({type:'activity',activity,name:entry.name})}
      catch(e){self.postMessage({type:'result',name:entry.name,status:'failed',message:e instanceof Error?e.message:'Unable to read file.'})}
    }
    self.postMessage({type:'done'})
  }catch(e){self.postMessage({type:'error',message:e instanceof Error?e.message:'Unable to read archive.'})}
}
